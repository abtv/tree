import { expect, it, vi } from 'vitest'
import { cdp, page, userEvent } from 'vitest/browser'
import { getSelectionRange, setCaret } from './editor-dom'
import { editorAt, renderApp } from './test/browser-harness'
import { syntheticImage } from './test/synthetic-image'
import './test/desktop-layout'
import './test/block-native-history'

function highlight(editor: Element) {
  const row = editor.closest('.node-row')!
  return getComputedStyle(row, '::after')
}

function lineTop(editor: Element) {
  return Number.parseFloat(highlight(editor).top)
}

// @requirement PRODUCT.md §20.8
// @requirement PRODUCT.md §22.2
it('keeps one line of context through empty, plain and linked rows without remeasuring each reveal', async () => {
  await page.viewport(900, 400)
  const roots = Array.from({ length: 70 }, (_, index) => ({
    id: String(index),
    text: ['Brief note', '', 'https://example.com'][index % 3]!,
    children: [],
  }))
  const { container } = await renderApp({ vimEnabled: true, document: { roots } })
  const first = await editorAt(container, 1)
  await expect.element(first).toHaveFocus()
  await document.fonts.ready
  const viewport = container.querySelector<HTMLElement>('.scroll-viewport')!
  const context = first.closest('.node-row')!.getBoundingClientRect().height
  const distances: number[] = []
  let copies = 0
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node instanceof HTMLElement && node.inert) copies++
      }
    }
  })
  observer.observe(document.body, { childList: true })

  try {
    for (const key of ['j', 'k']) {
      const down = key === 'j'
      await userEvent.keyboard(key.repeat(down ? 30 : 20))
      for (let step = 1; step <= 3; step++) {
        await userEvent.keyboard(key)
        const active = await editorAt(container, down ? 31 + step : 14 - step)
        await expect.element(active).toHaveFocus()
        const area = viewport.getBoundingClientRect()
        const line = active.getBoundingClientRect()
        distances.push(down ? area.bottom - line.bottom : line.top - area.top)
      }
    }
  } finally {
    observer.disconnect()
  }

  expect.soft(distances).toEqual(Array(6).fill(context))
  // The first column and the edge distances are known without a hidden copy of the text.
  expect(copies).toBe(0)
})

// @requirement PRODUCT.md §20.2.9
// @requirement PRODUCT.md §20.8
// @requirement PRODUCT.md §22.2
it('lays out a wrapped destination once for movement, reveal and the focused line', async () => {
  await page.viewport(900, 460)
  const text = 'Review the notes from our meeting. '.repeat(500)
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'first', text: 'Review the plan', children: [] },
        { id: 'long', text, children: [] },
      ],
    },
  })
  const first = await editorAt(container, 1)
  const long = await editorAt(container, 2)
  await expect.element(first).toHaveFocus()
  await document.fonts.ready
  await userEvent.keyboard('w')
  const copies: HTMLElement[] = []
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node instanceof HTMLElement && node.inert && node.textContent === text) copies.push(node)
      }
    }
  })
  observer.observe(document.body, { childList: true })

  try {
    await userEvent.keyboard('j')

    await expect.element(long).toHaveFocus()
    expect(getSelectionRange(long)).toEqual({ start: 7, end: 8 })
    await expect.poll(() => lineTop(long)).toBe(0)
    expect(copies).toHaveLength(1)
    expect(copies[0]!.isConnected).toBe(true)

    await userEvent.keyboard('jk')
    await expect.poll(() => lineTop(long)).toBe(0)
    expect(getSelectionRange(long)).toEqual({ start: 7, end: 8 })
    expect(copies).toHaveLength(1)

    await userEvent.keyboard('k')
    await expect.element(first).toHaveFocus()
    expect(getSelectionRange(first)).toEqual({ start: 7, end: 8 })
    expect(copies[0]!.isConnected).toBe(false)
  } finally {
    observer.disconnect()
  }
})

