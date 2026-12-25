import { expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { center, characterPoint, hold, path } from './test/drag-pointer'
import { getCaret, getSelectionRange, nodeText, setCaret } from './editor-dom'
import { editorAt, renderApp } from './test/browser-harness'

// The hold and intermediate positions use real Chromium hit testing and pointer capture.
// Electron keeps insertion gaps, native dismissal, row highlights and persistence after a move.
function row(id: string) {
  return document.querySelector<HTMLElement>(`.node-row[data-node-id="${id}"]`)!
}

function editor(id: string) {
  return row(id).querySelector<HTMLTextAreaElement>('.node-input')!
}

const hierarchy = () => ({
  roots: [
    {
      id: 'a',
      text: 'Alpha',
      children: [
        { id: 'a1', text: 'Alpha child one', children: [] },
        { id: 'a2', text: 'Alpha child two', children: [] },
      ],
    },
    { id: 'b', text: 'Bravo', children: [] },
    { id: 'c', text: 'Charlie', children: [] },
  ],
})

async function mountRows(vimEnabled: boolean) {
  const { container } = await renderApp({
    vimEnabled,
    document: hierarchy(),
    location: { currentParentId: null, selectedNodeId: 'b' },
  })
  await editorAt(container, 2)
  await expect.poll(() => document.activeElement).toBe(editor('b'))
}

// @requirement PRODUCT.md §2.4
// @requirement PRODUCT.md §11
// @requirement PRODUCT.md §20.2.8
it.each([
  { vimEnabled: false, state: 'insert', keys: 'x', text: 'xBravo', mode: '' },
  { vimEnabled: true, state: 'normal', keys: '', text: 'Bravo', mode: 'NORMAL' },
  { vimEnabled: true, state: 'insert', keys: 'ix', text: 'xBravo', mode: 'INSERT' },
  { vimEnabled: true, state: 'visual node', keys: 'V', text: 'Bravo', mode: 'NORMAL' },
])('keeps the caret after dropping a row in $state (Vim $vimEnabled)', async ({ vimEnabled, keys, text, mode }) => {
  await mountRows(vimEnabled)
  if (keys) await userEvent.keyboard(keys)
  expect(editor('b').value).toBe(text)

  const from = await hold(editor('b'))
  const frozen = editor('b').selectionStart
  await userEvent.pointer(path(from, center(row('a'), 30), 5))

  expect(document.querySelectorAll('.node-row-drop-on')).toHaveLength(1)
  expect(row('a')).toHaveClass('node-row-drop-on')

  await userEvent.pointer('[/MouseLeft]')

  await expect.poll(() => row('b').dataset['depth']).toBe('1')
  expect(document.activeElement).toBe(editor('b'))
  expect(editor('b').value).toBe(text)
  expect(editor('b').selectionStart).toBe(frozen)
  if (vimEnabled) expect(document.querySelector('[aria-label="Vim mode"]')).toHaveTextContent(mode)
})

it.each([false, true])('opens the receiving fold and undoes and redoes the move (Vim %s)', async (vimEnabled) => {
  await mountRows(vimEnabled)
  if (!vimEnabled) await userEvent.click(document.querySelector('[aria-label="Expand node 1"]')!)

  const from = await hold(editor('b'), vimEnabled ? characterPoint(editor('b'))(1, 0.8) : 8)
  const frozen = vimEnabled ? 1 : editor('b').selectionStart
  await userEvent.pointer(path(from, center(row('a'), 30), 5))

  expect(row('a')).toHaveClass('node-row-drop-on')

  await userEvent.pointer('[/MouseLeft]')

  await expect.poll(() => row('b').dataset['depth']).toBe('1')
  const inputs = document.querySelectorAll<HTMLTextAreaElement>('.node-list .node-input')
  expect([...inputs].map((input) => input.value)).toEqual([
    'Alpha',
    'Alpha child one',
    'Alpha child two',
    'Bravo',
    'Charlie',
  ])
  expect(document.activeElement).toBe(editor('b'))
  expect(editor('b').selectionStart).toBe(frozen)
  expect(editor('b').selectionEnd).toBe(frozen + Number(vimEnabled))
  expect(row('a').querySelector('.node-disclosure-triangle')).toHaveAttribute('aria-expanded', 'true')
  if (vimEnabled) expect(document.querySelector('[aria-label="Vim mode"]')).toHaveTextContent('NORMAL')

  await userEvent.keyboard('{Meta>}z{/Meta}')

  await expect.poll(() => row('b').dataset['depth']).toBe('0')

  await userEvent.keyboard('{Meta>}{Shift>}z{/Shift}{/Meta}')

  await expect.poll(() => row('b').dataset['depth']).toBe('1')
})

it.each([false, true])('places the caret on a quick click without reordering (Vim %s)', async (vimEnabled) => {
  const roots = ['A', 'B', 'C', 'D'].map((text) => ({ id: text, text, children: [] }))
  const { container } = await renderApp({
    vimEnabled,
    document: { roots },
    location: { currentParentId: null, selectedNodeId: 'D' },
  })
  const last = await editorAt(container, 4)
  // The desktop dual-mode fixture starts Vim in Insert.
  if (vimEnabled) await userEvent.keyboard('i')
  setCaret(last, 1)
  expect(document.activeElement).toBe(last)
  expect(editor('D').selectionStart).toBe(1)

  const target = editor('C')
  const coords = center(target, target.getBoundingClientRect().width - 6)
  await userEvent.pointer({ coords, keys: '[MouseLeft]' })

  expect(document.activeElement).toBe(target)
  expect(target.selectionStart).toBe(1)
  expect(document.querySelector('.node-row-dragging')).toBeNull()
  const inputs = document.querySelectorAll<HTMLTextAreaElement>('.node-list .node-input')
  expect([...inputs].map((input) => input.value)).toEqual(['A', 'B', 'C', 'D'])
})

// @requirement PRODUCT.md §13.1
it.each([false, true])('selects linked characters with the mouse (Vim %s)', async (vimEnabled) => {
  const url = 'https://example.com'
  const text = 'see ' + url
  const links = [{ start: 4, end: text.length, url }]
  const { container } = await renderApp({
    vimEnabled,
    document: { roots: [{ id: 'source', text, links, children: [] }] },
  })
  const source = await editorAt(container, 1)
  if (vimEnabled) await userEvent.keyboard('i')
  const link = source.querySelector('a')!
  expect(link).toHaveTextContent(url)
  await userEvent.click(source)
  const range = document.createRange()
  range.selectNodeContents(source)
  const rects = range.getClientRects()
  const first = rects[0]!
  const last = rects[rects.length - 1]!
  const from = { x: first.left + 1, y: first.top + first.height / 2 }
  const to = { x: last.right - 1, y: last.top + last.height / 2 }

  await userEvent.pointer([{ coords: from, keys: '[MouseLeft>]' }, ...path(from, to, 10), '[/MouseLeft]'])

  expect(document.getSelection()?.toString()).toContain('https://example.co')
  expect(link).not.toHaveClass('link-selected')
})

// @requirement PRODUCT.md §11
it.each([false, true])('types at the caret of a click held past the drag hold (Vim Insert %s)', async (vimEnabled) => {
  await mountRows(vimEnabled)
  if (vimEnabled) await userEvent.keyboard('i')
  const input = editor('b')

  await hold(input, 24)
  const caret = input.selectionStart
  await userEvent.pointer('[/MouseLeft]')

  await expect.poll(() => document.activeElement).toBe(input)
  expect(caret).toBeGreaterThan(0)
  expect([input.selectionStart, input.selectionEnd]).toEqual([caret, caret])

  await userEvent.keyboard('XY')

  await expect.poll(() => input.value).toBe('Bravo'.slice(0, caret) + 'XY' + 'Bravo'.slice(caret))
  expect(input.selectionStart).toBe(caret + 2)

  await userEvent.keyboard('{Backspace}{Backspace}')

  await expect.poll(() => input.value).toBe('Bravo')
  expect(input.selectionStart).toBe(caret)
})

// Chromium moves the caret for a press inside a selection only at the release, which the drag takes over.
it.each([
  { vimEnabled: false, kind: 'plain' },
  { vimEnabled: false, kind: 'rich' },
  { vimEnabled: true, kind: 'plain' },
  { vimEnabled: true, kind: 'rich' },
])(
  'types at the pointer after a click held past the drag hold inside a $kind selection (Vim Insert $vimEnabled)',
  async ({ vimEnabled, kind }) => {
    // An address as the last word makes the node a rich editor (PRODUCT §13).
    const text = kind === 'rich' ? 'Bravo https://ab' : 'Bravo site'
    const links = kind === 'rich' ? { links: [{ start: 6, end: 16, url: 'https://ab' }] } : {}
    const { container } = await renderApp({
      vimEnabled,
      document: { roots: [{ id: 'b', text, children: [], ...links }] },
      location: { currentParentId: null, selectedNodeId: 'b' },
    })
    const input = await editorAt(container, 1)
    expect(input instanceof HTMLTextAreaElement).toBe(kind === 'plain')
    await expect.poll(() => document.activeElement).toBe(input)
    if (vimEnabled) await userEvent.keyboard('i')
    await userEvent.pointer({ coords: center(input, 24), keys: '[MouseLeft]' })
    const caret = getCaret(input)
    expect(caret).toBeGreaterThan(0)
    await userEvent.keyboard('{Meta>}a{/Meta}')
    expect(getSelectionRange(input)).toEqual({ start: 0, end: text.length })

    await hold(input, 24)
    await userEvent.pointer('[/MouseLeft]')
    await userEvent.keyboard('XY')

    await expect.poll(() => nodeText(input)).toBe(text.slice(0, caret) + 'XY' + text.slice(caret))
    expect(getCaret(input)).toBe(caret + 2)
  },
)

it('selects a source dragged from its unfocused gutter and starts its caret', async () => {
  const { container } = await renderApp({
    vimEnabled: false,
    document: hierarchy(),
    location: { currentParentId: null, selectedNodeId: 'c' },
  })
  await editorAt(container, 3)
  expect(document.activeElement).toBe(editor('c'))

  const from = await hold(row('b'), 1)
  await userEvent.pointer([...path(from, center(row('a'), 30), 5), '[/MouseLeft]'])

  expect(document.activeElement).toBe(editor('b'))
  expect(editor('b').selectionStart).toBe(0)
  expect(row('b').querySelectorAll('.node-focus-marker')).toHaveLength(1)
  expect(row('b')).toHaveAttribute('data-depth', '1')
})

async function mountSiblings(vimEnabled: boolean, texts = ['A', 'B', 'C', 'D']) {
  const roots = texts.map((text, index) => ({ id: String(index), text, children: [] }))
  const { container } = await renderApp({
    vimEnabled,
    document: { roots },
    location: { currentParentId: null, selectedNodeId: '3' },
  })
  await editorAt(container, 4)
  expect(document.activeElement).toBe(editor('3'))
}

const order = () =>
  [...document.querySelectorAll<HTMLTextAreaElement>('.node-list textarea')].map((input) => input.value)
const selection = (input: HTMLTextAreaElement) => [input.selectionStart, input.selectionEnd]
const mode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()

it.each([false, true])(
  'keeps the mode and restores the caret when a drag starts on an unfocused row (Vim %s)',
  async (vimEnabled) => {
    await mountSiblings(vimEnabled)
    expect(mode()).toBe(vimEnabled ? 'NORMAL' : undefined)
    const source = editor('2')
    await userEvent.click(editor('0'))
    expect(document.activeElement).toBe(editor('0'))

    await hold(source)

    const frozen = selection(source)
    expect(frozen[0]).toBe(frozen[1])
    expect(document.activeElement).not.toBe(source)

    await userEvent.keyboard('{Escape}')
    await userEvent.pointer('[/MouseLeft]')

    await expect.poll(() => document.activeElement).toBe(source)
    expect(mode()).toBe(vimEnabled ? 'NORMAL' : undefined)
    // Normal mode draws its block on the character of the restored caret.
    await expect.poll(() => selection(source)).toEqual([frozen[0], frozen[0]! + Number(vimEnabled)])
    expect(order()).toEqual(['A', 'B', 'C', 'D'])
  },
)

// @requirement PRODUCT.md §20.2.8
it.each(['another', 'the selected'])('reorders %s row from whole-node Visual mode', async (dragged) => {
  await mountSiblings(true)
  await userEvent.keyboard('V')
  expect(mode()).toBe('VISUAL NODE')
  const other = dragged === 'another'

  const from = await hold(editor(other ? '2' : '3'))
  const top = row('0').getBoundingClientRect()
  await userEvent.pointer([...path(from, { x: top.left + 10, y: top.top + 4 }, 5), '[/MouseLeft]'])

  await expect.poll(order).toEqual(other ? ['C', 'A', 'B', 'D'] : ['D', 'A', 'B', 'C'])
  await expect.poll(mode).toBe(other ? 'NORMAL' : 'VISUAL NODE')
  expect(document.querySelectorAll('.node-row-visual-selected')).toHaveLength(other ? 0 : 1)
  expect(document.activeElement).toBe(editor(other ? '2' : '3'))
  if (other) await expect.poll(() => selection(editor('2'))).toEqual([0, 1])

  // The command acts on the row that has the focus, not on a range left behind.
  await userEvent.keyboard(other ? 'dd' : 'd')

  await expect.poll(order).toEqual(other ? ['A', 'B', 'D'] : ['A', 'B', 'C'])
})

it.each([false, true])(
  'keeps the selection collapsed while dragging a node across the text (Vim %s)',
  async (vimEnabled) => {
    const labels = ['Alpha text one', 'Bravo text two', 'Charlie text three', 'Delta text four']
    await mountSiblings(vimEnabled, labels)
    if (vimEnabled) await userEvent.keyboard('i')
    const source = editor('3')
    const ranges: number[][] = []
    let frames = 0
    let frame = 0
    function sample() {
      if (document.body.classList.contains('node-drag-active')) {
        frames++
        for (const input of document.querySelectorAll<HTMLTextAreaElement>('textarea.node-input')) {
          if (input.selectionStart !== input.selectionEnd) ranges.push(selection(input))
        }
      }
      frame = requestAnimationFrame(sample)
    }
    sample()

    try {
      const start = await hold(source, 60)
      const frozen = selection(source)
      expect(frozen[0]).toBe(frozen[1])
      expect(document.activeElement).not.toBe(source)
      const right = { x: start.x + 120, y: start.y }
      const left = { x: start.x - 60, y: start.y - 20 }

      await userEvent.pointer(path(start, right, 20))

      expect(selection(source)).toEqual(frozen)

      await userEvent.pointer(path(right, left, 20))

      expect(selection(source)).toEqual(frozen)

      const target = row('0').getBoundingClientRect()
      await userEvent.pointer(path(left, { x: target.left + 10, y: target.top + 4 }, 5))
      await userEvent.pointer('[/MouseLeft]')

      await expect.poll(order).toEqual([labels[3], ...labels.slice(0, 3)])
      const moved = editor('3')
      expect(moved.selectionStart).toBe(moved.selectionEnd)
      expect(document.activeElement).toBe(moved)
      expect(frames).toBeGreaterThan(0)
      expect(ranges).toEqual([])
    } finally {
      cancelAnimationFrame(frame)
    }
  },
)

it('cancels an active drag with Escape without moving and keeps the caret and mode', async () => {
  await mountSiblings(true)
  await userEvent.keyboard('i')
  const source = editor('2')
  await userEvent.pointer({ coords: center(source, source.getBoundingClientRect().width - 6), keys: '[MouseLeft]' })
  expect(document.activeElement).toBe(source)
  expect(source.selectionStart).toBe(1)
  expect(mode()).toBe('INSERT')

  const from = await hold(source)
  const frozen = selection(source)
  expect(frozen[0]).toBe(frozen[1])
  expect(document.activeElement).not.toBe(source)
  const rowBox = row('1').getBoundingClientRect()
  const target = { x: rowBox.left + 8, y: rowBox.top + 4 }
  const gap = () => document.querySelectorAll('.node-row-drop-before, .node-row-drop-after')
  await userEvent.pointer(path(from, target, 5))

  expect(gap()).toHaveLength(1)

  await userEvent.keyboard('{Escape}')

  expect(document.querySelector('.node-row-dragging')).toBeNull()
  expect(gap()).toHaveLength(0)
  expect(document.body).not.toHaveClass('node-drag-active')
  expect(document.activeElement).not.toBe(source)

  // Moving while the button is still held must not start a text selection.
  await userEvent.pointer(path(target, { x: rowBox.left + 180, y: rowBox.top + 40 }, 10))

  expect(document.activeElement).not.toBe(source)
  expect(source.selectionStart).toBe(source.selectionEnd)

  await userEvent.pointer('[/MouseLeft]')

  await expect.poll(() => document.activeElement).toBe(source)
  expect(selection(source)).toEqual(frozen)
  expect(mode()).toBe('INSERT')
  expect(order()).toEqual(['A', 'B', 'C', 'D'])
})
