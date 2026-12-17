import { expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { getCaret, setCaret } from './editor-dom'
import { caretOffset, renderApp } from './test/browser-harness'

// Vim navigation and Visual cases that need real layout, focus, caret or selection but no Electron boundary. They
// moved here from e2e/electron/vim-navigation-and-visual.spec.ts, which keeps the window, pointer, shortcut, clipboard
// and screenshot representatives. Trusted keys reach real editors, so a Normal key that leaked into native editing
// would also change the asserted text or caret.
const vimMode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()

function editorLabelled(container: HTMLElement, label: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(`[aria-label="${label}"]`)
  if (element === null) throw new Error(`${label} is not rendered`)
  return element
}

function fixture(container: HTMLElement) {
  const row = (index: number) => editorLabelled(container, `Node ${index}`)
  const heading = () => editorLabelled(container, 'Current parent').querySelector<HTMLElement>('.node-input')!
  const focusedOn = (element: () => HTMLElement) => expect.poll(() => document.activeElement === element()).toBe(true)
  return { row, heading, focusedOn }
}

const selectedText = () => document.getSelection()?.toString()

// @requirement PRODUCT.md §20.2.9
it('remembers the desired column through short nodes and resets it after pointer and text motions', async () => {
  const long = 'abcdefghijklmnopqrstuvwxyz'
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'first', text: long, children: [] },
        { id: 'short', text: 'tiny', children: [] },
        { id: 'last', text: long, children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'first' },
  })
  const { row, focusedOn } = fixture(container)
  await vi.waitFor(() => row(1))
  row(1).focus()
  setCaret(row(1), 20)
  await expect.poll(vimMode).toBe('NORMAL')

  await userEvent.keyboard('j')

  await focusedOn(() => row(2))
  await expect.poll(() => caretOffset(row(2))).toBe(3)

  await userEvent.keyboard('j')

  await focusedOn(() => row(3))
  await expect.poll(() => caretOffset(row(3))).toBe(20)

  await userEvent.keyboard('k')

  await expect.poll(() => caretOffset(row(2))).toBe(3)

  await userEvent.keyboard('k')

  await expect.poll(() => caretOffset(row(1))).toBe(20)

  // A size command starts the next motion at the clamped character, not the previous pixel column.
  await userEvent.keyboard('j{Meta>}={/Meta}')
  try {
    await focusedOn(() => row(2))
    expect(caretOffset(row(2))).toBe(3)

    await userEvent.keyboard('j')
    await focusedOn(() => row(3))
    expect(caretOffset(row(3))).toBe(3)
  } finally {
    document.documentElement.style.removeProperty('--note-size')
    document.documentElement.style.removeProperty('--note-row-height')
    document.documentElement.style.removeProperty('--workspace-row-gap')
  }

  await userEvent.keyboard('kk')
  setCaret(row(1), 20)

  // A text motion resets the column to the caret it leaves.
  await userEvent.keyboard('jhj')

  await focusedOn(() => row(3))
  await expect.poll(() => caretOffset(row(3))).toBe(2)

  await userEvent.keyboard('k')
  await focusedOn(() => row(2))
  await userEvent.click(row(2), { position: { x: 7, y: 8 } })
  const clicked = caretOffset(row(2))

  // The click must land away from the remembered column, or the reset would go unnoticed.
  expect(clicked).not.toBe(2)

  await userEvent.keyboard('j')

  await focusedOn(() => row(3))
  await expect.poll(() => caretOffset(row(3))).toBe(clicked)
})

// @requirement PRODUCT.md §4.3
// @requirement PRODUCT.md §20.2.9
it('crosses rich text and unmounted rows with counted horizontal navigation', async () => {
  const url = 'https://example.com'
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'linked', text: url, links: [{ start: 0, end: url.length, url }], children: [] },
        ...Array.from({ length: 300 }, (_, index) => ({ id: `row-${index}`, text: 'x', children: [] })),
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'linked' },
  })
  const { row, focusedOn } = fixture(container)
  await vi.waitFor(() => row(1))
  row(1).focus()
  await expect.poll(vimMode).toBe('NORMAL')

  expect(row(1)).not.toBeInstanceOf(HTMLTextAreaElement)
  expect(container.querySelector('[aria-label="Node 301"]')).toBeNull()

  await userEvent.keyboard('$l')

  await focusedOn(() => row(2))
  expect(caretOffset(row(2))).toBe(0)

  await userEvent.keyboard('h')

  await focusedOn(() => row(1))
  await expect.poll(() => getCaret(row(1))).toBe(url.length - 1)

  await userEvent.keyboard('300l')

  await focusedOn(() => row(301))
  expect(caretOffset(row(301))).toBe(0)

  await userEvent.keyboard('300h')

  await focusedOn(() => row(1))
  await expect.poll(() => getCaret(row(1))).toBe(url.length - 1)
  expect(vimMode()).toBe('NORMAL')
})