// @requirement PRODUCT.md §2.1
// @requirement PRODUCT.md §22.2
it('reuses the focused plain text layout across repeated motions and releases it on focus change', async () => {
  const text = 'A long wrapped note. '.repeat(500)
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'long', text, children: [] },
        { id: 'other', text: 'Next', children: [] },
      ],
    },
  })
  const input = await editorAt(container, 1)
  const other = await editorAt(container, 2)
  await expect.element(input).toHaveFocus()
  await document.fonts.ready
  const height = Number.parseFloat(getComputedStyle(input).lineHeight)
  await userEvent.keyboard('j')
  await expect.poll(() => lineTop(input)).toBe(height)
  const mirrors = () =>
    [...document.body.children].filter((element) => !element.contains(container) && element.textContent === text)
  const [mirror] = mirrors()
  expect(mirror).toHaveAttribute('inert')

  // Rebuilding a hidden full-text mirror forces Chromium to lay the note out on each read.
  let copies = 0
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node instanceof HTMLElement && node.textContent?.startsWith(text)) copies++
      }
    }
  })
  observer.observe(document.body, { childList: true })
  try {
    await userEvent.keyboard('jkjkj')
    await expect.poll(() => lineTop(input)).toBe(2 * height)

    expect(input).toHaveFocus()
    expect(copies).toBe(0)
    expect(mirrors()).toEqual([mirror])
  } finally {
    observer.disconnect()
  }

  other.focus()

  await expect.element(other).toHaveFocus()
  expect(highlight(input).content).toBe('none')
  expect(mirrors()).toHaveLength(0)
})

// @requirement PRODUCT.md §2.1
it('tracks the character at a wrap as typing and backspacing move it between lines', async () => {
  const prefix = 'First\nabcdef'
  const { container } = await renderApp({
    vimEnabled: false,
    document: { roots: [{ id: 'plain', text: prefix + 'X\nEnd', children: [] }] },
  })
  const input = await editorAt(container, 1)
  await expect.element(input).toHaveFocus()
  input.style.fontFamily = 'monospace'
  input.style.width = 'calc(12.5ch + 12px)'
  const height = Number.parseFloat(getComputedStyle(input).lineHeight)
  setCaret(input, prefix.length)
  await expect.poll(() => lineTop(input)).toBe(height)

  for (const [keys, added, line] of [
    ['12345', 5, 1],
    ['6', 6, 2],
    ['78', 8, 2],
    ['{Backspace}{Backspace}', 6, 2],
    ['{Backspace}', 5, 1],
  ] as const) {
    await userEvent.keyboard(keys)

    const cursor = prefix.length + added
    expect(input).toHaveFocus()
    expect(getSelectionRange(input)).toEqual({ start: cursor, end: cursor })
    // The character after the caret is always immediately before the final explicit line.
    expect(input.getBoundingClientRect().height).toBe((line + 2) * height)
    await expect.poll(() => lineTop(input)).toBe(line * height)
  }
})

// @requirement PRODUCT.md §2.1
it('uses current wrapping after editing inside a plain note and resizing without a focus change', async () => {
  await page.viewport(1100, 600)
  const prefix = 'a'.repeat(150)
  const { container } = await renderApp({
    vimEnabled: false,
    document: { roots: [{ id: 'plain', text: prefix + 'x\nEnd', children: [] }] },
  })
  const input = await editorAt(container, 1)
  await expect.element(input).toHaveFocus()
  const height = Number.parseFloat(getComputedStyle(input).lineHeight)
  const penultimate = () => input.getBoundingClientRect().height - 2 * height
  setCaret(input, prefix.length)
  await expect.poll(() => lineTop(input)).toBe(penultimate())
  const before = lineTop(input)

  await userEvent.keyboard('b'.repeat(120))

  expect(input).toHaveValue(prefix + 'b'.repeat(120) + 'x\nEnd')
  expect(penultimate()).toBeGreaterThan(before)
  await expect.poll(() => lineTop(input)).toBe(penultimate())
  const after = lineTop(input)

  await page.viewport(520, 600)

  await expect.poll(penultimate).toBeGreaterThan(after)
  await expect.poll(() => lineTop(input)).toBe(penultimate())
  expect(getSelectionRange(input)).toEqual({ start: 270, end: 270 })
  expect(input).toHaveFocus()
})

