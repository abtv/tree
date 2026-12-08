import type { EditorServices } from '../application/editor-store-types'
import type { EditorStore } from '../application/editor-store'
import type { TreeApi } from '../shared/ipc'
import { isAppearancePreference, type AppearancePreference } from '../shared/appearance'
import {
  collectAttachmentIds,
  requireNode,
  serializeState,
  validatePersistedState,
  type Document,
  type PersistedEditorState,
} from '../domain/document'
import { readEditableContent } from '../renderer/editor-dom'
import { extractClipboardLinks } from '../shared/clipboard-links'
import { MAX_ATTACHMENT_BYTES } from '../shared/attachment-limits'
import { readPngDimensions } from '../shared/png-validation'
import type { AttachmentDimensions } from '../domain/attachment-dimensions'
import { sameDocumentExceptAttachmentSizes } from '../domain/attachment-size-enrichment'
import { applyAppearance } from './appearance'
import { validatePngAttachment } from './attachment-validation'
import { isAndroid, isIPhoneOrIPad } from './device'
import {
  deleteUnreferencedImages,
  discardStagedImages,
  openDatabase,
  readValue,
  sweepStagedImages,
} from './storage-schema'

const status = (text: string) => {
  document.getElementById('prototype-save-status')!.textContent = text
  const problem = document.getElementById('prototype-problem')!
  problem.hidden = text === 'Saving…' || text === 'Saved locally in this browser' || text === 'Editing — not saved yet'
  problem.textContent = problem.hidden ? '' : text
}

/** Storage operations of the editing session that the Data menu needs (PRODUCT §24.4). */
export interface DataSession {
  /** Fired only after a head transaction completes successfully; no document is copied. */
  onSaved(listener: () => void): () => void
  /** Makes later saves and writes fail until the returned function resumes them. */
  suspendWrites(): () => void
  /** Removes the images that an unfinished import stored. */
  discardStagedImages(): Promise<void>
}

