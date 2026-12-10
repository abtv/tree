import { expect, it } from 'vitest'
import { searchScope } from './search-scope'

const document = {
  roots: [
    { id: 'a', text: 'heading', children: [{ id: 'b', text: 'child', children: [] }] },
    { id: 'c', text: 'sibling', children: [] },
  ],
}

it('includes current parent first and all descendants without folds or siblings', () => {
  expect([...searchScope(document, { kind: 'tree', parentId: 'a' })]).toEqual([
    { nodeId: 'a', text: 'heading' },
    { nodeId: 'b', text: 'child' },
  ])
  expect([...searchScope(document, { kind: 'tree', parentId: 'missing' })].filter(Boolean)).toEqual([])
})

// @requirement PRODUCT.md §20.16.4
it('includes the listed rows in display order and skips a row the document no longer has', () => {
  const rows = [...searchScope(document, { kind: 'rows', nodeIds: ['c', 'missing', 'b'] })].filter(Boolean)

  expect(rows).toEqual([
    { nodeId: 'c', text: 'sibling' },
    { nodeId: 'b', text: 'child' },
  ])
})
