import { expect, it } from 'vitest'
import { cdp, page, userEvent } from 'vitest/browser'
import { getSelectionRange, nodeText, setCaret } from './editor-dom'
import { editorAt, renderApp } from './test/browser-harness'
import type { TreeNode } from '../domain/document'

// @requirement PRODUCT.md §20.2.6
// @requirement PRODUCT.md §20.2.10
// @requirement PRODUCT.md §20.2.12
// @requirement PRODUCT.md §20.2.19
const undo = '{Meta>}z{/Meta}'
const mode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()
const plain = (id: string, text: string, children: TreeNode[] = []): TreeNode => ({ id, text, children })
const pictured = (text: string): TreeNode => ({
  ...plain('alpha', text),
  attachment: { id: 'image', mimeType: 'image/png' },
})

async function mount(roots: TreeNode[], start = 0, parent = false) {
  const { container, snapshot } = await renderApp({
    vimEnabled: true,
    document: { roots },
    location: parent
      ? { currentParentId: 'root', selectedNodeId: 'child' }
      : { currentParentId: null, selectedNodeId: roots[0]!.id },
  })
  await editorAt(container, 1)
  const row = (index: number) => container.querySelector<HTMLElement>(`[aria-label="Node ${index}"]`)!
  const first = row(1)
  expect(document.activeElement).toBe(first)
  setCaret(first, start)
  return { first, row, snapshot }
}

it('does not repeat an Insert session interrupted by pointer focus', async () => {
  const { first, row } = await mount([plain('a', 'a'), plain('b', 'b')])
  await userEvent.keyboard('iX')

  await userEvent.click(row(2))
  await userEvent.keyboard('{Escape}.')

  expect(row(2)).toHaveValue('b')
  expect(first).toHaveValue('Xa')
})

it('does not record a plain Insert session as repeatable after entering the node with its enter control', async () => {
  const { row } = await mount([plain('root', 'ab', [plain('child', 'child')])])
  await userEvent.keyboard('iX')

  await page.getByRole('button', { name: 'Enter node 1' }).click()

  expect(row(1)).toHaveValue('child')

  await userEvent.keyboard('{Escape}.')

  expect(row(1)).toHaveValue('child')
  await expect.element(page.getByRole('textbox', { name: 'Current parent' })).toHaveValue('Xab')
})

it('does not record a plain Insert session as repeatable after a breadcrumb navigates to an ancestor', async () => {
  const { row, snapshot } = await mount([plain('root', 'Root', [plain('child', 'ab')])], 0, true)
  await userEvent.keyboard('iX')

  await page.getByRole('button', { name: 'Top level' }).click()

  expect(row(1)).toHaveValue('Root')

  await userEvent.keyboard('{Escape}.')

  expect(row(1)).toHaveValue('Root')
  expect(snapshot().document.roots[0]!.children[0]!.text).toBe('Xab')
})

// @requirement PRODUCT.md §20.2.8
const siblings = () => [plain('alpha', 'Alpha'), plain('bravo', 'Bravo'), plain('charlie', 'Charlie')]
function selection(editor: Element) {
  if (!(editor instanceof HTMLTextAreaElement)) throw new Error('Expected a plain editor')
  return [editor.selectionStart, editor.selectionEnd]
}

it.each(['o', 's'])('preserves the previous dot change after a pointer interrupts structural %s', async (command) => {
  const { row } = await mount([plain('a', 'ABC')])
  await userEvent.keyboard('x')
  if (command === 's') await userEvent.keyboard('{Shift>}V{/Shift}')
  await userEvent.keyboard(command + 'Opened')
  const editor = row(command === 'o' ? 2 : 1)

  await userEvent.click(editor)

  expect(mode()).toBe('INSERT')

  await userEvent.keyboard('{Escape}')
  setCaret(editor, 0)
  await userEvent.keyboard('.')

  expect(editor).toHaveValue('pened')
  expect(document.querySelectorAll('.node-row')).toHaveLength(command === 'o' ? 2 : 1)
})

