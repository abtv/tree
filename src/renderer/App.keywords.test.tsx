// @vitest-environment jsdom
import { act, fireEvent, screen, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { Document } from '../domain/document'
import type { ReadySnapshot } from '../application/editor-runtime-state'
import { createAppHarness, settleApp } from './test/app-harness'

const document_: Document = {
  roots: [
    { id: 'meet', text: 'call Carol now', children: [] },
    { id: 'project', text: 'Project', children: [{ id: 'task', text: 'ask carol', children: [] }] },
  ],
}

const ready = (f: { store: { getSnapshot(): unknown } }): ReadySnapshot => f.store.getSnapshot() as ReadySnapshot

async function markCarol(vimEnabled = true) {
  const f = await createAppHarness({ vimEnabled, document: document_ })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input, 6)
  for (const key of [' ', 't', 'k']) await f.press(input, key)
  return { f, input: screen.getByRole('textbox', { name: 'Node 1' }) }
}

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

// @requirement PRODUCT.md §20.16.1
// @requirement PRODUCT.md §20.16.2
it('marks the word under the Normal caret with Leader t k and draws every occurrence bold', async () => {
  const { f, input } = await markCarol()

  expect(ready(f).document.keywords).toEqual(['Carol'])
  expect([...input.querySelectorAll('.keyword-text')].map((span) => span.textContent)).toEqual(['Carol'])

  for (const key of [' ', 't', 'k']) await f.press(input, key)

  expect(ready(f).document.keywords).toBeUndefined()
  expect(screen.getByRole('textbox', { name: 'Node 1' }).querySelector('.keyword-text')).toBeNull()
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

// @requirement PRODUCT.md §20.16.3
// @requirement PRODUCT.md §20.16.4
it('lists keywords in global Search, opens one as a parent, and returns with Ctrl+O', async () => {
  const { f } = await markCarol()
  // Start from a node that is not a row of the view, so returning must restore the origin.
  const origin = screen.getByRole('textbox', { name: 'Node 2' })
  // Focusing another row selects it with the caret at its start; the second placement moves the caret.
  await f.focus(origin)
  await f.focus(origin, 3)

  for (const key of [' ', 's']) await f.press(origin, key)
  const list = screen.getByRole('dialog', { name: 'Search' })
  expect(within(list).getByRole('searchbox', { name: 'Search query' })).toHaveAttribute('placeholder', 'Search text')
  expect(
    within(list)
      .getAllByRole('option')
      .map((option) => option.textContent),
  ).toEqual(['Top level', 'Agenda', 'Carol'])

  fireEvent.click(within(list).getByRole('option', { name: /Carol$/ }))
  await settleApp()

  expect(f.store.getWorkspaceTabs()).toMatchObject({ active: 1, tabs: [{ id: 0 }, { id: 1 }] })
  expect(screen.getByRole('banner', { name: 'Current location' })).toHaveTextContent('Keyword›Carol')
  expect(screen.getByRole('heading', { name: 'Carol' })).toBeInTheDocument()
  expect(ready(f).location.selectedNodeId).toBe('meet')
  expect(screen.getByText('Project')).toHaveClass('keyword-path-label')

  const row = screen.getByRole('textbox', { name: 'Node 1' })
  await f.press(row, 'V')

  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
  expect(ready(f).keywordView?.origin).toEqual({
    location: { currentParentId: null, selectedNodeId: 'project' },
    cursor: 3,
  })

  await f.press(row, 'o', { ctrlKey: true })

  expect(ready(f).keywordView).toBeUndefined()
  expect(ready(f).location).toEqual({ currentParentId: null, selectedNodeId: 'project' })
  expect(ready(f).focus).toMatchObject({ nodeId: 'project', cursor: 3 })
})

// @requirement PRODUCT.md §20.16.2
// @requirement PRODUCT.md §20.16.4
it('ignores Normal Enter on a keyword occurrence and opens it with Cmd+click', async () => {
  const { f, input } = await markCarol()
  await f.focus(input, 7)

  await f.press(input, 'Enter')

  expect(ready(f).keywordView).toBeUndefined()
  expect(input).toHaveFocus()

  const editor = input
  act(() => {
    fireEvent.click(editor.querySelector('.keyword-text')!, { metaKey: true })
  })
  await settleApp()

  expect(ready(f).keywordView?.label).toBe('Carol')
})

// @requirement PRODUCT.md §20.16.2
it('opens a keyword with Cmd+click on an occurrence in the current-parent heading', async () => {
  const f = await createAppHarness({
    vimEnabled: false,
    document: {
      roots: [{ id: 'project', text: 'Carol project', children: [{ id: 'task', text: 'task', children: [] }] }],
      keywords: ['Carol'],
    },
    location: { currentParentId: 'project', selectedNodeId: 'task' },
  })
  await f.focus(screen.getByRole('textbox', { name: 'Current parent' }), 2)
  const occurrence = screen.getByRole('textbox', { name: 'Current parent' }).querySelector('.keyword-text')

  expect(occurrence).toHaveTextContent('Carol')

  act(() => {
    fireEvent.click(occurrence!, { metaKey: true })
  })
  await settleApp()

  expect(ready(f).keywordView?.label).toBe('Carol')
})

// @requirement PRODUCT.md §20.16.4
it.each([
  ['a count', ['2', '3'], 'middle'],
  ['a counted prefix', ['2', '3', 'g'], 'last'],
] as const)('handles Delete after %s on the keyword heading', async (_label, keys, node) => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: ['first', 'middle', 'last'].map((id) => ({ id, text: `Carol ${id}`, children: [] })),
      keywords: ['Carol'],
    },
  })
  act(() => {
    f.store.openKeyword('carol')
    f.store.selectKeywordHeading()
  })
  await settleApp()
  const heading = screen.getByRole('heading', { name: 'Carol' })
  expect(heading).toHaveFocus()

  for (const key of keys) await f.press(heading, key)
  await f.press(heading, 'Delete')
  await f.press(heading, 'Shift', { shiftKey: true })
  await f.press(heading, 'G', { shiftKey: true })

  expect(ready(f).focus.nodeId).toBe(node)
})

