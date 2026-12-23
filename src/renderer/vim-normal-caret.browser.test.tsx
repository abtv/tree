import { expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import type { TreeNode } from '../domain/document'
import type { ClipboardPayload } from '../shared/ipc'
import { getSelectionRange } from './editor-dom'
import { editorAt, renderApp } from './test/browser-harness'
import { hold } from './test/drag-pointer'

// Real text geometry and native focus decide where these paths leave the caret.
const link = 'https://ab'
const plain = (id: string, text: string): TreeNode => ({ id, text, children: [] })
const linked = (id: string, text: string): TreeNode => ({
  ...plain(id, text + ' ' + link),
  links: [{ start: text.length + 1, end: text.length + 1 + link.length, url: link }],
})
const pictured = (id: string, text: string): TreeNode => ({
  ...plain(id, text),
  attachment: { id: 'image', mimeType: 'image/png' },
})
const mode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()

async function mount(roots: TreeNode[], selected: string) {
  const rendered = await renderApp({
    vimEnabled: true,
    document: { roots },
    location: { currentParentId: null, selectedNodeId: selected },
  })
  const editor = await editorAt(rendered.container, roots.findIndex((node) => node.id === selected) + 1)
  await expect.element(editor).toHaveFocus()
  await document.fonts.ready
  const focused = () => document.activeElement as HTMLElement
  const text = () => {
    const id = focused().closest<HTMLElement>('[data-node-id]')?.dataset['nodeId']
    return rendered.snapshot().document.roots.find((node) => node.id === id)?.text
  }
  const caret = () => {
    const { start, end } = getSelectionRange(focused())
    if (focused().classList.contains('node-input-image-caret')) return 'image'
    return { start, block: text()?.slice(start, end) }
  }
  return { ...rendered, editor, text, caret }
}

const lines = 'one two\nthree four\nfive'

// @requirement PRODUCT.md §20.2.33
it.each([
  { name: 'k onto a shorter line', keys: 'jl$k', start: 6, block: 'o' },
  { name: 'a Visual delete to the line end', keys: 'wv$d', start: 3, block: ' ' },
  { name: 'a Visual cut to the line end', keys: 'wv$h{Meta>}x{/Meta}', start: 4, block: 'o' },
  {
    name: 'the command panel opened at a line end',
    keys: 'A{Meta>}{Shift>}p{/Shift}{/Meta}',
    escape: true,
    start: 6,
    block: 'o',
  },
  { name: 'Search opened at a line end', keys: 'A{Meta>}f{/Meta}', escape: true, start: 6, block: 'o' },
  { name: 'undo of text typed at a line end', keys: 'Axy{Escape}u', start: 6, block: 'o' },
  { name: 'gp at a line end', keys: 'yw$gp', start: 10, block: ' ' },
  { name: 'a paste on an emptied line', keys: 'D{Meta>}v{/Meta}', start: 1, block: 'z' },
  { name: 'k into a row that ends with a line break', from: 'image', keys: '$k', start: 3, block: 'l' },
  { name: 'h into a row that ends with a line break', from: 'image', keys: 'h', start: 3, block: 'l' },
])('rests the Normal block on a character after $name', async (example) => {
  const { clipboard, text, caret } = await mount(
    [plain('lines', lines), plain('tail', 'tail\n'), pictured('image', 'longer text')],
    example.from ?? 'lines',
  )
  clipboard.current = { kind: 'text', text: 'zz' } satisfies ClipboardPayload

  await userEvent.keyboard('0' + example.keys)
  if (example.escape) {
    await expect.poll(() => document.activeElement?.matches('input')).toBe(true)
    await userEvent.keyboard('{Escape}')
    await expect.poll(() => document.activeElement?.matches('.node-input')).toBe(true)
    if (mode() === 'INSERT') await userEvent.keyboard('{Escape}')
  }

  await expect.poll(caret).toEqual({ start: example.start, block: example.block })
  expect(mode()).toBe('NORMAL')

  const before = text()!
  await userEvent.keyboard('x')

  await expect.poll(text).toBe(before.slice(0, example.start) + before.slice(example.start + 1))
})

// @requirement PRODUCT.md §20.2.9
// @requirement PRODUCT.md §20.2.20
it.each([
  { state: 'Normal', keys: '0jl$', rest: 6 },
  { state: 'character Visual', keys: '0jl$v', rest: 6 },
])('returns to the desired column after a shorter line inside a node in $state', async ({ keys, rest }) => {
  const { editor } = await mount([plain('lines', lines)], 'lines')
  const range = () => getSelectionRange(editor)
  await userEvent.keyboard(keys)
  await expect.poll(range).toEqual({ start: 17, end: 18 })

  await userEvent.keyboard('k')
  await expect.poll(() => range().start).toBe(rest)
  await userEvent.keyboard('j')

  await expect.poll(range).toEqual({ start: 17, end: 18 })
})

// @requirement PRODUCT.md §20.2.6
it('pastes at the start of a Visual range that begins on a line break', async () => {
  const { clipboard, text } = await mount([plain('block', 'f(\nab\n)')], 'block')
  clipboard.current = { kind: 'text', text: 'zz' } satisfies ClipboardPayload

  await userEvent.keyboard('0jvi(')
  await expect.poll(() => getSelection()!.toString()).toBe('\nab\n')
  await userEvent.keyboard('{Meta>}v{/Meta}')

  await expect.poll(text).toBe('f(zz\nab\n)')
})

// @requirement PRODUCT.md §20.2.8
it.each([
  { name: 'another row from a range on the image', keys: '$lv', dragged: 'other', expected: 'image' },
  {
    name: 'its row from a range that left the image',
    keys: '$lvh',
    dragged: 'image',
    expected: { start: 3, block: 't' },
  },
])('keeps the caret and the image apart after a drag of $name', async ({ keys, dragged, expected }) => {
  // The picture loads later and moves the rows below it, so the other row stands above. Its three lines
  // leave a blank margin at mid-height, below the Enter control.
  const { caret, text } = await mount([plain('other', lines), pictured('image', 'text')], 'image')
  await userEvent.keyboard(keys)
  expect(mode()).toBe('VISUAL')
  const row = document.querySelector<HTMLElement>(`.node-row[data-node-id="${dragged}"]`)!

  await hold(row, 2)
  await userEvent.keyboard('{Escape}')
  await userEvent.pointer('[/MouseLeft]')

  await expect.poll(mode).toBe('NORMAL')
  await expect.poll(caret).toEqual(expected)

  await userEvent.keyboard('x')

  await expect.poll(text).toBe(expected === 'image' ? 'text' : 'tex')
})

// @requirement PRODUCT.md §20.2.4
it.each(['{Escape}', 'v', 'y', '{Meta>}z{/Meta}', '{Meta>}{Shift>}z{/Shift}{/Meta}', '{Meta>},{/Meta}'])(
  'returns to the image when %s ends character Visual mode there',
  async (keys) => {
    const { caret } = await mount([pictured('image', 'text')], 'image')
    await userEvent.keyboard('$lv')
    expect(mode()).toBe('VISUAL')

    await userEvent.keyboard(keys)

    await expect.poll(mode).toBe('NORMAL')
    await expect.poll(caret).toBe('image')
  },
)

// @requirement PRODUCT.md §20.2.4
it.each([
  ['plain', plain],
  ['rich', linked],
] as const)('draws the Normal block again when focus returns to a %s node', async (_kind, note) => {
  const { editor, caret } = await mount([note('first', 'alpha beta')], 'first')
  await userEvent.keyboard('w')
  await expect.poll(caret).toEqual({ start: 6, block: 'b' })

  editor.blur()
  getSelection()!.selectAllChildren(document.querySelector('.status-controls')!)
  editor.focus()

  await expect.poll(caret).toEqual({ start: 6, block: 'b' })
})
