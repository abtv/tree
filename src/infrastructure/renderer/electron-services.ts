import type { EditorServices } from '../../application/editor-store'
import { NotesRecoveryRequiredError } from '../../application/editor-store-types'
import { createAttachmentImageCache, decodeAttachmentImage } from './attachment-image-cache'
import type { NotesWriteResult } from '../../shared/ipc'
import { encodeJson } from './encode-json'

export const ATTACHMENT_IMAGE_CACHE_LIMIT = 512 * 1024 * 1024

// Set while an import replaces the notes (PRODUCT §25.3): the old session must not write over them.
let notesWritesSuspended = false

/**
 * Stops document saves, image writes and attachment cleanup from reaching the main process; they
 * resolve without effect. The import dialog blocks editing meanwhile, and pending edits were saved
 * before the suspension began.
 */
export function suspendNotesWrites(): void {
  notesWritesSuspended = true
}

/** Lets writes reach the main process again, after a replacement that did not begin. */
export function resumeNotesWrites(): void {
  notesWritesSuspended = false
}

/**
 * Runs a write unless writes are suspended. A `replaced` result, which the main process gives once the
 * notes were replaced or a replacement awaits recovery, also suspends writes, since the window is about
 * to reload the imported notes.
 */
async function notesWrite(write: () => Promise<NotesWriteResult | void>): Promise<void> {
  if (notesWritesSuspended) return

  if ((await write()) === 'replaced') notesWritesSuspended = true
}

export function createElectronEditorServices(): EditorServices {
  return {
    ...(window.treeApi.imageToText === undefined ? {} : { imageToText: window.treeApi.imageToText }),
    async load() {
      try {
        return await window.treeApi.load()
      } catch (error) {
        if (await window.treeApi.isNotesRecoveryRequired().catch(() => true)) {
          throw new NotesRecoveryRequiredError(error instanceof Error ? error.message : String(error), { cause: error })
        }
        throw error
      }
    },
    loadEmojiHistory: () => window.treeApi.getEmojiHistory(),
    saveEmojiHistory: (names) => window.treeApi.setEmojiHistory(names),
    save: async (state) => {
      if (notesWritesSuspended) return
      const encoded = await encodeJson(state)
      await notesWrite(() => window.treeApi.save(encoded))
    },
    readAttachmentDimensions: window.treeApi.readAttachmentDimensions,
    readClipboard: () => window.treeApi.readClipboard(),
    writeClipboard: (payload) => window.treeApi.writeClipboard(payload),
    writeClipboardContent: (payload) => window.treeApi.writeClipboardContent(payload),
    writeAttachment: (id, png) => notesWrite(() => window.treeApi.writeAttachment(id, png)),
    cleanupAttachments: (referencedIds) => notesWrite(() => window.treeApi.cleanupAttachments(referencedIds)),
  }
}

export function readAttachment(id: string): Promise<Uint8Array | null> {
  return window.treeApi.readAttachment(id)
}

export const attachmentImageCache = createAttachmentImageCache(
  readAttachment,
  decodeAttachmentImage,
  ATTACHMENT_IMAGE_CACHE_LIMIT,
)
