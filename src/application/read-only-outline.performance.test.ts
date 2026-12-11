import { expect, it } from 'vitest'
import type { Location, TreeNode } from '../domain/document'
import { EditorStore } from './editor-store'
import { createOutlineStore } from './read-only-outline'

const ROOTS = 500
const CHILDREN = 40

/** A full Trash: 500 deleted roots with 40 lines each, 20,500 nodes in all. */
function deletedBranches(): TreeNode[] {
  return Array.from({ length: ROOTS }, (_, root) => ({
    id: `deleted-${root}`,
    text: `Deleted branch ${root}`,
    children: Array.from({ length: CHILDREN }, (_, child) => ({
      id: `line-${root}-${child}`,
      text: `Line ${child} of deleted branch ${root}`,
      children: [],
    })),
  }))
}

/** The same notes as a file holds them, opened by a read-only store. */
function storeFromFile(roots: readonly TreeNode[], location: Location): EditorStore {
  const file = JSON.parse(
    JSON.stringify({ version: 7, document: { roots }, location, view: { expandedIds: [] } }),
  ) as unknown
  return new EditorStore(
    {
      readOnly: true,
      load: async () => file,
      save: async () => undefined,
      cleanupAttachments: async () => undefined,
      writeAttachment: async () => undefined,
      readClipboard: async () => ({ kind: 'text', text: '' }),
    },
    () => 'unused',
  )
}

async function fastestOpening(open: () => EditorStore): Promise<number> {
  let fastest = Infinity
  for (let run = 0; run < 3; run += 1) {
    const store = open()
    const start = performance.now()
    await store.initialize()
    fastest = Math.min(fastest, performance.now() - start)
  }
  return fastest
}

// @requirement PRODUCT.md §22.1
it('opens a full Trash in less time than loading the same branches from a file', async () => {
  const roots = deletedBranches()
  const location = { currentParentId: null, selectedNodeId: roots[0]!.id }
  // Every deletion gives Trash a new list that shares the earlier branches.
  const openTrash = () => createOutlineStore(roots.slice(), location)
  const openFile = () => storeFromFile(roots, location)
  await fastestOpening(openTrash)
  await fastestOpening(openFile)

  const fromFile = await fastestOpening(openFile)
  const trash = await fastestOpening(openTrash)

  // Measured on an M-series Mac: about 6.3 ms against 4.2 ms while Trash was copied, 2.7 ms against 4.9 ms after.
  expect(trash).toBeLessThan(fromFile * 0.75)
})
