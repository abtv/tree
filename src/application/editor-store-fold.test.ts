import { expect, it } from 'vitest'
import { EditorStore, type EditorServices } from './editor-store'
import type { Document, TreeNode } from '../domain/document'

const node = (id: string, text: string, children: TreeNode[] = []): TreeNode => ({ id, text, children })

function services(initial: Document): EditorServices {
  return {
    load: async () => ({
      version: 7,
      document: initial,
      location: { currentParentId: null, selectedNodeId: initial.roots[0]!.id },
      view: { expandedIds: [] },
    }),
    save: async () => undefined,
    readClipboard: async () => ({ kind: 'text', text: '' }),
    writeAttachment: async () => undefined,
    cleanupAttachments: async () => undefined,
  }
}

async function setup(initial: Document): Promise<EditorStore> {
  const store = new EditorStore(services(initial), () => 'new')
  await store.initialize()
  return store
}

// @requirement PRODUCT.md §2.4
it('reports that a Tree fold hides a row only for a displayed row inside the open fold', async () => {
  const store = await setup({
    roots: [node('top', 'top', [node('child', 'child')]), node('side', 'side', [node('nested', 'nested')])],
  })

  expect(store.foldHidesRow('top', 'child')).toBe(false)

  store.toggleExpansion('top')

  expect(store.foldHidesRow('top', 'child')).toBe(true)
  expect(store.foldHidesRow('top', 'side')).toBe(false)
  expect(store.foldHidesRow('top', 'nested')).toBe(false)
  expect(store.foldHidesRow('top', 'missing')).toBe(false)
})