it('discards structural dot recording when a pointer click lands elsewhere', async () => {
  const { row } = await mount([plain('a', 'A'), plain('b', 'bee')])
  await userEvent.keyboard('o')
  expect(document.activeElement).toBe(row(2))
  await userEvent.keyboard('Opened')

  await userEvent.click(row(3))
  await userEvent.keyboard('{Escape}.')

  expect([...document.querySelectorAll<HTMLElement>('.node-list .node-input')].map(nodeText)).toEqual([
    'A',
    'Opened',
    'bee',
  ])
})

it('leaves the current node with Ctrl+o', async () => {
  const { row } = await mount([plain('root', 'Root', [plain('child', 'Child')])], 0, true)
  const parent = page.getByRole('textbox', { name: 'Current parent' })
  await expect.element(parent).toHaveValue('Root')
  expect(row(1)).toHaveValue('Child')

  await userEvent.keyboard('{Control>}o{/Control}')

  await expect.element(parent).not.toBeInTheDocument()
  expect(row(1)).toHaveValue('Root')
  expect(document.activeElement).toBe(row(1))
})

it('ends character Visual on a focus-changing shortcut and clears a whole-node Visual exit', async () => {
  const { first, row } = await mount(siblings())
  await userEvent.keyboard('vl')
  expect(selection(first)).toEqual([0, 2])

  await userEvent.keyboard('{Meta>}.{/Meta}')

  const heading = page.getByRole('textbox', { name: 'Current parent' })
  expect(mode()).toBe('NORMAL')
  await expect.element(heading).toHaveValue('Alpha')

  await userEvent.keyboard('l')

  expect(mode()).toBe('NORMAL')
  expect(selection(heading.element())).toEqual([1, 2])

  await userEvent.keyboard('{Meta>},{/Meta}')

  await expect.element(heading).not.toBeInTheDocument()
  expect(row(1)).toHaveValue('Alpha')

  row(1).focus()
  await userEvent.keyboard('V')

  expect(mode()).toBe('VISUAL NODE')

  await userEvent.keyboard('g{Escape}')

  expect(mode()).toBe('NORMAL')

  // A stale g would turn dd into gd.
  await userEvent.keyboard('dd')

  expect(document.querySelectorAll('.node-row')).toHaveLength(2)
  expect(row(1)).toHaveValue('Bravo')
})

it('ends character Visual at the Normal block when an undo or a top-level leave changes nothing', async () => {
  const { first } = await mount([plain('alpha', 'Alpha')])
  await userEvent.keyboard('vll')
  expect(selection(first)).toEqual([0, 3])

  await userEvent.keyboard(undo)

  expect(mode()).toBe('NORMAL')
  expect(selection(first)).toEqual([2, 3])

  await userEvent.keyboard('vh')

  expect(selection(first)).toEqual([1, 3])

  await userEvent.keyboard('{Meta>},{/Meta}')

  expect(mode()).toBe('NORMAL')
  expect(selection(first)).toEqual([1, 2])

  await userEvent.keyboard('x')

  expect(first).toHaveValue('Apha')
})

const linked = (id: string, text: string): TreeNode => ({
  ...plain(id, text + ' https://ab'),
  links: [{ start: text.length + 1, end: text.length + 11, url: 'https://ab' }],
})
const kinds = [
  ['plain', plain],
  ['rich', linked],
] as const