// @requirement PRODUCT.md §4.3
// @requirement PRODUCT.md §20.2.9
it('traverses visible outline boundaries with h and l while keeping Visual and operators local', async () => {
  const { container, node } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'branch', text: 'ab', children: [{ id: 'child', text: 'cd', children: [] }] },
        { id: 'next', text: 'ef', children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'branch' },
  })
  const { row, heading, focusedOn } = fixture(container)
  await vi.waitFor(() => row(1))
  row(1).focus()
  await expect.poll(vimMode).toBe('NORMAL')

  // The folded child is not a visible row, so l at the end of the branch reaches the next sibling.
  await userEvent.keyboard('$l')

  await focusedOn(() => row(2))
  expect(caretOffset(row(2))).toBe(0)
  expect(node('next').text).toBe('ef')

  await userEvent.keyboard('h')

  await focusedOn(() => row(1))
  expect(caretOffset(row(1))).toBe(1)

  await userEvent.keyboard('za')
  await userEvent.keyboard('l')

  await focusedOn(() => row(2))
  expect((row(2) as HTMLTextAreaElement).value).toBe('cd')

  await userEvent.keyboard('2l')

  await focusedOn(() => row(3))

  await userEvent.keyboard('2h')

  await focusedOn(() => row(2))
  expect(caretOffset(row(2))).toBe(0)

  await userEvent.keyboard('h')

  await focusedOn(() => row(1))

  await userEvent.keyboard('gd')

  await vi.waitFor(() => expect((heading() as HTMLTextAreaElement).value).toBe('ab'))
  row(1).focus()
  await userEvent.keyboard('0h')

  await focusedOn(heading)
  expect(caretOffset(heading())).toBe(1)

  await userEvent.keyboard('l')

  await focusedOn(() => row(1))
  expect(caretOffset(row(1))).toBe(0)

  // Character Visual and operators stay inside the node at both of its ends.
  await userEvent.keyboard('$vl')

  await focusedOn(() => row(1))

  await userEvent.keyboard('{Escape}dl')

  await expect.poll(() => node('child').text).toBe('c')
  expect(node('branch').text).toBe('ab')

  await userEvent.keyboard('0dh')

  expect(node('child').text).toBe('c')
  await focusedOn(() => row(1))
})

it('crosses a hyperlink one character at a time', async () => {
  const url = 'https://example.test/a/very/long/path/that/does/not/fit/on/one/line'
  const text = `before ${url} after`
  const start = text.indexOf(url)
  const end = start + url.length
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'root', text, links: [{ start, end, url }], children: [] }] },
    location: { currentParentId: null, selectedNodeId: 'root' },
  })
  const { row } = fixture(container)
  await vi.waitFor(() => row(1))
  row(1).focus()
  await expect.poll(vimMode).toBe('NORMAL')

  await userEvent.keyboard(`0${start}l`)

  await expect.poll(() => getCaret(row(1))).toBe(start)

  await userEvent.keyboard('l')

  await expect.poll(() => getCaret(row(1))).toBe(start + 1)

  await userEvent.keyboard('h')

  await expect.poll(() => getCaret(row(1))).toBe(start)

  await userEvent.keyboard('$')

  await expect.poll(() => getCaret(row(1))).toBe(text.length - 1)

  setCaret(row(1), end - 1)
  await userEvent.keyboard('l')

  await expect.poll(() => getCaret(row(1))).toBe(end)
  expect(row(1).querySelectorAll('a')).toHaveLength(1)
})

