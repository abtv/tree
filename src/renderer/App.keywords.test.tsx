// @vitest-environment jsdom
import { fireEvent, screen, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { Document } from '../domain/document'
import type { ReadySnapshot } from '../application/editor-runtime-state'
import { createAppHarness } from './test/app-harness'

const document_: Document = {
  roots: [
    { id: 'meet', text: 'call Carol now', children: [] },
    { id: 'project', text: 'Project', children: [{ id: 'task', text: 'ask carol', children: [] }] },
  ],
}

const ready = (f: { store: { getSnapshot(): unknown } }): ReadySnapshot => f.store.getSnapshot() as ReadySnapshot

// @requirement PRODUCT.md §20.16.1
it('marks the full phrase when a Visual text object ends with a keycap character', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: { roots: [{ id: 'a', text: '(go 1️⃣)', children: [] }] },
    location: { currentParentId: null, selectedNodeId: 'a' },
  })
  const input = screen.getByRole('textbox', { name: 'Node 1' })

  for (const key of ['0', 'v', 'i', ')', ' ', 't', 'k']) await f.press(input, key)

  expect(ready(f).document.keywords).toEqual(['go 1️⃣'])
})

// @requirement PRODUCT.md §20.16
// @requirement PRODUCT.md §20.16.1
it('marks the word under the Normal caret with Leader t k, reports each change and draws no keyword', async () => {
  const f = await createAppHarness({ vimEnabled: true, document: document_ })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input, 6)

  for (const key of [' ', 't', 'k']) await f.press(input, key)

  expect(ready(f).document.keywords).toEqual(['Carol'])
  expect(screen.getByText('Added keyword “Carol”.')).toHaveAttribute('role', 'status')
  expect(screen.getByRole('textbox', { name: 'Node 1' }).querySelector('strong, b, .keyword-text')).toBeNull()

  for (const key of [' ', 't', 'k']) await f.press(screen.getByRole('textbox', { name: 'Node 1' }), key)

  expect(ready(f).document.keywords).toBeUndefined()
  expect(screen.getByText('Removed keyword “Carol”.')).toBeInTheDocument()
  expect(screen.queryByText('Added keyword “Carol”.')).toBeNull()
})

// @requirement PRODUCT.md §20.16.1
it('shows no message when Leader t k finds no word to mark', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: { roots: [{ id: 'a', text: '-- --', children: [] }] },
    location: { currentParentId: null, selectedNodeId: 'a' },
  })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input, 2)

  for (const key of [' ', 't', 'k']) await f.press(input, key)

  expect(ready(f).document.keywords).toBeUndefined()
  expect(screen.queryByText(/keyword “/)).toBeNull()
})

// @requirement PRODUCT.md §20.16.1
// @requirement PRODUCT.md §20.2.32
it('starts Leader from character Visual and marks the selection extended to whole words', async () => {
  const f = await createAppHarness({ vimEnabled: true, document: document_ })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input, 6)

  await f.press(input, 'v')
  for (const key of ['l', 'l', 'l', 'l', 'l']) await f.press(input, key)
  for (const key of [' ', 't', 'k']) await f.press(input, key)

  expect(ready(f).document.keywords).toEqual(['Carol now'])
  expect(screen.getByText('Added keyword “Carol now”.')).toBeInTheDocument()
  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
})

// @requirement PRODUCT.md §20.2.6
// @requirement PRODUCT.md §20.2.32
it.each([
  ['t m', [' ', 't', 'm']],
  ['e', [' ', 'e']],
])('keeps character Visual mode after Leader %s, which does not act on the selection', async (_name, keys) => {
  const f = await createAppHarness({ vimEnabled: true, document: document_ })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input, 5)
  await f.press(input, 'v')
  await f.press(input, 'l')

  for (const key of keys) await f.press(screen.getByRole('textbox', { name: 'Node 1' }), key)

  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('VISUAL')
})

// @requirement PRODUCT.md §20.16.1
it('removes a keyword with the toggle-keyword command in standard editing and reports its stored spelling', async () => {
  const f = await createAppHarness({ vimEnabled: false, document: { ...document_, keywords: ['Bob', 'Carol'] } })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input, 7)

  await f.press(input, 'p', { metaKey: true, shiftKey: true })
  const command = screen.getByRole('combobox', { name: 'Command' })
  fireEvent.change(command, { target: { value: 'toggle-keyword' } })
  await f.press(command, 'Enter')

  expect(ready(f).document.keywords).toEqual(['Bob'])
  expect(screen.getByText('Removed keyword “Carol”.')).toHaveAttribute('role', 'status')
})

// @requirement PRODUCT.md §20.16.5
it('completes a keyword after two typed characters and inserts its stored spelling', async () => {
  const f = await createAppHarness({ vimEnabled: false, document: { ...document_, keywords: ['Carol'] } })
  const input = screen.getByRole('textbox', { name: 'Node 2' })
  await f.focus(input, 7)

  await f.input(input, 'Project ca')
  const popup = screen.getByRole('listbox', { name: 'Keyword suggestions' })
  expect(within(popup).getByRole('option', { name: /Carol/ })).toBeInTheDocument()
  await f.press(screen.getByRole('textbox', { name: 'Node 2' }), 'Enter')

  expect(ready(f).document.roots[1]!.text).toBe('Project Carol')
})