// @requirement PRODUCT.md §20.16.4
it('selects the heading above the first row and creates a mentioning node from it with o', async () => {
  const { f, input } = await markCarol()
  await f.focus(input, 7)
  await f.press(input, ' ')
  await f.press(input, 's')
  fireEvent.click(screen.getByRole('option', { name: /Carol$/ }))
  await settleApp()
  const row = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(row, 0)

  await f.press(row, 'k')
  const heading = screen.getByRole('heading', { name: 'Carol' })

  expect(heading).toHaveFocus()
  expect(ready(f).keywordView?.headingSelected).toBe(true)

  await f.press(heading, 'o')

  const created = ready(f).document.roots.at(-1)!
  expect(created.text).toBe('Carol ')
  expect(ready(f).focus).toMatchObject({ nodeId: created.id, cursor: 6 })
  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('INSERT')
})

// @requirement PRODUCT.md §20.16.4
it('gives the selection back to the row the heading took it from when that row is focused', async () => {
  const { f, input } = await markCarol()
  await f.focus(input, 7)
  await f.press(input, ' ')
  await f.press(input, 's')
  fireEvent.click(screen.getByRole('option', { name: /Carol$/ }))
  await settleApp()
  const row = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(row, 0)
  await f.press(row, 'k')

  await f.focus(screen.getByRole('textbox', { name: 'Node 1' }), 0)

  expect(ready(f).keywordView?.headingSelected).toBe(false)

  for (const key of [' ', 't', 'k']) await f.press(screen.getByRole('textbox', { name: 'Node 1' }), key)

  expect(ready(f).document.keywords).toEqual(['Carol', 'call'])
})

