import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EditorStore, type EditorServices } from './editor-store'
import type { Document, TreeNode } from '../domain/document'
import type { ReadySnapshot } from './editor-runtime-state'
import { searchScope } from '../domain/search-scope'

const node = (id: string, text: string, children: TreeNode[] = []): TreeNode => ({ id, text, children })

const document: Document = {
  roots: [
    node('tree', 'Tree project', [
      node('vim', 'Alex needs apple', [node('child', 'apple child')]),
      node('other', 'apple'),
    ]),
    node('notes', 'Alex apple'),
  ],
  keywords: ['Alex', 'Project', 'Unused'],
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

async function setup(): Promise<EditorStore> {
  const services: EditorServices = {
    load: async () => ({
      version: 7,
      document,
      location: { currentParentId: null, selectedNodeId: 'notes' },
      view: { expandedIds: [] },
    }),
    save: async () => undefined,
    readClipboard: async () => ({ kind: 'text', text: '' }),
    writeAttachment: async () => undefined,
    cleanupAttachments: async () => undefined,
  }
  const store = new EditorStore(services, () => 'new')
  await store.initialize()
  return store
}

const ready = (store: EditorStore): ReadySnapshot => store.getSnapshot() as ReadySnapshot

// @requirement PRODUCT.md §20.16.4
it('searches only listed keyword rows and their expanded children without changing folds', async () => {
  const store = await setup()
  store.openKeyword('alex')
  const treeExpansion = ready(store).expansion
  const visited: string[] = []

  store.search.begin(store.searchOrigin(0))
  store.search.edit('apple')
  store.search.confirm()
  await vi.runAllTimersAsync()
  for (let step = 0; step < 4; step++) {
    visited.push(store.search.getResult()?.destination?.nodeId ?? '')
    store.search.navigate(store.searchOrigin(ready(store).focus.cursor), 1, 1)
    await vi.runAllTimersAsync()
  }

  expect(new Set(visited)).toEqual(new Set(['vim', 'notes']))
  expect(ready(store).keywordView).toBeDefined()
  expect(ready(store).expansion).toBe(treeExpansion)

  store.toggleExpansion('vim')
  store.search.begin(store.searchOrigin(0))
  store.search.edit('apple child')
  store.search.confirm()
  await vi.runAllTimersAsync()

  expect(store.search.getResult()?.destination?.nodeId).toBe('child')
  expect(ready(store).expansion).toBe(treeExpansion)
})

// @requirement PRODUCT.md §20.16.4
it('keeps the first Find result when navigation starts from the selected heading', async () => {
  const store = await setup()
  store.openKeyword('alex')
  store.selectKeywordHeading()

  store.search.begin(store.searchOrigin(0))
  store.search.edit('apple')
  store.search.confirm()
  await vi.runAllTimersAsync()

  expect(ready(store).keywordView?.headingSelected).toBe(false)
  expect(ready(store).location.selectedNodeId).toBe('vim')
  expect(ready(store).focus).toMatchObject({ nodeId: 'vim', cursor: 11, revealLine: true })
  expect(store.search.getResult()?.destination?.nodeId).toBe('vim')
})

// @requirement PRODUCT.md §20.16.4
it('finds forward from the heading from before the first row and backward from it by wrapping', async () => {
  const store = await setup()
  store.openKeyword('alex')
  store.search.begin(store.searchOrigin(0))
  store.search.edit('Alex')
  store.search.confirm()
  await vi.runAllTimersAsync()
  // The heading keeps the row it left as the location's node; Find must not start from that row.
  store.selectNode('vim', 0)
  store.selectKeywordHeading()

  store.search.navigate(store.searchOrigin(0), 1, 1)
  await vi.runAllTimersAsync()

  // The first row starts with the match, which an origin on that row's first character would skip.
  expect(store.search.getResult()?.destination).toMatchObject({ nodeId: 'vim', start: 0 })

  store.selectNode('notes', 0)
  store.selectKeywordHeading()
  store.search.navigate(store.searchOrigin(0), -1, 1)
  await vi.runAllTimersAsync()

  expect(store.search.getResult()?.destination).toMatchObject({ nodeId: 'notes', start: 0 })
})

// @requirement PRODUCT.md §20.16.4
it('reports no Find destination and keeps the heading when the keyword view has no rows', async () => {
  const store = await setup()
  store.openKeyword('unused')

  store.search.begin(store.searchOrigin(0))
  store.search.edit('apple')
  store.search.confirm()
  await vi.runAllTimersAsync()

  expect(ready(store).keywordView?.headingSelected).toBe(true)
  expect(store.search.getResult()?.destination).toBeUndefined()
  expect(store.search.session.getSnapshot()).toMatchObject({ confirmed: 'apple', visible: true })
})

// @requirement PRODUCT.md §20.16.4
it('clears old Find feedback when switching keywords and repeats only among the new rows', async () => {
  const store = await setup()
  store.openKeyword('alex')
  store.search.begin(store.searchOrigin(0))
  store.search.edit('apple')
  store.search.confirm()
  await vi.runAllTimersAsync()
  expect(store.search.getResult()?.destination).toBeDefined()

  store.openKeyword('project')

  expect(store.search.session.getSnapshot()).toMatchObject({ confirmed: 'apple', visible: false })
  expect(store.search.getResult()).toBeUndefined()

  store.search.navigate(store.searchOrigin(0), 1, 1)
  await vi.runAllTimersAsync()

  expect(store.search.getResult()?.destination).toBeUndefined()
  expect(ready(store).location.selectedNodeId).toBe('tree')
})

// @requirement PRODUCT.md §20.2.31
// @requirement PRODUCT.md §20.16.4
it('closes the folds Find opened at the root level when a keyword view opens', async () => {
  const store = await setup()
  const visited: string[] = []
  store.search.begin(store.searchOrigin(0))
  store.search.edit('child')
  store.search.confirm()
  await vi.runAllTimersAsync()
  visited.push(ready(store).location.selectedNodeId)
  store.search.begin(store.searchOrigin(0))
  store.search.edit('Alex apple')
  store.search.confirm()
  await vi.runAllTimersAsync()
  visited.push(ready(store).location.selectedNodeId)
  const expanded = (): string[] => [...ready(store).expansion.expandedIds].sort()

  expect(visited).toEqual(['child', 'notes'])
  expect(expanded()).toEqual(['tree', 'vim'])

  store.openKeyword('alex')

  // Escape would keep only the path to the selection being left, which is a root node.
  expect(expanded()).toEqual([])

  store.leave()

  expect(expanded()).toEqual([])
})

// @requirement PRODUCT.md §20.16.4
it('yields the listed rows in display order and skips ids that left the document', () => {
  const texts = [...searchScope(document, { kind: 'rows', nodeIds: ['notes', 'gone', 'vim'] })].filter(Boolean)

  expect(texts).toEqual([
    { nodeId: 'notes', text: 'Alex apple' },
    { nodeId: 'vim', text: 'Alex needs apple' },
  ])
})
