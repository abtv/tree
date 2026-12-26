import { expect, it, vi } from 'vitest'
import { cdp, page, userEvent } from 'vitest/browser'
import { renderApp } from './test/browser-harness'
import { syntheticImage } from './test/synthetic-image'
import { characterEdges, elementEdges, type ViewportEdges } from './test/viewport-edges'
import type { Document } from '../domain/document'

// One single-line row is 25 px; a pixel is left for rounding.
const CONTEXT = 24

// About forty wrapped lines: taller than the content area of the 680 x 420 window.
const TALL = 'Synthetic words fill a note taller than the window. '.repeat(45).trim()

// Each key carries the editing command macOS binds to it, so the cases mean the same on every platform.
const SHIFT_META = 12
const CARET_KEYS = {
  'Cmd+Right': { modifiers: 4, key: 'ArrowRight', code: 'ArrowRight', keyCode: 39, command: 'moveToRightEndOfLine' },
  'Shift+Cmd+Right': {
    modifiers: SHIFT_META,
    key: 'ArrowRight',
    code: 'ArrowRight',
    keyCode: 39,
    command: 'moveToRightEndOfLineAndModifySelection',
  },
  'Shift+Cmd+Left': {
    modifiers: SHIFT_META,
    key: 'ArrowLeft',
    code: 'ArrowLeft',
    keyCode: 37,
    command: 'moveToLeftEndOfLineAndModifySelection',
  },
  'Ctrl+N': { modifiers: 2, key: 'n', code: 'KeyN', keyCode: 78, command: 'moveDown' },
} as const

/** A key press whose default action is the caret command of macOS, unless the page prevents the key. */
async function pressCaretKey(name: keyof typeof CARET_KEYS) {
  const { keyCode, command, ...key } = CARET_KEYS[name]
  const event = { ...key, windowsVirtualKeyCode: keyCode }
  await cdp().send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...event, commands: [command] })
  await cdp().send('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
}

const painted = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

function plain(id: string, text = `Row ${id}`) {
  return { id, text, children: [] }
}

function rows(prefix: string, count: number) {
  return Array.from({ length: count }, (_, index) => plain(prefix + index))
}

function field(id: string) {
  return document.querySelector<HTMLTextAreaElement>(`.node-row[data-node-id="${id}"] .node-input`)!
}

function focusedId() {
  return document.activeElement?.closest<HTMLElement>('.node-row')?.dataset['nodeId']
}

async function mount(roots: Document['roots'], selectedNodeId: string, vimEnabled: boolean) {
  await page.viewport(680, 420)
  const { container } = await renderApp({
    vimEnabled,
    document: { roots },
    location: { currentParentId: null, selectedNodeId },
  })
  await expect.poll(focusedId).toBe(selectedNodeId)
  await painted()
  return container.querySelector<HTMLElement>('.scroll-viewport')!
}

function expectInView(viewport: HTMLElement, caret: ViewportEdges, step: string) {
  const scroll = viewport.scrollTop
  const max = viewport.scrollHeight - viewport.clientHeight
  const state = JSON.stringify({ step, caret, scroll, max })

  expect(caret.top >= CONTEXT || scroll === 0, state).toBe(true)
  expect(caret.bottom >= CONTEXT || scroll >= max - 1, state).toBe(true)
}

// @requirement PRODUCT.md §20.8
it.each(['top', 'bottom'] as const)('shows the typed line clear of the %s fade in the first frame', async (edge) => {
  const viewport = await mount(rows('n', 500), 'n200', false)
  const input = field('n200')
  input.setSelectionRange(1, 1)
  const gap = () => elementEdges(input)[edge]
  viewport.scrollTop += (edge === 'top' ? 1 : -1) * (gap() - 10)
  await painted()
  expect(Math.abs(gap() - 10)).toBeLessThanOrEqual(1)
  const firstFrame = new Promise<number>((resolve) => {
    input.addEventListener('input', () => requestAnimationFrame(() => resolve(gap())), { once: true })
  })

  await userEvent.keyboard('x')

  expect(input).toHaveFocus()
  expect(input.value).toBe('Rxow n200')
  expect([input.selectionStart, input.selectionEnd]).toEqual([2, 2])
  expect(Math.abs((await firstFrame) - 25)).toBeLessThanOrEqual(1)

  await painted()

  expect(Math.abs(gap() - 25)).toBeLessThanOrEqual(1)
})