// @requirement PRODUCT.md §2.1
it('extends the active line to the outline in the first frame of a delayed image', async () => {
  const bytes = await syntheticImage()
  let release!: (value: Uint8Array) => void
  const pending = new Promise<Uint8Array>((resolve) => {
    release = resolve
  })
  vi.stubGlobal('treeApi', { ...window.treeApi, readAttachment: () => pending })
  const attachment = { id: 'late-picture', mimeType: 'image/png' as const, width: 200, height: 150 }
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'picture', text: '', children: [], attachment },
        { id: 'neighbor', text: 'Next note', children: [] },
      ],
    },
  })
  const editor = await editorAt(container, 1)
  const neighbor = await editorAt(container, 2)
  const row = editor.closest('.node-row')!
  const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  const band = () => [lineTop(editor), Number.parseFloat(highlight(editor).height)]
  await expect.element(editor).toHaveFocus()
  // Finish the initial layout before the image arrives independently of the editor.
  await nextFrame()
  await nextFrame()
  expect(band()).toEqual([0, 150])
  const before = neighbor.getBoundingClientRect().top

  release(bytes)
  do {
    await nextFrame()
  } while (row.isConnected && row.querySelector('.attachment-placeholder'))

  expect(row.querySelector('.attachment-image-caret')).not.toBeNull()
  expect(band()).toEqual([-4, 158])
  expect(neighbor.getBoundingClientRect().top).toBe(before)
  expect(highlight(neighbor).content).toBe('none')
  expect(editor).toHaveFocus()
})

// @requirement PRODUCT.md §2.1
// @requirement PRODUCT.md §27.6
it('reserves a line for a blank Archive heading and a focused standard image caption', async () => {
  const bytes = await syntheticImage()
  vi.stubGlobal('treeApi', { ...window.treeApi, readAttachment: async () => bytes })
  const attachment = { id: 'photo', mimeType: 'image/png' as const }
  const child = { id: 'child', text: '', children: [], attachment }
  const { store, container } = await renderApp({
    vimEnabled: false,
    document: {
      roots: [{ id: 'live', text: 'Live', children: [] }],
      trash: [{ id: 'blank', text: '', children: [child] }],
    },
  })
  await editorAt(container, 1)
  store.openArchive(0)
  const outline = page.getByRole('region', { name: 'Archive' })
  await outline.getByRole('button', { name: 'Enter node 1' }).click()
  const image = outline.getByRole('img', { name: 'Attached image' })
  await expect.element(image).toBeVisible()
  const caption = outline.element().querySelector('[data-read-only-node="child"]')!
  const heading = outline.element().querySelector('.current-parent')!
  const title = heading.querySelector('.current-parent-input')!
  const offset = () => image.element().getBoundingClientRect().top - caption.getBoundingClientRect().top

  expect(caption).toHaveFocus()
  expect.soft(title.getBoundingClientRect().height).toBe(parseFloat(getComputedStyle(title).lineHeight))
  expect.soft(highlight(caption).height).toBe(getComputedStyle(caption).lineHeight)
  expect.soft(offset()).toBe(parseFloat(getComputedStyle(caption).lineHeight) + 6)

  await userEvent.keyboard('{ArrowUp}')

  expect(title).toHaveFocus()
  expect.soft(getComputedStyle(heading, '::after').height).toBe(getComputedStyle(title).lineHeight)
  expect.soft(offset()).toBe(0)
  expect(highlight(caption).content).toBe('none')
})