// @requirement PRODUCT.md §20.2.27
it.each(kinds)('ends character Visual when a composition replaces the selection of a %s node', async (_kind, note) => {
  const { first, snapshot } = await mount([note('alpha', 'one two three')])
  const text = () => snapshot().document.roots[0]!.text
  const rest = text().slice(7)
  await userEvent.keyboard('wve')
  expect(mode()).toBe('VISUAL')

  const session = cdp()
  await session.send('Input.imeSetComposition', { text: '´', selectionStart: 1, selectionEnd: 1 })
  await session.send('Input.insertText', { text: 'é' })

  await expect.poll(mode).toBe('NORMAL')
  expect(text()).toBe('one é' + rest)

  // In Normal mode a d waits for its motion, so it deletes nothing.
  await userEvent.keyboard('d{Escape}')

  expect(text()).toBe('one é' + rest)
  await expect.poll(() => getSelectionRange(first)).toEqual({ start: 5, end: 6 })

  await userEvent.keyboard('hx')

  await expect.poll(text).toBe('one ' + rest)
})

// @requirement PRODUCT.md §20.2.33
it.each([
  { place: 'the end of an inner line', text: 'ab\ncd', image: false, keys: 'l', composed: 'aé\ncd', rest: 'a\ncd' },
  { place: 'the end of a Visual text before an image', text: 'ab', image: true, keys: 'lv', composed: 'aé', rest: 'a' },
  { place: 'an image', text: 'ab', image: true, keys: 'll', composed: 'abé', rest: 'ab' },
])('leaves the Normal block on a character after a composition at $place', async (example) => {
  const { first, snapshot } = await mount([example.image ? pictured(example.text) : plain('alpha', example.text)])
  const text = () => snapshot().document.roots[0]!.text
  await userEvent.keyboard(example.keys)
  await expect.poll(() => first.classList.contains('node-input-image-caret')).toBe(example.keys === 'll')

  const session = cdp()
  await session.send('Input.imeSetComposition', { text: '´', selectionStart: 1, selectionEnd: 1 })
  await session.send('Input.insertText', { text: 'é' })

  await expect.poll(text).toBe(example.composed)
  await expect.poll(mode).toBe('NORMAL')
  const block = example.composed.indexOf('é')
  await expect.poll(() => getSelectionRange(first)).toEqual({ start: block, end: block + 1 })
  expect(first.classList.contains('node-input-image-caret')).toBe(false)

  await userEvent.keyboard('x')

  await expect.poll(text).toBe(example.rest)
})

// @requirement PRODUCT.md §20.2.27
it('draws the Normal block after a composition that is the first edit after launch', async () => {
  const { first, snapshot } = await mount([pictured('ab')])
  await userEvent.keyboard('{Meta>}a{/Meta}')
  await expect.poll(mode).toBe('VISUAL')

  const session = cdp()
  await session.send('Input.imeSetComposition', { text: '´', selectionStart: 1, selectionEnd: 1 })
  await session.send('Input.insertText', { text: 'é' })

  await expect.poll(() => snapshot().document.roots[0]!.text).toBe('é')
  await expect.poll(() => getSelectionRange(first)).toEqual({ start: 0, end: 1 })
  expect(mode()).toBe('NORMAL')
})

// @requirement PRODUCT.md §20.2.27
it.each(['ab', ''])('keeps the caret on the image of "%s" after a cancelled composition', async (text) => {
  const { first, snapshot } = await mount([pictured(text)])
  if (text !== '') await userEvent.keyboard('ll')
  const onImage = () => first.classList.contains('node-input-image-caret')
  await expect.poll(onImage).toBe(true)
  const finished = new Promise((resolve) => first.addEventListener('compositionend', resolve, { once: true }))

  const session = cdp()
  await session.send('Input.imeSetComposition', { text: '´', selectionStart: 1, selectionEnd: 1 })
  await session.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
  await finished
  await new Promise((resolve) => requestAnimationFrame(resolve))

  expect(onImage()).toBe(true)
  expect(snapshot().document.roots[0]!.text).toBe(text)
})

