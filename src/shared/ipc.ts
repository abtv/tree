import type { PersistedEditorState } from '../domain/document'
import type { AttachmentDimensions } from '../domain/attachment-dimensions'
import type { NotesArchiveProgress, NotesArchiveSummary } from '../application/notes-archive/export-notes'
import type { IncomingNotes, NotesCounts } from '../application/notes-archive/import-notes'
import type { AppearancePreference } from './appearance'

/** Rejects a second notes replacement after the notes were replaced, until the window reloads them. */
export const NOTES_REPLACED_MESSAGE = 'The notes were replaced. Reload the window to continue.'
export const NOTES_RECOVERY_REQUIRED_MESSAGE = 'Restart Tree to complete the notes import.'

/**
 * The result of a save or image write. `replaced` means the write did nothing because the notes were replaced, or
 * because a replacement must be completed at the next start; the renderer then stops writing until the window
 * reloads (`docs/architecture/desktop-data.md` §13.13.3). A failed write rejects instead.
 */
export type NotesWriteResult = 'written' | 'replaced'

export const ipcChannels = {
  imageToText: 'tree:image-to-text',
  getUpdateCommands: 'tree:get-update-commands',
  runUpdateCommand: 'tree:run-update-command',
  firstContentReady: 'tree:first-content-ready',
  dragWindow: 'tree:drag-window',
  getCompactWindow: 'tree:get-compact-window',
  setRendererModalOpen: 'tree:set-renderer-modal-open',
  setAppUpdateBlocked: 'tree:set-app-update-blocked',
  checkAppUpdate: 'tree:check-app-update',
  confirmAppUpdate: 'tree:confirm-app-update',
  quit: 'tree:quit',
  quitWithoutSaving: 'tree:quit-without-saving',
  cancelQuit: 'tree:cancel-quit',
  load: 'tree:load',
  isNotesRecoveryRequired: 'tree:notes-recovery-required',
  save: 'tree:save',
  readClipboard: 'tree:read-clipboard',
  writeClipboard: 'tree:write-clipboard',
  writeClipboardContent: 'tree:write-clipboard-content',
  writeAttachment: 'tree:write-attachment',
  readAttachment: 'tree:read-attachment',
  readAttachmentDimensions: 'tree:read-attachment-dimensions',
  cleanupAttachments: 'tree:cleanup-attachments',
  showEditorContextMenu: 'tree:show-editor-context-menu',
  getAlwaysOnTop: 'tree:get-always-on-top',
  setAlwaysOnTop: 'tree:set-always-on-top',
  getVimEnabled: 'tree:get-vim-enabled',
  setVimEnabled: 'tree:set-vim-enabled',
  getLineNumbers: 'tree:get-line-numbers',
  setLineNumbers: 'tree:set-line-numbers',
  getNoteSize: 'tree:get-note-size',
  setNoteSize: 'tree:set-note-size',
  getAppearance: 'tree:get-appearance',
  setAppearance: 'tree:set-appearance',
  getCommandHistory: 'tree:get-command-history',
  getEmojiHistory: 'tree:get-emoji-history',
  setEmojiHistory: 'tree:set-emoji-history',
  setCommandHistory: 'tree:set-command-history',
  chooseNotesExportDestination: 'tree:notes-choose-export-destination',
  startNotesExport: 'tree:notes-start-export',
  chooseNotesImportArchive: 'tree:notes-choose-import-archive',
  prepareNotesImport: 'tree:notes-prepare-import',
  commitNotesImport: 'tree:notes-commit-import',
  cancelNotesOperation: 'tree:notes-cancel',
  takeNotesImportNotice: 'tree:notes-take-import-notice',
  showReplacedNotesFolder: 'tree:notes-show-replaced-folder',
  setNotesMenuState: 'tree:notes-set-menu-state',
  setOutlineMenuState: 'tree:set-outline-menu-state',
} as const

/** Main-to-renderer notifications: menu commands, preference changes, the quit handshake and notes archive progress. */
export const ipcEvents = {
  updateCommandsChanged: 'tree:update-commands-changed',
  aboutRequested: 'tree:about-requested',
  appUpdateRequested: 'tree:app-update-requested',
  appUpdateFinished: 'tree:app-update-finished',
  alwaysOnTopChanged: 'tree:always-on-top-changed',
  compactWindowChanged: 'tree:compact-window-changed',
  vimEnabledChanged: 'tree:vim-enabled-changed',
  appearanceChanged: 'tree:appearance-changed',
  notesProgress: 'tree:notes-progress',
  notesMenuCommand: 'tree:notes-menu-command',
  searchMenuCommand: 'tree:search-menu-command',
  outlineCommand: 'tree:outline-command',
  quitRequested: 'tree:quit-requested',
  quitFailed: 'tree:quit-failed',
} as const