// @requirement PRODUCT.md §2.1
// @requirement PRODUCT.md §27.6.1
it('moves the tint by line in standard Archive, with the arrows and the pointer, and selects no text', async () => {
  const { store, container } = await renderApp({
    vimEnabled: false,
    document: {
      roots: [{ id: 'live', text: 'Live', children: [] }],
      trash: [{ id: 'entry', text: 'Start\nEnd', children: [] }],
    },
  })
  await editorAt(container, 1)
  store.openArchive(0)
  const entry = page.getByText('Start End')
  await expect.element(entry).toHaveFocus()
  const text = entry.element()
  const height = Number.parseFloat(getComputedStyle(text).lineHeight)
  const drawsOnlyText = () => {
    expect(text.childElementCount).toBe(0)
    expect(document.getSelection()!.toString()).toBe('')
  }
  expect(lineTop(text)).toBe(0)

  await userEvent.keyboard('{ArrowDown}')

  expect(highlight(text).height).toBe(height + 'px')
  expect(lineTop(text)).toBe(height)
  drawsOnlyText()

  // The keys that moved a caret or selected text leave the line where it is.
  await userEvent.keyboard('{Shift>}{ArrowLeft}{Home}{/Shift}{End}{Meta>}a{/Meta}')

  expect(lineTop(text)).toBe(height)
  drawsOnlyText()

  await userEvent.keyboard('{ArrowUp}')

  expect(lineTop(text)).toBe(0)

  // A press selects the line under the pointer, and a drag across the text selects nothing.
  const box = text.getBoundingClientRect()
  const point = (line: number, x: number) => ({ x: box.left + x, y: box.top + height * (line + 0.5) })
  await userEvent.pointer([
    { keys: '[MouseLeft>]', coords: point(0, 4) },
    { coords: point(1, 20) },
    { keys: '[/MouseLeft]', coords: point(1, 20) },
  ])
  drawsOnlyText()
  await userEvent.pointer({ keys: '[MouseLeft]', coords: point(1, 4) })

  await expect.poll(() => lineTop(text)).toBe(height)
  expect(entry.element()).toHaveFocus()
  drawsOnlyText()
})

// @requirement PRODUCT.md §2.1
// @requirement PRODUCT.md §27.6.1
it('tints only the selected line of wrapped Archive text and walks its lines with j and k', async () => {
  await page.viewport(650, 480)
  const { store, container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [{ id: 'live', text: 'Live', children: [] }],
      trash: [
        { id: 'long', text: 'First ' + 'word '.repeat(30) + 'last', children: [] },
        { id: 'other', text: 'Next', children: [] },
      ],
    },
  })
  await editorAt(container, 1)
  store.openArchive(0)
  const first = page.getByText('First', { exact: false })
  await expect.element(first).toHaveFocus()
  const row = first.element()
  const height = Number.parseFloat(getComputedStyle(row).lineHeight)
  const lines = Math.round(row.getBoundingClientRect().height / height)
  const last = (lines - 1) * height
  expect(lines).toBeGreaterThan(2)
  expect(highlight(row).height).toBe(height + 'px')
  expect(lineTop(row)).toBe(0)

  await userEvent.keyboard('j')

  expect(lineTop(row)).toBe(height)
  expect(row).toHaveFocus()

  // The keys that moved a caret inside the text or selected it leave the line where it is.
  await userEvent.keyboard('$wv0{Escape}fl')

  expect(lineTop(row)).toBe(height)
  expect(row.childElementCount).toBe(0)
  expect(document.getSelection()!.toString()).toBe('')

  await userEvent.keyboard('j'.repeat(lines - 2))

  expect(lineTop(row)).toBe(last)
  expect(row).toHaveFocus()

  await userEvent.keyboard('k')

  expect(lineTop(row)).toBe(last - height)

  await userEvent.keyboard('jj')

  await expect.element(page.getByText('Next')).toHaveFocus()
  expect(highlight(row).content).toBe('none')

  // A row entered from below shows its last line.
  await userEvent.keyboard('k')

  await expect.element(first).toHaveFocus()
  expect(lineTop(row)).toBe(last)
})

