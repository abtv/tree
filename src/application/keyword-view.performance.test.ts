import { expect, it } from 'vitest'
import type { Document, TreeNode } from '../domain/document'
import { keywordMatcherFor } from '../domain/keywords'
import { COLLAPSED_EXPANSION_STATE } from './expansion-state'
import { keywordViewRows, type KeywordViewState } from './keyword-view'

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
