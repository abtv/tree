import { vi } from 'vitest'
import type { EditorSnapshot, EditorStore, FocusIntent } from '../../application/editor-store'
import type { Document, Location } from '../../domain/document'
import { displayedNodes } from '../../domain/document'
import { COLLAPSED_EXPANSION_STATE, isNodeExpanded } from '../../application/expansion-state'
import { buildVisibleRows } from '../../application/visible-rows'
import { EditorSearch } from '../../application/editor-search'
import { EmojiHistory } from '../../application/emoji-history'
import { KeywordMatcher } from '../../domain/keywords'

/** The public surface of `EditorStore`, without the class's private branding. */
export type EditorStorePublic = { [K in keyof EditorStore]: EditorStore[K] }

/**
 * A snapshot the double may return.
 *
 * It mirrors `EditorSnapshot` but leaves the ready-state fields optional: a focused renderer test
 * exercises one handler path, and the unchecked literals this double replaces supplied only the
 * fields that path reads. In particular, omitting `focus` models "no focus token yet", which is
 * distinct from any fabricated token, and handler paths branch on that difference.
 */
export type EditorStoreSnapshotInput =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | {
      status: 'ready'
      document?: Document
      location?: Location
      focus?: FocusIntent
      structuralVersion?: number
      expansion?: import('../../application/expansion-state').ExpansionState
      agendaNotebook?: import('../../application/agenda-notebook').AgendaNotebook
      saveError?: string
      operationError?: string
      persistenceLocked?: boolean
      quitWithoutSavingPrompt?: boolean
    }

export type EditorStoreDoubleOptions = Omit<Partial<EditorStorePublic>, 'getSnapshot'> & {
  /**
   * The state `getSnapshot` returns. A function is called on every read, so a test can present
   * state it mutates elsewhere. The value is passed through unchanged rather than normalized.
   */
  snapshot?: EditorStoreSnapshotInput | (() => EditorStoreSnapshotInput)
}

const defaultSnapshot: EditorStoreSnapshotInput = { status: 'loading' }

const singleWorkspaceTab = { tabs: [{ id: 0 }], active: 0 }

/**
 * The single test double for `EditorStore`.
 *
 * Every public member is supplied, because the production renderer always passes the real store and
 * a double that omits one makes the suite exercise a path the application never takes. The typed
 * object below fails `npm run typecheck` when a member is added, removed, or renamed on
 * `EditorStore`, so this double cannot silently drift from the class the way the
 * `as unknown as EditorStore` literals it replaces could.
 *
 * Overrides keep the exact mock a test previously wrote; unset members stay benign `vi.fn` spies.
 * `EditorStore` is a class with private state, so no structural object is assignable to it; the
 * final assertion is the one place the nominal gap is crossed, and the typed literal above is what
 * keeps the crossing honest.
 */
