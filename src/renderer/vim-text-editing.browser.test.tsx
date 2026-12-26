import { expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { nodeText, setCaret } from './editor-dom'
import { editorAt, renderApp } from './test/browser-harness'

const vimMode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()

function editorLabelled(container: HTMLElement, label: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(`[aria-label="${label}"]`)
  if (element === null) throw new Error(`${label} is not rendered`)
  return element
}

// @requirement PRODUCT.md §20.2.10
// @requirement PRODUCT.md §20.2.19
it('types and repeats one edit when digits come before Insert and dot', async () => {
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'first', text: 'abc', children: [] }] },
    location: { currentParentId: null, selectedNodeId: 'first' },
  })
  const editor = () => editorLabelled(container, 'Node 1')
  const text = () => nodeText(editor())
  const rows = () => Array.from(container.querySelectorAll<HTMLElement>('.node-row .node-input'), nodeText)
  await vi.waitFor(editor)
  editor().focus()
  setCaret(editor(), 0)

  await userEvent.keyboard('12iX{Escape}')

  await expect.poll(text).toBe('Xabc')
  expect(vimMode()).toBe('NORMAL')

  await userEvent.keyboard('34.')
  await expect.poll(text).toBe('XXabc')
  await userEvent.keyboard('u')
  await expect.poll(text).toBe('Xabc')
  await userEvent.keyboard('u')
  await expect.poll(text).toBe('abc')

  await userEvent.keyboard('o{Escape}')
  await expect.poll(rows).toEqual(['abc', ''])

  await userEvent.keyboard('56.')

  await expect.poll(rows).toEqual(['abc', '', ''])
  expect(document.activeElement).toBe(editorLabelled(container, 'Node 3'))
})

// @requirement PRODUCT.md §20.2.10
// @requirement PRODUCT.md §20.2.11
it.each([
  { name: 'o', keys: 'o', typed: ['one', 'new', 'two', 'three'] },
  { name: 'O', keys: 'O', typed: ['new', 'one', 'two', 'three'] },
  { name: 'cj', keys: 'cj', typed: ['new', 'three'] },
  { name: 'ck', keys: 'jck', typed: ['new', 'three'] },
  { name: 'whole-node Visual c', keys: 'Vjc', typed: ['new', 'three'] },
  { name: 'whole-node Visual s', keys: 'Vs', typed: ['new', 'two', 'three'] },
])('undoes $name and the text typed after it in one step', async ({ keys, typed }) => {
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: ['one', 'two', 'three'].map((text) => ({ id: text, text, children: [] })) },
    location: { currentParentId: null, selectedNodeId: 'one' },
  })
  const rows = () => Array.from(container.querySelectorAll<HTMLElement>('.node-row .node-input'), nodeText)
  await expect.element(await editorAt(container, 1)).toHaveFocus()

  // The command is the first key: the browser then still reports the first block as a selection change of the
  // editor that `o` leaves, after the new node has the focus.
  await userEvent.keyboard(keys)
  await expect.poll(vimMode).toBe('INSERT')
  await userEvent.keyboard('new{Escape}')
  await expect.poll(rows).toEqual(typed)

  await userEvent.keyboard('u')
  await expect.poll(rows).toEqual(['one', 'two', 'three'])
  await userEvent.keyboard('{Control>}r{/Control}')
  await expect.poll(rows).toEqual(typed)

  // Text typed in a later Insert session is a step of its own.
  await userEvent.keyboard('A!{Escape}')
  await expect.poll(rows).toEqual(typed.map((text) => (text === 'new' ? 'new!' : text)))
  await userEvent.keyboard('u')
  await expect.poll(rows).toEqual(typed)
})

// @requirement PRODUCT.md §20.2.11
it.each([
  { name: 'the current-parent heading', at: 'top', parent: 'top', typed: ['new', 'leaf', ''] },
  { name: 'a last empty inline leaf', at: 'empty', parent: null, typed: ['top', 'leaf', 'new'] },
])('undoes o on $name and its text in one step', async ({ at, parent, typed }) => {
  const children = [
    { id: 'leaf', text: 'leaf', children: [] },
    { id: 'empty', text: '', children: [] },
  ]
  const { container, snapshot } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'top', text: 'top', children }] },
    location: { currentParentId: parent, selectedNodeId: at },
    expandedIds: ['top'],
  })
  const rows = () => Array.from(container.querySelectorAll<HTMLElement>('.node-row .node-input'), nodeText)
  await expect.poll(() => document.activeElement?.matches('.node-input')).toBe(true)
  const original = snapshot().document

  await userEvent.keyboard('onew{Escape}')
  await expect.poll(rows).toEqual(typed)
  await userEvent.keyboard('u')

  await expect.poll(() => snapshot().document).toEqual(original)
})