export async function installBrowserPrototype(): Promise<{
  services: EditorServices
  vimAvailable: boolean
  data: DataSession
  connect(store: EditorStore): void
}> {
  if (window.top !== window.self) throw new Error('Open the prototype directly, outside a frame.')
  if (!navigator.locks) throw new Error('This prototype needs browser Web Locks support.')
  let active = false
  let release: (() => void) | undefined
  await new Promise<void>((resolve, reject) => {
    void navigator.locks
      .request('tree-browser-prototype-writer', { ifAvailable: true }, async (lock) => {
        if (!lock) {
          reject(new Error('Tree is already open in another tab. Close that tab, then reload here.'))
          return
        }
        active = true
        resolve()
        await new Promise<void>((done) => {
          release = done
        })
      })
      .catch(reject)
  })
  let db: Awaited<ReturnType<typeof openDatabase>>
  try {
    db = await openDatabase()
  } catch (cause) {
    throw new Error(
      'Tree could not open local storage. Reload this tab to try again. To use Tree in another tab, close this tab first.',
      { cause },
    )
  }
  // Only this writer tab may remove what an earlier, unfinished import stored (PRODUCT §24.4).
  await sweepStagedImages(db).catch(() => {})
  // While an import replaces the stored notes, this session must not write them (PRODUCT §24.4).
  let suspended = false
  // The keep-set of each running cleanup; see `cleanupAttachments`.
  const runningCleanups = new Set<Set<string>>()
  const savedListeners = new Set<() => void>()
  const guard = () => {
    if (!active || suspended) throw new Error('This editing session is no longer active. Reload the page.')
  }
  const read = <T>(store: string, key: string): Promise<T | undefined> => readValue<T>(db, store, key)
  const write = (store: string, key: string, value: unknown): Promise<void> =>
    new Promise((resolve, reject) => {
      guard()
      const tx = db.transaction(store, 'readwrite', { durability: 'strict' })
      tx.objectStore(store).put(value, key)
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? new Error('Local save failed.'))
      tx.onerror = () => {}
    })
  let store: EditorStore | undefined
  let pendingEdit = false
  let pendingDocumentWrites = 0
  let savedDocument: Document | undefined
  let saveFailed = false
  let lastInput: HTMLElement | undefined
  const hasBufferedEdit = () => {
    const state = store?.getSnapshot()
    const focused = document.activeElement
    if (focused instanceof HTMLElement && focused.matches('.node-input')) lastInput = focused
    const input = lastInput
    if (state?.status !== 'ready' || input === undefined || !input.isConnected) return false
    const nodeId =
      input.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId ??
      (input.matches('.current-parent-input') ? state.location.currentParentId : state.location.selectedNodeId)
    if (nodeId === null) return true
    const text = input instanceof HTMLTextAreaElement ? input.value : readEditableContent(input).text
    try {
      return text !== requireNode(state.document, nodeId).node.text
    } catch {
      return false
    }
  }
  const hasUnsavedEdits = (buffered = hasBufferedEdit()) => {
    const state = store?.getSnapshot()
    return (
      state?.status === 'ready' &&
      (buffered ||
        pendingEdit ||
        pendingDocumentWrites > 0 ||
        !sameDocumentExceptAttachmentSizes(state.document, savedDocument))
    )
  }
  const updateStatus = () => {
    if (store?.getSnapshot().status !== 'ready') return
    const buffered = hasBufferedEdit()
    status(
      saveFailed
        ? 'Save failed — keep this tab open'
        : buffered
          ? 'Editing — not saved yet'
          : hasUnsavedEdits(buffered)
            ? 'Saving…'
            : 'Saved locally in this browser',
    )
  }
  const vimAvailable = !isIPhoneOrIPad(navigator) && !isAndroid(navigator)
  let vimEnabled = vimAvailable && ((await read<boolean>('preferences', 'vim')) ?? false)
  let lineNumbers = (await read<unknown>('preferences', 'line-numbers')) === true
  document.getElementById('prototype-vim-controls')!.hidden = !vimAvailable
  const savedAppearance = await read<unknown>('preferences', 'appearance')
  let appearance: AppearancePreference = isAppearancePreference(savedAppearance) ? savedAppearance : 'system'
  applyAppearance(appearance)
  const appearanceListeners = new Set<(value: AppearancePreference) => void>()
  const vimListeners = new Set<(value: boolean) => void>()
  const updateVim = () => document.getElementById('prototype-vim')!.setAttribute('aria-pressed', String(vimEnabled))
  updateVim()
  const flush = async () => {
    try {
      await store?.flushPersistence()
      return true
    } catch (error) {
      status('Save failed — keep this tab open')
      store?.reportError(error)
      return false
    }
  }
  const services: EditorServices = {
    onPendingEditsChanged(pending) {
      pendingEdit = pending
      updateStatus()
    },
    loadEmojiHistory: async () => (await read<unknown>('preferences', 'emoji-history')) ?? [],
    saveEmojiHistory: (names) => write('preferences', 'emoji-history', names),
    async load() {
      const saved = await read<unknown>('document', 'head')
      if (saved !== undefined) {
        const parsed = validatePersistedState(saved)
        status('Saved locally in this browser')
        return parsed
      }
      const initial = serializeState(
        {
          roots: [
            { id: 'welcome', text: 'Welcome to Tree — edit this line', children: [] },
            {
              id: 'project',
              text: 'A project',
              children: [
                { id: 'first', text: 'First step', children: [] },
                { id: 'second', text: 'Second step', children: [] },
              ],
            },
            { id: 'today', text: 'Open Agenda to make a daily note', children: [] },
          ],
        },
        { currentParentId: null, selectedNodeId: 'welcome' },
        { expandedIds: ['project'] },
      )
      await write('document', 'head', initial)
      status('Saved locally in this browser')
      return initial
    },
    async save(value) {
      // A previous transaction can replace the durable document after Undo restores it on screen.
      const changesDocument =
        pendingDocumentWrites > 0 || !sameDocumentExceptAttachmentSizes(value.document, savedDocument)
      if (changesDocument) pendingDocumentWrites++
      status('Saving…')
      try {
        await write('document', 'head', value)
        for (const listener of savedListeners) listener()
        savedDocument = value.document
        saveFailed = false
      } catch (error) {
        saveFailed = true
        status('Save failed — keep this tab open')
        throw error
      } finally {
        if (changesDocument) pendingDocumentWrites--
        updateStatus()
      }
    },
    async readClipboard() {
      const items = await navigator.clipboard.read()
      for (const item of items)
        if (item.types.includes('image/png')) {
          const blob = await item.getType('image/png')
          if (blob.size > MAX_ATTACHMENT_BYTES) throw new Error('Clipboard image is too large (maximum 25 MiB).')
          return { kind: 'image', png: new Uint8Array(await blob.arrayBuffer()) }
        }
      const textItem = items.find((item) => item.types.includes('text/plain'))
      const text = textItem ? await (await textItem.getType('text/plain')).text() : ''
      const htmlItem = items.find((item) => item.types.includes('text/html'))
      const html = htmlItem ? await (await htmlItem.getType('text/html')).text() : ''
      return { kind: 'text', text, links: extractClipboardLinks(html, text) }
    },
    writeClipboard: (payload) =>
      navigator.clipboard.write([
        new ClipboardItem({
          'text/plain': new Blob([payload.text], { type: 'text/plain' }),
          'text/html': new Blob([payload.html], { type: 'text/html' }),
        }),
      ]),
    async writeClipboardContent(payload) {
      if (payload.kind === 'text') {
        await navigator.clipboard.writeText(payload.text)
        return
      }
      // Start the clipboard request during the user's command. Safari can lose
      // activation across the IndexedDB read, so supply the image as a promise.
      const image = read<Uint8Array>('blobs', payload.attachmentId).then((bytes) => {
        if (!bytes) throw new Error('Image could not be loaded.')
        return new Blob([bytes.slice()], { type: 'image/png' })
      })
      // Observe failure immediately, before the clipboard implementation consumes the data.
      // Keep the original rejected promise so the write still fails without replacing the clipboard.
      void image.catch(() => {})
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })])
      } catch (error) {
        // WebKit can wrap a rejected data promise in AbortError. Keep the
        // original image-load failure when that caused the clipboard rejection.
        await image
        throw error
      }
    },
    async writeAttachment(id, bytes) {
      for (const keep of runningCleanups) keep.add(id)
      await validatePngAttachment(bytes)
      await write('blobs', id, bytes)
    },
    async readAttachmentDimensions(ids) {
      // IndexedDB returns the whole stored value; only its header is parsed, one image at a time.
      const sizes: Array<AttachmentDimensions | null> = []
      for (const id of ids) {
        const bytes = await read<Uint8Array>('blobs', id)
        sizes.push(bytes === undefined ? null : (readPngDimensions(bytes) ?? null))
      }
      return sizes
    },
    async cleanupAttachments(referencedIds) {
      // While an import replaces the notes, the session's references describe the old notes, not the imported images.
      if (!active || suspended) return
      // A running export, backup, import or restore keeps every image: the next cleanup trigger, at the latest the
      // next launch, retries (`docs/architecture/browser.md` §13.18).
      // The deletion decides inside its own transaction, later than the caller took `referencedIds`. A paste that
      // writes its image in between is not referenced yet, so every write that starts during the cleanup is kept.
      const keep = new Set(referencedIds)
      runningCleanups.add(keep)
      try {
        await deleteUnreferencedImages(db, keep, (head) => collectAttachmentIds(validatePersistedState(head).document))
      } finally {
        runningCleanups.delete(keep)
      }
    },
  }
  const noSubscription = () => () => {}
  const api: TreeApi = {
    ...services,
    // The browser suspends its own writes while an import replaces the notes, so a write here is never `replaced`.
    save: async (state: PersistedEditorState) => {
      await services.save(state)
      return 'written'
    },
    writeAttachment: async (id, png) => {
      await services.writeAttachment(id, png)
      return 'written'
    },
    readAttachment: async (id) => (await read<Uint8Array>('blobs', id)) ?? null,
    async getAlwaysOnTop() {
      return false
    },
    async setAlwaysOnTop() {
      throw new Error('Float on Top is unavailable in the browser.')
    },
    async getVimEnabled() {
      return vimEnabled
    },
    async getLineNumbers() {
      return lineNumbers
    },
    async setLineNumbers(value) {
      await write('preferences', 'line-numbers', value)
      lineNumbers = value
    },
    async setVimEnabled(value) {
      if (!vimAvailable) return
      await write('preferences', 'vim', value)
      vimEnabled = value
      updateVim()
      for (const listener of vimListeners) listener(value)
    },
    onVimEnabledChanged(listener) {
      vimListeners.add(listener)
      return () => {
        vimListeners.delete(listener)
      }
    },
    async getAppearance() {
      return appearance
    },
    async setAppearance(value) {
      await write('preferences', 'appearance', value)
      appearance = value
      applyAppearance(value)
      for (const listener of appearanceListeners) listener(value)
    },
    onAppearanceChanged(listener) {
      appearanceListeners.add(listener)
      return () => {
        appearanceListeners.delete(listener)
      }
    },
    async getCommandHistory() {
      return (await read<string[]>('preferences', 'commands')) ?? []
    },
    setCommandHistory: (value) => write('preferences', 'commands', value),
    async quit() {
      if ((await flush()) && !hasUnsavedEdits()) window.close()
    },
    async quitWithoutSaving() {
      throw new Error('Close the browser tab to leave the prototype.')
    },
    onQuitRequested: noSubscription,
    onQuitFailed: noSubscription,
  }
  window.treeApi = api
  db.onversionchange = () => {
    active = false
    db.close()
    release?.()
    location.reload()
  }
  window.addEventListener('pagehide', () => {
    active = false
    db.close()
    release?.()
  })
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) location.reload()
  })
  window.addEventListener('beforeunload', (event) => {
    // An import flushed this session before suspending it, then replaced the notes and reloads.
    if (suspended) return
    if (hasUnsavedEdits()) {
      event.preventDefault()
      event.returnValue = ''
      if (active) void flush()
    }
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && active) void flush()
  })
  for (const event of ['input', 'keydown', 'compositionend']) {
    document.addEventListener(event, () => queueMicrotask(updateStatus))
  }
  return {
    vimAvailable,
    services,
    data: {
      onSaved(listener) {
        savedListeners.add(listener)
        return () => {
          savedListeners.delete(listener)
        }
      },
      suspendWrites() {
        suspended = true
        return () => {
          suspended = false
        }
      },
      discardStagedImages: () => discardStagedImages(db),
    },
    connect(editor) {
      store = editor
      editor.subscribe(() => {
        const state = editor.getSnapshot()
        if (state.status !== 'ready') return
        if (savedDocument === undefined) savedDocument = state.document
        updateStatus()
      })
    },
  }
}