// @requirement PRODUCT.md §2.1
it.each([false, true])(
  'keeps the last wrapped line active through an empty sibling, undo and resize (Vim %s)',
  async (vimEnabled) => {
    // The original 500px content area sits below the 38px desktop strip.
    await page.viewport(1157, 538)
    const text = 'word '.repeat(44) + 'end.'
    const { container } = await renderApp({
      vimEnabled,
      document: {
        roots: [
          {
            id: 'parent',
            text: 'Synthetic notes',
            children: [
              { id: 'plain', text: '', children: [] },
              { id: 'neighbor', text: 'Neighbor', children: [] },
            ],
          },
        ],
      },
      location: { currentParentId: 'parent', selectedNodeId: 'plain' },
    })
    const first = page.getByRole('textbox', { name: 'Node 1', exact: true })
    await expect.element(first).toHaveFocus()
    const input = first.element() as HTMLTextAreaElement
    const neighbor = page.getByRole('textbox', { name: 'Node 2', exact: true }).element()
    const rows = () => container.querySelectorAll('.node-list .node-row')
    const expectLastLine = () =>
      expect
        .poll(() => {
          const rect = input.getBoundingClientRect()
          const top = input.closest('.node-row')!.getBoundingClientRect().top
          return lineTop(input) - (rect.bottom - top - 20)
        })
        .toBe(0)
    if (vimEnabled) await userEvent.keyboard('i')

    await userEvent.keyboard(text)

    expect(input.getBoundingClientRect().height).toBeGreaterThan(20)
    await expectLastLine()

    await userEvent.keyboard('{Enter}')

    expect(rows()).toHaveLength(3)

    if (vimEnabled) await userEvent.keyboard('{Escape}i')
    await userEvent.keyboard('{Backspace}')

    await expect.element(input).toHaveFocus()
    expect(input).toHaveValue(text)
    expect(rows()).toHaveLength(2)
    await expectLastLine()

    if (vimEnabled) {
      await userEvent.keyboard('{Escape}')

      expect(input.selectionStart).toBe(text.length - 1)
      await expectLastLine()
    }
    expect(highlight(neighbor).content).toBe('none')

    await userEvent.keyboard('{Meta>}z{/Meta}')

    await expect.poll(rows).toHaveLength(3)
    const restored = page.getByRole('textbox', { name: 'Node 2', exact: true }).element()
    expect(restored).toHaveFocus()
    await expect.poll(() => lineTop(restored)).toBe(0)
    expect(highlight(input).content).toBe('none')

    await userEvent.keyboard('{Meta>}{Shift>}z{/Shift}{/Meta}')

    await expect.poll(rows).toHaveLength(2)
    expect(neighbor).toHaveFocus()
    await expect.poll(() => lineTop(neighbor)).toBe(0)

    input.focus()
    const offset = vimEnabled ? text.length - 1 : text.length
    input.setSelectionRange(offset, offset)

    await expectLastLine()
    for (const width of [780, 1157]) {
      await page.viewport(width, 538)
      await expectLastLine()
    }

    if (vimEnabled) {
      await userEvent.keyboard('0')
      await expect.poll(() => lineTop(input)).toBe(0)
      await userEvent.keyboard('$')
      await expectLastLine()
    }

    input.setSelectionRange(0, 150, 'backward')
    await expect.poll(() => lineTop(input)).toBe(0)

    input.setSelectionRange(0, 150, 'forward')
    await expectLastLine()
  },
)

// @requirement PRODUCT.md §2.1
it('highlights the empty final insertion line in plain and decorated editors', async () => {
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'plain', text: 'First\nSecond\n', children: [] },
        { id: 'rich', text: 'https://ab First\nSecond\n', children: [] },
      ],
    },
  })
  const plain = await editorAt(container, 1)
  await expect.element(plain).toHaveFocus()
  await userEvent.keyboard('i')

  for (const input of [plain, await editorAt(container, 2)]) {
    await userEvent.click(input)
    expect(input).toHaveFocus()
    const end = input instanceof HTMLTextAreaElement ? input.value.length : input.textContent!.length
    setCaret(input, end)

    await expect.poll(() => lineTop(input)).toBe(40)
    expect(getSelectionRange(input)).toEqual({ start: end, end })
    const style = highlight(input)
    const row = input.closest('.node-row')!.getBoundingClientRect()
    const viewport = container.querySelector('.scroll-viewport')!
    const left = row.left + Number.parseFloat(style.left)
    const edge = viewport.getBoundingClientRect().left
    expect(Number.parseFloat(style.height)).toBe(20)
    expect(row.height).toBeGreaterThan(20)
    expect(Math.abs(left - edge)).toBeLessThan(1)
    expect(Math.abs(left + Number.parseFloat(style.width) - edge - viewport.clientWidth)).toBeLessThan(1)
  }
})