// @requirement PRODUCT.md §20.8
it('moves the typed line in the frame that corrects a stopped page scroll', async () => {
  const viewport = await mount(rows('n', 500), 'n200', false)
  const input = field('n200')
  viewport.scrollTop += elementEdges(input).top - 10
  await painted()
  const before = viewport.scrollTop
  expect(Math.abs(elementEdges(input).top - 10)).toBeLessThanOrEqual(1)

  // Report a recent page key without starting another animation. The viewport has
  // already stopped, so its next movement is the deferred correction for this edit.
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }))
  const correction = new Promise<number>((resolve) => {
    let frames = 0
    const sample = () => {
      if (viewport.scrollTop === before && ++frames < 10) requestAnimationFrame(sample)
      else resolve(elementEdges(input).top)
    }
    input.addEventListener('input', () => requestAnimationFrame(sample), { once: true })
  })

  await userEvent.keyboard('x')

  expect(Math.abs((await correction) - 25)).toBeLessThanOrEqual(1)
  expect(input).toHaveFocus()
})

// @requirement PRODUCT.md §20.8
it('keeps the selection when the first frame reveals the end of a line in a windowed list', async () => {
  const viewport = await mount(rows('n', 500), 'n200', false)
  const input = field('n200')
  input.setSelectionRange(2, 2)
  viewport.scrollTop -= elementEdges(input).bottom - 10
  await painted()
  expect(Math.abs(elementEdges(input).bottom - 10)).toBeLessThanOrEqual(1)
  const firstFrame = new Promise<number>((resolve) => {
    globalThis.addEventListener('keydown', () => requestAnimationFrame(() => resolve(elementEdges(input).bottom)), {
      once: true,
    })
  })

  await pressCaretKey('Shift+Cmd+Right')

  expect(input).toHaveFocus()
  expect([input.selectionStart, input.selectionEnd, input.selectionDirection]).toEqual([
    2,
    input.value.length,
    'forward',
  ])
  expect(Math.abs((await firstFrame) - 25)).toBeLessThanOrEqual(1)

  await userEvent.keyboard('x')
  await painted()

  expect(input.value).toBe('Rox')
  expect(Math.abs(elementEdges(input).bottom - 25)).toBeLessThanOrEqual(1)
})

// @requirement PRODUCT.md §20.8
it.each([-1, 1])('keeps a returning caret visible when typing beats the scroll event (%i)', async (direction) => {
  const viewport = await mount(rows('n', 500), 'n200', false)
  const input = field('n200')
  input.setSelectionRange(1, 1)
  const top = () => elementEdges(input).top
  const position = viewport.scrollTop + top() - 100
  viewport.scrollTop = position + direction * 1600
  await painted()
  expect(input).toHaveFocus()
  expect(input.closest('.node-row-pinned')).not.toBeNull()

  // The first native scroll can have moved the viewport without delivering its event
  // before the next character. Force that ordering in the same browser task.
  input.addEventListener(
    'beforeinput',
    () => {
      viewport.scrollTop = position
    },
    { once: true },
  )

  await userEvent.keyboard('x')
  await painted()

  expect(input).toHaveFocus()
  expect(input.value).toBe('Rxow n200')
  expect([input.selectionStart, input.selectionEnd]).toEqual([2, 2])
  expect(Math.abs(top() - 100)).toBeLessThanOrEqual(1)

  await userEvent.keyboard('y')
  await painted()

  expect(input.value).toBe('Rxyow n200')
  expect([input.selectionStart, input.selectionEnd]).toEqual([3, 3])
  expect(Math.abs(top() - 100)).toBeLessThanOrEqual(1)
})

