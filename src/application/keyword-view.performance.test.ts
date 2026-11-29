import { expect, it, vi } from 'vitest'
import { buildNodeIndex, type Document, type TreeNode } from '../domain/document'
import { KeywordMatcher, keywordMatcherFor } from '../domain/keywords'
import { COLLAPSED_EXPANSION_STATE } from './expansion-state'
import { createdRoots, keywordViewRows, type KeywordViewState } from './keyword-view'
import { EditorStore } from './editor-store'
import { createServices, firstLocation, freshIds } from './test/editor-store-arbitraries'

function countedRoots(count: number, onRead: () => void): TreeNode[] {
  return Array.from({ length: count }, (_, index) => ({
    id: String(index),
    get text() {
      onRead()
      return index % 100 === 0 ? `ask Alex about item ${index}` : `item ${index}`
    },
    children: [],
  }))
}

// @requirement PRODUCT.md §20.16.4
// @requirement PRODUCT.md §22.1
it('rebuilds a keyword view after an edit without rescanning unchanged node text', () => {
  let reads = 0
  let roots = countedRoots(30_000, () => reads++)
  const view: KeywordViewState = {
    key: 'alex',
    label: 'Alex',
    origin: { location: { currentParentId: null, selectedNodeId: '0' }, cursor: 0 },
    members: new Set(),
    expansion: COLLAPSED_EXPANSION_STATE,
    headingSelected: false,
  }
  const keywords = ['Alex']

  expect(keywordViewRows({ roots, keywords }, view)).toHaveLength(300)
  reads = 0

  for (let edit = 0; edit < 10; edit++) {
    roots = [...roots]
    roots[1] = { id: '1', text: `Alex edit ${edit}`, children: [] }
    expect(keywordViewRows({ roots, keywords }, view)).toHaveLength(301)
  }

  expect(reads).toBe(0)
})

// @requirement PRODUCT.md §20.16.4
// @requirement PRODUCT.md §22.1
it('finds the nodes a command created without walking the path of each unchanged node', () => {
  let reads = 0
  const counted = (id: string, children: readonly TreeNode[]): TreeNode => ({
    id,
    text: id,
    get children() {
      reads++
      return children
    },
  })
  const level = (prefix: string, count: number, below: (id: string) => readonly TreeNode[]): TreeNode[] =>
    Array.from({ length: count }, (_, index) => counted(`${prefix}.${index}`, below(`${prefix}.${index}`)))
  const roots = level('n', 200, (parent) => level(parent, 10, (child) => level(child, 10, () => [])))
  const previous: Document = { roots }
  const next: Document = { roots: [...roots, { id: 'new', text: '', children: [] }] }
  // A command starts from the published document, whose index already exists.
  buildNodeIndex(previous)
  reads = 0

  expect(createdRoots(previous, next)).toEqual(['new'])

  // One read of each of the 22,200 unchanged nodes; a path lookup would add one per ancestor of each.
  expect(reads).toBe(22_200)
})

// @requirement PRODUCT.md §20.16.4
// @requirement PRODUCT.md §22.1
it('uses the first keyword traversal for both initial focus and initial rows', async () => {
  const roots = countedRoots(5_000, () => undefined)
  const document: Document = { roots, keywords: ['Alex'] }
  const store = new EditorStore(
    createServices({ version: 7, document, location: firstLocation(document), view: { expandedIds: [] } }, () => ({
      kind: 'text',
      text: '',
    })),
    freshIds(),
  )
  await store.initialize()
  const visits = vi.spyOn(KeywordMatcher.prototype, 'nodeKeywords')

  try {
    store.openKeyword('alex')
    const rows = store.getVisibleRows()

    expect(rows.map(({ node }) => node.id)).toEqual(Array.from({ length: 50 }, (_, index) => String(index * 100)))
    expect(store.getSnapshot()).toMatchObject({ focus: { nodeId: rows[0]!.node.id, cursor: 0 } })
    expect(visits).toHaveBeenCalledTimes(roots.length)
  } finally {
    visits.mockRestore()
  }
})

// @requirement PRODUCT.md §20.16.4
// @requirement PRODUCT.md §22.1
it('walks the document once for a keystroke in an open keyword view', async () => {
  const roots: TreeNode[] = Array.from({ length: 5_000 }, (_, index) => ({
    id: `n${index}`,
    text: index % 100 === 0 ? `ask Alex ${index}` : `item ${index}`,
    children: [],
  }))
  const document: Document = { roots, keywords: ['Alex'] }
  const store = new EditorStore(
    createServices({ version: 7, document, location: firstLocation(document), view: { expandedIds: [] } }, () => ({
      kind: 'text',
      text: '',
    })),
    freshIds(),
  )
  await store.initialize()
  store.openKeyword('alex')
  store.getVisibleRows()
  // A traversal for the view asks the matcher about every node once.
  const visits = vi.spyOn(KeywordMatcher.prototype, 'nodeKeywords')

  // One keystroke in a listed row publishes the edit and the renderer reads the rows again.
  store.editText('n0', 'ask Alex 0!')
  store.getVisibleRows()

  // One traversal visits every unlisted node once (4,950 here); a second traversal doubles the count.
  expect(visits.mock.calls.length).toBeLessThanOrEqual(roots.length)
  visits.mockRestore()
})

// @requirement PRODUCT.md §20.16.2
// @requirement PRODUCT.md §22.1
it('shares recognized occurrences across documents with the same keyword list', () => {
  let reads = 0
  let roots = countedRoots(30_000, () => reads++)
  const keywords = ['Alex']
  const first: Document = { roots, keywords }
  for (const node of roots) keywordMatcherFor(first).nodeKeywords(node)
  reads = 0

  roots = [...roots]
  roots[0] = { id: '0', text: 'Alex changed', children: [] }
  const second: Document = { roots, keywords }
  const occurrences = roots.reduce((total, node) => total + keywordMatcherFor(second).nodeKeywords(node).length, 0)

  expect(occurrences).toBe(300)
  expect(reads).toBe(0)
})