it('keeps the Normal caret on the selected linked node while h and l traverse it', async () => {
  const url = 'https://example.test/usage'
  const text = `test ${url}\n${url} after`
  const firstStart = text.indexOf(url)
  const secondStart = text.indexOf(url, firstStart + url.length)
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'empty', text: '', children: [] },
        {
          id: 'linked',
          text,
          links: [
            { start: firstStart, end: firstStart + url.length, url },
            { start: secondStart, end: secondStart + url.length, url },
          ],
          children: [],
        },
        { id: 'next', text: 'next', children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'empty' },
  })
  const { row, focusedOn } = fixture(container)
  const firstLink = () => row(2).querySelector('a')!
  const linkUnselected = () => expect(firstLink().classList.contains('link-selected')).toBe(false)
  await vi.waitFor(() => row(1))
  row(1).focus()
  await expect.poll(vimMode).toBe('NORMAL')

  await userEvent.keyboard('j')

  await focusedOn(() => row(2))
  expect(container.querySelectorAll('.node-row')[1]!.querySelectorAll('.node-focus-marker')).toHaveLength(1)
  linkUnselected()
  await expect.poll(() => getCaret(row(2))).toBe(0)

  await userEvent.keyboard('l')

  await expect.poll(() => getCaret(row(2))).toBe(1)

  setCaret(row(2), firstStart)
  await userEvent.keyboard('h')

  await expect.poll(() => getCaret(row(2))).toBe(firstStart - 1)
  linkUnselected()

  await userEvent.keyboard('l')

  await expect.poll(() => getCaret(row(2))).toBe(firstStart)
  linkUnselected()

  await userEvent.keyboard('l')

  await expect.poll(() => getCaret(row(2))).toBe(firstStart + 1)
  linkUnselected()

  await userEvent.keyboard('h')

  await expect.poll(() => getCaret(row(2))).toBe(firstStart)
  linkUnselected()
  expect(document.activeElement).not.toBe(row(1))

  await userEvent.keyboard('k')

  await focusedOn(() => row(1))
  linkUnselected()

  await userEvent.keyboard('j')

  await focusedOn(() => row(2))
  linkUnselected()
})

// @requirement PRODUCT.md §20.2.4
it('keeps the Normal-mode linked selection on the focused node', async () => {
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        {
          id: 'first',
          text: 'Start https://first.example end',
          links: [{ start: 6, end: 27, url: 'https://first.example' }],
          children: [],
        },
        {
          id: 'second',
          text: 'Open https://second.example now',
          links: [{ start: 5, end: 27, url: 'https://second.example' }],
          children: [],
        },
        { id: 'third', text: 'A neighboring plain node', children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'first' },
  })
  const { row, focusedOn } = fixture(container)
  // The document has one selection, so its anchor shows which rich editor draws the Normal block.
  const holdsSelection = (index: number) => {
    const anchor = document.getSelection()?.anchorNode
    return anchor !== null && anchor !== undefined && row(index).contains(anchor)
  }
  await vi.waitFor(() => row(1))
  row(1).focus()
  await expect.poll(vimMode).toBe('NORMAL')

  await userEvent.keyboard('6l')

  await expect.poll(() => holdsSelection(1)).toBe(true)
  expect(holdsSelection(2)).toBe(false)
  expect(getCaret(row(1))).toBe(6)

  row(2).focus()
  await focusedOn(() => row(2))
  await userEvent.keyboard('05l')

  await expect.poll(() => holdsSelection(2)).toBe(true)
  expect(holdsSelection(1)).toBe(false)
  expect(getCaret(row(2))).toBe(5)

  row(1).focus()
  await focusedOn(() => row(1))
  await userEvent.keyboard('06l')

  await expect.poll(() => holdsSelection(1)).toBe(true)
  expect(holdsSelection(2)).toBe(false)
})

// A trusted press focuses the location-bar or enter-control button and blurs the editor before the click changes the
// level, an order that jsdom's dispatched click events never produce.
function levelButton(container: HTMLElement, label: 'Top level' | 'Enter node 1'): HTMLElement {
  const button = container.querySelector<HTMLElement>(`button[aria-label="${label}"]`)
  if (button === null) throw new Error(`${label} is not rendered`)
  return button
}

const visualRows = () => document.querySelectorAll('.node-row-visual-selected').length

function textSelection(element: HTMLElement): [number, number] {
  const field = element as HTMLTextAreaElement
  return [field.selectionStart, field.selectionEnd]
}

