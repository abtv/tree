import { expect, it } from 'vitest'
import { searchScope } from './search-scope'

const document = {
  roots: [
    { id: 'a', text: 'heading', children: [{ id: 'b', text: 'child', children: [] }] },
    { id: 'c', text: 'sibling', children: [] },
  ],
}

it('includes current parent first and all descendants without folds or siblings', () => {
  expect([...searchScope(document, { parentId: 'a' })]).toEqual([
    { nodeId: 'a', text: 'heading' },
    { nodeId: 'b', text: 'child' },
  ])
  expect([...searchScope(document, { parentId: 'missing' })].filter(Boolean)).toEqual([])
})