// @requirement PRODUCT.md §20.8
it.each([
  { name: 'in Vim Insert after A', vimEnabled: true, away: false },
  { name: 'in Vim Insert after the content was scrolled away', vimEnabled: true, away: true },
  { name: 'in standard editing after the content was scrolled away', vimEnabled: false, away: true },
])('keeps the line being typed clear of the bottom fade $name', async ({ vimEnabled, away }) => {
  const viewport = await mount([plain('a0'), plain('tall', TALL), ...rows('b', 40)], 'tall', vimEnabled)
  const input = field('tall')
  if (vimEnabled) await userEvent.keyboard('A')
  else input.setSelectionRange(TALL.length, TALL.length)
  await painted()
  if (away) {
    // Deliberate scrolling ends any reveal, so the browser alone brings the caret back.
    await userEvent.wheel(viewport, { delta: { y: -8000 } })
    await expect.poll(() => viewport.scrollTop).toBe(0)
    await painted()
  }
  const height = input.getBoundingClientRect().height

  // Four new lines: the first wrap already puts the typed line where the browser alone would leave it.
  for (let step = 0; step < 12; step += 1) {
    await userEvent.keyboard(' more synthetic words wrap this line')
    await painted()

    expect(document.activeElement).toBe(input)
    expectInView(viewport, characterEdges(input, input.value.length - 1), `typed ${step}`)
  }

  expect(input.value.length).toBe(TALL.length + 12 * 36)
  expect(input.getBoundingClientRect().height - height).toBeGreaterThanOrEqual(80)
})

// @requirement PRODUCT.md §20.8
it('keeps the line typed at the end of a tall node with a link clear of the bottom fade', async () => {
  const url = 'https://example.com'
  const linked = plain('tall', `${url} ${TALL}`)
  const viewport = await mount([plain('a0'), linked, ...rows('b', 40)], 'tall', true)
  await userEvent.keyboard('A')
  await painted()
  const input = document.activeElement as HTMLElement
  // A node with a link is edited in a rich editor, not in a text area.
  expect(input.isContentEditable).toBe(true)
  await userEvent.wheel(viewport, { delta: { y: -8000 } })
  await expect.poll(() => viewport.scrollTop).toBe(0)
  await painted()
  const lastCharacter = (): ViewportEdges => {
    const walker = document.createTreeWalker(input, NodeFilter.SHOW_TEXT)
    let last = walker.nextNode()!
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode())
      if (node.textContent!.length > 0) last = node
    const range = document.createRange()
    range.setStart(last, last.textContent!.length - 1)
    range.setEnd(last, last.textContent!.length)
    const rect = range.getBoundingClientRect()
    const bounds = viewport.getBoundingClientRect()
    return { top: Math.round(rect.top - bounds.top), bottom: Math.round(bounds.bottom - rect.bottom) }
  }
  const height = input.getBoundingClientRect().height

  for (let step = 0; step < 12; step += 1) {
    await userEvent.keyboard(' more synthetic words wrap this line')
    await painted()

    expect(document.activeElement).toBe(input)
    expectInView(viewport, lastCharacter(), `typed ${step}`)
  }

  expect(input.textContent).toHaveLength(url.length + 1 + TALL.length + 12 * 36)
  expect(input.getBoundingClientRect().height - height).toBeGreaterThanOrEqual(80)
})

// @requirement PRODUCT.md §20.8
it('keeps a line typed in the middle of a tall node clear of the bottom fade when it wraps', async () => {
  const viewport = await mount([plain('a0'), plain('tall', TALL), ...rows('b', 40)], 'tall', false)
  const input = field('tall')
  const middle = TALL.indexOf('Synthetic', TALL.length / 2)
  input.setSelectionRange(middle, middle)
  // The caret line starts just clear of the context of the bottom edge.
  viewport.scrollTop -= characterEdges(input, middle).bottom - 30
  await painted()
  expect(Math.abs(characterEdges(input, middle).bottom - 30)).toBeLessThanOrEqual(1)
  const scrolled = viewport.scrollTop

  for (let step = 0; step < 12; step += 1) {
    await userEvent.keyboard(' more synthetic words wrap this line')
    await painted()

    expect(document.activeElement).toBe(input)
    expectInView(viewport, characterEdges(input, input.selectionStart - 1), `typed ${step}`)
  }

  // The caret wrapped to new lines several times, and the content followed it line by line.
  expect(input.selectionStart).toBe(middle + 12 * 36)
  expect(viewport.scrollTop - scrolled).toBeGreaterThanOrEqual(40)
})