// Chromium gives no rectangle for a caret after the last child of a rich editor.
// @requirement PRODUCT.md §2.1
it.each([
  ['text', `https://example.com/first ${'river '.repeat(40)}end`],
  ['a link', `${'river '.repeat(40)}https://example.com/last`],
])('keeps the active line on the end of a wrapped note that ends with %s', async (_, text) => {
  await page.viewport(640, 466)
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'rich', text, children: [] }] },
  })
  const editor = await editorAt(container, 1)
  await expect.element(editor).toHaveFocus()
  expect(editor.isContentEditable).toBe(true)
  const lastLine = editor.getBoundingClientRect().height - 20
  expect(lastLine).toBeGreaterThanOrEqual(20)

  await userEvent.keyboard('A')

  expect(getSelectionRange(editor)).toEqual({ start: text.length, end: text.length })
  await expect.poll(() => lineTop(editor)).toBe(lastLine)

  await userEvent.keyboard('{Meta>}a{/Meta}')

  expect(getSelectionRange(editor)).toEqual({ start: 0, end: text.length })
  await expect.poll(() => lineTop(editor)).toBe(lastLine)
})

// @requirement PRODUCT.md §2.1
// @requirement PRODUCT.md §20.2.20
it.each([
  ['plain', 'river stone meadow garden '.repeat(16).trim()],
  ['linked', `https://example.com/first ${'river stone meadow garden '.repeat(16).trim()}`],
])('keeps the active line on the active end of a character Visual range in a %s note', async (_, text) => {
  await page.viewport(640, 466)
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'long', text, children: [] }] },
  })
  const editor = await editorAt(container, 1)
  await expect.element(editor).toHaveFocus()
  await document.fonts.ready
  const lastLine = editor.getBoundingClientRect().height - 20
  expect(lastLine).toBeGreaterThanOrEqual(80)

  await userEvent.keyboard('jjjv')
  await expect.poll(() => lineTop(editor)).toBe(60)

  // The range runs backward, and `o` exchanges its ends without changing the native selection.
  for (const [key, top] of [
    ['k', 40],
    ['k', 20],
    ['o', 60],
    ['o', 20],
    ['$', lastLine],
  ] as const) {
    await userEvent.keyboard(key)
    await expect.poll(() => lineTop(editor), { message: key }).toBe(top)
  }

  await userEvent.keyboard('{Escape}0v')
  await expect.poll(() => lineTop(editor)).toBe(0)
  await userEvent.keyboard('j')
  await expect.poll(() => lineTop(editor)).toBe(20)

  // The space at a soft wrap belongs to the line it ends.
  await userEvent.keyboard('h')
  await expect.poll(() => lineTop(editor)).toBe(0)
})

// Each key carries the editing command macOS binds to it, so the cases mean the same on every platform.
const CARET_KEYS = {
  'Ctrl+N': { modifiers: 2, key: 'n', code: 'KeyN', keyCode: 78, command: 'moveDown' },
  'Ctrl+P': { modifiers: 2, key: 'p', code: 'KeyP', keyCode: 80, command: 'moveUp' },
  'Cmd+Right': { modifiers: 4, key: 'ArrowRight', code: 'ArrowRight', keyCode: 39, command: 'moveToRightEndOfLine' },
} as const

/** A key press whose default action is the caret command of macOS, unless the page prevents the key. */
async function pressCaretKey(name: keyof typeof CARET_KEYS) {
  const { keyCode, command, ...key } = CARET_KEYS[name]
  const event = { ...key, windowsVirtualKeyCode: keyCode }
  await cdp().send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...event, commands: [command] })
  await cdp().send('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
}