// @requirement PRODUCT.md §20.16.4
it('keeps the heading selected after Find opened from it is cancelled', async () => {
  const { f, input } = await markCarol()
  await f.focus(input, 7)
  await f.press(input, ' ')
  await f.press(input, 's')
  fireEvent.click(screen.getByRole('option', { name: /Carol$/ }))
  await settleApp()
  const row = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(row, 0)
  await f.press(row, 'k')

  await f.press(screen.getByRole('heading', { name: 'Carol' }), 'f', { metaKey: true })

  expect(document.activeElement?.closest('[aria-label="Find in current view"]')).not.toBeNull()

  await f.press(document.activeElement as HTMLElement, 'Escape')

  expect(ready(f).keywordView?.headingSelected).toBe(true)
  expect(screen.getByRole('heading', { name: 'Carol' })).toHaveFocus()
})

// @requirement PRODUCT.md §20.16.4
it('returns from the heading with Ctrl+O without creating a node', async () => {
  const { f, input } = await markCarol()
  await f.focus(input, 7)
  await f.press(input, ' ')
  await f.press(input, 's')
  fireEvent.click(screen.getByRole('option', { name: /Carol$/ }))
  await settleApp()
  const row = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(row, 0)
  await f.press(row, 'k')
  const before = ready(f).document

  await f.press(screen.getByRole('heading', { name: 'Carol' }), 'o', { ctrlKey: true })

  expect(ready(f).keywordView).toBeUndefined()
  expect(ready(f).document).toBe(before)
  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
})

// @requirement PRODUCT.md §20.16.4
it('opens an unused keyword with its heading selected and removes it with Leader t k there', async () => {
  const f = await createAppHarness({ vimEnabled: true, document: { ...document_, keywords: ['Bob'] } })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input, 0)
  for (const key of [' ', 's']) await f.press(input, key)
  fireEvent.click(screen.getByRole('option', { name: /Bob$/ }))
  await settleApp()
  const heading = screen.getByRole('heading', { name: 'Bob' })

  expect(heading).toHaveFocus()
  expect(screen.queryByRole('textbox', { name: 'Node 1' })).toBeNull()

  for (const key of [' ', 't', 'k']) await f.press(heading, key)

  expect(ready(f).document.keywords).toBeUndefined()
  expect(screen.getByRole('heading', { name: 'Bob' })).toHaveFocus()
})

// @requirement PRODUCT.md §20.16.4
it('undoes and redoes from the selected heading with u and Ctrl+R', async () => {
  const f = await createAppHarness({ vimEnabled: true, document: { ...document_, keywords: ['Carol'] } })
  act(() => {
    f.store.openKeyword('carol')
    f.store.selectKeywordHeading()
  })
  await settleApp()
  const heading = screen.getByRole('heading', { name: 'Carol' })
  for (const key of [' ', 't', 'k']) await f.press(heading, key)

  expect(ready(f).document.keywords).toBeUndefined()

  await f.press(screen.getByRole('heading', { name: 'Carol' }), 'u')

  expect(ready(f).document.keywords).toEqual(['Carol'])
  expect(ready(f).keywordView).toBeDefined()

  act(() => {
    f.store.selectKeywordHeading()
  })
  await settleApp()
  await f.press(screen.getByRole('heading', { name: 'Carol' }), 'r', { ctrlKey: true })

  expect(ready(f).document.keywords).toBeUndefined()
})

// @requirement PRODUCT.md §20.16.4
it('keeps the selected heading focused when a fold hides the row the heading left', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: [{ id: 'project', text: 'Carol project', children: [{ id: 'task', text: 'task', children: [] }] }],
      keywords: ['Carol'],
    },
  })
  act(() => {
    f.store.openKeyword('carol')
    f.store.toggleExpansion('project')
    f.store.selectNode('task', 0)
    f.store.selectKeywordHeading()
  })
  await settleApp()
  expect(screen.getByRole('heading', { name: 'Carol' })).toHaveFocus()

  act(() => {
    fireEvent.click(screen.getByRole('button', { name: 'Collapse node 1' }))
  })
  await settleApp()

  expect(ready(f).keywordView?.headingSelected).toBe(true)
  expect(screen.getByRole('heading', { name: 'Carol' })).toHaveFocus()
})

