import type { AttachmentId, Document, Location, NodeId, PersistedEditorState } from '../domain/document'
import type { AgentAnswer, ClipboardContent, ClipboardPayload, ClipboardWritePayload } from '../shared/ipc'
import type { AttachmentDimensions } from '../domain/attachment-dimensions'
import type { ExpansionState } from './expansion-state'
import type { DayNumber } from '../domain/calendar-date'
import type { AgendaNotebook } from './agenda-notebook'
import type { KeywordViewState } from './keyword-view'

export type ClipboardValue = ClipboardPayload

/** Opening the notes must finish a committed replacement before another archive can replace them. */
export class NotesRecoveryRequiredError extends Error {}

export interface EditorServices {
  /** A transient reference document supports navigation and search but never saves or edits notes. */
  readOnly?: boolean
  /** The host shows workspace tabs (`docs/PRODUCT.md` §27), so Agenda has a tab of its own (§23.1). */
  workspaceTabs?: boolean
  /** A cut or paste can still change the document after its platform I/O finishes. */
  onPendingEditsChanged?(pending: boolean): void
  imageToText?(attachmentId: AttachmentId): Promise<string[]>
  /** Asks the local Claude Code and resolves with its answer (`docs/PRODUCT.md` §28). */
  askAgent?(prompt: string, conversation: string): Promise<AgentAnswer>
  /** Whether the experimental Claude answers setting is on. */
  isAgentEnabled?(): boolean
  cancelAgent?(conversation: string): Promise<void>
  /** Milliseconds since the epoch, for the elapsed time of Claude requests. */
  now?(): number
  onAgentProgress?(listener: (conversation: string, activity: string) => void): () => void
  loadEmojiHistory?(): Promise<unknown>
  saveEmojiHistory?(names: readonly string[]): Promise<void>
  today?(): DayNumber
  load(): Promise<unknown | null>
  save(state: PersistedEditorState): Promise<void>
  readClipboard(): Promise<ClipboardValue>
  writeClipboard?: (payload: ClipboardWritePayload) => Promise<void>
  writeClipboardContent?: (payload: ClipboardContent) => Promise<void>
  writeAttachment(id: AttachmentId, png: Uint8Array): Promise<void>
  /** Reads the PNG header sizes of up to `MAX_ATTACHMENT_SIZE_BATCH` attachments; null when unreadable. */
  readAttachmentDimensions?(ids: readonly AttachmentId[]): Promise<Array<AttachmentDimensions | null>>
  cleanupAttachments(referencedIds: AttachmentId[]): Promise<void>
}

/** A pending Claude request: the question node and what Claude reports doing. */
export interface AgentRequestView {
  readonly conversation: string
  readonly nodeId: NodeId
  /** The workspace tab the request was sent from; only that tab shows its status. */
  readonly tabId: number
  /** When the request was sent, from `EditorServices.now`; 0 without a clock. */
  readonly startedAt: number
  readonly activity?: string
}

export interface Clock {
  setTimeout(callback: () => void, milliseconds: number): unknown
  clearTimeout(handle: unknown): void
}

export interface FocusIntent {
  /** Reveal a caret line, or the change site of a successful undo or redo. */
  readonly revealLine?: boolean | 'history'
  /** Selecting a Search result must not move a row that is already fully visible. */
  readonly revealOnlyIfNeeded?: true
  /** The destination tab's last scroll offset, applied before revealing a different Search selection. */
  readonly restoreViewportTop?: number
  /** Going back: place the row at this distance from the top of the window (`docs/PRODUCT.md` §7.1). */
  readonly returnRowTop?: number
  nodeId: NodeId
  cursor: number
  token: number
}

export type EditorSnapshot =
  | { status: 'loading' }
  | { status: 'error'; message: string; notesRecoveryRequired?: true; operationError?: string }
  | {
      status: 'ready'
      document: Document
      location: Location
      focus: FocusIntent
      structuralVersion: number
      expansion: ExpansionState
      agendaNotebook?: AgendaNotebook
      keywordView?: KeywordViewState
      saveError?: string
      operationError?: string
      /** The Claude requests still running, oldest first. */
      agentRequests?: readonly AgentRequestView[]
      /** Short Claude notices by workspace tab id; each clears after a few seconds. */
      agentNotices?: Readonly<Record<number, string>>
      persistenceLocked?: boolean
      quitWithoutSavingPrompt?: boolean
    }

export const systemClock: Clock = {
  setTimeout: (callback, milliseconds) => globalThis.setTimeout(callback, milliseconds),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
}
