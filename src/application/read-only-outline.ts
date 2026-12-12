import { EditorStore } from './editor-store'

/** The notes store supplies immutable roots directly through showDeletedNodes. */
export function createOutlineStore(): EditorStore {
  return new EditorStore(
    {
      readOnly: true,
      load: async () => null,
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
