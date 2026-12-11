import { expect, it } from 'vitest'
import type { TreeNode } from '../domain/document'
import { createOutlineStore } from './read-only-outline'

// @requirement PRODUCT.md §22.1
it('shows the deleted branches themselves instead of a copy', async () => {
  const roots: TreeNode[] = [
    { id: 'deleted', text: 'Deleted', children: [{ id: 'child', text: 'Child', children: [] }] },
  ]
  const store = createOutlineStore(roots, { currentParentId: null, selectedNodeId: 'deleted' })

  await store.initialize()

  const state = store.getSnapshot()
  expect(state.status === 'ready' ? state.document.roots : state.status).toBe(roots)
})