// @requirement PRODUCT.md §20.2.11
it.each(
  [
    { keys: 's', typed: 'newne two LAST' },
    { keys: 'C', typed: 'new' },
    { keys: 'S', typed: 'new' },
    { keys: 'cw', typed: 'new two LAST' },
    { keys: 'vc', typed: 'newne two LAST' },
    // The next key goes down before the previous one is released, as in fast typing.
    { keys: '{v>}{e>}c{/e}{/v}', typed: 'new two LAST' },
    { keys: '{w>}s{/w}', typed: 'one newwo LAST' },
  ].flatMap((example) => [
    // An address as the last word makes the node a rich editor (PRODUCT §13).
    { ...example, kind: 'plain', last: 'three' },
    { ...example, kind: 'rich', last: 'https://ab' },
  ]),
)('undoes $keys as the first keys in a $kind node and its text in one step', async (example) => {
  const { keys, kind, last } = example
  const typed = example.typed.replace('LAST', last)
  const text = `one two ${last}`
  const { container, node } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'one', text, children: [] }] },
    location: { currentParentId: null, selectedNodeId: 'one' },
  })
  const editor = await editorAt(container, 1)
  await expect.element(editor).toHaveFocus()
  expect(editor instanceof HTMLTextAreaElement).toBe(kind === 'plain')

  await userEvent.keyboard(keys)
  await expect.poll(vimMode).toBe('INSERT')
  await userEvent.keyboard('new{Escape}')
  await expect.poll(() => node().text).toBe(typed)
  await userEvent.keyboard('u')

  await expect.poll(() => node().text).toBe(text)
})

// @requirement PRODUCT.md §20.2.11
it('keeps typing before o as an undo step of its own', async () => {
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'one', text: 'one', children: [] }] },
    location: { currentParentId: null, selectedNodeId: 'one' },
  })
  const rows = () => Array.from(container.querySelectorAll<HTMLElement>('.node-row .node-input'), nodeText)
  await expect.element(await editorAt(container, 1)).toHaveFocus()

  await userEvent.keyboard('A!{Escape}')
  await expect.poll(rows).toEqual(['one!'])
  await userEvent.keyboard('onew{Escape}')
  await expect.poll(rows).toEqual(['one!', 'new'])

  await userEvent.keyboard('u')
  await expect.poll(rows).toEqual(['one!'])
  await userEvent.keyboard('u')
  await expect.poll(rows).toEqual(['one'])
})

// @requirement PRODUCT.md §10
// @requirement PRODUCT.md §20.2.10
it('ends the step of o when the caret moves away before the text', async () => {
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'one', text: 'one', children: [] }] },
    location: { currentParentId: null, selectedNodeId: 'one' },
  })
  const rows = () => Array.from(container.querySelectorAll<HTMLElement>('.node-row .node-input'), nodeText)
  await expect.element(await editorAt(container, 1)).toHaveFocus()

  await userEvent.keyboard('o')
  await expect.poll(rows).toEqual(['one', ''])
  await userEvent.keyboard('{Home}new{Escape}')
  await expect.poll(rows).toEqual(['one', 'new'])
  await userEvent.keyboard('u')

  await expect.poll(rows).toEqual(['one', ''])
})