export type UpdateCommand = 'check-for-updates' | 'download-update' | 'update-app'
export type AppUpdateStatus = number | 'available' | 'ready' | 'failed' | 'download-failed' | 'installing' | null
export type UpdateCommandsState = Record<Exclude<UpdateCommand, 'download-update'>, boolean> & {
  'download-update'?: boolean
  status?: AppUpdateStatus
  version?: string
}

export function isAppUpdateVersion(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 128 && /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(value)
}

/** A notes operation that ended without a result: the user cancelled it or Tree quit. */
export interface NotesOperationCanceled {
  readonly ok: false
  readonly canceled: true
}

export interface NotesOperationFailed {
  readonly ok: false
  readonly canceled?: false
  /** The reason, without the `Export failed.` or `Import failed.` prefix. */
  readonly message: string
}

/** Only the chosen file's name crosses IPC; the main process keeps its path (ADR 0024). */
export type NotesFileChoice = { readonly ok: true; readonly fileName: string } | NotesOperationCanceled

export type NotesExportResult =
  | { readonly ok: true; readonly fileName: string; readonly summary: NotesArchiveSummary }
  | NotesOperationCanceled
  | NotesOperationFailed

export type NotesImportPreparation =
  | {
      readonly ok: true
      readonly fileName: string
      readonly fileBytes: number
      readonly incoming: IncomingNotes
      readonly current: NotesCounts | 'none' | 'invalid'
    }
  | NotesOperationCanceled
  | NotesOperationFailed

export type NotesImportCommit =
  | { readonly ok: true }
  | NotesOperationCanceled
  | (NotesOperationFailed & {
      /** The replacement passed its journal: only a restart can complete it (ADR 0024). */
      readonly restartRequired: boolean
    })

/** The result of a replacement that finished, shown once after the window reloads. */
export interface NotesImportNotice {
  /** Absent when the replacement was completed from an older journal that did not record it. */
  readonly fileName?: string
  /** The Replaced Notes folder as display text, or null when there were no previous notes. */
  readonly replacedFolder: string | null
}

export type { NotesArchiveProgress }

export interface NotesMenuState {
  readonly canInstallUpdate: boolean
  readonly canExport: boolean
  readonly canImport: boolean
}
export type NotesMenuCommand = 'export' | 'import'

export const outlineCommands = [
  'undo',
  'redo',
  'cut',
  'copy',
  'paste',
  'selectAll',
  'below',
  'child',
  'indent',
  'outdent',
  'move',
  'star',
  'strike',
  'copyBranch',
  'cutBranch',
  'pasteBranch',
  'duplicate',
  'delete',
  'archive',
  'commands',
  'help',
] as const
export type OutlineCommand = (typeof outlineCommands)[number]

export function isOutlineCommand(value: unknown): value is OutlineCommand {
  return (outlineCommands as readonly unknown[]).includes(value)
}

export function isOutlineMenuState(value: unknown): value is OutlineCommand[] {
  return (
    Array.isArray(value) &&
    value.length <= outlineCommands.length &&
    new Set(value).size === value.length &&
    Array.from(value).every(isOutlineCommand)
  )
}

/** What a paste reads. A hyperlink comes from the pasted text, so no markup is read (`docs/PRODUCT.md` §13). */
export type ClipboardPayload = { kind: 'text'; text: string } | { kind: 'image'; png: Uint8Array }

export interface ClipboardWritePayload {
  text: string
  html: string
}

export type ClipboardContent = { kind: 'text'; text: string } | { kind: 'image'; attachmentId: string }

export interface EditorContextMenuRequest {
  x: number
  y: number
  canCut: boolean
  canCopy: boolean
  canPaste: boolean
  canSelectAll: boolean
}

export type EditorContextMenuCommand = 'cut' | 'copy' | 'paste' | 'selectAll' | null

/**
 * The desktop preload contract. The preload provides every member except `imageToText`, which exists only on
 * Apple Silicon macOS, so the compiler rejects a preload that misses one.
 */