// One position at a soft wrap belongs to two lines. The expected lines are the ones that paint the caret in Electron.
// @requirement PRODUCT.md §2.1
it.each([
  ['a plain note', 'river stone meadow garden '.repeat(16).trim(), 20],
  ['a note with a link', `https://example.com/first ${'river stone meadow garden '.repeat(16).trim()}`, 40],
  [
    'a note that wraps before a link',
    `${'river stone meadow garden '.repeat(3)}https://example.com/a-link-too-long-for-that-line ${'river stone meadow garden '.repeat(10).trim()}`,
    40,
  ],
])('keeps the active line on the painted caret at the wraps of %s', async (_, text, lineAfterTypedSpace) => {
  await page.viewport(640, 466)
  const { container } = await renderApp({
    vimEnabled: false,
    document: { roots: [{ id: 'long', text, children: [] }] },
  })
  const editor = await editorAt(container, 1)
  await expect.element(editor).toHaveFocus()
  await document.fonts.ready
  const bounds = editor.getBoundingClientRect()
  expect(bounds.height).toBeGreaterThanOrEqual(100)
  const click = (x: number, line: number) =>
    userEvent.pointer({ coords: { x: bounds.left + x, y: bounds.top + (line + 0.5) * 20 }, keys: '[MouseLeft]' })
  const expectLine = async (label: string, top: number) =>
    expect.poll(() => lineTop(editor), { message: label }).toBe(top)
  const caret = () => getSelectionRange(editor).start

  await click(1, 0)
  for (const [keys, top] of [
    ['Ctrl+N', 20],
    ['Ctrl+N', 40],
    ['Ctrl+P', 20],
    ['{ArrowLeft}', 0],
    ['{ArrowRight}', 20],
    ['Cmd+Right', 20],
    ['{Shift}', 20],
    ['{ArrowRight}', 40],
    ['{ArrowLeft}', 40],
  ] as const) {
    if (keys in CARET_KEYS) await pressCaretKey(keys as keyof typeof CARET_KEYS)
    else await userEvent.keyboard(keys)
    await expectLine(keys, top)
  }

  const wrap = caret()
  await click(bounds.width - 1, 1)
  expect(caret()).toBe(wrap)
  await expectLine('a click past the end of the line', 20)

  await click(1, 2)
  expect(caret()).toBe(wrap)
  await expectLine('a click at the start of the next line', 40)

  await userEvent.keyboard(' ')
  expect(caret()).toBe(wrap + 1)
  await expectLine('a typed space', lineAfterTypedSpace)
})

