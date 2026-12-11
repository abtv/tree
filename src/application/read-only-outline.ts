import { serializeState, type Location, type TreeNode } from '../domain/document'
import { EditorStore } from './editor-store'

export function createOutlineStore(
  roots: readonly TreeNode[],
  location: Location,
  expandedIds: readonly string[] = [],
): EditorStore {
  return new EditorStore(
    {
      readOnly: true,
      load: async () => serializeState({ roots }, location, { expandedIds }),
      save: async () => undefined,
      cleanupAttachments: async () => undefined,
      writeAttachment: async () => undefined,
      readClipboard: async () => ({ kind: 'text', text: '' }),
    },
    () => {
      throw new Error('A read-only outline cannot create a node.')
    },
  )
}