// @requirement PRODUCT.md §20.16.4
it('undoes the deletion of the last row with Cmd+Z from the heading in standard editing', async () => {
  const f = await createAppHarness({
    vimEnabled: false,
    document: { roots: [...document_.roots, { id: 'bob', text: 'Call Bob', children: [] }], keywords: ['Bob'] },
  })
  act(() => {
    f.store.openKeyword('bob')
    f.store.deleteSelected()
  })
  await settleApp()
  const heading = screen.getByRole('heading', { name: 'Bob' })
  expect(heading).toHaveFocus()

  await f.press(heading, 'z', { metaKey: true })

  expect(f.store.getVisibleRows().map((row) => row.node.id)).toEqual(['bob'])
  expect(ready(f).keywordView).toBeDefined()
})

// @requirement PRODUCT.md §20.16.1
it('marks nothing with Leader t k on an Agenda row without an editor', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: { roots: [{ id: 'dated', text: '2026-10-08 Prepare', children: [] }] },
  })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input, 0)
  await f.toggleAgenda()
  const row = document.activeElement as HTMLElement

  expect(row.matches('.agenda-notebook-heading')).toBe(true)

  for (const key of [' ', 't', 'k']) await f.press(row, key)

  expect(ready(f).document.keywords).toBeUndefined()
})

// @requirement PRODUCT.md §20.16.1
// @requirement PRODUCT.md §20.16.4
it('removes the keyword with the toggle-keyword command on the selected heading in standard editing', async () => {
  const f = await createAppHarness({ vimEnabled: false, document: { ...document_, keywords: ['Bob', 'Carol'] } })
  act(() => {
    f.store.openKeyword('bob')
  })
  await settleApp()
  const heading = screen.getByRole('heading', { name: 'Bob' })
  expect(heading).toHaveFocus()

  await f.press(heading, 'p', { metaKey: true, shiftKey: true })
  const command = screen.getByRole('combobox', { name: 'Command' })
  fireEvent.change(command, { target: { value: 'toggle-keyword' } })
  await f.press(command, 'Enter')

  expect(ready(f).document.keywords).toEqual(['Carol'])
  expect(ready(f).keywordView?.headingSelected).toBe(true)
})

// @requirement PRODUCT.md §20.16.4
it('creates from the heading with Enter in standard editing', async () => {
  const f = await createAppHarness({ vimEnabled: false, document: { ...document_, keywords: ['Bob'] } })
  act(() => {
    f.store.openKeyword('bob')
  })
  await settleApp()
  const heading = screen.getByRole('heading', { name: 'Bob' })

  await f.press(heading, 'Enter')

  expect(ready(f).document.roots.at(-1)!.text).toBe('Bob ')
})

// @requirement PRODUCT.md §20.16.3
it('sorts the keyword list alphabetically, filters it by every query word and reports an empty list', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: { ...document_, keywords: ['top Bob', 'Alex', 'finn', 'Bob'] },
  })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input, 0)
  for (const key of [' ', 's']) await f.press(input, key)
  const list = screen.getByRole('dialog', { name: 'Search' })
  const options = (): string[] =>
    within(list)
      .queryAllByRole('option')
      .map((option) => option.textContent ?? '')

  expect(options()).toEqual(['Top level', 'Agenda', 'Alex', 'Bob', 'finn', 'top Bob'])
  expect(within(list).getByRole('option', { name: /Alex$/ }).querySelector('.keyword-text')).not.toBeNull()
  // Every keyword row leads with the tag icon, and no keyword row shows the top-level node icon.
  expect(within(list).getAllByRole('img', { name: 'Keyword' })).toHaveLength(4)
  expect(within(list).queryAllByRole('img', { name: 'Top level' })).toHaveLength(0)

  fireEvent.change(within(list).getByRole('searchbox'), { target: { value: 'BOB t' } })
  await settleApp()

  expect(options()).toEqual(['top Bob'])
  // The filter ignores case, so the highlight of its matches does too.
  expect([...list.querySelectorAll('.node-search-match')].map((match) => match.textContent)).toEqual(['t', 'Bob'])

  await f.press(within(list).getByRole('searchbox'), 'Escape')
  act(() => {
    f.store.toggleKeywordPhrase('Alex')
    f.store.toggleKeywordPhrase('Bob')
    f.store.toggleKeywordPhrase('finn')
    f.store.toggleKeywordPhrase('top Bob')
  })
  await settleApp()
  for (const key of [' ', 's']) await f.press(screen.getByRole('textbox', { name: 'Node 1' }), key)

  const reopened = screen.getByRole('dialog', { name: 'Search' })
  expect(
    within(reopened)
      .getAllByRole('option')
      .map((option) => option.textContent),
  ).toEqual(['Top level', 'Agenda'])
})