export interface TreeApi {
  imageToText?: (attachmentId: string) => Promise<string[]>
  getUpdateCommands: () => Promise<UpdateCommandsState>
  runUpdateCommand: (command: UpdateCommand, version?: string) => Promise<void>
  onUpdateCommandsChanged: (listener: (state: UpdateCommandsState) => void) => () => void
  firstContentReady: () => Promise<void>
  /** `start` anchors the window to the cursor; each `move` then follows the cursor from there. */
  dragWindow: (phase: 'start' | 'move') => Promise<void>
  /** Whether Cmd+0 holds the window in its compact placement, which always floats on top. */
  getCompactWindow: () => Promise<boolean>
  onCompactWindowChanged: (listener: (compact: boolean) => void) => () => void
  setRendererModalOpen: (open: boolean) => Promise<void>
  onAboutRequested: (listener: () => void) => () => void
  setAppUpdateBlocked: (blocked: boolean) => Promise<void>
  checkAppUpdate: () => Promise<void>
  confirmAppUpdate: (id: string, saved: boolean) => Promise<void>
  onAppUpdateRequested: (listener: (id: string) => void) => () => void
  onAppUpdateFinished: (listener: (message: string | null) => void) => () => void
  getAppearance: () => Promise<AppearancePreference>
  setAppearance: (value: AppearancePreference) => Promise<void>
  getCommandHistory: () => Promise<string[]>
  getEmojiHistory: () => Promise<string[]>
  setEmojiHistory: (value: readonly string[]) => Promise<void>
  setCommandHistory: (value: string[]) => Promise<void>
  onAppearanceChanged: (listener: (value: AppearancePreference) => void) => () => void
  quit(requestId?: string): Promise<void>
  quitWithoutSaving(): Promise<void>
  cancelQuit(requestId: string): Promise<void>
  onQuitRequested(listener: (requestId: string) => void): () => void
  onQuitFailed(listener: (requestId: string, message: string) => void): () => void
  load(): Promise<unknown | null>
  isNotesRecoveryRequired: () => Promise<boolean>
  /** Electron services send encoded JSON to avoid copying a large object graph through contextBridge. */
  save(state: PersistedEditorState | string): Promise<NotesWriteResult>
  readClipboard(): Promise<ClipboardPayload>
  writeClipboard: (payload: ClipboardWritePayload) => Promise<void>
  writeClipboardContent: (payload: ClipboardContent) => Promise<void>
  writeAttachment(id: string, png: Uint8Array): Promise<NotesWriteResult>
  readAttachment(id: string): Promise<Uint8Array | null>
  /**
   * Reads only the PNG header of each attachment, at most `MAX_ATTACHMENT_SIZE_BATCH` per request. A
   * missing attachment or an unreadable header yields null in its position.
   */
  readAttachmentDimensions: (ids: readonly string[]) => Promise<Array<AttachmentDimensions | null>>
  cleanupAttachments(referencedIds: string[]): Promise<void>
  showEditorContextMenu: (request: EditorContextMenuRequest) => Promise<EditorContextMenuCommand>
  getAlwaysOnTop(): Promise<boolean>
  setAlwaysOnTop(alwaysOnTop: boolean): Promise<void>
  getVimEnabled(): Promise<boolean>
  setVimEnabled(vimEnabled: boolean): Promise<void>
  getLineNumbers(): Promise<boolean>
  setLineNumbers(value: boolean): Promise<void>
  getNoteSize(): Promise<number>
  setNoteSize(value: number): Promise<void>
  /** Fires when the application menu changes the setting, so the renderer can follow it. */
  onAlwaysOnTopChanged: (listener: (alwaysOnTop: boolean) => void) => () => void
  onVimEnabledChanged: (listener: (vimEnabled: boolean) => void) => () => void
  /** Fires when the Edit menu's Search item is chosen. */
  onSearchMenuCommand: (listener: () => void) => () => void
  onOutlineCommand: (listener: (command: OutlineCommand) => void) => () => void
  setOutlineMenuState: (enabled: readonly OutlineCommand[]) => Promise<void>
  /** Notes export and import (PRODUCT §25); one operation runs at a time. */
  chooseNotesExportDestination: () => Promise<NotesFileChoice>
  startNotesExport: () => Promise<NotesExportResult>
  chooseNotesImportArchive: () => Promise<NotesFileChoice>
  prepareNotesImport: () => Promise<NotesImportPreparation>
  commitNotesImport: () => Promise<NotesImportCommit>
  /** Ends the running or prepared operation; its pending request resolves as cancelled. */
  cancelNotesOperation: () => Promise<void>
  takeNotesImportNotice: () => Promise<NotesImportNotice | null>
  showReplacedNotesFolder: () => Promise<void>
  onNotesProgress: (listener: (progress: NotesArchiveProgress) => void) => () => void
  setNotesMenuState: (state: NotesMenuState) => Promise<void>
  onNotesMenuCommand: (listener: (command: NotesMenuCommand) => void) => () => void
}