// @requirement PRODUCT.md §20.8
it('leaves the content alone when Cmd+Right moves the caret to the end of a wrapped line that is clear', async () => {
  const viewport = await mount([plain('a0'), plain('tall', TALL), ...rows('b', 40)], 'tall', false)
  const input = field('tall')
  const middle = TALL.indexOf('Synthetic', TALL.length / 2)
  input.setSelectionRange(middle, middle)
  // The caret line rests just clear of the context of the bottom edge, so the next line reaches into it.
  viewport.scrollTop -= characterEdges(input, middle).bottom - 30
  await painted()
  expect(Math.abs(characterEdges(input, middle).bottom - 30)).toBeLessThanOrEqual(1)
  const scrolled = viewport.scrollTop

  await pressCaretKey('Cmd+Right')
  await painted()

  expect(input.selectionStart).toBeGreaterThan(middle)
  expect(viewport.scrollTop).toBe(scrolled)
  // The caret shares its offset with the start of the next line, and is drawn at the end of the line it left.
  expect(characterEdges(input, input.selectionStart).bottom).toBeLessThan(CONTEXT)
})

// @requirement PRODUCT.md §20.8
it('leaves the content alone when Shift+Cmd+Left grows a selection that ends a wrapped line', async () => {
  const viewport = await mount([plain('a0'), plain('tall', TALL), ...rows('b', 40)], 'tall', false)
  const input = field('tall')
  const middle = TALL.indexOf('words', TALL.length / 2)
  input.setSelectionRange(middle, middle)
  // The caret line rests just clear of the context of the bottom edge.
  viewport.scrollTop -= characterEdges(input, middle).bottom - 30
  await painted()
  await pressCaretKey('Shift+Cmd+Right')
  await painted()
  const end = input.selectionEnd
  const scrolled = viewport.scrollTop

  await pressCaretKey('Shift+Cmd+Left')
  await painted()

  // The selection grew at its start. Its focus stayed at the end of the line, where the next line starts.
  expect(input.selectionStart).toBeLessThan(middle)
  expect(input.selectionEnd).toBe(end)
  expect(characterEdges(input, end).bottom).toBeLessThan(CONTEXT)
  expect(viewport.scrollTop).toBe(scrolled)
})

// @requirement PRODUCT.md §20.8
it('gives the caret its context when Right Arrow collapses a selection onto its end', async () => {
  const viewport = await mount([plain('a0'), plain('tall', TALL), ...rows('b', 40)], 'tall', false)
  const input = field('tall')
  // The whole text is selected. Its last line is in view, 10 px from the bottom edge, inside the context.
  input.setSelectionRange(0, TALL.length)
  viewport.scrollTop -= characterEdges(input, TALL.length - 1).bottom - 10
  await painted()
  expect(Math.abs(characterEdges(input, TALL.length - 1).bottom - 10)).toBeLessThanOrEqual(1)

  await userEvent.keyboard('{ArrowRight}')
  await painted()

  // The focus of the selection stayed at the end of the text, and became a caret there.
  expect([input.selectionStart, input.selectionEnd]).toEqual([TALL.length, TALL.length])
  expect(Math.abs(characterEdges(input, TALL.length - 1).bottom - 25)).toBeLessThanOrEqual(1)
  expect(viewport.scrollTop).toBeGreaterThan(0)
})