// @requirement PRODUCT.md §20.14.2
// @requirement PRODUCT.md §20.16.3
it('opens the selected keyword after a trailing space leaves the query words unchanged', async () => {
  const f = await createAppHarness({ vimEnabled: true, document: { ...document_, keywords: ['Alpha', 'Alpine'] } })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input, 0)
  for (const key of [' ', 's']) await f.press(input, key)
  const list = screen.getByRole('dialog', { name: 'Search' })
  const searchbox = within(list).getByRole('searchbox')
  fireEvent.change(searchbox, { target: { value: 'Al' } })
  await settleApp()
  await f.press(searchbox, 'ArrowDown')

  fireEvent.change(searchbox, { target: { value: 'Al ' } })
  await settleApp()
  await f.press(searchbox, 'Enter')

  expect(screen.getByRole('heading', { name: 'Alpine' })).toBeInTheDocument()
})

// @requirement PRODUCT.md §20.16.3
it('highlights matches in keyword results in any equivalent spelling of the query', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: { ...document_, keywords: ['Café', 'Maſſ', 'İzmir', 'Other'] },
  })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input, 0)
  for (const key of [' ', 's']) await f.press(input, key)
  const list = screen.getByRole('dialog', { name: 'Search' })
  const highlights = (): string[] =>
    [...list.querySelectorAll('.node-search-match')].map((match) => match.textContent ?? '')

  // Decomposed text and the long s match and highlight by the same folding rules.
  fireEvent.change(within(list).getByRole('searchbox'), { target: { value: `CAFE${String.fromCodePoint(0x301)}` } })
  await settleApp()

  expect(highlights()).toEqual(['Café'])

  fireEvent.change(within(list).getByRole('searchbox'), { target: { value: 'mass' } })
  await settleApp()

  expect(highlights()).toEqual(['Maſſ'])

  // Lowercasing `İ` would add a combining dot that keyword folding never adds.
  fireEvent.change(within(list).getByRole('searchbox'), { target: { value: 'İz' } })
  await settleApp()

  expect(highlights()).toEqual(['İz'])
})

// @requirement PRODUCT.md §20.16.2
it('draws keywords bold in Search titles and paths and in Agenda rows', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: [{ id: 'carol', text: 'Carol', children: [{ id: 'due', text: '2026-10-08 ask carol', children: [] }] }],
      keywords: ['Carol'],
    },
  })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input, 0)
  for (const key of [' ', 's']) await f.press(input, key)
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search query' }), { target: { value: 'ask' } })
  await settleApp()
  const results = screen.getByRole('listbox', { name: 'Search results' })

  expect(results.querySelector('.recent-node-text .keyword-text')).toHaveTextContent('carol')
  expect(results.querySelector('.recent-node-path .keyword-text')).toHaveTextContent('Carol')

  await f.press(screen.getByRole('searchbox', { name: 'Search query' }), 'Escape')
  await f.toggleAgenda()
  act(() => {
    f.store.createNotebookChild()
    f.store.editText(f.snapshot().location.selectedNodeId, 'ask carol in Agenda')
  })
  await settleApp()

  expect([...document.querySelectorAll('.agenda-notebook .keyword-text')].map((span) => span.textContent)).toContain(
    'carol',
  )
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
