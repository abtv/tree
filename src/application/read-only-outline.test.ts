import { expect, it } from 'vitest'
import type { TreeNode } from '../domain/document'
import { createOutlineStore } from './read-only-outline'
import { HISTORY_LIMIT } from './editor-history'

const branch = {
  id: 'parent',
  text: 'Parent',
  children: [{ id: 'child', text: 'Child', children: [] }],
}

// @requirement PRODUCT.md §27.6
it('reveals the branch restored by history when Archive reopens, even below another branch', () => {
  const store = createOutlineStore()
  const restored = { id: 'restored', text: 'Restored', children: [] }
  const roots = [branch, restored]
  store.showDeletedNodes([branch], true)
  store.toggleExpansion('parent')
  store.selectNode('child', 2)

  store.showDeletedNodes(roots, false, true)
  store.showDeletedNodes(roots, true)

  expect(store.getSnapshot()).toMatchObject({
    location: { currentParentId: null, selectedNodeId: 'restored' },
    focus: { nodeId: 'restored', cursor: 0 },
    expansion: { expandedIds: new Set(['parent']) },
  })
})

it('leaves the Archive selection and focus unchanged on a repeated publication of the same branches', () => {
  const store = createOutlineStore()
  const roots = [branch]
  store.showDeletedNodes(roots, true)
  store.selectNode('parent', 3)
  const before = store.getSnapshot()

  store.showDeletedNodes(roots, true)

  expect(store.getSnapshot()).toBe(before)
})

// @requirement PRODUCT.md §27.6
it('shows the current branches when Archive reopens in the same update that changed them', () => {
  const store = createOutlineStore()
  const older = { id: 'older', text: 'Older', children: [] }
  const added = { id: 'added', text: 'Added', children: [] }
  const roots = [added, older, branch]
  store.showDeletedNodes([branch], true)
  store.showDeletedNodes([older, branch], false)

  store.showDeletedNodes(roots, true)

  const state = store.getSnapshot()
  expect(state.status === 'ready' ? state.document.roots : state.status).toBe(roots)
})

// @requirement PRODUCT.md §22.1
it.each([false, true])('defers indexing while inside a starred Archive branch (history: %s)', (history) => {
  const store = createOutlineStore()
  const starred: TreeNode = { ...branch, starred: true }
  store.showDeletedNodes([starred], true)
  store.enter(0, 'parent')
  store.selectNode('child', 1)
  let reads = 0
  const added = {
    id: 'added',
    text: 'Added',
    get children() {
      reads++
      return []
    },
  }
  const roots = [added, starred]

  store.showDeletedNodes(roots, false, history)

  expect(reads).toBe(0)

  store.showDeletedNodes(roots, true)

  expect(store.getSnapshot()).toMatchObject({
    location: { currentParentId: history ? null : 'parent', selectedNodeId: history ? 'added' : 'child' },
    focus: { cursor: history ? 0 : 1 },
    expansion: { viewOwnerId: history ? null : 'parent' },
  })
})

// @requirement PRODUCT.md §22.1
it('bounds Archive folds when expanded branches repeatedly move back to notes', () => {
  const store = createOutlineStore()
  const retained = [branch]
  store.showDeletedNodes(retained, true)
  store.toggleExpansion(branch.id)

  for (let i = 0; i <= HISTORY_LIMIT; i++) {
    const id = 'moved-' + i
    const roots: TreeNode[] = [
      { id, text: 'Moved', starred: true, children: [{ id: 'nested-' + i, text: '', children: [] }] },
      branch,
    ]
    store.showDeletedNodes(roots, false)
    store.showDeletedNodes(roots, true)
    store.toggleExpansion(id)
    store.enter(0, id)
    store.showDeletedNodes(retained, false)
    store.showDeletedNodes(retained, true)
  }

  expect(store.getSnapshot()).toMatchObject({
    expansion: { viewOwnerId: null, expandedIds: new Set([branch.id]), otherViews: new Map() },
  })
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §22.1
it('keeps the selected child, offset and folds without indexing background additions', () => {
  const store = createOutlineStore()
  store.showDeletedNodes([branch], true)
  store.toggleExpansion('parent')
  store.selectNode('child', 2)
  let reads = 0
  const added = {
    id: 'new',
    text: 'New',
    get children() {
      reads++
      return [{ id: 'nested', text: 'Nested', children: [] }]
    },
  }
  const roots = [added, branch]

  store.showDeletedNodes(roots, false)

  expect(reads).toBe(0)

  store.showDeletedNodes(roots, true)

  expect(store.getSnapshot()).toMatchObject({
    location: { currentParentId: null, selectedNodeId: 'child' },
    focus: { nodeId: 'child', cursor: 2 },
    expansion: { expandedIds: new Set(['parent']) },
  })
})

// @requirement PRODUCT.md §27.6
it('returns to a surviving heading or the empty outline if the selected branch disappeared', () => {
  const store = createOutlineStore()
  store.showDeletedNodes([branch], true)
  store.enter(0, 'parent')
  store.selectNode('child', 3)
  const roots = [{ ...branch, children: [] }]

  store.showDeletedNodes(roots, false)
  store.showDeletedNodes(roots, true)

  expect(store.getSnapshot()).toMatchObject({
    location: { currentParentId: 'parent', selectedNodeId: 'parent' },
    focus: { nodeId: 'parent', cursor: 0 },
  })

  store.showDeletedNodes(undefined, false)
  store.showDeletedNodes(undefined, true)

  expect(store.getSnapshot()).toMatchObject({
    document: { roots: [{ id: 'empty-trash', text: '', children: [] }] },
    location: { currentParentId: null, selectedNodeId: 'empty-trash' },
    focus: { nodeId: 'empty-trash', cursor: 0 },
  })
})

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