// @requirement PRODUCT.md §20.8
it.each(['bottom', 'top'] as const)(
  'rests the line that Cmd+Right ended on the context of the %s edge, not the line after it',
  async (edge) => {
    const viewport = await mount([plain('a0'), plain('tall', TALL), ...rows('b', 40)], 'tall', false)
    const input = field('tall')
    const middle = TALL.indexOf('Synthetic', TALL.length / 2)
    input.setSelectionRange(middle, middle)
    // The caret line starts 10 px from the edge, inside its context.
    if (edge === 'bottom') viewport.scrollTop -= characterEdges(input, middle).bottom - 10
    else viewport.scrollTop += characterEdges(input, middle).top - 10
    await painted()
    expect(Math.abs(characterEdges(input, middle)[edge] - 10)).toBeLessThanOrEqual(1)

    await pressCaretKey('Cmd+Right')
    await painted()

    // The character before the caret is on the line where the caret is drawn.
    expect(input.selectionStart).toBeGreaterThan(middle)
    const line = characterEdges(input, input.selectionStart - 1)
    expect(line).toEqual(characterEdges(input, middle))
    expect(Math.abs(line[edge] - 25)).toBeLessThanOrEqual(1)
  },
)

// @requirement PRODUCT.md §20.8
it('keeps the caret line clear of the bottom fade in Insert mode after j left its reveal behind', async () => {
  const viewport = await mount([plain('a0'), plain('tall', TALL), ...rows('b', 40)], 'tall', true)
  const input = field('tall')
  // Walk down until the reveal of j has scrolled three times: the caret line rests on the context.
  for (let scrolls = 0, steps = 0; scrolls < 3; steps += 1) {
    expect(steps).toBeLessThan(40)
    const before = viewport.scrollTop
    await userEvent.keyboard('j')
    await painted()
    if (viewport.scrollTop !== before) scrolls += 1
  }
  expect(document.activeElement).toBe(input)
  await userEvent.keyboard('i')
  await painted()
  const height = input.getBoundingClientRect().height
  const scrolled = viewport.scrollTop

  // The caret moves to lower lines while the node keeps its height, so nothing but the key reports it.
  for (let step = 0; step < 6; step += 1) {
    const before = input.selectionStart
    await pressCaretKey('Ctrl+N')
    await painted()

    expect(document.activeElement).toBe(input)
    expect(input.selectionStart, `step ${step}`).toBeGreaterThan(before)
    expectInView(viewport, characterEdges(input, input.selectionStart), `Control+N ${step}`)
  }

  expect(input.getBoundingClientRect().height).toBe(height)
  expect(viewport.scrollTop - scrolled).toBeGreaterThanOrEqual(100)

  for (let step = 0; step < 6; step += 1) {
    await userEvent.keyboard(' more synthetic words wrap this line')
    await painted()

    expect(document.activeElement).toBe(input)
    expectInView(viewport, characterEdges(input, input.selectionStart - 1), `typed ${step}`)
  }
})

// @requirement PRODUCT.md §20.8
it('keeps the caret line clear of the bottom fade while Control+N walks down a node entered by an arrow', async () => {
  const viewport = await mount([plain('a0'), plain('tall', TALL), ...rows('b', 40)], 'a0', false)
  await userEvent.keyboard('{ArrowDown}')
  await painted()
  const input = field('tall')
  expect(document.activeElement).toBe(input)

  for (let step = 0; step < 24; step += 1) {
    const before = input.selectionStart
    await pressCaretKey('Ctrl+N')
    await painted()

    expect(document.activeElement).toBe(input)
    expect(input.selectionStart, `step ${step}`).toBeGreaterThan(before)
    expectInView(viewport, characterEdges(input, input.selectionStart), `Control+N ${step}`)
  }

  expect(viewport.scrollTop).toBeGreaterThan(100)
})

// @requirement PRODUCT.md §20.8
it.each([
  { name: 'below the window', vimEnabled: false, cursor: TALL.length, wheel: -8000 },
  { name: 'below the window in Vim Insert', vimEnabled: true, cursor: TALL.length, wheel: -8000 },
  { name: 'above the window', vimEnabled: false, cursor: 1, wheel: 8000 },
])('shows a caret $name with its context when an arrow moves it', async ({ vimEnabled, cursor, wheel }) => {
  const viewport = await mount([plain('a0'), plain('tall', TALL), ...rows('b', 40)], 'tall', vimEnabled)
  const input = field('tall')
  if (vimEnabled) await userEvent.keyboard('i')
  input.setSelectionRange(cursor, cursor)
  await userEvent.wheel(viewport, { delta: { y: wheel } })
  await painted()
  const scrolled = viewport.scrollTop
  // The caret line is outside the window now.
  const hidden = characterEdges(input, cursor - 1)
  expect(Math.min(hidden.top, hidden.bottom)).toBeLessThan(0)

  await userEvent.keyboard('{ArrowLeft}')
  await painted()

  expect(document.activeElement).toBe(input)
  expect(input.selectionStart).toBe(cursor - 1)
  expect(viewport.scrollTop).not.toBe(scrolled)
  expectInView(viewport, characterEdges(input, cursor - 1), 'ArrowLeft')
})