// @requirement PRODUCT.md §13
// @requirement PRODUCT.md §20.2.16
// @requirement PRODUCT.md §20.2.19
it('repeats an insertion directly before a hyperlink, which joins its word and is a hyperlink no longer', async () => {
  const url = 'https://a.test'
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'source', text: 'plain', children: [] },
        { id: 'target', text: url, children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'source' },
  })
  const source = () => editorLabelled(container, 'Node 1')
  const target = () => editorLabelled(container, 'Node 2')
  const link = () => target().querySelector('a')
  await vi.waitFor(source)
  source().focus()
  setCaret(source(), 0)
  await userEvent.keyboard('ih{Escape}')
  await expect.poll(() => nodeText(source())).toBe('hplain')
  target().focus()
  setCaret(target(), 0)

  await userEvent.keyboard('.')

  await expect.poll(() => nodeText(target())).toBe(`h${url}`)
  expect(link()).toBeNull()
  expect(document.activeElement).toBe(target())

  await userEvent.keyboard('u')

  await expect.poll(() => nodeText(target())).toBe(url)
  expect(link()?.textContent).toBe(url)
  expect(link()?.getAttribute('href')).toBe(url)
})

// @requirement PRODUCT.md §13
it('ends a hyperlink when a slash before its host is deleted and brings it back when both are typed again', async () => {
  const url = 'https://example.com'
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'a', text: url, children: [] }] },
  })
  const editor = () => editorLabelled(container, 'Node 1')
  const link = () => editor().querySelector('a')
  await vi.waitFor(editor)
  editor().focus()
  setCaret(editor(), 6)

  await userEvent.keyboard('x')
  await expect.poll(() => nodeText(editor())).toBe('https:/example.com')
  await expect.poll(link).toBeNull()
  await userEvent.keyboard('x')
  await expect.poll(() => nodeText(editor())).toBe('https:example.com')
  await expect.poll(link).toBeNull()
  expect(document.activeElement).toBe(editor())

  await userEvent.keyboard('i//{Escape}')

  await expect.poll(() => nodeText(editor())).toBe(url)
  await expect.poll(() => link()?.getAttribute('href')).toBe(url)
  expect(document.activeElement).toBe(editor())
})

// @requirement PRODUCT.md §20.2.19
it('preserves an intervening hyperlink and undoes a disjoint dot replay in one step', async () => {
  const url = 'https://a.test'
  const sourceText = `x ${'a'.repeat(url.length)} q`
  const targetText = `x ${url} q`
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'source', text: sourceText, children: [] },
        { id: 'target', text: targetText, children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'source' },
  })
  const source = () => editorLabelled(container, 'Node 1')
  const target = () => editorLabelled(container, 'Node 2')
  await vi.waitFor(source)
  source().focus()
  setCaret(source(), 0)
  await userEvent.keyboard('s')
  await expect.poll(() => nodeText(source())).toBe(sourceText.slice(1))
  await userEvent.keyboard('{End}!{Escape}')
  await expect.poll(() => nodeText(source())).toBe(`${sourceText.slice(1)}!`)
  target().focus()
  setCaret(target(), 0)

  await userEvent.keyboard('.')

  await expect.poll(() => nodeText(target())).toBe(`${targetText.slice(1)}!`)
  expect(target().querySelector('a')?.getAttribute('href')).toBe(url)

  await userEvent.keyboard('u')

  await expect.poll(() => nodeText(target())).toBe(targetText)
  expect(target().querySelector('a')?.getAttribute('href')).toBe(url)
})

// @requirement PRODUCT.md §4.3
// @requirement PRODUCT.md §20.2.20
it('projects word and text-object ranges into a native rich-text selection', async () => {
  // The leading link renders the rich editor.
  const text = 'https://ab [éx 👩‍💻] one two'
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'a', text, children: [] }] },
    location: { currentParentId: null, selectedNodeId: 'a' },
  })
  const editor = () => editorLabelled(container, 'Node 1')
  await vi.waitFor(editor)
  expect(editor()).not.toBeInstanceOf(HTMLTextAreaElement)
  editor().focus()
  setCaret(editor(), text.indexOf('é'))

  await userEvent.keyboard('dw')
  await expect.poll(() => nodeText(editor())).toBe('https://ab [👩‍💻] one two')
  await userEvent.keyboard('u')
  await expect.poll(() => nodeText(editor())).toBe(text)

  setCaret(editor(), text.indexOf('['))
  await userEvent.keyboard('vi]')
  await expect.poll(() => document.getSelection()?.toString()).toBe('éx 👩‍💻')
  await userEvent.keyboard('{Escape}')

  setCaret(editor(), text.indexOf('two'))
  await userEvent.keyboard('vb')
  await expect.poll(() => document.getSelection()?.toString()).toBe('one t')
})
