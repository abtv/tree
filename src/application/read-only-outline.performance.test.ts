import { expect, it } from 'vitest'
import type { Location, TreeNode } from '../domain/document'
import { EditorStore } from './editor-store'
import { createOutlineStore } from './read-only-outline'

const ROOTS = 1_000
const CHILDREN = 40

/** An archive larger than the former limit, with 41,000 nodes in all. */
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

async function fastestOpening(open: () => () => Promise<void> | void): Promise<number> {
  let fastest = Infinity
  for (let run = 0; run < 3; run += 1) {
    const initialize = open()
    const start = performance.now()
    await initialize()
    fastest = Math.min(fastest, performance.now() - start)
  }
  return fastest
}

// @requirement PRODUCT.md §22.1
it('opens a large archive in less time than loading the same branches from a file', async () => {
  const roots = deletedBranches()
  const location = { currentParentId: null, selectedNodeId: roots[0]!.id }
  // Every deletion gives Archive a new list that shares the earlier branches.
  const openTrash = () => {
    const store = createOutlineStore()
    const branches = roots.slice()
    return () => store.showDeletedNodes(branches, true)
  }
  const openFile = () => {
    const store = storeFromFile(roots, location)
    return () => store.initialize()
  }
  await fastestOpening(openTrash)
  await fastestOpening(openFile)

  const fromFile = await fastestOpening(openFile)
  const trash = await fastestOpening(openTrash)

  expect(trash).toBeLessThan(fromFile * 0.75)
})