// @requirement PRODUCT.md §20.8
it.each([
  { edge: 'bottom', vimEnabled: true },
  { edge: 'bottom', vimEnabled: false },
  { edge: 'top', vimEnabled: true },
  { edge: 'top', vimEnabled: false },
])(
  'leaves the content alone for a press on a fully visible row next to the $edge edge (Vim $vimEnabled)',
  async ({ edge, vimEnabled }) => {
    const viewport = await mount(rows('n', 60), 'n0', vimEnabled)
    viewport.scrollTop = 500
    await painted()
    const area = viewport.getBoundingClientRect()
    // The row nearest the edge that is still fully visible lies inside the context.
    const visible = [...document.querySelectorAll<HTMLElement>('.node-row')].filter((row) => {
      const rect = row.getBoundingClientRect()
      return rect.top >= area.top && rect.bottom <= area.bottom
    })
    const row = edge === 'bottom' ? visible.at(-1)! : visible[0]!
    const edges = elementEdges(row)
    expect(edge === 'bottom' ? edges.bottom : edges.top).toBeLessThan(CONTEXT)
    const before = viewport.scrollTop
    const text = row.querySelector<HTMLElement>('.node-input')!.getBoundingClientRect()

    await userEvent.pointer({ coords: { x: text.left + 20, y: text.top + text.height / 2 }, keys: '[MouseLeft]' })
    await painted()
    await painted()

    expect(focusedId()).toBe(row.dataset['nodeId'])
    expect(viewport.scrollTop).toBe(before)
  },
)

// @requirement PRODUCT.md §20.8
it.each([{ vimEnabled: true }, { vimEnabled: false }])(
  'leaves the content alone for a press on the image of a fully visible node next to the top edge (Vim $vimEnabled)',
  async ({ vimEnabled }) => {
    const pictured = { ...plain('pictured', 'Caption'), attachment: { id: 'image', mimeType: 'image/png' as const } }
    const image = await syntheticImage()
    vi.stubGlobal('treeApi', { ...window.treeApi, readAttachment: async () => image })
    const viewport = await mount([...rows('a', 10), pictured, ...rows('b', 40)], 'a0', vimEnabled)
    const row = field('pictured').closest<HTMLElement>('.node-row')!
    // The caption sits inside the context of the top edge, and the whole node is visible.
    viewport.scrollTop += elementEdges(row).top - 6
    await expect.poll(() => row.querySelector<HTMLImageElement>('.attachment-button img')?.naturalWidth).toBe(200)
    viewport.scrollTop += elementEdges(row).top - 6
    await painted()
    const edges = elementEdges(row)
    expect(edges.top).toBeGreaterThanOrEqual(0)
    expect(edges.top).toBeLessThan(CONTEXT)
    expect(edges.bottom).toBeGreaterThanOrEqual(0)
    const before = viewport.scrollTop
    const button = row.querySelector<HTMLElement>('.attachment-button')!.getBoundingClientRect()

    await userEvent.pointer({ coords: { x: button.left + 20, y: button.top + 20 }, keys: '[MouseLeft]' })
    await painted()
    await painted()

    expect(document.querySelector('.image-preview')).not.toBeNull()
    expect(viewport.scrollTop).toBe(before)

    // Closing the preview returns the focus to the node.
    await userEvent.keyboard('{Escape}')
    await expect.poll(() => document.querySelector('.image-preview')).toBeNull()
    await painted()
    await painted()

    expect(focusedId()).toBe('pictured')
    expect(viewport.scrollTop).toBe(before)
  },
)