// Chromium paints a caret that the application writes at a wrap on the lower line, whatever chose the line before.
// @requirement PRODUCT.md §2.1
it.each([
  ['plain', 'river stone meadow garden '.repeat(16).trim()],
  ['linked', `https://example.com/first ${'river stone meadow garden '.repeat(16).trim()}`],
])('moves the active line to a caret that the application writes at a wrap of a %s note', async (_, text) => {
  await page.viewport(640, 466)
  const { container } = await renderApp({
    vimEnabled: false,
    document: {
      roots: [
        { id: 'long', text, children: [] },
        { id: 'other', text: 'Another note', children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'other' },
  })
  const editor = await editorAt(container, 1)
  const other = await editorAt(container, 2)
  await expect.element(other).toHaveFocus()
  await document.fonts.ready
  const bounds = editor.getBoundingClientRect()
  const press = (x: number, line: number, keys = '[MouseLeft]') =>
    userEvent.pointer({ coords: { x: bounds.left + x, y: bounds.top + (line + 0.5) * 20 }, keys })
  const expectLine = async (label: string, top: number) =>
    expect.poll(() => lineTop(editor), { message: label }).toBe(top)
  const caret = () => getSelectionRange(editor).start

  // The focus pass writes a caret before this press places its own.
  await press(bounds.width - 1, 1)
  await expect.element(editor).toHaveFocus()
  const wrap = caret()
  await expectLine('a first click past the end of a line', 20)

  await userEvent.keyboard('{Meta>}f{/Meta}')
  await expect.poll(() => document.activeElement).not.toBe(editor)
  await userEvent.keyboard('{Escape}')
  await expect.element(editor).toHaveFocus()
  expect(caret()).toBe(wrap)
  await expectLine('a return from Search', 40)

  // A dialog can return the focus without writing a caret. Only a text area then paints it on the lower line.
  await press(bounds.width - 1, 1)
  await expectLine('a click past the end of the line', 20)
  editor.blur()
  editor.focus()
  expect(caret()).toBe(wrap)
  await expectLine('a return of the focus', editor instanceof HTMLTextAreaElement ? 40 : 20)

  await press(1, 2)
  await userEvent.keyboard('foo ')
  expect(caret()).toBe(wrap + 4)
  await userEvent.keyboard('{Meta>}z{/Meta}')
  await expect.poll(caret).toBe(wrap)
  await expectLine('an undo', 40)

  await press(300, 1)
  await expectLine('a click inside a line', 20)
  await press(1, 2, '[MouseRight]')
  await expect.poll(caret).toBe(wrap)
  await expectLine('a context menu press', 40)
})

// @requirement PRODUCT.md §2.1
it('moves the active line to the newly wrapped rich-text caret before another keystroke', async () => {
  await page.viewport(1000, 746)
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'origin', text: 'Previous row', children: [] },
        { id: 'rich', text: 'Wordtag https://ab ', children: [] },
      ],
    },
  })
  const origin = await editorAt(container, 1)
  await expect.element(origin).toHaveFocus()
  await userEvent.keyboard('i')
  await document.fonts.ready
  const editor = await editorAt(container, 2)
  expect(editor.isContentEditable).toBe(true)
  editor.focus()
  setCaret(editor, 0)
  const prefix = 'abcdefghij'.repeat(14)

  await userEvent.keyboard(prefix)

  expect(editor.textContent?.trim()).toBe(prefix + 'Wordtag https://ab')
  expect(editor).toHaveFocus()
  await expect.poll(() => lineTop(editor)).toBe(20)

  // A modifier and a layout refresh must leave the band on the same line.
  await userEvent.keyboard('{Shift}')
  editor.dispatchEvent(new Event('scroll', { bubbles: true }))
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

  expect(lineTop(editor)).toBe(20)

  await userEvent.keyboard('a')

  expect(editor.textContent?.trim()).toBe(prefix + 'aWordtag https://ab')
  await expect.poll(() => lineTop(editor)).toBe(20)
})

// @requirement PRODUCT.md §20.8
it.each([false, true])(
  'keeps the cursor on a clicked empty final line of a clipped Tree node (Vim %s)',
  async (vimEnabled) => {
    await page.viewport(640, 466)
    const text = 'Synthetic text line.\n'.repeat(60)
    const { container } = await renderApp({
      vimEnabled,
      document: {
        roots: [
          { id: 'first', text: 'First node', children: [] },
          { id: 'long', text, children: [] },
          { id: 'last', text: 'Last node', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'first' },
    })
    await expect.element(await editorAt(container, 1)).toHaveFocus()
    if (vimEnabled) await userEvent.keyboard('i')
    const input = await editorAt(container, 2)
    if (!(input instanceof HTMLTextAreaElement)) throw new Error('Expected a plain editor')
    expect(input).not.toHaveFocus()
    const viewport = input.closest('.scroll-viewport')!
    const style = getComputedStyle(input)
    const bottom = () => input.getBoundingClientRect().bottom - Number.parseFloat(style.paddingBottom)
    const gap = () => viewport.getBoundingClientRect().bottom - bottom()
    viewport.scrollTop += 5 - gap()
    const before = viewport.scrollTop
    expect(input.getBoundingClientRect().top).toBeLessThan(viewport.getBoundingClientRect().top)
    expect(gap()).toBeCloseTo(5, 0)
    const coords = {
      x: input.getBoundingClientRect().left + Number.parseFloat(style.paddingLeft) + 4,
      y: bottom() - Number.parseFloat(style.lineHeight) / 2,
    }

    await userEvent.pointer({ coords, keys: '[MouseLeft]' })
    await expect.element(input).toHaveFocus()
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

    expect([input.selectionStart, input.selectionEnd]).toEqual([text.length, text.length])
    expect(viewport.scrollTop).toBeLessThan(before)
    expect(gap()).toBeGreaterThanOrEqual(0)
  },
)