// @requirement PRODUCT.md §20.2.6
it('exits whole-node Visual on a breadcrumb click and an enter-control click', async () => {
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        {
          id: 'root',
          text: 'Root',
          children: [
            { id: 'child', text: 'Child', children: [] },
            { id: 'other', text: 'Other', children: [] },
          ],
        },
      ],
    },
    location: { currentParentId: 'root', selectedNodeId: 'child' },
  })
  const { row, focusedOn } = fixture(container)
  await vi.waitFor(() => row(1))
  row(1).focus()
  setCaret(row(1), 0)
  await expect.poll(vimMode).toBe('NORMAL')

  await userEvent.keyboard('Vj')

  await expect.poll(vimMode).toBe('VISUAL NODE')
  expect(visualRows()).toBe(2)

  // A breadcrumb click changes the displayed level, so the level-relative range must not survive.
  await userEvent.click(levelButton(container, 'Top level'))

  await expect.poll(vimMode).toBe('NORMAL')
  expect(visualRows()).toBe(0)
  await expect.poll(() => (row(1) as HTMLTextAreaElement).value).toBe('Root')

  // The node's own enter control changes the level too.
  row(1).focus()
  await focusedOn(() => row(1))
  await userEvent.keyboard('V')

  await expect.poll(vimMode).toBe('VISUAL NODE')

  await userEvent.click(levelButton(container, 'Enter node 1'))

  await expect.poll(vimMode).toBe('NORMAL')
  expect(visualRows()).toBe(0)
  await expect.poll(() => (row(1) as HTMLTextAreaElement).value).toBe('Child')
})

// @requirement PRODUCT.md §20.2.6
it('ends character Visual after a breadcrumb click and an enter-control click', async () => {
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [{ id: 'root', text: 'Root', children: [{ id: 'child', text: 'Child', children: [] }] }],
    },
    location: { currentParentId: 'root', selectedNodeId: 'child' },
  })
  const { row, focusedOn } = fixture(container)
  await vi.waitFor(() => row(1))
  row(1).focus()
  setCaret(row(1), 0)
  await expect.poll(vimMode).toBe('NORMAL')

  await userEvent.keyboard('vl')

  await expect.poll(vimMode).toBe('VISUAL')
  expect(textSelection(row(1))).toEqual([0, 2])

  // The press blurs the editor first, which keeps character Visual; the level change must still end it, so the
  // reached node never shows Visual mode with nothing selected and its Normal block moves with the next motion.
  await userEvent.click(levelButton(container, 'Top level'))

  await expect.poll(vimMode).toBe('NORMAL')
  await expect.poll(() => (row(1) as HTMLTextAreaElement).value).toBe('Root')
  await focusedOn(() => row(1))

  await userEvent.keyboard('l')

  expect(vimMode()).toBe('NORMAL')
  await expect.poll(() => textSelection(row(1))).toEqual([1, 2])

  // The enter control ends a Visual selection the same way. Entering a node with children focuses its first child.
  await userEvent.keyboard('v')

  await expect.poll(vimMode).toBe('VISUAL')

  await userEvent.click(levelButton(container, 'Enter node 1'))

  await expect.poll(vimMode).toBe('NORMAL')
  await expect.poll(() => (row(1) as HTMLTextAreaElement).value).toBe('Child')
  await focusedOn(() => row(1))

  await userEvent.keyboard('l')

  expect(vimMode()).toBe('NORMAL')
  await expect.poll(() => textSelection(row(1))).toEqual([1, 2])
})

// @requirement PRODUCT.md §20.2.25
// @requirement PRODUCT.md §20.2.27
it('preserves backward rich-text Visual direction through idle observation and gv', async () => {
  const { container, node } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'a', text: 'foo bar', links: [{ start: 0, end: 3, url: 'https://example.test' }], children: [] },
        { id: 'b', text: 'xyz', children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'a' },
  })
  const { row, focusedOn } = fixture(container)
  await vi.waitFor(() => row(1))
  row(1).focus()
  setCaret(row(1), 0)
  await expect.poll(vimMode).toBe('NORMAL')

  await userEvent.keyboard('vllo')
  // Give the document selection observers time to run before testing the anchored end.
  await new Promise<void>((resolve) => setTimeout(resolve, 100))

  await expect.poll(selectedText).toBe('foo')
  expect(vimMode()).toBe('VISUAL')

  await userEvent.keyboard('{Escape}')
  row(2).focus()
  await focusedOn(() => row(2))
  await userEvent.keyboard('gv')

  await focusedOn(() => row(1))
  await expect.poll(selectedText).toBe('foo')

  // The anchor stayed at the right end, so moving the focus right shortens the selection.
  await userEvent.keyboard('l')

  await expect.poll(selectedText).toBe('oo')

  await userEvent.keyboard('d')

  await expect.poll(() => node('a').text).toBe('f bar')
  expect(vimMode()).toBe('NORMAL')
})