export function createEditorStoreDouble(options: EditorStoreDoubleOptions = {}): EditorStore {
  const { snapshot = defaultSnapshot, ...overrides } = options
  const getSnapshot = vi.fn(
    (): EditorSnapshot => (typeof snapshot === 'function' ? snapshot() : snapshot) as EditorSnapshot,
  )

  const double: EditorStorePublic = {
    imageToTextAvailable: false,
    canAskAgent: vi.fn(() => true),
    evaluateWithAgent: vi.fn(() => Promise.resolve()),
    cancelAgentRequest: vi.fn(),
    getWorkspaceTabs: vi.fn(() => singleWorkspaceTab),
    subscribeWorkspaceTabs: vi.fn(() => () => undefined),
    onWorkspaceTabActivation: vi.fn(() => () => undefined),
    openWorkspaceTab: vi.fn(),
    closeWorkspaceTab: vi.fn(() => false),
    toggleWorkspaceTabPin: vi.fn(),
    switchWorkspaceTab: vi.fn(),
    moveWorkspaceTab: vi.fn(),
    reindexAllImages: vi.fn(),
    recordAttachmentDimensions: vi.fn(),
    emojiHistory: new EmojiHistory(undefined, () => undefined),
    initialSearchResults: vi.fn(() => []),
    searchResultCapacity: vi.fn(() => 0),
    starTarget: undefined,
    toggleStarNode: vi.fn(() => false),
    toggleMarkNode: vi.fn(() => false),
    keywordMatcher: vi.fn(() => new KeywordMatcher([])),
    toggleKeyword: vi.fn(() => false),
    toggleKeywordPhrase: vi.fn(() => false),
    keywordRanges: vi.fn(() => []),
    pathKeywordRanges: vi.fn(() => []),
    keywordOccurrence: vi.fn(() => undefined),
    openKeyword: vi.fn(() => false),
    openKeywordSearchResult: vi.fn(),
    selectKeywordHeading: vi.fn(() => false),
    selectFirstKeywordRow: vi.fn(() => false),
    createFromKeywordHeading: vi.fn(() => false),
    getKeywordViewNodes: vi.fn(() => []),
    searchOrigin: vi.fn((offset: number) => ({ nodeId: 'a', offset })),
    searchAll: vi.fn((_query, publish) => {
      publish([])
      return () => undefined
    }),
    openSearchResult: vi.fn(),
    search: new EditorSearch(() => false),
    hideSearch: vi.fn(),
    hideSearchAtPointer: vi.fn(),
    disposeSearch: vi.fn(),
    openAgenda: vi.fn(),
    closeAgenda: vi.fn(),
    showAgendaTab: vi.fn(),
    showRootTab: vi.fn(),
    showTreeTab: vi.fn(),
    selectNotebookDay: vi.fn(),
    getNotebookSections: vi.fn(() => []),
    createNotebookChild: vi.fn(() => false),
    toggleNotebookDay: vi.fn(),
    getSnapshot,
    isPersistenceLocked: vi.fn(() => {
      const state = getSnapshot()
      return state.status === 'ready' && state.persistenceLocked === true
    }),
    subscribe: vi.fn(() => () => undefined),
    getVisibleRows: vi.fn(() => {
      const value = getSnapshot()
      return value.status === 'ready' && value.document !== undefined && value.location !== undefined
        ? buildVisibleRows(
            displayedNodes(value.document, value.location.currentParentId),
            (id) => isNodeExpanded(value.expansion ?? COLLAPSED_EXPANSION_STATE, id),
            value.location.currentParentId,
          )
        : []
    }),
    getRestoredSelectedRowTop: vi.fn(() => undefined),
    registerSelectedRowTopReader: vi.fn(() => () => undefined),
    noteViewportChange: vi.fn(),
    toggleExpansion: vi.fn(),
    foldHidesRow: vi.fn(() => false),
    applyFold: vi.fn(),
    registerPendingEditFinisher: vi.fn(() => () => undefined),
    queueCommandHistoryWrite: vi.fn(),
    flushPersistence: vi.fn(async () => {}),
    reportError: vi.fn(),
    requestQuitWithoutSavingPrompt: vi.fn(),
    dismissQuitWithoutSavingPrompt: vi.fn(),
    initialize: vi.fn(async () => {}),
    selectNode: vi.fn(),
    editText: vi.fn(),
    editContent: vi.fn(),
    replaceTextRange: vi.fn(() => true),
    insertInTextSession: vi.fn(() => true),
    replaceTextRanges: vi.fn(() => true),
    deleteLink: vi.fn(() => false),
    copy: vi.fn(async () => false),
    copyVimContent: vi.fn(async () => false),
    copyVimForest: vi.fn(async () => false),
    cut: vi.fn(async () => false),
    endTextSession: vi.fn(),
    markNextTextEditStandalone: vi.fn(),
    setTextSessionHeld: vi.fn(),
    moveSelection: vi.fn(),
    skipNotebookHeadings: vi.fn(() => 0),
    moveSelectionBoundary: vi.fn(),
    moveHorizontal: vi.fn(() => false),
    enter: vi.fn(),
    leave: vi.fn(),
    navigateToAncestor: vi.fn(),
    navigateToRoot: vi.fn(),
    createSiblingOrFirstChild: vi.fn(),
    createSibling: vi.fn(() => false),
    createChild: vi.fn(() => false),
    createSiblingWithText: vi.fn(),
    createChildWithText: vi.fn(),
    deleteSelected: vi.fn(() => false),
    backspaceAtStart: vi.fn(() => false),
    deleteSiblingRange: vi.fn(() => undefined),
    pasteSubtree: vi.fn(() => false),
    pasteNodeForest: vi.fn(() => false),
    applyNodeVisual: vi.fn(() => undefined),
    shiftNodeVisual: vi.fn(() => false),
    canShiftNodeVisualOutWithinCurrentParent: vi.fn(() => true),
    joinNodes: vi.fn(() => false),
    toggleStrikethrough: vi.fn(() => false),
    deleteEmptySelected: vi.fn(),
    moveSelectedTo: vi.fn(),
    moveNodeTo: vi.fn(),
    moveNodeToParent: vi.fn(() => false),
    paste: vi.fn(async () => {}),
    interruptPendingClipboardEdits: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
  }

  Object.assign(double, overrides)

  return double as EditorStore
}
