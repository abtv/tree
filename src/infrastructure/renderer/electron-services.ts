import type { EditorServices } from '../../application/editor-store'
import { NotesRecoveryRequiredError } from '../../application/editor-store-types'
import { createAttachmentImageCache, decodeAttachmentImage } from './attachment-image-cache'
import { dayNumberOf } from '../../domain/calendar-date'
import { NOTES_REPLACED_MESSAGE } from '../../shared/ipc'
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
 * Runs a write unless writes are suspended. A rejection because the notes were already replaced
 * also suspends writes, since the window is about to reload the imported notes.
 */
async function notesWrite(write: () => Promise<void>): Promise<void> {
  if (notesWritesSuspended) return
  try {
    await write()
  } catch (error) {
    if (error instanceof Error && error.message.includes(NOTES_REPLACED_MESSAGE)) {
      notesWritesSuspended = true
      return
    }
    throw error
  }
}

export function createElectronEditorServices(): EditorServices {
  // The experimental Claude answers setting, kept current from the main process. It reads as off
  // until the main process replies, so an early Cmd+P does nothing rather than asking.
  let agentEnabled = false
  void window.treeApi.getAgentEnabled?.().then(
    (enabled) => (agentEnabled = enabled),
    () => undefined,
  )
  window.treeApi.onAgentEnabledChanged?.((enabled) => (agentEnabled = enabled))
  return {
    ...(window.treeApi.imageToText === undefined ? {} : { imageToText: window.treeApi.imageToText }),
    ...(window.treeApi.askAgent === undefined
      ? {}
      : {
          askAgent: (prompt: string, conversation: string) =>
            window.treeApi.askAgent!(prompt, conversation).catch((error: unknown) => {
              // Electron wraps main-process errors in its own IPC prefix; show only the reason.
              const message = error instanceof Error ? error.message : String(error)
              throw new Error(message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''))
            }),
        }),
    isAgentEnabled: () => agentEnabled,
    now: () => Date.now(),
    workspaceTabs: true,
    ...(window.treeApi.cancelAgent === undefined ? {} : { cancelAgent: window.treeApi.cancelAgent }),
    ...(window.treeApi.onAgentProgress === undefined ? {} : { onAgentProgress: window.treeApi.onAgentProgress }),
    today: () => {
      const date = new Date()
      return dayNumberOf({ year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() })
    },
    async load() {
      try {
        return await window.treeApi.load()
      } catch (error) {
        if (await window.treeApi.isNotesRecoveryRequired?.().catch(() => true)) {
          throw new NotesRecoveryRequiredError(error instanceof Error ? error.message : String(error), { cause: error })
        }
        throw error
      }
    },
    loadEmojiHistory: () => window.treeApi.getEmojiHistory?.() ?? Promise.resolve([]),
    saveEmojiHistory: (names) => window.treeApi.setEmojiHistory?.(names) ?? Promise.resolve(),
    save: async (state) => {
      if (notesWritesSuspended) return
      const encoded = await encodeJson(state)
      await notesWrite(() => window.treeApi.save(encoded))
    },
    ...(window.treeApi.readAttachmentDimensions === undefined
      ? {}
      : { readAttachmentDimensions: window.treeApi.readAttachmentDimensions }),
    readClipboard: () => window.treeApi.readClipboard(),
    writeClipboard: (payload) => window.treeApi.writeClipboard?.(payload) ?? Promise.resolve(),
    writeClipboardContent: (payload) => window.treeApi.writeClipboardContent?.(payload) ?? Promise.resolve(),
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