it.each(kinds)('follows a click on another node that ends a composition of a %s node', async (_kind, note) => {
  const { row, snapshot } = await mount([note('alpha', 'one two three'), plain('beta', 'second')])
  await userEvent.keyboard('wve')
  await cdp().send('Input.imeSetComposition', { text: '´', selectionStart: 1, selectionEnd: 1 })

  await userEvent.click(row(2))

  await expect.poll(() => document.activeElement).toBe(row(2))
  await expect.poll(() => getSelectionRange(row(2)).end - getSelectionRange(row(2)).start).toBe(1)
  expect(mode()).toBe('NORMAL')

  await userEvent.keyboard('0x')

  await expect.poll(() => snapshot().document.roots[1]!.text).toBe('econd')
})

it.each(kinds)('ends character Visual when a delayed paste moves the caret of a %s node', async (_kind, note) => {
  let deliver: ((value: { kind: 'text'; text: string }) => void) | undefined
  const { container, snapshot } = await renderApp({
    vimEnabled: true,
    document: { roots: [note('alpha', 'one two three')] },
    services: { readClipboard: () => new Promise((resolve) => (deliver = resolve)) },
  })
  const first = await editorAt(container, 1)
  await expect.element(first).toHaveFocus()
  const text = () => snapshot().document.roots[0]!.text
  const original = text()
  await userEvent.keyboard('0{Meta>}v{/Meta}wve')
  expect(mode()).toBe('VISUAL')

  deliver!({ kind: 'text', text: 'zz' })

  await expect.poll(text).toBe('zz' + original)
  await expect.poll(mode).toBe('NORMAL')

  await userEvent.keyboard('d{Escape}')

  expect(text()).toBe('zz' + original)
  await expect.poll(() => getSelectionRange(first).end - getSelectionRange(first).start).toBe(1)
})

it('drops a pending Normal-mode command before Cmd+A and undo', async () => {
  const { first } = await mount([plain('alpha', 'one two three')])

  await userEvent.keyboard('d{Meta>}a{/Meta}')

  expect(mode()).toBe('VISUAL')
  expect(selection(first)).toEqual([0, 13])

  await userEvent.keyboard('w')

  expect(mode()).toBe('VISUAL')
  expect(first).toHaveValue('one two three')

  // Leave Visual first. Otherwise d deletes the selection and undo silently restores it.
  await userEvent.keyboard('{Escape}0d')

  expect(mode()).toBe('NORMAL')
  expect(selection(first)).toEqual([0, 1])
  expect(first).toHaveValue('one two three')

  await userEvent.keyboard(undo + '{Shift>}${/Shift}')

  expect(first).toHaveValue('one two three')
  expect(selection(first)).toEqual([12, 13])
})

it('exits whole-node Visual on a focus-changing shortcut', async () => {
  const { row } = await mount(siblings())
  const selected = () => document.querySelectorAll('.node-row-visual-selected')
  await userEvent.keyboard('Vj')
  expect(mode()).toBe('VISUAL NODE')
  expect(selected()).toHaveLength(2)

  // ArrowRight cancels g, so Shift+J must extend the range instead of joining it.
  await userEvent.keyboard('g{ArrowRight}{Shift>}J{/Shift}')

  expect(selected()).toHaveLength(3)
  expect(document.activeElement).toBe(row(3))

  await userEvent.keyboard('k')

  expect(document.activeElement).toBe(row(2))

  await userEvent.keyboard('{Meta>}.{/Meta}')

  expect(mode()).toBe('NORMAL')
  await expect.element(page.getByRole('textbox', { name: 'Current parent' })).toHaveValue('Bravo')

  await userEvent.keyboard('{Meta>},{/Meta}')

  expect(mode()).toBe('NORMAL')
  expect(selected()).toHaveLength(0)
  expect(row(1)).toHaveValue('Alpha')

  row(1).focus()
  await userEvent.keyboard('V')

  expect(mode()).toBe('VISUAL NODE')

  await userEvent.keyboard('{Meta>}a{/Meta}')

  expect(mode()).toBe('VISUAL')
  expect(selected()).toHaveLength(0)
  expect(selection(row(1))).toEqual([0, 5])
})
