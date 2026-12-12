import { expect, it } from 'vitest'
import type { TreeNode } from '../domain/document'
import { createOutlineStore } from './read-only-outline'

// @requirement PRODUCT.md §22.1
it('defers indexing a restored inactive outline until the first visit', () => {
  let reads = 0
  const roots: TreeNode[] = [
    {
      id: 'deleted',
      text: 'Deleted',
      get children() {
        reads++
        return []
      },
    },
  ]
  const store = createOutlineStore()

  store.showDeletedNodes(roots, false)

  expect(reads).toBe(0)

  store.showDeletedNodes(roots, true)

  expect(reads).toBeGreaterThan(0)
})

// @requirement PRODUCT.md §22.1
it('shows the deleted branches themselves instead of a copy', () => {
  const roots: TreeNode[] = [
    { id: 'deleted', text: 'Deleted', children: [{ id: 'child', text: 'Child', children: [] }] },
  ]
  const store = createOutlineStore()

  store.showDeletedNodes(roots, true)

  const state = store.getSnapshot()
  expect(state.status === 'ready' ? state.document.roots : state.status).toBe(roots)
})
