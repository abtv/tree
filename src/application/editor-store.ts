import {
  attachmentSummary,
  buildNodeIndex,
  collectAttachmentIds,
  createInitialDocument,
  createLastChild,
  displayedNodes,
  deleteLink,
  editNodeContent,
  insertSubtreeSiblings,
  isValidLocation,
  locateNode,
  normalizeVisibleLocation,
  parsePersistedState,
  replaceLinkedText,
  replaceLinkedTextRanges,
  replayLinkedTextSplices,
  removeTextRange,
  requireNode,
  toggleMarkNode,
  toggleStrikethrough,
  toggleStarNode,
  type AttachmentId,
  type AttachmentReference,
  type Document,
  type LinkedTextEdit,
  type LinkRange,
  type Location,
  type NodeId,
  type PersistedWorkspaceTabs,
  type TreeNode,
} from '../domain/document'
import { agentAnswerOutline, agentUsageSummary } from '../domain/agent-answer'
import { CUT_CONFLICT_ERROR, GENERIC_OPERATION_ERROR, PASTE_CONFLICT_ERROR } from '../domain/product-messages'
import type { ClipboardContent } from '../shared/ipc'
import { readPngDimensions } from '../shared/png-validation'
import { MAX_ATTACHMENT_SIZE_BATCH } from '../shared/attachment-limits'
import { isValidAttachmentDimensions, type AttachmentDimensions } from '../domain/attachment-dimensions'
import {
  attachmentIdsWithoutDimensions,
  attachmentSizeEnrichment,
  type AttachmentSizeMode,
} from '../domain/attachment-size-enrichment'
import { vimForestClipboardContent } from './vim-clipboard-content'
import { clipboardSelectionTransition, imagePasteTransition, textPasteTransition } from './editor-clipboard-transitions'
import {
  ancestorNavigationTransition,
  createFirstChildTransition,
  createSiblingTransition,
  createSiblingOrFirstChildTransition,
  deleteEmptySelectedTransition,
  deletePreviousEmptyTransition,
  joinPreviousTextTransition,
  deleteSelectedTransition,
  deleteSiblingRangeTransition,
  enterTransition,
  leaveTransition,
  moveHorizontalTransition,
  moveNodeToParentTransition,
  moveNodeTransition,
  moveSelectionTransition,
  moveSelectionBoundaryTransition,
  openBelowTransition,
  pasteSubtreeTransition,
  type LocationTransition,
  type SiblingInsertionPosition,
  type StructuralTransition,
} from './editor-command-transitions'
import { clipboardIntroducesLink, nodeContent, sameNodeContent } from './editor-content-changes'
import { EditorHistory } from './editor-history'
import { EditorRuntimeState, type ReadySnapshot } from './editor-runtime-state'
import { EditorSearch } from './editor-search'
import type { SearchDestination, SearchPosition } from './search-executor'
import {
  forwardJoinTransition,
  isPasteIntoSourceDescendant,
  nodeVisualShiftIsAtCurrentParentBoundary,
  nodeVisualJoinTransition,
  nodeVisualShiftTransition,
  nodeVisualTransition,
  pasteNodeForestTransition,
  type NodeForest,
  type NodeVisualCommand,
} from './editor-node-visual-transitions'
import { EditorSaveScheduler, type SaveSchedulerResult } from './editor-save-scheduler'
import { changeSiteFocus } from './editor-undo-focus'
import { EditorTextSession } from './editor-text-session'
import { markedAndStarredNodes } from './starred-nodes'
import { countDocumentNodes } from './node-count'
import {
  NotesRecoveryRequiredError,
  systemClock,
  type AgentRequestView,
  type Clock,
  type EditorServices,
  type FocusIntent,
} from './editor-store-types'
import { countInsertedWords, countPastedWords, DEFAULT_SAVE_TIMING, type SaveTiming } from './save-policy'
import {
  applyNodeFold,
  activateExpansionView,
  collapseActiveView,
  collapseForest,
  COLLAPSED_EXPANSION_STATE,
  expandForest,
  expandNode,
  expansionFromViews,
  isNodeExpanded,
  savedExpansionViews,
  toggleNodeExpansion,
  type ExpansionState,
  type NodeFoldCommand,
} from './expansion-state'
import { departedViewOwners, releaseViews } from './expansion-view-retention'
import { buildVisibleRows, type VisibleRow } from './visible-rows'
import { AgendaFoldMemory } from './agenda-fold-memory'
import {
  advanceNotebookHeadings,
  agendaNotebookSection,
  agendaNotebookSections,
  notebookWeekReturn,
  settleAgendaNotebook,
  type AgendaNotebook,
  type AgendaNotebookSection,
} from './agenda-notebook'
import {
  closeWorkspaceTab,
  moveWorkspaceTab,
  openWorkspaceTab,
  persistedWorkspaceTabs,
  recentWorkspacePlace,
  recentWorkspaceTab,
  restoredWorkspaceTabs,
  SINGLE_WORKSPACE_TAB,
  switchWorkspaceTab,
  toggleWorkspaceTabPin,
  type WorkspaceTabPlace,
  type WorkspaceTabs,
} from './workspace-tabs'
import {
  agendaDayOfNode,
  agendaParentId,
  agendaRootOf,
  dayFromAgendaId,
  withAgendaDay,
} from '../domain/document-agenda'
import { ReturnPositions } from './return-positions'
import { adjacentAgendaDay, agendaWeekStart } from './agenda-state'
import { dayNumberOf, type DayNumber } from '../domain/calendar-date'
import { moveCharacterOffset } from '../domain/text-characters'
import { EmojiHistory } from './emoji-history'
import { runGlobalSearch } from './node-search'
import { allKeywordResults, withKeywordResults, type SearchResult } from './keyword-search'
import { pathKeywords, pathText } from './node-result'
import { imageSearchTextEnrichment } from '../domain/image-search-text'
import { ImageToTextQueue } from './image-to-text-queue'
import { canRepeatVimForest } from '../domain/vim-repeat-limits'
import {
  findKeyword,
  keywordAt,
  keywordKey,
  keywordMatcherFor,
  type KeywordMatcher,
  type KeywordRange,
  keywordPhraseAt,
  nodesWithKeyword,
  toggleKeyword,
} from '../domain/keywords'
import {
  createdRoots,
  departedKeywordMembers,
  keywordRowIds,
  keywordViewNodes,
  keywordViewRows,
  openKeywordView,
  releaseKeywordMembers,
  type KeywordViewState,
} from './keyword-view'

export type { ClipboardValue, Clock, EditorServices, EditorSnapshot, FocusIntent } from './editor-store-types'
export type { NodeForest, NodeVisualCommand } from './editor-node-visual-transitions'

// Before the notes load there are no keywords to recognize.
const NO_DOCUMENT: Document = { roots: [] }

// Long enough to gather the images of one screen as they finish decoding.
const ATTACHMENT_SIZE_BATCH_DELAY_MS = 100

/** Claude requests of the whole application at once (`docs/PRODUCT.md` §28.3). */
const MAX_AGENT_REQUESTS = 4
const AGENT_NOTICE_MILLISECONDS = 5000
/** Usage summaries and errors stay longer: they carry more to read. */
const AGENT_USAGE_MILLISECONDS = 10_000

// Document nodes are immutable. Retain their text and links without retaining the subtree.
function pasteContent({ text, links = [] }: TreeNode) {
  return { text, links }
}

interface PendingClipboardEdit {
  readonly kind: 'cut' | 'paste'
  readonly nodeId: NodeId
  readonly order: number
  // Starting a local editing draft invalidates the original target even before its text is committed.
  expected: ReturnType<typeof pasteContent> | undefined
}

interface WorkspaceTabDestination {
  readonly state: ReadySnapshot
  readonly changedStructure: boolean
  /** Some commands use the settled destination as the base for the place they finally reveal. */
  readonly resolveFinalPlace?: ((state: ReadySnapshot) => ReadySnapshot) | undefined
  /** Installing a saved place also changes the persisted location when used without desktop tab saving. */
  readonly persistLocation?: true
}

interface WorkspaceTabActivation {
  readonly returnPositions: ReturnPositions
  readonly destination: WorkspaceTabDestination | undefined
}

export class EditorStore {
  public readonly emojiHistory: EmojiHistory
  private readonly agendaFoldMemory = new AgendaFoldMemory()
  // Each workspace tab keeps its own return positions; the active tab's are here (`docs/PRODUCT.md` §27.3).
  private returnPositions = new ReturnPositions()
  private workspaceTabs: WorkspaceTabs = SINGLE_WORKSPACE_TAB
  private nextWorkspaceTabId = 1
  private workspaceTabLeaves = 0
  private readonly workspaceTabListeners = new Set<() => void>()
  private readonly workspaceTabActivationListeners = new Set<() => void>()
  private visibleRowsCache:
    | {
        document: Document
        parentId: NodeId | null
        expansion: ExpansionState
        keywordView: KeywordViewState | undefined
        rows: readonly VisibleRow[]
      }
    | undefined
  private readonly searchOwner = new EditorSearch((destination) => this.revealSearchDestination(destination))
  public readonly search: Pick<
    EditorSearch,
    | 'subscribe'
    | 'onJump'
    | 'getResult'
    | 'begin'
    | 'edit'
    | 'cancelDraft'
    | 'confirm'
    | 'interruptNavigation'
    | 'navigate'
  > & { readonly session: Pick<EditorSearch['session'], 'getSnapshot'> } = this.searchOwner
  private readonly runtime = new EditorRuntimeState(
    (state) => {
      this.imageToTextQueue.reconcile(state.document)
      const treeLocation = state.agendaNotebook?.origin.location ?? state.location
      this.returnPositions.retainPath(
        state.document,
        treeLocation.currentParentId,
        state.structuralVersion,
        state.keywordView?.origin.location,
      )
      // Updating Find can notify a subscriber that immediately enters a different tab.
      this.searchOwner.update(state)
    },
    (next, previous) => {
      const notebook = next.agendaNotebook
      if (
        notebook !== undefined &&
        previous.status === 'ready' &&
        previous.focus.token !== next.focus.token &&
        (previous.agendaNotebook === notebook || !notebook.headingSelected)
      )
        next.agendaNotebook = settleAgendaNotebook(next.document, next.location, notebook, {
          notebook: previous.agendaNotebook,
          location: previous.location,
          cursor: previous.focus.cursor,
        })
      this.searchOwner.closeFoldsLeavingScope(next, previous)
      this.retainListedRows(next, previous)
    },
  )
  // History records only the published document, so departing owners come from the published views. The
  // listed nodes of an open keyword view depart the same way, so the view forgets them with their views.
  private readonly history = new EditorHistory(attachmentSummary, (recorded, replacement) => {
    const state = this.runtime.ready()
    const owners = departedViewOwners(state.expansion, recorded, replacement)
    const members =
      state.keywordView === undefined ? [] : departedKeywordMembers(state.keywordView, recorded, replacement)
    const inactiveMembers = this.departedWorkspaceKeywordMembers(recorded, replacement)
    if (inactiveMembers.length === 0) return members.length === 0 ? owners : [...owners, ...members]
    return [...new Set([...owners, ...members, ...inactiveMembers])]
  })
  private readonly imageToTextQueue = new ImageToTextQueue()
  private readonly pendingAttachmentIds = new Set<AttachmentId>()
  // Decoded image sizes that differ from the stored ones, applied together after a short delay.
  private readonly pendingAttachmentSizes = new Map<AttachmentId, AttachmentDimensions>()
  private attachmentSizeTimer: unknown
  private readonly clock: Clock
  private readonly textSession: EditorTextSession
  private readonly saveScheduler: EditorSaveScheduler
  private readonly pendingEditFinishers = new Set<() => boolean>()
  private pendingCommandHistoryWrite: Promise<void> | undefined
  private pendingClipboardOperation: Promise<void> | undefined
  private readonly pendingClipboardEdits = new Set<PendingClipboardEdit>()
  private clipboardEditOrder = 0
  private readonly pendingEdits = new Set<Promise<void>>()
  private readonly editSeals = new Set<AbortSignal>()
  // Where the selected row sits in the window lives outside the snapshot: it changes on every scroll
  // frame and no rendered state depends on it. The renderer measures it; the store reads it when it
  // captures state for a save, so every save carries the live value.
  private selectedRowTop: number | undefined
  private restoredSelectedRowTop: number | undefined
  private readSelectedRowTop: (() => number | undefined) | undefined
  private readWorkspaceViewportTop: (() => number | undefined) | undefined
  public constructor(
    private readonly services: EditorServices,
    private readonly createId: () => string,
    clock: Clock = systemClock,
    saveTiming: SaveTiming = DEFAULT_SAVE_TIMING,
  ) {
    this.clock = clock
    this.emojiHistory = new EmojiHistory(services.saveEmojiHistory?.bind(services), (error) => this.reportError(error))
    this.textSession = new EditorTextSession(clock)
    this.saveScheduler = new EditorSaveScheduler(
      services,
      clock,
      {
        currentState: () => {
          const state = this.runtime.snapshot
          // Normal callers request saves only after initialization; retain this guard for
          // unavailable state rather than exposing the scheduler's callback publicly.
          if (state.status !== 'ready') return undefined
          this.captureTreeRowTop(state)
          const { expandedIds, starredExpandedIds } = savedExpansionViews(this.searchOwner.persistentExpansion(state))
          const selectedRowTop = this.selectedRowTop
          const agendaFolds = this.agendaFoldMemory.persisted
          const workspaceTabs =
            this.services.workspaceTabs === true
              ? persistedWorkspaceTabs(this.workspaceTabs, savedActiveView(state), (notebook) =>
                  this.notebookOrigin(state, notebook),
                )
              : undefined
          const view = {
            expandedIds,
            starredExpandedIds,
            ...(selectedRowTop === undefined ? {} : { selectedRowTop }),
            ...(agendaFolds === undefined ? {} : { agendaFolds }),
            ...(workspaceTabs === undefined ? {} : { workspaceTabs }),
          }
          const keywordOrigin = state.keywordView?.origin.location
          const location =
            keywordOrigin !== undefined && isValidLocation(state.document, keywordOrigin)
              ? keywordOrigin
              : state.agendaNotebook !== undefined
                ? this.notebookOrigin(state, state.agendaNotebook)
                : state.location
          return { document: state.document, location, view }
        },
        referencedAttachmentIds: () => this.referencedAttachmentIds(),
        isPersistenceLocked: () => this.isPersistenceLocked(),
        onPersistenceResult: (result) => this.handlePersistenceResult(result),
      },
      saveTiming,
    )
  }

  public getSnapshot = this.runtime.getSnapshot

  public subscribe = this.runtime.subscribe

  public initialSearchResults(): readonly SearchResult[] {
    const state = this.runtime.ready()
    return withKeywordResults(markedAndStarredNodes(state.document), allKeywordResults(state.document.keywords))
  }

  /** The largest possible Search result count, which sizes the stable result counter. */
  public searchResultCapacity(): number {
    const { document } = this.runtime.ready()
    return countDocumentNodes(document) + (document.keywords?.length ?? 0)
  }

  public get starTarget(): TreeNode | undefined {
    const state = this.getSnapshot()
    if (state.status !== 'ready' || this.isPersistenceLocked()) return undefined
    // The keyword heading is not a node, like an Agenda row without one.
    if (state.keywordView?.headingSelected === true || state.agendaNotebook?.headingSelected === true) return undefined
    return locateNode(state.document, state.location.selectedNodeId)?.node
  }

  public toggleStarNode(): boolean {
    const target = this.starTarget
    if (target === undefined) return false
    this.finishPendingEdits()
    this.endTextSession()
    const state = this.runtime.ready()
    this.applyStructural(toggleStarNode(state.document, target.id), state.location, state.focus)
    return true
  }

  /** Marks or unmarks the node `starTarget` names (`docs/PRODUCT.md` §2.7). */
  public toggleMarkNode(): boolean {
    const target = this.starTarget
    if (target === undefined) return false
    this.finishPendingEdits()
    this.endTextSession()
    const state = this.runtime.ready()
    this.applyStructural(toggleMarkNode(state.document, target.id), state.location, state.focus)
    return true
  }

  /** The recognizer of the current document's keywords; rebuilt only when the keyword list changes. */
  public keywordMatcher(): KeywordMatcher {
    const state = this.runtime.snapshot
    return keywordMatcherFor(state.status === 'ready' ? state.document : NO_DOCUMENT)
  }

  /**
   * Adds the phrase under the caret or selection as a keyword, or removes the keyword whose occurrence
   * contains the caret or ends at a collapsed caret. Returns false when there is no word to mark.
   */
  public toggleKeyword(nodeId: NodeId, start: number, end: number): boolean {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return false
    const node = locateNode(state.document, nodeId)?.node
    if (node === undefined) return false
    const ranges = this.keywordMatcher().nodeKeywords(node)
    const caret = Math.min(start, end)
    // A selection of at most one whole character, as editor motions count it, stands on that character
    // (§20.16.1). A collapsed caret just after an occurrence is on it, as it is on the word it follows
    // when marking.
    const oneCharacter = Math.max(start, end) <= moveCharacterOffset(node.text, caret, 1)
    const occurrence = !oneCharacter
      ? undefined
      : (keywordAt(ranges, caret) ?? (start === end ? keywordAt(ranges, caret - 1) : undefined))
    const phrase = occurrence === undefined ? keywordPhraseAt(node.text, start, end) : occurrence.key
    return phrase !== undefined && this.toggleKeywordPhrase(phrase)
  }

  /**
   * Keyword occurrences in a node's displayed text, outside its hyperlinks, or none when
   * `text` is not the node's own text, such as a substitute label.
   */
  public keywordRanges(nodeId: NodeId, text: string): readonly KeywordRange[] {
    const state = this.runtime.snapshot
    if (state.status !== 'ready') return []
    const node = locateNode(state.document, nodeId)?.node
    return node === undefined || node.text !== text ? [] : this.keywordMatcher().nodeKeywords(node)
  }

  /**
   * Keyword occurrences in a Search path, as each ancestor shows them outside its hyperlinks, or none
   * when `path` is not the current path to `parentId`.
   */
  public pathKeywordRanges(parentId: NodeId | undefined, path: string): readonly KeywordRange[] {
    const state = this.runtime.snapshot
    if (state.status !== 'ready' || parentId === undefined) return []
    const located = locateNode(state.document, parentId)
    if (located === undefined) return []
    const ancestors = [...located.ancestors, located.node]
    return pathText(ancestors) === path ? pathKeywords(ancestors, this.keywordMatcher()) : []
  }

  /** The keyword occurrence at `offset` in a node, if any. */
  public keywordOccurrence(nodeId: NodeId, offset: number): string | undefined {
    const state = this.runtime.snapshot
    if (state.status !== 'ready') return undefined
    const node = locateNode(state.document, nodeId)?.node
    return node === undefined ? undefined : keywordAt(this.keywordMatcher().nodeKeywords(node), offset)?.key
  }

  /** Removes or adds the keyword with this phrase as one undoable change, such as from the keyword heading. */
  public toggleKeywordPhrase(phrase: string): boolean {
    if (this.isPersistenceLocked()) return false
    this.finishPendingEdits()
    this.endTextSession()
    const state = this.runtime.ready()
    const next = toggleKeyword(state.document, phrase)
    if (next === state.document) return false
    return this.applyStructural(next, state.location, state.focus)
  }

  /**
   * Opens a keyword as the current parent of every node that contains it (Tree only). A keyword that no
   * node mentions opens with only its heading, which then holds the selection.
   */
  public openKeyword(key: string, cursor?: number): boolean {
    const previous = this.runtime.ready()
    const label = findKeyword(previous.document, key)
    if (label === undefined) return false
    // A keyword view lists Tree nodes, so opening one from Agenda first returns to Tree.
    this.captureTreeRowTop(previous)
    const fromAgenda = previous.agendaNotebook !== undefined
    this.closeAgenda()
    const state = this.runtime.ready()
    this.endTextSession()
    // The renderer supplies the live Tree caret, which the last focus intent does not follow while typing.
    // From Agenda that caret belongs to an Agenda row; the restored focus holds Agenda's saved Tree caret.
    const originCursor = fromAgenda ? state.focus.cursor : (cursor ?? state.focus.cursor)
    // Reopening the keyword of a view that Search opened leaves that view in its tab (`docs/PRODUCT.md` §27.3).
    const kept = state.keywordView?.keepInWorkspaceTab === true && state.keywordView.key === key
    this.runtime.replaceReady(this.keywordState(state, key, label, originCursor, kept), true)
    // Another keyword opened in place replaces a kept view, which the tab no longer reopens after a restart.
    this.markSavedKeywordChange(state)
    return true
  }

  /** Marks a pending change when the keyword the active tab reopens after a restart differs from `previous`'s. */
  private markSavedKeywordChange(previous: ReadySnapshot): void {
    if (this.services.workspaceTabs !== true) return
    if (savedActiveView(previous).keyword !== savedActiveView(this.runtime.ready()).keyword) this.markPersistedChange()
  }

  /** Opens a keyword from desktop Search, reusing its tab if it is still open. */
  public openKeywordSearchResult(key: string, cursor?: number): void {
    this.finishPendingEdits()
    const state = this.runtime.ready()
    const label = findKeyword(state.document, key)
    if (label === undefined) return
    this.endTextSession()
    this.hideSearch()
    const current = this.runtime.ready()
    const leavingCursor = cursor ?? current.focus.cursor

    if (current.keywordView?.key === key) {
      const kept = current.keywordView.keepInWorkspaceTab
        ? current
        : { ...current, keywordView: { ...current.keywordView, keepInWorkspaceTab: true as const } }
      if (!current.keywordView.headingSelected)
        this.runtime.replaceReady(this.revealSearchSelection(kept, current.location, leavingCursor))
      else if (kept !== current) this.runtime.replaceReady(kept)
      // Search keeps a view that was opened in place, so the tab now reopens it after a restart.
      this.markSavedKeywordChange(current)
      return
    }

    const existing = recentWorkspacePlace(this.workspaceTabs, (place) => place.keyword?.view.key === key)
    if (existing !== undefined) {
      this.switchWorkspaceTab(existing, leavingCursor)
      return
    }

    this.captureTreeRowTop(current)
    const notebook = current.agendaNotebook
    const tree = notebook === undefined ? current : this.treeStateFromAgenda(current, notebook)
    this.openWorkspaceTabFrom(current, leavingCursor, {
      state: this.keywordState(tree, key, label, notebook === undefined ? leavingCursor : tree.focus.cursor, true),
      changedStructure: true,
    })
  }

  private keywordState(
    state: ReadySnapshot,
    key: string,
    label: string,
    cursor: number,
    keepInWorkspaceTab = false,
  ): ReadySnapshot {
    const members = nodesWithKeyword(state.document, key)
    const origin = state.keywordView?.origin ?? { location: state.location, cursor }
    const view = openKeywordView(state.document, key, label, origin, members, keepInWorkspaceTab)
    // The heading is not a node: the location keeps a valid node while the heading holds the selection.
    const selectedNodeId = members[0]?.id ?? state.location.selectedNodeId
    return {
      ...state,
      keywordView: view,
      location: { currentParentId: null, selectedNodeId },
      focus: this.runtime.newFocus(selectedNodeId, 0),
    }
  }

  /** Moves the selection to the keyword heading of an open keyword view. */
  public selectKeywordHeading(): boolean {
    const state = this.runtime.ready()
    const view = state.keywordView
    if (view === undefined) return false
    this.endTextSession()
    this.runtime.replaceReady({
      ...state,
      keywordView: { ...view, headingSelected: true },
      focus: this.runtime.newFocus(state.location.selectedNodeId, 0),
    })
    return true
  }

  /** From the keyword heading, selects the first listed row, if any. */
  public selectFirstKeywordRow(cursor = 0): boolean {
    const state = this.runtime.ready()
    if (state.keywordView === undefined) return false
    const first = this.getVisibleRows()[0]?.node
    if (first === undefined) return false
    this.selectNode(first.id, Math.min(cursor, first.text.length))
    return true
  }

  /**
   * Creates a node from the keyword heading: a child of a keyword is a node that mentions it, so the new
   * last root node starts with the keyword and a space, with the caret after them.
   */
  public createFromKeywordHeading(): boolean {
    const state = this.runtime.ready()
    const view = state.keywordView
    if (view === undefined || this.isPersistenceLocked()) return false
    const id = this.createId()
    const text = `${view.label} `
    const document = createLastChild(state.document, null, id, text)
    this.endTextSession()
    const applied = this.applyStructural(
      document,
      { currentParentId: null, selectedNodeId: id },
      this.runtime.newFocus(id, text.length),
    )
    if (applied) this.noteChange(countInsertedWords('', text), false)
    return applied
  }

  /** The folds that govern the displayed list: the keyword view's own, or Tree's. */
  private displayedExpansion(state: ReadySnapshot): ExpansionState {
    return state.keywordView?.expansion ?? state.expansion
  }

  /**
   * Whether the selected node would stop showing as a row under these keyword view folds. A node with
   * an occurrence of its own keeps a row when its parent folds, whether or not it was listed at opening.
   */
  private keywordSelectionHidden(state: ReadySnapshot, view: KeywordViewState, expansion: ExpansionState): boolean {
    if (view.headingSelected) return false
    const rows = keywordRowIds(keywordViewRows(state.document, { ...view, expansion }))
    return !rows.has(state.location.selectedNodeId)
  }

  /**
   * Whether toggling the fold of `foldId` hides the displayed row of `nodeId`. Only a collapse hides rows,
   * and only rows inside the collapsing node; in a keyword view a listed descendant keeps its own row.
   */
  public foldHidesRow(foldId: NodeId, nodeId: NodeId): boolean {
    const state = this.runtime.ready()
    if (!isNodeExpanded(this.displayedExpansion(state), foldId)) return false
    const located = locateNode(state.document, nodeId)
    if (located === undefined || !located.ancestors.some((ancestor) => ancestor.id === foldId)) return false
    const view = state.keywordView
    if (view === undefined) return true
    const expansion = toggleNodeExpansion(view.expansion, foldId)
    return !keywordRowIds(keywordViewRows(state.document, { ...view, expansion })).has(nodeId)
  }

  /** Publishes a fold change to the keyword view's own folds, which are never saved. */
  private replaceKeywordExpansion(state: ReadySnapshot, expansion: ExpansionState, location?: Location): void {
    const view = state.keywordView!
    if (expansion === view.expansion && location === undefined) return
    this.runtime.replaceReady({
      ...state,
      keywordView: { ...view, expansion },
      ...(location === undefined || location.selectedNodeId === state.location.selectedNodeId
        ? {}
        : { location, focus: this.runtime.newFocus(location.selectedNodeId, 0) }),
    })
  }

  /** Leaves an open keyword view for the location it was opened from. */
  private closeKeywordView(): boolean {
    const state = this.runtime.ready()
    const view = state.keywordView
    if (view === undefined) return false
    this.endTextSession()
    const tree = { ...state }
    delete tree.keywordView
    const valid = isValidLocation(state.document, view.origin.location)
    const location = valid ? view.origin.location : state.location
    this.runtime.replaceReady(
      {
        ...tree,
        location,
        focus: this.runtime.newFocus(location.selectedNodeId, valid ? view.origin.cursor : 0),
      },
      true,
    )
    return true
  }

  public searchAll(query: string, publish: (results: readonly SearchResult[]) => void): () => void {
    if (query === '') {
      publish([])
      return () => undefined
    }
    const state = this.runtime.ready()
    return runGlobalSearch(state.document, query, publish)
  }

  public openAgenda(cursor?: number): void {
    const state = this.runtime.ready()
    if (state.agendaNotebook !== undefined) return
    this.runtime.replaceReady(this.openingAgendaState(state, cursor))
  }

  private openingAgendaState(state: ReadySnapshot, cursor?: number): ReadySnapshot {
    // Agenda opened in a keyword view returns to where the view was opened, as leaving the view does
    // (§20.16.4). The view's rows are not the origin's, so their position is not measured.
    const keywordOrigin = state.keywordView?.origin
    const origin =
      keywordOrigin !== undefined && isValidLocation(state.document, keywordOrigin.location) ? keywordOrigin : undefined
    this.captureTreeRowTop(state)
    this.endTextSession()
    return this.notebookDayState(
      state,
      this.weekOfToday(
        this.agendaToday(),
        origin?.location ?? state.location,
        origin?.cursor ?? cursor ?? state.focus.cursor,
      ),
    )
  }

  /** Agenda as it opens: the week of Today with the heading selected and the remembered day folds. */
  private weekOfToday(today: DayNumber, origin: Location, cursor: number): AgendaNotebook {
    return {
      today,
      day: today,
      mode: 'week',
      headingSelected: true,
      collapsedDays: new Set(this.agendaFoldMemory.persisted?.days),
      origin: { location: origin, cursor },
    }
  }

  public closeAgenda(): void {
    const state = this.runtime.ready()
    if (state.agendaNotebook === undefined) return
    this.endTextSession()
    this.runtime.replaceReady(this.treeStateFromAgenda(state, state.agendaNotebook))
  }

  private treeStateFromAgenda(state: ReadySnapshot, notebook: AgendaNotebook): ReadySnapshot {
    const tree = { ...state }
    delete tree.agendaNotebook
    const location = this.notebookOrigin(state, notebook)
    return {
      ...tree,
      location,
      focus: this.runtime.newFocus(
        location.selectedNodeId,
        location.selectedNodeId === notebook.origin.location.selectedNodeId ? notebook.origin.cursor : 0,
      ),
    }
  }

  public getWorkspaceTabs = (): WorkspaceTabs => this.workspaceTabs

  public subscribeWorkspaceTabs = (listener: () => void): (() => void) => {
    this.workspaceTabListeners.add(listener)
    return () => this.workspaceTabListeners.delete(listener)
  }

  /** Lets the editor end its current input mode after pending edits finish and before a different tab is installed. */
  public onWorkspaceTabActivation = (listener: () => void): (() => void) => {
    this.workspaceTabActivationListeners.add(listener)
    return () => this.workspaceTabActivationListeners.delete(listener)
  }

  /**
   * Opens a workspace tab at the current place, after the active tab, and activates it
   * (`docs/PRODUCT.md` §27.1). Only one tab shows Agenda, so a tab opened from Agenda shows its Tree
   * origin. `cursor` is the live caret of the tab being left.
   */
  public openWorkspaceTab(cursor: number): void {
    this.finishPendingEdits()
    this.endTextSession()
    const state = this.runtime.ready()
    const destination =
      state.agendaNotebook === undefined
        ? undefined
        : { state: this.treeStateFromAgenda(state, state.agendaNotebook), changedStructure: false }
    this.openWorkspaceTabFrom(state, cursor, destination)
  }

  /**
   * Show Agenda on desktop (`docs/PRODUCT.md` §23.1): activates the tab that shows Agenda, or opens
   * Agenda in a new tab after the active one. `cursor` is the live caret of the tab being left.
   */
  public showAgendaTab(cursor: number): void {
    if (this.runtime.ready().agendaNotebook !== undefined) return
    const agenda = recentWorkspaceTab(this.workspaceTabs, true)
    if (agenda !== undefined) {
      this.switchWorkspaceTab(agenda, cursor)
      return
    }

    this.finishPendingEdits()
    const state = this.runtime.ready()
    this.openWorkspaceTabFrom(state, cursor, { state: this.openingAgendaState(state, cursor), changedStructure: false })
  }

  public showRootTab(cursor: number): void {
    const state = this.runtime.ready()
    const isRoot = (place: Pick<ReadySnapshot, 'location' | 'agendaNotebook'>) =>
      place.agendaNotebook === undefined &&
      (place.location.currentParentId === null ||
        locateNode(state.document, place.location.currentParentId) === undefined)
    if (state.keywordView === undefined && isRoot(state)) return

    const existing = recentWorkspacePlace(this.workspaceTabs, (place) => place.keyword === undefined && isRoot(place))
    if (existing !== undefined) {
      this.switchWorkspaceTab(existing, cursor)
      return
    }

    this.finishPendingEdits()
    this.endTextSession()
    const current = this.runtime.ready()
    const root = current.document.roots[0]
    if (root === undefined) return
    const origin =
      current.agendaNotebook === undefined
        ? (current.keywordView?.origin.location ?? current.location)
        : this.notebookOrigin(current, current.agendaNotebook)
    const location = isValidLocation(current.document, origin)
      ? (ancestorNavigationTransition(current.document, origin, null)?.location ?? origin)
      : { currentParentId: null, selectedNodeId: root.id }
    this.openWorkspaceTabFrom(current, cursor, {
      state: this.searchResultState(current, current, location, undefined, false),
      changedStructure: true,
      persistLocation: true,
    })
  }

  /**
   * Show Tree on desktop (`docs/PRODUCT.md` §23.1): activates the most recently active Tree tab and
   * keeps the Agenda tab. When Agenda is the only tab, it returns to its Tree origin in place.
   */
  public showTreeTab(cursor: number): void {
    if (this.runtime.ready().agendaNotebook === undefined) return
    const tree = recentWorkspaceTab(this.workspaceTabs, false)
    if (tree === undefined) this.closeAgenda()
    else this.switchWorkspaceTab(tree, cursor)
  }

  private openWorkspaceTabFrom(state: ReadySnapshot, cursor: number, destination?: WorkspaceTabDestination): void {
    const leaving = this.captureWorkspacePlace(state, cursor)
    const next = openWorkspaceTab(this.workspaceTabs, this.nextWorkspaceTabId++, leaving)
    this.publishWorkspaceTabs(next, { returnPositions: this.returnPositions.copy(), destination })
  }

  /**
   * Closes a workspace tab, by default the active one (`docs/PRODUCT.md` §27.1). The last tab and a pinned
   * tab stay (§27.5); a refused close leaves pending edits and the text session untouched.
   */
  public closeWorkspaceTab(index = this.workspaceTabs.active): boolean {
    if (this.workspaceTabs.tabs.length < 2 || this.workspaceTabs.tabs[index]?.pinned === true) return false
    if (index === this.workspaceTabs.active) {
      this.finishPendingEdits()
      this.endTextSession()
    }
    const closed = closeWorkspaceTab(this.workspaceTabs, index)
    if (closed === undefined) return false
    if (closed.show === undefined) this.publishWorkspaceTabs(closed.tabs)
    else this.enterWorkspaceTab(this.runtime.ready(), closed.tabs, closed.show)
    return true
  }

  /** Activates another workspace tab (`docs/PRODUCT.md` §27.2). `cursor` is the live caret of the tab being left. */
  public switchWorkspaceTab(index: number, cursor: number): void {
    if (index === this.workspaceTabs.active || index < 0 || index >= this.workspaceTabs.tabs.length) return
    this.finishPendingEdits()
    this.endTextSession()
    const state = this.runtime.ready()
    const switched = switchWorkspaceTab(this.workspaceTabs, index, this.captureWorkspacePlace(state, cursor))
    if (switched === undefined) return
    this.enterWorkspaceTab(state, switched.tabs, switched.show)
  }

  /**
   * Pins a workspace tab, or unpins it when it is pinned (`docs/PRODUCT.md` §27.5); by default the active
   * tab. The pin changes nothing in the document or the tab's place, so no edit is finished.
   */
  public toggleWorkspaceTabPin(index = this.workspaceTabs.active): void {
    const toggled = toggleWorkspaceTabPin(this.workspaceTabs, index)
    if (toggled !== this.workspaceTabs) this.publishWorkspaceTabs(toggled)
  }

  /** Moves a workspace tab to another position; the same tab stays active. */
  public moveWorkspaceTab(from: number, to: number): void {
    const moved = moveWorkspaceTab(this.workspaceTabs, from, to)
    if (moved !== this.workspaceTabs) this.publishWorkspaceTabs(moved)
  }

  /**
   * Installs the active place and tab list before notifying either set of subscribers. List-only changes
   * keep the editor snapshot. Persisted changes wait for the next ordinary save (`docs/PRODUCT.md` §16.1).
   */
  private publishWorkspaceTabs(next: WorkspaceTabs, activation?: WorkspaceTabActivation): void {
    const destination = activation?.destination
    if (next.tabs[next.active]!.id !== this.workspaceTabs.tabs[this.workspaceTabs.active]!.id)
      this.workspaceTabActivationListeners.forEach((listener) => listener())
    if (destination !== undefined) {
      this.runtime.installReady(destination.state, destination.changedStructure)
      if (destination.resolveFinalPlace !== undefined)
        this.runtime.installReady(destination.resolveFinalPlace(this.runtime.ready()), true)
    }
    if (activation !== undefined) this.returnPositions = activation.returnPositions
    this.workspaceTabs = next
    if (this.services.workspaceTabs === true || destination?.persistLocation === true) this.markPersistedChange()
    if (destination !== undefined) this.runtime.emit()
    this.emitWorkspaceTabs()
  }

  private emitWorkspaceTabs(): void {
    this.workspaceTabListeners.forEach((listener) => listener())
  }

  private captureWorkspacePlace(state: ReadySnapshot, cursor: number): WorkspaceTabPlace {
    const keywordOrigin = state.keywordView?.origin
    const fromKeywordView = keywordOrigin !== undefined && isValidLocation(state.document, keywordOrigin.location)
    const rowTop = this.treeRowTop(state)
    const viewportTop =
      state.agendaNotebook === undefined && state.keywordView === undefined
        ? this.readWorkspaceViewportTop?.()
        : undefined
    const keyword = this.captureWorkspaceKeyword(state, cursor)
    return {
      location: fromKeywordView ? keywordOrigin.location : state.location,
      cursor: fromKeywordView ? keywordOrigin.cursor : cursor,
      ...(state.agendaNotebook === undefined ? {} : { agendaNotebook: state.agendaNotebook }),
      ...(keyword === undefined ? {} : { keyword }),
      ...(rowTop === undefined || !Number.isFinite(rowTop) ? {} : { rowTop }),
      ...(viewportTop === undefined || !Number.isFinite(viewportTop) ? {} : { viewportTop }),
      returnPositions: this.returnPositions,
      leftOrder: this.workspaceTabLeaves++,
    }
  }

  private captureWorkspaceKeyword(state: ReadySnapshot, cursor: number): WorkspaceTabPlace['keyword'] {
    const view = state.keywordView
    if (view?.keepInWorkspaceTab !== true) return undefined
    // Matches that appeared while another tab was active became listed when this view returned.
    const additions = keywordViewNodes(state.document, view).filter(({ id }) => !view.members.has(id))
    const members = additions.length === 0 ? view.members : new Set([...view.members, ...additions.map(({ id }) => id)])
    return {
      // Do not retain the previous document through the active view's row cache.
      view: { ...view, members },
      selectedNodeId: state.location.selectedNodeId,
      cursor,
      rowTop: this.readSelectedRowTop?.(),
    }
  }

  /**
   * Shows a stored tab place over the current document (`docs/PRODUCT.md` §27.3). Another tab may have
   * changed the document or the shared folds meanwhile: a place that is no longer valid keeps its current
   * parent with the heading selected while that parent exists, and otherwise shows the top level; a
   * selection that a fold now hides moves to its nearest displayed ancestor (§2.4).
   */
  private enterWorkspaceTab(
    state: ReadySnapshot,
    tabs: WorkspaceTabs,
    place: WorkspaceTabPlace,
    resolveFinalPlace?: (state: ReadySnapshot) => ReadySnapshot,
  ): void {
    this.publishWorkspaceTabs(tabs, {
      returnPositions: place.returnPositions,
      destination: {
        state: this.workspacePlaceState(state, place),
        changedStructure: true,
        resolveFinalPlace,
        persistLocation: true,
      },
    })
  }

  private workspacePlaceState(state: ReadySnapshot, place: WorkspaceTabPlace): ReadySnapshot {
    const base = { ...state }
    delete base.keywordView
    delete base.agendaNotebook
    if (place.keyword !== undefined) return this.workspaceKeywordState(base, place.keyword)
    const valid = isValidLocation(state.document, place.location)
    // Agenda shows the actual today, even when the tab was left before midnight.
    const notebook =
      place.agendaNotebook === undefined ? undefined : { ...place.agendaNotebook, today: this.agendaToday() }
    // The note the tab showed is gone, as when Undo in another tab removed it: show its date's heading,
    // as Undo does in Agenda itself.
    if (notebook !== undefined && !valid) {
      return this.notebookDayState(base, { ...notebook, headingSelected: true, focusedCollapsed: false })
    }

    const parentId = place.location.currentParentId
    const parentKept =
      parentId !== null && isValidLocation(state.document, { currentParentId: parentId, selectedNodeId: parentId })
    const fallback = valid
      ? place.location
      : parentKept
        ? { currentParentId: parentId, selectedNodeId: parentId }
        : { currentParentId: null, selectedNodeId: state.document.roots[0]!.id }
    const expansion = activateExpansionView(state.expansion, state.document, fallback.currentParentId)
    const location = normalizeVisibleLocation(state.document, fallback, (id) => isNodeExpanded(expansion, id))
    const kept = valid && location === fallback
    const textLength = locateNode(state.document, location.selectedNodeId)?.node.text.length ?? 0
    const focus = this.runtime.newFocus(location.selectedNodeId, kept ? Math.min(place.cursor, textLength) : 0)
    return {
      ...base,
      ...(notebook === undefined ? {} : { agendaNotebook: notebook }),
      location,
      focus: kept && place.rowTop !== undefined ? { ...focus, returnRowTop: place.rowTop } : focus,
    }
  }

  private workspaceKeywordState(state: ReadySnapshot, place: NonNullable<WorkspaceTabPlace['keyword']>): ReadySnapshot {
    const { document } = state
    const index = buildNodeIndex(document)
    const view = {
      ...place.view,
      members: new Set(
        [...place.view.members].filter((id) => index.has(id) || this.history.hasRestorableViewOwner(id)),
      ),
    }
    const rows = keywordViewRows(document, view)
    const selected = locateNode(document, place.selectedNodeId)?.node
    const kept = selected !== undefined && (view.headingSelected || rows.some(({ node }) => node === selected))
    const node = kept ? selected : (rows[0]?.node ?? document.roots[0]!)
    const focus = this.runtime.newFocus(node.id, kept ? Math.min(place.cursor, node.text.length) : 0)
    const headingSelected = view.headingSelected || rows.length === 0
    return {
      ...state,
      keywordView: headingSelected === view.headingSelected ? view : { ...view, headingSelected },
      location: { currentParentId: null, selectedNodeId: node.id },
      focus: kept && place.rowTop !== undefined ? { ...focus, returnRowTop: place.rowTop } : focus,
    }
  }

  /** An inactive keyword tab still owns its listed members until history can no longer restore them. */
  private departedWorkspaceKeywordMembers(recorded: Document, replacement: Document): readonly NodeId[] {
    if (recorded === replacement || !this.workspaceTabs.tabs.some(({ place }) => place?.keyword !== undefined))
      return []
    const before = buildNodeIndex(recorded)
    const after = buildNodeIndex(replacement)
    if (before === after) return []

    const departed = new Set<NodeId>()
    for (const { place } of this.workspaceTabs.tabs) {
      if (place?.keyword === undefined) continue
      for (const id of place.keyword.view.members) if (!after.has(id) && before.has(id)) departed.add(id)
    }
    return [...departed]
  }

  private notebookOrigin(state: Pick<ReadySnapshot, 'document'>, notebook: AgendaNotebook): Location {
    return isValidLocation(state.document, notebook.origin.location) &&
      agendaDayOfNode(state.document, notebook.origin.location.selectedNodeId) === undefined
      ? notebook.origin.location
      : { currentParentId: null, selectedNodeId: state.document.roots[0]!.id }
  }

  private agendaToday(): DayNumber {
    const date = new Date()
    return (
      this.services.today?.() ??
      dayNumberOf({
        year: date.getFullYear(),
        month: date.getMonth() + 1,
        day: date.getDate(),
      })
    )
  }

  private showNotebookDay(state: ReadySnapshot, notebook: AgendaNotebook, changedStructure = false, cursor = 0): void {
    this.runtime.replaceReady(this.notebookDayState(state, notebook, cursor), changedStructure)
  }

  /** The date heading of the notebook's day, or its Tree origin while that day has no notes. */
  private notebookDayLocation(state: Pick<ReadySnapshot, 'document'>, notebook: AgendaNotebook): Location {
    const found = locateNode(state.document, agendaParentId(state.document, notebook.day))
    const root = found?.siblings === state.document.agendaDays ? found?.node : undefined
    return root === undefined
      ? this.notebookOrigin(state, notebook)
      : { currentParentId: root.id, selectedNodeId: root.id }
  }

  private notebookDayState(state: ReadySnapshot, notebook: AgendaNotebook, cursor = 0): ReadySnapshot {
    const location = this.notebookDayLocation(state, notebook)
    const next = {
      ...state,
      agendaNotebook: notebook,
      location,
      focus: this.runtime.newFocus(location.selectedNodeId, cursor),
    }
    delete next.keywordView
    return next
  }

  public selectNotebookDay(day: DayNumber, mode?: AgendaNotebook['mode'], cursor = 0): void {
    const state = this.runtime.ready()
    const notebook = state.agendaNotebook
    if (notebook === undefined) return
    this.endTextSession()
    this.showNotebookDay(
      state,
      {
        ...notebook,
        day,
        mode: mode ?? notebook.mode,
        headingSelected: true,
        focusedCollapsed: mode === undefined && day === notebook.day && notebook.focusedCollapsed === true,
        ...(mode === 'day' && notebook.mode === 'week'
          ? { returnToWeek: notebookWeekReturn(notebook, state.location, state.focus.cursor) }
          : {}),
      },
      false,
      cursor,
    )
  }

  private returnFromNotebookDay(state: ReadySnapshot, focused: AgendaNotebook): void {
    const { returnToWeek, ...notebook } = focused
    delete notebook.focusedCollapsed
    const day = returnToWeek?.day ?? focused.day
    const noteId = returnToWeek?.noteId
    this.endTextSession()
    if (noteId !== undefined && agendaDayOfNode(state.document, noteId) === day && !notebook.collapsedDays.has(day)) {
      const parentId = agendaParentId(state.document, day)
      const location = normalizeVisibleLocation(
        state.document,
        { currentParentId: parentId, selectedNodeId: noteId },
        (id) => isNodeExpanded(state.expansion, id),
      )
      this.runtime.replaceReady({
        ...state,
        agendaNotebook: {
          ...notebook,
          day,
          mode: 'week',
          headingSelected: location.selectedNodeId === parentId,
        },
        location,
        focus: this.runtime.newFocus(
          location.selectedNodeId,
          location.selectedNodeId === noteId ? returnToWeek!.cursor : 0,
        ),
      })
    } else this.showNotebookDay(state, { ...notebook, day, mode: 'week', headingSelected: true })
  }

  public getNotebookSections(): readonly AgendaNotebookSection[] {
    const { document, expansion, agendaNotebook } = this.runtime.ready()
    return agendaNotebook === undefined ? [] : agendaNotebookSections(document, agendaNotebook, expansion.expandedIds)
  }

  public createNotebookChild(): boolean {
    const state = this.runtime.ready()
    const notebook = state.agendaNotebook
    if (notebook === undefined || !notebook.headingSelected || this.isPersistenceLocked()) return false
    const document = withAgendaDay(state.document, notebook.day)
    const parent = agendaParentId(document, notebook.day)
    const transition = createFirstChildTransition(
      document,
      { currentParentId: parent, selectedNodeId: parent },
      this.createId,
    )
    if (transition.kind === 'rejected') return false
    this.endTextSession()
    return this.applyStructural(
      transition.document,
      transition.location,
      this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor),
    )
  }

  public toggleNotebookDay(day: DayNumber): void {
    const state = this.runtime.ready()
    const notebook = state.agendaNotebook
    if (notebook === undefined) return
    const root = locateNode(state.document, agendaParentId(state.document, day))
    if (root === undefined || root.siblings !== state.document.agendaDays || root.node.children.length === 0) return
    let next: AgendaNotebook
    let collapse: boolean
    if (notebook.mode === 'day') {
      if (day !== notebook.day || state.location.currentParentId !== root.node.id) return
      collapse = !notebook.focusedCollapsed
      next = { ...notebook, focusedCollapsed: collapse }
    } else {
      this.searchOwner.manualNotebookDay(day)
      collapse = !notebook.collapsedDays.has(day)
      const collapsedDays = new Set(notebook.collapsedDays)
      if (collapse) collapsedDays.add(day)
      else collapsedDays.delete(day)
      next = { ...notebook, collapsedDays }
      if (this.agendaFoldMemory.rememberNotebookDay(day, collapse)) this.markPersistedChange()
    }
    if (collapse && day === notebook.day && !notebook.headingSelected) {
      this.endTextSession()
      this.showNotebookDay(state, { ...next, headingSelected: true })
    } else this.runtime.replaceReady({ ...state, agendaNotebook: next })
  }

  public getVisibleRows(): readonly VisibleRow[] {
    const state = this.runtime.ready()
    const cached = this.visibleRowsCache
    const keywordView = state.keywordView
    if (
      cached?.document === state.document &&
      cached.parentId === state.location.currentParentId &&
      cached.expansion === state.expansion &&
      cached.keywordView === keywordView
    )
      return cached.rows
    const isExpanded = (id: NodeId): boolean => isNodeExpanded(state.expansion, id)
    const rows =
      keywordView === undefined
        ? buildVisibleRows(
            displayedNodes(state.document, state.location.currentParentId),
            isExpanded,
            state.location.currentParentId,
          )
        : keywordViewRows(state.document, keywordView)
    this.visibleRowsCache = {
      document: state.document,
      parentId: state.location.currentParentId,
      expansion: state.expansion,
      keywordView,
      rows,
    }
    return rows
  }

  /** The top-level nodes of the keyword view, for renderers that need the listed nodes themselves. */
  public getKeywordViewNodes(): readonly TreeNode[] {
    const state = this.runtime.ready()
    if (state.keywordView === undefined) return []
    return this.getVisibleRows()
      .filter((row) => row.depth === 0)
      .map((row) => row.node)
  }

  /**
   * Keeps a structural result inside the open keyword view: a node the command created stays listed,
   * and a selection that no longer shows as a row moves to the nearest surviving row in the previous
   * order, or to the keyword heading when none remains.
   */
  private settleKeywordView(previous: ReadySnapshot, next: ReadySnapshot, listCreated: boolean): ReadySnapshot {
    const view = previous.keywordView!
    // A command that keeps the focus, such as removing the keyword from its heading, keeps the heading.
    if (view.headingSelected && next.focus === previous.focus) return next
    const selectedNodeId = next.location.selectedNodeId
    // Rows listed before the change stay listed, so a command that removes an occurrence keeps its row. The
    // next view's members already leave out deleted nodes that no history state can restore.
    let members: ReadonlySet<NodeId> = new Set([
      ...(next.keywordView ?? view).members,
      ...keywordViewNodes(previous.document, view).map(({ id }) => id),
    ])
    // A created node becomes a member even when an expanded row already shows it as a child, so it stays
    // listed after that row folds.
    if (listCreated) {
      const created = createdRoots(previous.document, next.document)
      if (created.length > 0) members = new Set([...members, ...created])
    }
    const settled = { ...view, members }
    const rows = keywordRowIds(keywordViewRows(next.document, settled))
    // When the selected row itself left the document, Tree's choice of a real neighbor does not follow the
    // view's order; the next listed row, then the previous one, is chosen below (§20.16.4).
    const selectionRemoved = locateNode(next.document, previous.location.selectedNodeId) === undefined
    if (!selectionRemoved && rows.has(selectedNodeId))
      return { ...next, keywordView: { ...settled, headingSelected: false } }

    // The previous row first: a change elsewhere, such as an undo in an unlisted node, keeps it selected.
    const before = this.getVisibleRows()
    const index = before.findIndex((row) => row.node.id === previous.location.selectedNodeId)
    const candidates = [
      ...(index < 0 ? [] : [before[index]!]),
      ...before.slice(index + 1),
      ...before.slice(0, Math.max(0, index)).reverse(),
    ]
    const replacement = candidates.find((row) => rows.has(row.node.id))?.node
    if (replacement === undefined) return { ...next, keywordView: { ...settled, headingSelected: true } }
    return {
      ...next,
      keywordView: { ...settled, headingSelected: false },
      location: { currentParentId: null, selectedNodeId: replacement.id },
      focus: this.runtime.newFocus(replacement.id, 0),
    }
  }

  /**
   * Every row a keyword view listed before a document change stays listed after it (§20.16.4), including
   * a row whose occurrence an edit just removed. Runs before each publication that changes the document.
   */
  private retainListedRows(next: ReadySnapshot, previous: ReturnType<EditorRuntimeState['getSnapshot']>): void {
    const view = next.keywordView
    if (view === undefined || previous.status !== 'ready' || previous.document === next.document) return
    if (previous.keywordView?.key !== view.key) return
    const listed = keywordViewNodes(previous.document, previous.keywordView)
    const missing = listed.filter((node) => !view.members.has(node.id))
    if (missing.length > 0)
      next.keywordView = { ...view, members: new Set([...view.members, ...missing.map(({ id }) => id)]) }
  }

  /**
   * The selected row's distance from the top of the window when the document was saved, for the
   * renderer to restore at launch (`docs/PRODUCT.md` §16.1).
   */
  public getRestoredSelectedRowTop(): number | undefined {
    return this.restoredSelectedRowTop
  }

  /** Only a row displayed in Tree can supply a position for that Tree location. */
  private treeRowTop(state: ReadySnapshot): number | undefined {
    return state.agendaNotebook === undefined && state.keywordView === undefined
      ? this.readSelectedRowTop?.()
      : undefined
  }

  private captureTreeRowTop(state: ReadySnapshot): void {
    const measured = this.treeRowTop(state)
    if (measured !== undefined && Number.isFinite(measured)) this.selectedRowTop = Math.max(0, Math.round(measured))
  }

  /**
   * Registers the renderer's measurement of the selected row's distance from the top of the window.
   * It is read whenever state is captured for a save; `undefined` keeps the last known value.
   */
  public registerSelectedRowTopReader(
    read: () => number | undefined,
    readViewportTop?: () => number | undefined,
  ): () => void {
    this.readSelectedRowTop = read
    this.readWorkspaceViewportTop = readViewportTop
    return () => {
      if (this.readSelectedRowTop !== read) return
      this.readSelectedRowTop = undefined
      this.readWorkspaceViewportTop = undefined
    }
  }

  /**
   * The user scrolled the page: a pending change in Tree. Unlike a selection change it never postpones
   * an idle save already armed, because scroll events arrive continuously. Agenda and a keyword view
   * save the Tree place and the last Tree row position, which their scrolling does not change.
   */
  public noteViewportChange(): void {
    const state = this.runtime.snapshot
    if (state.status !== 'ready' || state.agendaNotebook !== undefined || state.keywordView !== undefined) return
    this.saveScheduler.markPersistedChangeWithoutDelay()
  }

  public toggleExpansion(nodeId: NodeId): void {
    this.searchOwner.manualFold(nodeId)
    const state = this.runtime.ready()
    if (state.keywordView !== undefined) {
      const view = state.keywordView
      const expansion = toggleNodeExpansion(view.expansion, nodeId)
      // Only a collapse can hide a row, and then only a row inside the collapsed node.
      const hidesSelection =
        isNodeExpanded(view.expansion, nodeId) && this.keywordSelectionHidden(state, view, expansion)
      this.replaceKeywordExpansion(
        state,
        expansion,
        hidesSelection ? { ...state.location, selectedNodeId: nodeId } : undefined,
      )
      return
    }
    if (nodeId === state.location.currentParentId) return
    const collapsing = isNodeExpanded(state.expansion, nodeId)
    const hidesSelection =
      collapsing &&
      requireNode(state.document, state.location.selectedNodeId).ancestors.some((ancestor) => ancestor.id === nodeId)
    const expansion = toggleNodeExpansion(state.expansion, nodeId)
    // A toggle currently always changes identity; keep the no-change guard consistent
    // with the other fold operations if the expansion helper acquires a no-op case.
    if (expansion === state.expansion) return
    this.runtime.replaceReady({
      ...state,
      expansion,
      ...(hidesSelection
        ? { location: { ...state.location, selectedNodeId: nodeId }, focus: this.runtime.newFocus(nodeId, 0) }
        : {}),
    })
    this.markPersistedChange()
  }

  public applyFold(command: NodeFoldCommand | 'close-all' | 'open-all', nodeId?: NodeId): void {
    this.searchOwner.manualFold(command.endsWith('-all') ? undefined : nodeId, command.endsWith('-recursive'))
    const state = this.runtime.ready()
    if (state.keywordView !== undefined) {
      const view = state.keywordView
      const listed = this.getKeywordViewNodes()
      if (command === 'close-all' || command === 'open-all') {
        const expansion =
          command === 'close-all' ? collapseForest(view.expansion, listed) : expandForest(view.expansion, listed)
        const selected = state.location.selectedNodeId
        // Closing every fold leaves only the listed rows; a selected descendant moves to its listed row.
        const owner =
          command === 'close-all' && this.keywordSelectionHidden(state, view, expansion)
            ? listed.find((node) => locateNode(state.document, selected)?.ancestors.some(({ id }) => id === node.id))
            : undefined
        this.replaceKeywordExpansion(
          state,
          expansion,
          owner === undefined ? undefined : { ...state.location, selectedNodeId: owner.id },
        )
        return
      }
      if (nodeId === undefined) return
      this.replaceKeywordExpansion(
        state,
        applyNodeFold(view.expansion, command, requireNode(state.document, nodeId).node),
      )
      return
    }
    if (command === 'close-all') {
      // At the root level the location holds every node, so closing its folds forgets every choice of
      // the root view without walking the document. Starred views keep theirs.
      const expansion =
        state.location.currentParentId === null
          ? collapseActiveView(state.expansion)
          : collapseForest(state.expansion, displayedNodes(state.document, state.location.currentParentId))
      if (expansion === state.expansion) return
      // Every fold in this location is now closed. Returning false for every
      // expansion query yields the same selection; choices outside it cannot hide rows here.
      const location = normalizeVisibleLocation(state.document, state.location, (id) => isNodeExpanded(expansion, id))
      this.runtime.replaceReady({
        ...state,
        expansion,
        ...(location.selectedNodeId !== state.location.selectedNodeId
          ? { location, focus: this.runtime.newFocus(location.selectedNodeId, 0) }
          : {}),
      })
      this.markPersistedChange()
      return
    }
    if (command === 'open-all') {
      const expansion = expandForest(state.expansion, displayedNodes(state.document, state.location.currentParentId))
      if (expansion === state.expansion) return
      this.runtime.replaceReady({ ...state, expansion })
      this.markPersistedChange()
      return
    }
    if (nodeId === undefined || nodeId === state.location.currentParentId) return
    const expansion = applyNodeFold(state.expansion, command, requireNode(state.document, nodeId).node)
    if (expansion === state.expansion) return
    this.runtime.replaceReady({ ...state, expansion })
    this.markPersistedChange()
  }

  /**
   * Registers a renderer-local pending-edit finisher. `flushPersistence` invokes registered
   * finishers immediately before it captures state for each save and again after document and
   * preference writes complete. A pending edit outside the store — the Vim Replace buffer — is thereby
   * committed into the document and captured by the same flush, and an edit completed while a save
   * is in flight is saved before the flush resolves. A finisher returns true only on the call that
   * committed a change, must be idempotent, and must no-op (returning false) when nothing is
   * pending; the returned flag makes the flush run one more pass so a commit that requested an
   * immediate save is awaited rather than left in flight. Finishers are invoked only while the
   * store is ready and not in the locked save-failure state, because a locked store rejects
   * document changes; a finisher that would be rejected is left pending instead of consuming its
   * edit.
   */
  public registerPendingEditFinisher(finish: () => boolean): () => void {
    this.pendingEditFinishers.add(finish)
    return () => this.pendingEditFinishers.delete(finish)
  }

  /** Write each successful panel command in order. Normal quit waits for these preference writes. */
  public queueCommandHistoryWrite(write: () => Promise<void>): void {
    const previous = this.pendingCommandHistoryWrite ?? Promise.resolve()
    const pending = previous.then(write).catch((error: unknown) => this.reportError(error))
    this.pendingCommandHistoryWrite = pending
    void pending.then(() => {
      if (this.pendingCommandHistoryWrite === pending) this.pendingCommandHistoryWrite = undefined
    })
  }

  public async flushPersistence(
    options: { cancelImageRecognition?: boolean; sealEditsUntil?: AbortSignal } = {},
  ): Promise<void> {
    const seal = options.sealEditsUntil
    // Quit or update takes focus authority even if its first save later fails.
    if (seal && !seal.aborted) this.search.interruptNavigation()
    const resumeImageRecognition = options.cancelImageRecognition ? this.imageToTextQueue.suspend() : undefined
    try {
      let committed: boolean
      do {
        if (!seal?.aborted) this.finishPendingEdits()
        await Promise.all(this.pendingEdits)
        // requestImmediateSave returns early without pending changes, so this guard only avoids the call.
        if (this.saveScheduler.hasPendingChanges()) this.saveScheduler.requestImmediateSave('flush')
        await this.saveScheduler.flush()
        await this.emojiHistory.flush()
        if (this.pendingCommandHistoryWrite !== undefined) await this.pendingCommandHistoryWrite
        // Metadata writes leave editing available. An immediate save started meanwhile has
        // already cleared the dirty flag; drain it, including its failure, before another pass.
        await this.saveScheduler.flush()
        // Input may have reopened while the writes drained. Its new editing session belongs to the user.
        if (seal?.aborted) return
        committed = this.finishPendingEdits()
      } while (
        committed ||
        this.pendingEdits.size > 0 ||
        this.pendingCommandHistoryWrite !== undefined ||
        this.saveScheduler.hasPendingChanges() ||
        this.emojiHistory.hasPendingChanges()
      )
      if (seal && !seal.aborted && !this.editSeals.has(seal)) {
        this.editSeals.add(seal)
        this.search.interruptNavigation()
        seal.addEventListener('abort', () => this.editSeals.delete(seal), { once: true })
      }
    } finally {
      resumeImageRecognition?.()
    }
  }

  private finishPendingEdits(): boolean {
    if (this.runtime.snapshot.status !== 'ready' || this.isPersistenceLocked()) return false
    let committed = false
    for (const finish of [...this.pendingEditFinishers]) committed = finish() || committed
    return committed
  }

  public reportError(error: unknown): void {
    if (this.runtime.snapshot.status === 'loading') return
    this.runtime.snapshot = { ...this.runtime.snapshot, operationError: messageOf(error) }
    this.runtime.emit()
  }

  public get imageToTextAvailable(): boolean {
    return this.services.imageToText !== undefined
  }

  /** Whether this platform can ask Claude and the experimental setting is on (`docs/PRODUCT.md` §28). */
  public canAskAgent(): boolean {
    return this.services.askAgent !== undefined && this.services.isAgentEnabled?.() === true
  }

  /**
   * Sends the node's text to Claude and inserts the answer's outline as siblings after the node
   * (`docs/PRODUCT.md` §28.2). The selection and focus stay where they are.
   */
  public async evaluateWithAgent(nodeId: NodeId): Promise<void> {
    const askAgent = this.services.askAgent
    if (askAgent === undefined || !this.canAskAgent()) return
    if (this.runtime.snapshot.status !== 'ready') return
    const { document: questionDocument, location } = this.runtime.ready()
    const located = requireNode(questionDocument, nodeId)
    // The answer goes after the question in its list (§28.2), so a heading whose own list is not
    // displayed asks nothing: the current parent, like `P` (§20.2.13), and an Agenda day.
    if (nodeId === location.currentParentId || agendaRootOf(questionDocument, located) === located.node) return
    const prompt = located.node.text.trim()
    if (prompt === '') return
    // The questions under one parent share a key, so a list answers one question at a time (§28.3).
    const conversation = located.parent?.id ?? 'top-level'
    if (this.agentRequests.has(conversation)) {
      this.showAgentNotice('Claude is still answering in this list.')
      return
    }
    if (this.agentRequests.size >= MAX_AGENT_REQUESTS) {
      this.showAgentNotice(`At most ${MAX_AGENT_REQUESTS} agent requests can run at once.`)
      return
    }

    this.agentProgressSubscription ??= this.services.onAgentProgress?.((key, activity) => {
      const request = this.agentRequests.get(key)
      if (request === undefined) return
      this.agentRequests.set(key, { ...request, activity })
      this.publishAgentRequests()
    })
    const tabId = this.activeWorkspaceTabId()
    this.agentRequests.set(conversation, { conversation, nodeId, tabId, startedAt: this.services.now?.() ?? 0 })
    this.publishAgentRequests()
    try {
      const answer = await askAgent(prompt, conversation)
      // Main may have sent the answer before the cancel reached it.
      if (this.agentCanceled.has(conversation)) {
        this.showAgentNotice('Claude request canceled.', undefined, tabId)
        return
      }
      if (this.runtime.snapshot.status !== 'ready' || this.isPersistenceLocked()) return
      const state = this.runtime.ready()
      if (locateNode(state.document, nodeId) === undefined) return
      const outline = agentAnswerOutline(answer.text)
      if (outline.length === 0) return

      // One insertion for the whole answer, so its cost does not grow with its lines times the document.
      const document = insertSubtreeSiblings(state.document, nodeId, 'after', outline, this.createId)
      // The answer's lists show open, so the whole answer is visible at once.
      const question = requireNode(document, nodeId)
      let expansion = state.expansion
      const pending = question.siblings.slice(question.index + 1, question.index + 1 + outline.length)
      for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
        if (next.children.length === 0) continue
        expansion = expandNode(expansion, next.id)
        pending.push(...next.children)
      }
      this.endTextSession()
      // The answer mentions no keyword of its own, so it does not join an open keyword view.
      this.applyStructural(document, state.location, state.focus, expansion, false)
      if (answer.usage !== undefined)
        this.showAgentNotice(agentUsageSummary(answer.usage), AGENT_USAGE_MILLISECONDS, tabId)
    } catch (error) {
      // Results go to the tab that asked, even when another tab is active now.
      if (this.agentCanceled.has(conversation)) this.showAgentNotice('Claude request canceled.', undefined, tabId)
      else this.showAgentNotice(`Claude: ${messageOf(error)}`, AGENT_USAGE_MILLISECONDS, tabId)
    } finally {
      this.agentRequests.delete(conversation)
      this.agentCanceled.delete(conversation)
      this.publishAgentRequests()
    }
  }

  /**
   * Stops the pending Claude request of the waiting question itself, which may have moved to another
   * list, or else of the node's list, if there is one.
   */
  public cancelAgentRequest(nodeId: NodeId): void {
    if (this.runtime.snapshot.status !== 'ready') return
    const located = locateNode(this.runtime.ready().document, nodeId)
    if (located === undefined) return
    const own = [...this.agentRequests.values()].find((request) => request.nodeId === nodeId)
    const conversation = own?.conversation ?? located.parent?.id ?? 'top-level'
    if (!this.agentRequests.has(conversation) || this.services.cancelAgent === undefined) return
    this.agentCanceled.add(conversation)
    this.agentRequests.set(conversation, { ...this.agentRequests.get(conversation)!, activity: 'canceling' })
    this.publishAgentRequests()
    void this.services.cancelAgent(conversation).catch((error: unknown) => this.reportError(error))
  }

  /** The pending request of each conversation, by parent; one request each. */
  private readonly agentRequests = new Map<string, AgentRequestView>()
  private readonly agentCanceled = new Set<string>()
  private agentProgressSubscription: (() => void) | undefined
  private readonly agentNoticeTimers = new Map<number, unknown>()

  private activeWorkspaceTabId(): number {
    return this.workspaceTabs.tabs[this.workspaceTabs.active]!.id
  }

  /** Shows a short status notice in one workspace tab; it clears itself. */
  private showAgentNotice(
    message: string,
    milliseconds = AGENT_NOTICE_MILLISECONDS,
    tabId = this.activeWorkspaceTabId(),
  ): void {
    if (this.runtime.snapshot.status !== 'ready') return
    const notices = { ...this.runtime.snapshot.agentNotices, [tabId]: message }
    this.runtime.snapshot = { ...this.runtime.snapshot, agentNotices: notices }
    this.runtime.emit()
    const previous = this.agentNoticeTimers.get(tabId)
    if (previous !== undefined) this.clock.clearTimeout(previous)
    this.agentNoticeTimers.set(
      tabId,
      this.clock.setTimeout(() => {
        this.agentNoticeTimers.delete(tabId)
        if (this.runtime.snapshot.status !== 'ready' || this.runtime.snapshot.agentNotices === undefined) return
        const remaining = { ...this.runtime.snapshot.agentNotices }
        delete remaining[tabId]
        const next = { ...this.runtime.snapshot }
        if (Object.keys(remaining).length > 0) next.agentNotices = remaining
        else delete next.agentNotices
        this.runtime.snapshot = next
        this.runtime.emit()
      }, milliseconds),
    )
  }

  private publishAgentRequests(): void {
    if (this.runtime.snapshot.status !== 'ready') return
    const next = { ...this.runtime.snapshot }
    if (this.agentRequests.size > 0) next.agentRequests = [...this.agentRequests.values()]
    else delete next.agentRequests
    this.runtime.snapshot = next
    this.runtime.emit()
  }

  public reindexAllImages(): void {
    if (!this.imageToTextAvailable || this.runtime.snapshot.status !== 'ready') return
    if (this.isPersistenceLocked() || this.imageToTextQueue.suspended) return
    this.imageToTextQueue.enqueueReindex(this.runtime.ready().document)
    void this.runImageToTextQueue()
  }

  private async runImageToTextQueue(): Promise<void> {
    if (!this.imageToTextQueue.start()) return
    try {
      for (let job = this.imageToTextQueue.next(); job !== undefined; job = this.imageToTextQueue.next()) {
        try {
          const paragraphs = await this.services.imageToText!(job.attachmentId)
          if (job.canceled || this.runtime.snapshot.status !== 'ready' || this.isPersistenceLocked()) continue

          const current = this.runtime.ready()
          const enrich = imageSearchTextEnrichment(job.attachmentId, paragraphs.join('\n').slice(0, 1_048_576))
          const enriched = enrich(current.document)
          this.history.enrichAttachments(enrich)
          this.runtime.replaceReady({ ...current, document: enriched })
          this.markPersistedChange()
        } catch {
          // Hidden recognition reports no status: a failure leaves the image usable without search text.
        } finally {
          this.imageToTextQueue.complete(job)
        }
      }
    } finally {
      this.imageToTextQueue.finish()
    }
  }

  // The ready checks in the two prompt methods are redundant: only a ready snapshot can carry
  // persistenceLocked or quitWithoutSavingPrompt, so the flag checks alone return for any other status.
  public requestQuitWithoutSavingPrompt(): void {
    if (this.runtime.snapshot.status !== 'ready' || this.runtime.snapshot.persistenceLocked !== true) return
    if (this.runtime.snapshot.quitWithoutSavingPrompt === true) return
    this.runtime.snapshot = { ...this.runtime.snapshot, quitWithoutSavingPrompt: true }
    this.runtime.emit()
  }

  public dismissQuitWithoutSavingPrompt(): void {
    if (this.runtime.snapshot.status !== 'ready' || this.runtime.snapshot.quitWithoutSavingPrompt !== true) return
    const next = { ...this.runtime.snapshot }
    delete next.quitWithoutSavingPrompt
    this.runtime.snapshot = next
    this.runtime.emit()
  }

  public async initialize(): Promise<void> {
    try {
      const loaded = await this.services.load()
      this.emojiHistory.load(await this.services.loadEmojiHistory?.().catch(() => []))
      if (loaded === null) {
        const rootId = this.createId()
        this.runtime.snapshot = {
          status: 'ready',
          document: createInitialDocument(rootId),
          location: { currentParentId: null, selectedNodeId: rootId },
          focus: this.runtime.newFocus(rootId, 0),
          structuralVersion: this.runtime.getStructuralVersion(),
          expansion: COLLAPSED_EXPANSION_STATE,
        }
        this.runtime.emit()
        this.saveScheduler.requestSave()
        this.queueAttachmentCleanup()
        return
      }

      const parsed = parsePersistedState(loaded)
      // parsePersistedState always supplies a view, so the optional access and the empty-list
      // fallback below are defenses for the optional type only; no supported input reaches them.
      this.selectedRowTop = parsed.view?.selectedRowTop
      this.restoredSelectedRowTop = parsed.view?.selectedRowTop
      this.agendaFoldMemory.restore(parsed.view?.agendaFolds)
      // Settle the saved Tree place first. Agenda, if active, uses it as its origin.
      this.runtime.installReady({
        status: 'ready',
        document: parsed.document,
        location: parsed.location,
        focus: this.runtime.newFocus(parsed.location.selectedNodeId, 0),
        structuralVersion: this.runtime.getStructuralVersion(),
        expansion: expansionFromViews(
          parsed.view?.expandedIds ?? [],
          Object.entries(parsed.view?.starredExpandedIds ?? {}),
        ),
      })
      const savedTabs = this.services.workspaceTabs === true ? parsed.view?.workspaceTabs : undefined
      if (savedTabs !== undefined) this.restoreWorkspaceTabs(savedTabs)
      this.runtime.emit()
      if (savedTabs !== undefined) this.emitWorkspaceTabs()
      this.queueAttachmentCleanup()
      // Startup does not wait for the image headers (`docs/PRODUCT.md` §17).
      void this.backfillAttachmentSizes()
    } catch (error) {
      this.runtime.snapshot = {
        status: 'error',
        message: messageOf(error),
        ...(error instanceof NotesRecoveryRequiredError && { notesRecoveryRequired: true }),
      }
      this.runtime.emit()
    }
  }

  /**
   * Reopens the saved workspace tabs at launch (`docs/PRODUCT.md` §27.1). The active tab is already at the
   * saved location; a tab that showed Agenda opens the week of Today, as Show Agenda does (§23.1), and a tab
   * that showed a keyword Search opened reopens that keyword's view over its Tree origin, as Search opens it. The
   * saved row position belongs to the Tree origin then, so the launch does not apply it to Agenda or the view.
   */
  private restoreWorkspaceTabs(saved: PersistedWorkspaceTabs): void {
    const state = this.runtime.ready()
    const today = this.agendaToday()
    const tabs = restoredWorkspaceTabs(
      saved,
      (origin) => {
        const notebook = this.weekOfToday(today, origin, 0)
        return { location: this.notebookDayLocation(state, notebook), agendaNotebook: notebook }
      },
      (origin, keyword) => {
        const shown = this.restoredKeywordState({ ...state, location: origin }, keyword)
        if (shown?.keywordView === undefined) return undefined
        // A copy, so the inactive tab does not keep the launch document through the opened view's row cache.
        return {
          view: { ...shown.keywordView },
          selectedNodeId: shown.location.selectedNodeId,
          cursor: 0,
          rowTop: undefined,
        }
      },
    )
    const active = saved.list[saved.active]
    if (active?.agenda === true) {
      this.restoredSelectedRowTop = undefined
      this.runtime.installReady(this.notebookDayState(state, this.weekOfToday(today, state.location, 0)))
    }
    const keywordState = active?.keyword === undefined ? undefined : this.restoredKeywordState(state, active.keyword)
    if (keywordState !== undefined) {
      this.restoredSelectedRowTop = undefined
      this.runtime.installReady(keywordState, true)
    }
    // Startup publishes the restored list and place together, without marking either for saving.
    this.workspaceTabs = tabs
    this.nextWorkspaceTabId = tabs.tabs.length
  }

  /** The saved keyword's view over `state`'s Tree place, or undefined when the document no longer has it. */
  private restoredKeywordState(state: ReadySnapshot, keyword: string): ReadySnapshot | undefined {
    const key = keywordKey(keyword)
    const label = findKeyword(state.document, key)
    return label === undefined ? undefined : this.keywordState(state, key, label, 0, true)
  }

  /**
   * Reads the PNG header of every attachment the loaded document stores without a size, in bounded
   * batches, and publishes the sizes once as derived data: no history entry and no save of its own, so
   * the next ordinary save writes them. A failed batch leaves its images without a size until next launch.
   */
  private async backfillAttachmentSizes(): Promise<void> {
    const read = this.services.readAttachmentDimensions
    if (read === undefined) return
    const ids = attachmentIdsWithoutDimensions(this.runtime.ready().document)
    const sizes = new Map<AttachmentId, AttachmentDimensions>()
    for (let start = 0; start < ids.length; start += MAX_ATTACHMENT_SIZE_BATCH) {
      const batch = ids.slice(start, start + MAX_ATTACHMENT_SIZE_BATCH)
      try {
        const results = await read.call(this.services, batch)
        batch.forEach((id, index) => {
          const size = results[index]
          if (size !== null && size !== undefined && isValidAttachmentDimensions(size.width, size.height)) {
            sizes.set(id, { width: size.width, height: size.height })
          }
        })
      } catch {
        // Sizes are derived data; the image still displays and reserves its space once loaded.
      }
    }
    this.applyAttachmentSizes(sizes, 'fill')
  }

  /**
   * Records the natural size of a decoded image when it differs from the stored one (`docs/PRODUCT.md`
   * §17.1). Reports arriving together are applied in one publication, like the header backfill.
   */
  public recordAttachmentDimensions(attachmentId: AttachmentId, width: number, height: number): void {
    if (!isValidAttachmentDimensions(width, height)) return
    this.pendingAttachmentSizes.set(attachmentId, { width, height })
    if (this.attachmentSizeTimer !== undefined) return
    this.attachmentSizeTimer = this.clock.setTimeout(() => {
      this.attachmentSizeTimer = undefined
      const sizes = new Map(this.pendingAttachmentSizes)
      this.pendingAttachmentSizes.clear()
      this.applyAttachmentSizes(sizes, 'replace')
    }, ATTACHMENT_SIZE_BATCH_DELAY_MS)
  }

  private applyAttachmentSizes(sizes: ReadonlyMap<AttachmentId, AttachmentDimensions>, mode: AttachmentSizeMode): void {
    if (sizes.size === 0 || this.runtime.snapshot.status !== 'ready' || this.isPersistenceLocked()) return
    const enrich = attachmentSizeEnrichment(sizes, mode)
    const current = this.runtime.ready()
    const document = enrich(current.document)
    this.history.enrichAttachments(enrich)
    if (document !== current.document) this.runtime.replaceReady({ ...current, document })
  }

  public searchOrigin(offset: number): SearchPosition {
    return this.searchOwner.origin(this.runtime.ready(), offset)
  }

  /** Retire asynchronous search on renderer unmount without changing persisted view state. */
  public disposeSearch(): void {
    this.searchOwner.hide()
  }

  /**
   * A node-text click closes search without folding anything, so rows stay under the pointer for the rest
   * of the click. The folds stay search-owned: saves leave them out, and the next change of location,
   * presentation or expansion view closes them (§20.2.31).
   */
  public hideSearchAtPointer(): void {
    this.searchOwner.hide()
  }

  public hideSearch(): void {
    if (this.runtime.snapshot.status !== 'ready') return
    const state = this.runtime.ready()
    const view = this.searchOwner.hideView(state)
    if (view !== undefined) {
      this.runtime.replaceReady({
        ...state,
        expansion: view.expansion,
        ...(view.agendaNotebook === undefined ? {} : { agendaNotebook: view.agendaNotebook }),
      })
      // Saved folds already match (persistentExpansion), but closing rows moves the selected Tree row,
      // whose measured position each save records. Agenda and a keyword view are not measured.
      if (state.agendaNotebook === undefined && state.keywordView === undefined) this.markPersistedChange()
    }
  }

  private revealSearchDestination(destination: SearchDestination): boolean {
    if (this.editSeals.size > 0) return false
    const state = this.runtime.ready()
    const view = this.searchOwner.revealView(state, destination)
    if (view === undefined) return false
    const focus = { ...view.focus, ...this.runtime.newFocus(view.focus.nodeId, view.focus.cursor) }
    this.runtime.replaceReady({
      ...state,
      expansion: view.expansion,
      location: view.location,
      focus,
    })
    if (this.selectionChangesSave(state)) this.markPersistedChange()
    return this.runtime.ready().focus.token === focus.token
  }

  public selectNode(nodeId: NodeId, cursor: number): void {
    const state = this.runtime.ready()
    const notebook = state.agendaNotebook
    const day = notebook === undefined ? undefined : agendaDayOfNode(state.document, nodeId)
    if (notebook !== undefined && day === undefined) return
    const location = {
      currentParentId:
        day !== undefined && (day !== notebook?.day || notebook?.headingSelected === true)
          ? agendaParentId(state.document, day)
          : state.location.currentParentId,
      selectedNodeId: nodeId,
    }
    if (!isValidLocation(state.document, location)) {
      return
    }
    this.endTextSession()
    this.runtime.replaceReady({
      ...state,
      location,
      focus: this.runtime.newFocus(nodeId, cursor),
    })
    if (this.selectionChangesSave(state)) this.markPersistedChange()
  }

  /**
   * Whether selecting another row changes the location a save records (`docs/PRODUCT.md` §16.1, §20.16.4):
   * in Tree, and in a keyword view whose origin no longer exists, where a save records the view's selection.
   * Agenda and a keyword view with a valid origin save that origin, which their selection leaves unchanged.
   */
  private selectionChangesSave(state: ReadySnapshot): boolean {
    if (state.agendaNotebook !== undefined) return false
    return state.keywordView === undefined || !isValidLocation(state.document, state.keywordView.origin.location)
  }

  public editText(nodeId: NodeId, text: string): void {
    // A malformed entry in place of the empty list is dropped by normalization, so it is equivalent.
    this.editContent(nodeId, text, [], false)
  }

  public editContent(nodeId: NodeId, text: string, links: readonly LinkRange[], createsNewLink: boolean): void {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return
    const node = requireNode(state.document, nodeId).node
    if (node.text === text) {
      return
    }
    const next = editNodeContent(state.document, nodeId, text, links)
    if (!this.textSession.isActive(nodeId)) {
      // begin replaces the active node and scheduleBoundary clears the old timer;
      // ending here also makes that session transition explicit before history capture.
      this.textSession.end()
      if (this.history.begin(state.document, next)) this.queueAttachmentCleanup()
      this.textSession.begin(nodeId)
    }
    const insertedWords = countInsertedWords(node.text, text)
    this.runtime.replaceReady({ ...state, document: next, ...this.retained(state, state.expansion, next) })
    this.noteChange(insertedWords, createsNewLink)
    this.textSession.scheduleBoundary()
    this.textSession.endIfStandalone()
  }

  /** The same write gate used by text edits, including sealed and read-only stores. */
  public isPersistenceLocked(): boolean {
    return (
      this.services.readOnly === true ||
      this.editSeals.size > 0 ||
      (this.runtime.snapshot.status === 'ready' && this.runtime.snapshot.persistenceLocked === true)
    )
  }

  /**
   * Replaces a text range as one undoable change of its own. With `startsTyping`, the replacement
   * instead opens the node's typing session, so the text typed next joins its undo step: a Vim change
   * command and the Insert it starts undo together, as in Vim.
   * Returns false when the persistence lock rejects the edit, so callers can keep their editing state.
   */
  public replaceTextRange(nodeId: NodeId, start: number, end: number, text: string, startsTyping = false): boolean {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return false
    const node = requireNode(state.document, nodeId).node
    // With no stored links, reconciliation rejects malformed fallback entries as well
    // as an empty array; only normalized ranges can survive into the document.
    const replacement = replaceLinkedText(node.text, node.links ?? [], start, end, text)
    // markNextEditStandalone also ends the session. Both calls express the boundary;
    // removing only this end call does not change the resulting history.
    this.endTextSession()
    // A replacement that changes nothing records no edit, so it must not leave a standalone boundary
    // pending for the next edit of any node.
    if (replacement.text === node.text) return true
    if (!startsTyping) this.textSession.markNextEditStandalone()
    this.editContent(nodeId, replacement.text, replacement.links, replacement.createsNewLink)
    return true
  }

  /**
   * Insert text at `position` as part of the node's active typing session, so it shares that
   * session's undo step (Vim's counted Insert repeats the typed text this way). Without an active
   * session for the node it starts one, like ordinary typing.
   */
  public insertInTextSession(nodeId: NodeId, position: number, text: string): boolean {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return false
    const node = requireNode(state.document, nodeId).node
    const replacement = replaceLinkedText(node.text, node.links ?? [], position, position, text)
    this.editContent(nodeId, replacement.text, replacement.links, replacement.createsNewLink)
    return true
  }

  /** Apply disjoint edits as one undoable change, or return false if persistence is locked. */
  public replaceTextRanges(
    nodeId: NodeId,
    edits: readonly LinkedTextEdit[],
    kind: 'together' | 'replay' = 'together',
  ): boolean {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return false
    const node = requireNode(state.document, nodeId).node
    // Like the single-range path, an absent link list produces no retained ranges
    // even if a fallback entry fails normalization.
    const replace = kind === 'replay' ? replayLinkedTextSplices : replaceLinkedTextRanges
    const replacement = replace(node.text, node.links ?? [], edits)
    if (replacement.text === node.text) return true
    // markNextEditStandalone ends the session too; the no-change guard above must
    // keep ongoing direct typing grouped instead of introducing this boundary.
    this.endTextSession()
    this.textSession.markNextEditStandalone()
    this.editContent(nodeId, replacement.text, replacement.links, replacement.createsNewLink)
    return true
  }

  public deleteLink(nodeId: NodeId, cursor: number): boolean {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return false
    const linkStart = requireNode(state.document, nodeId).node.links?.find((link) => link.end === cursor)?.start
    // Without this early return, deleteLink's identical lookup returns undefined
    // and the next guard still reports false without publishing a change.
    if (linkStart === undefined) return false
    const next = deleteLink(state.document, nodeId, cursor)
    // The synchronous lookup above and deleteLink use the same link-end predicate
    // on the same immutable document. Undefined is therefore an internal defense.
    if (next === undefined) return false
    this.endTextSession()
    this.applyStructural(next, state.location, this.runtime.newFocus(nodeId, linkStart))
    return true
  }

  public async copy(nodeId: NodeId, start: number, end: number): Promise<boolean> {
    const state = this.runtime.ready()
    const transition = clipboardSelectionTransition(state.document, nodeId, start, end)
    if (transition === undefined || this.services.writeClipboard === undefined) return false
    const operation = this.services.writeClipboard(transition.payload)
    this.pendingClipboardOperation = operation
    try {
      await operation
      return true
    } finally {
      if (this.pendingClipboardOperation === operation) this.pendingClipboardOperation = undefined
    }
  }

  public async copyVimContent(content: ClipboardContent | undefined): Promise<boolean> {
    if (content === undefined || this.services.writeClipboardContent === undefined) return false
    const operation = this.services.writeClipboardContent(content)
    this.pendingClipboardOperation = operation
    try {
      await operation
      return true
    } finally {
      if (this.pendingClipboardOperation === operation) this.pendingClipboardOperation = undefined
    }
  }

  public copyVimForest(nodes: readonly TreeNode[]): Promise<boolean> {
    return this.copyVimContent(vimForestClipboardContent(nodes))
  }

  public async cut(nodeId: NodeId, start: number, end: number): Promise<boolean> {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return false
    const transition = clipboardSelectionTransition(state.document, nodeId, start, end)
    if (transition === undefined || this.services.writeClipboard === undefined) return false
    this.endTextSession()
    const cut = this.beginClipboardEdit('cut', requireNode(state.document, nodeId).node)
    const operation = (async (): Promise<void> => {
      await this.services.writeClipboard!(transition.payload)
      const target = this.clipboardTarget(nodeId)
      if (target === undefined) return
      // A selected node always exists in a ready document: every command and history restore
      // normalizes the location. Reaching this guard would need an inconsistent snapshot, so
      // it is an internal defense and no supported input exercises it.
      const current = locateNode(target.document, nodeId)?.node
      if (current === undefined) return
      if (cut.expected === undefined || !sameNodeContent(current, cut.expected)) {
        this.reportError(new Error(CUT_CONFLICT_ERROR))
        return
      }
      const next = removeTextRange(target.document, nodeId, transition.from, transition.to)
      if (this.applyStructural(next, target.location, this.runtime.newFocus(nodeId, transition.from))) {
        this.advancePendingPastes(cut.order, current, next)
      }
    })()
    this.pendingClipboardOperation = operation
    try {
      await this.trackEdit(operation)
      return true
    } finally {
      this.pendingClipboardEdits.delete(cut)
      if (this.pendingClipboardOperation === operation) this.pendingClipboardOperation = undefined
    }
  }

  public endTextSession(): void {
    // Structural commands close typing explicitly. For commands that focus a fresh ID
    // (creation/put) or remove the edited ID (deletion), the next supported typing
    // event also begins a new session: its node differs, and selection ends typing.
    // Case conversion and reordering retain IDs, so their explicit boundary matters.
    this.textSession.end()
  }

  public markNextTextEditStandalone(): void {
    this.textSession.markNextEditStandalone()
  }

  /**
   * Vim Insert mode holds the typing session: a pause does not end it, so the whole Insert session is one
   * undo step, as in Vim (`docs/PRODUCT.md` §10, §20.2.10). Releasing the hold ends the session; the other
   * boundaries still end it too.
   */
  public setTextSessionHeld(held: boolean): void {
    this.textSession.setHeld(held)
  }

  private moveNotebookDayVertically(
    notebook: AgendaNotebook,
    step: -1 | 1,
    cursor: number,
    calendarCursor: number,
  ): void {
    const day = adjacentAgendaDay(notebook.day, step)
    if (day === undefined) return
    if (agendaWeekStart(day) !== agendaWeekStart(notebook.day)) this.hideSearch()
    const state = this.runtime.ready()
    const next = { ...(state.agendaNotebook ?? notebook), day, headingSelected: true }
    const section = step < 0 ? agendaNotebookSection(state.document, next, state.expansion.expandedIds, day) : undefined
    const last = section?.rows.at(-1)

    this.endTextSession()
    if (section === undefined || last === undefined) {
      this.showNotebookDay(state, next, false, calendarCursor)
      return
    }
    const location = { currentParentId: section.parentId, selectedNodeId: last.node.id }
    this.runtime.replaceReady({
      ...state,
      agendaNotebook: { ...next, headingSelected: false },
      location,
      focus: this.runtime.newFocus(last.node.id, Math.min(cursor, last.node.text.length)),
    })
  }

  public skipNotebookHeadings(direction: 'up' | 'down', count: number, cursor: number): number {
    if (count < 8) return 0
    const state = this.runtime.ready()
    const notebook = state.agendaNotebook
    if (notebook?.mode !== 'week' || !notebook.headingSelected) return 0
    const day = advanceNotebookHeadings(state.document, notebook, direction === 'up' ? -1 : 1, count)
    const skipped = Math.abs(day - notebook.day)
    if (skipped < 2) return 0

    if (agendaWeekStart(day) !== agendaWeekStart(notebook.day)) this.hideSearch()
    const current = this.runtime.ready()
    this.endTextSession()
    this.showNotebookDay(current, { ...(current.agendaNotebook ?? notebook), day }, false, cursor)
    return skipped
  }

  public moveSelection(direction: 'up' | 'down', cursor: number, rowIndex?: number, calendarCursor = cursor): void {
    const state = this.runtime.ready()
    const notebook = state.agendaNotebook
    if (notebook?.mode === 'week') {
      if (notebook.headingSelected) {
        if (direction === 'up') {
          this.moveNotebookDayVertically(notebook, -1, cursor, calendarCursor)
          return
        }
        const first = agendaNotebookSection(state.document, notebook, state.expansion.expandedIds, notebook.day).rows[0]
        if (first === undefined) this.moveNotebookDayVertically(notebook, 1, cursor, calendarCursor)
        else this.selectNode(first.node.id, Math.min(cursor, first.node.text.length))
        return
      }
      if (direction === 'down' && this.getVisibleRows().at(-1)?.node.id === state.location.selectedNodeId) {
        this.moveNotebookDayVertically(notebook, 1, cursor, calendarCursor)
        return
      }
    } else if (notebook?.headingSelected) {
      if (direction === 'down') {
        const first = this.getNotebookSections()[0]?.rows[0]?.node
        if (first !== undefined) this.selectNode(first.id, Math.min(cursor, first.text.length))
      }
      return
    }
    if (
      notebook !== undefined &&
      direction === 'up' &&
      state.location.currentParentId === agendaParentId(state.document, notebook.day) &&
      this.getVisibleRows()[0]?.node.id === state.location.selectedNodeId
    ) {
      this.selectNotebookDay(notebook.day, undefined, calendarCursor)
      return
    }
    const view = state.keywordView
    if (view !== undefined) {
      // The keyword heading stands above the first row, as the current-parent heading does in Tree.
      if (view.headingSelected) {
        if (direction === 'down') this.selectFirstKeywordRow(cursor)
        return
      }
      if (direction === 'up' && this.getVisibleRows()[0]?.node.id === state.location.selectedNodeId) {
        this.selectKeywordHeading()
        return
      }
    }
    const target = moveSelectionTransition(
      state.document,
      state.location,
      this.getVisibleRows(),
      direction,
      cursor,
      rowIndex,
    )
    if (target !== undefined) this.selectNode(target.nodeId, target.cursor)
  }

  public moveSelectionBoundary(boundary: 'first' | 'last' | 'parent', cursor: number, count?: number): void {
    const state = this.runtime.ready()
    if (state.keywordView !== undefined && boundary !== 'last' && count === undefined) {
      this.selectKeywordHeading()
      return
    }
    const target = moveSelectionBoundaryTransition(
      state.document,
      state.location,
      this.getVisibleRows(),
      boundary,
      cursor,
      count,
    )
    if (target !== undefined) this.selectNode(target.nodeId, target.cursor)
  }

  public moveHorizontal(direction: 'left' | 'right', cursor: number): boolean {
    const state = this.runtime.ready()
    const target = moveHorizontalTransition(state.document, state.location, this.getVisibleRows(), direction, cursor)
    if (target === undefined) return false
    this.selectNode(target.nodeId, target.cursor)
    return true
  }

  public enter(): void {
    const state = this.runtime.ready()
    if (state.agendaNotebook?.headingSelected) {
      this.selectNotebookDay(state.agendaNotebook.day, 'day')
      return
    }
    const location = state.location
    const transition = enterTransition(state.document, location)
    if (transition === undefined) return
    const rowTop = this.treeRowTop(state)
    // An entry without a measurement must not leave an older position of the same node in place.
    if (rowTop !== undefined && Number.isFinite(rowTop))
      this.returnPositions.remember(location.selectedNodeId, location.currentParentId, rowTop)
    else this.returnPositions.forget(location.selectedNodeId)
    this.endTextSession()
    const tree = { ...state }
    if (tree.agendaNotebook?.mode === 'week')
      tree.agendaNotebook = {
        ...tree.agendaNotebook,
        mode: 'day',
        returnToWeek: notebookWeekReturn(tree.agendaNotebook, state.location, state.focus.cursor),
      }
    this.runtime.replaceReady(
      {
        ...tree,
        location: transition.location,
        focus: this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor),
      },
      true,
    )
    if (state.agendaNotebook === undefined) this.markPersistedChange()
  }

  /**
   * Shows and selects a Search target (`docs/PRODUCT.md` §20.14): a target with children is entered and
   * selected as the editable parent heading; a leaf is selected within its parent. On desktop an open
   * tab at the target or its parent is reused before opening a new tab. Agenda reuses its own tab.
   */
  public openSearchResult(nodeId: NodeId, desktop?: { cursor: number | undefined }): void {
    if (desktop !== undefined) this.finishPendingEdits()
    const state = this.runtime.ready()
    const found = locateNode(state.document, nodeId)
    if (found === undefined) return
    const agendaDay = agendaDayOfNode(state.document, nodeId)
    const dayHeading = agendaDay !== undefined && nodeId === agendaParentId(state.document, agendaDay)
    const location = found.node.children.length
      ? { currentParentId: nodeId, selectedNodeId: nodeId }
      : { currentParentId: found.parent?.id ?? null, selectedNodeId: nodeId }
    this.endTextSession()
    this.hideSearch()
    const current = this.runtime.ready()
    if (desktop !== undefined) {
      const cursor = desktop.cursor ?? current.focus.cursor
      const parentId = found.parent?.id ?? null
      const showsTarget = (location: Location): boolean =>
        location.currentParentId === parentId || location.currentParentId === nodeId
      if (agendaDay === undefined) {
        if (
          current.agendaNotebook === undefined &&
          current.keywordView === undefined &&
          showsTarget(current.location)
        ) {
          const destination = { ...current.location, selectedNodeId: nodeId }
          this.runtime.replaceReady(this.revealSearchSelection(current, destination, cursor))
          if (current.location.selectedNodeId !== nodeId) this.markPersistedChange()
          return
        }

        const existing = recentWorkspacePlace(
          this.workspaceTabs,
          (place) => place.agendaNotebook === undefined && place.keyword === undefined && showsTarget(place.location),
        )
        if (existing !== undefined) {
          const switched = switchWorkspaceTab(
            this.workspaceTabs,
            existing,
            this.captureWorkspacePlace(current, cursor),
          )!
          this.enterWorkspaceTab(current, switched.tabs, switched.show, (shown) => {
            if (shown.location.selectedNodeId === nodeId) return shown
            return this.revealSearchSelection(
              shown,
              { ...shown.location, selectedNodeId: nodeId },
              0,
              switched.show.viewportTop,
            )
          })
          return
        }
      }
      const agendaTab = agendaDay === undefined ? undefined : recentWorkspaceTab(this.workspaceTabs, true)
      const revealAgenda = (shown: ReadySnapshot, cursor: number): ReadySnapshot => {
        const notebook = shown.agendaNotebook
        if (
          !dayHeading &&
          notebook?.mode === 'day' &&
          !notebook.focusedCollapsed &&
          notebook.day === agendaDay &&
          showsTarget(shown.location)
        )
          return this.revealSearchSelection(
            notebook.headingSelected ? { ...shown, agendaNotebook: { ...notebook, headingSelected: false } } : shown,
            { ...shown.location, selectedNodeId: nodeId },
            cursor,
          )
        return this.searchResultState(shown, shown, location, agendaDay, dayHeading)
      }
      if (agendaTab !== undefined) {
        const switched = switchWorkspaceTab(this.workspaceTabs, agendaTab, this.captureWorkspacePlace(current, cursor))!
        this.enterWorkspaceTab(current, switched.tabs, switched.show, (shown) =>
          revealAgenda(shown, shown.focus.cursor),
        )
        return
      }
      if (agendaDay === undefined || current.agendaNotebook === undefined) {
        this.openWorkspaceTabFrom(current, cursor, {
          state: this.searchResultState(current, state, location, agendaDay, dayHeading),
          changedStructure: true,
          ...(agendaDay === undefined ? { persistLocation: true } : {}),
        })
        return
      }

      this.runtime.replaceReady(revealAgenda(current, cursor), true)
      return
    }
    this.runtime.replaceReady(this.searchResultState(current, state, location, agendaDay, dayHeading), true)
    if (agendaDay === undefined) this.markPersistedChange()
  }

  private revealSearchSelection(
    state: ReadySnapshot,
    location: Location,
    cursor: number,
    viewportTop?: number,
  ): ReadySnapshot {
    const sameNode = state.location.selectedNodeId === location.selectedNodeId
    return {
      ...state,
      location,
      focus: {
        ...this.runtime.newFocus(location.selectedNodeId, sameNode ? cursor : 0),
        revealOnlyIfNeeded: true,
        ...(viewportTop === undefined ? {} : { restoreViewportTop: viewportTop }),
      },
    }
  }

  private searchResultState(
    current: ReadySnapshot,
    state: ReadySnapshot,
    location: Location,
    agendaDay: DayNumber | undefined,
    dayHeading: boolean,
  ): ReadySnapshot {
    const tree = { ...current }
    // A top-level result keeps the root as its parent, so the keyword view must be closed explicitly.
    delete tree.keywordView
    if (agendaDay !== undefined) {
      const origin = state.agendaNotebook?.origin ??
        state.keywordView?.origin ?? {
          location: state.location,
          cursor: state.focus.cursor,
        }
      tree.agendaNotebook = {
        today: this.agendaToday(),
        day: agendaDay,
        mode: 'day',
        headingSelected: dayHeading,
        collapsedDays: state.agendaNotebook?.collapsedDays ?? new Set(this.agendaFoldMemory.persisted?.days),
        origin,
      }
    } else delete tree.agendaNotebook
    return dayHeading && tree.agendaNotebook !== undefined
      ? this.notebookDayState(tree, tree.agendaNotebook)
      : { ...tree, location, focus: this.runtime.newFocus(location.selectedNodeId, 0) }
  }

  public leave(): void {
    if (this.closeKeywordView()) {
      this.markPersistedChange()
      return
    }
    const state = this.runtime.ready()
    const notebook = state.agendaNotebook
    if (
      notebook !== undefined &&
      (notebook.headingSelected || state.location.currentParentId === agendaParentId(state.document, notebook.day))
    ) {
      if (notebook.mode === 'day') this.returnFromNotebookDay(state, notebook)
      return
    }
    const transition = leaveTransition(state.document, state.location)
    if (transition === undefined) return
    this.endTextSession()
    this.runtime.replaceReady(
      {
        ...state,
        location: transition.location,
        focus: this.returnFocus(transition),
      },
      true,
    )
    if (notebook === undefined) this.markPersistedChange()
  }

  /** Going back returns the entered node's row to where it stood (`docs/PRODUCT.md` §7.1). */
  private returnFocus(transition: LocationTransition): FocusIntent {
    const focus = this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor)
    const { currentParentId, selectedNodeId } = transition.location
    const returnRowTop = this.returnPositions.take(selectedNodeId, currentParentId)
    return returnRowTop === undefined ? focus : { ...focus, returnRowTop }
  }

  public navigateToAncestor(parentId: NodeId | null): void {
    const state = this.runtime.ready()
    const transition = ancestorNavigationTransition(state.document, state.location, parentId)
    if (transition === undefined) return
    this.endTextSession()
    this.runtime.replaceReady(
      {
        ...state,
        location: transition.location,
        focus: this.returnFocus(transition),
      },
      true,
    )
    this.markPersistedChange()
  }

  /** Shows the Tree root from any presentation, using the same destination as its breadcrumb. */
  public navigateToRoot(): void {
    const state = this.runtime.ready()
    if (state.agendaNotebook !== undefined) {
      this.closeAgenda()
      this.navigateToRoot()
      return
    }
    if (state.keywordView === undefined) {
      this.navigateToAncestor(null)
      return
    }

    const origin = state.keywordView?.origin
    const validOrigin = origin !== undefined && isValidLocation(state.document, origin.location)
    const location = validOrigin ? origin.location : state.location
    const transition = ancestorNavigationTransition(state.document, location, null)
    const focus =
      transition === undefined
        ? this.runtime.newFocus(
            location.selectedNodeId,
            validOrigin && origin.location.selectedNodeId === location.selectedNodeId ? origin.cursor : 0,
          )
        : this.returnFocus(transition)
    this.endTextSession()
    const tree = { ...state }
    delete tree.keywordView
    this.runtime.replaceReady({ ...tree, location: transition?.location ?? location, focus }, true)
    if (transition !== undefined || state.keywordView !== undefined) this.markPersistedChange()
  }

  public createSiblingOrFirstChild(cursor: number): boolean {
    const state = this.runtime.ready()
    if (state.agendaNotebook?.headingSelected) return this.createNotebookChild()
    if (this.isPersistenceLocked()) return false
    const transition = createSiblingOrFirstChildTransition(
      state.document,
      state.location,
      cursor,
      this.createId,
      isNodeExpanded(this.displayedExpansion(state), state.location.selectedNodeId),
      state.keywordView === undefined,
    )
    if (transition.kind === 'rejected') {
      this.reportError(new Error(transition.message))
      return false
    }
    this.endTextSession()
    this.applyStructural(
      transition.document,
      transition.location,
      this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor),
    )
    return true
  }

  public createSibling(position: 'before' | 'after'): boolean {
    const state = this.runtime.ready()
    if (state.agendaNotebook?.headingSelected) return this.createNotebookChild()
    if (this.isPersistenceLocked()) return false
    const transition = this.openTransition({ ...state, expansion: this.displayedExpansion(state) }, position)
    this.endTextSession()
    this.applyStructural(
      transition.document,
      transition.location,
      this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor),
      this.treeExpansionAfterOpen(state, transition),
    )
    this.keywordExpansionAfterOpen(transition)
    return true
  }

  /** Tree's folds after `o`; in a keyword view the view's own folds change instead. */
  private treeExpansionAfterOpen(state: ReadySnapshot, transition: { expandId?: NodeId }): ExpansionState {
    return state.keywordView === undefined ? this.expansionAfterOpen(state.expansion, transition) : state.expansion
  }

  private keywordExpansionAfterOpen(transition: { expandId?: NodeId }): void {
    const state = this.runtime.ready()
    if (state.keywordView === undefined || transition.expandId === undefined) return
    this.replaceKeywordExpansion(state, expandNode(state.keywordView.expansion, transition.expandId))
  }

  private openTransition(
    state: { document: Document; location: Location; expansion: ExpansionState; keywordView?: KeywordViewState },
    position: 'before' | 'after',
  ): StructuralTransition & { expandId?: NodeId } {
    return position === 'after'
      ? openBelowTransition(
          state.document,
          state.location,
          this.createId,
          isNodeExpanded(state.expansion, state.location.selectedNodeId),
          // A keyword view does not display the real parent that an empty last child would move to.
          state.keywordView === undefined,
        )
      : createSiblingTransition(state.document, state.location, position, this.createId)
  }

  private expansionAfterOpen(expansion: ExpansionState, transition: { expandId?: NodeId }): ExpansionState {
    return transition.expandId === undefined ? expansion : expandNode(expansion, transition.expandId)
  }

  public createChild(): boolean {
    const state = this.runtime.ready()
    if (state.agendaNotebook?.headingSelected) return this.createNotebookChild()
    if (this.isPersistenceLocked()) return false
    const transition = createFirstChildTransition(state.document, state.location, this.createId)
    if (transition.kind === 'rejected') {
      this.reportError(new Error(transition.message))
      return false
    }
    this.endTextSession()
    this.applyStructural(
      transition.document,
      transition.location,
      this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor),
    )
    return true
  }

  public createSiblingWithText(position: 'before' | 'after', text: string): void {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return
    const transition = this.openTransition({ ...state, expansion: this.displayedExpansion(state) }, position)
    // Editing the freshly created empty node to empty text is an identity operation;
    // malformed default link entries are discarded by domain normalization.
    const document =
      text === '' ? transition.document : editNodeContent(transition.document, transition.focus.nodeId, text, [])
    this.endTextSession()
    this.applyStructural(
      document,
      transition.location,
      this.runtime.newFocus(transition.focus.nodeId, text.length),
      this.treeExpansionAfterOpen(state, transition),
    )
    this.keywordExpansionAfterOpen(transition)
    // For empty text, noteChange(0, false) only repeats applyStructural's pending idle save.
    if (text !== '') this.noteChange(countInsertedWords('', text), false)
  }

  public createChildWithText(text: string): void {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return
    const transition = createFirstChildTransition(state.document, state.location, this.createId)
    if (transition.kind === 'rejected') {
      this.reportError(new Error(transition.message))
      return
    }
    // As for sibling creation, editing the fresh empty node to empty text is an identity;
    // normalization also drops malformed default link entries.
    const document =
      text === '' ? transition.document : editNodeContent(transition.document, transition.focus.nodeId, text, [])
    this.endTextSession()
    this.applyStructural(document, transition.location, this.runtime.newFocus(transition.focus.nodeId, text.length))
    // Empty text adds no words; applyStructural already marks the change pending.
    if (text !== '') this.noteChange(countInsertedWords('', text), false)
  }

  public deleteSelected(): boolean {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked() || state.agendaNotebook?.headingSelected === true) return false
    const transition = deleteSelectedTransition(state.document, state.location, this.createId)
    if (transition === undefined) return false
    this.endTextSession()
    this.applyStructural(
      transition.document,
      transition.location,
      this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor),
      undefined,
      false,
    )
    this.queueAttachmentCleanup()
    return true
  }

  /**
   * Counted `dd`: removes the selected node and up to `count - 1` following siblings as one undoable
   * command. Returns the removed subtrees, or `undefined` when nothing changed (locked, or the
   * current-parent heading is selected), so the caller publishes the register only on success.
   */
  public deleteSiblingRange(count: number): readonly TreeNode[] | undefined {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked() || state.agendaNotebook?.headingSelected === true) return undefined
    // Following siblings may not be listed in a keyword view, so a count deletes only the selected row.
    const result = deleteSiblingRangeTransition(
      state.document,
      state.location,
      state.keywordView === undefined ? count : 1,
      this.createId,
    )
    if (result === undefined) return undefined
    const { transition, removed } = result
    this.endTextSession()
    this.applyStructural(
      transition.document,
      transition.location,
      this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor),
      undefined,
      false,
    )
    this.queueAttachmentCleanup()
    return removed
  }

  /**
   * Vim `p` follows `o` (`docs/PRODUCT.md` §20.2.13): an expanded branch receives first children;
   * a folded branch receives a sibling after it. `P` keeps the sibling-before insertion.
   */
  private putTarget(
    document: Document,
    nodeId: NodeId,
    position: SiblingInsertionPosition,
    expansion: ExpansionState,
  ): { nodeId: NodeId; position: SiblingInsertionPosition; expandId: NodeId | undefined } {
    const firstChild =
      position === 'after' && isNodeExpanded(expansion, nodeId)
        ? requireNode(document, nodeId).node.children[0]
        : undefined
    return firstChild === undefined
      ? { nodeId, position, expandId: undefined }
      : { nodeId: firstChild.id, position: 'before', expandId: nodeId }
  }

  private expansionAfterPut(expansion: ExpansionState, expandId: NodeId | undefined): ExpansionState {
    return expandId === undefined ? expansion : expandNode(expansion, expandId)
  }

  public pasteSubtree(
    requestedId: NodeId,
    requestedPosition: SiblingInsertionPosition,
    source: TreeNode,
    sourceIds: readonly NodeId[] = [],
  ): boolean {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return false
    if (requestedId === state.location.currentParentId) {
      return this.pasteNodeForest(requestedId, requestedPosition, { nodes: [source], sourceIds })
    }
    const { nodeId, position, expandId } = this.putTarget(
      state.document,
      requestedId,
      requestedPosition,
      state.expansion,
    )
    if (isPasteIntoSourceDescendant(state.document, nodeId, sourceIds)) {
      this.reportError(new Error('Cannot paste a node into one of its descendants.'))
      return false
    }
    const transition = pasteSubtreeTransition(
      state.document,
      { ...state.location, selectedNodeId: nodeId },
      position,
      source,
      this.createId,
    )
    if (transition.kind === 'rejected') {
      this.reportError(new Error(transition.message))
      return false
    }
    this.endTextSession()
    this.applyStructural(
      transition.document,
      transition.location,
      this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor),
      this.expansionAfterPut(state.expansion, expandId),
    )
    return true
  }

  public pasteNodeForest(
    requestedId: NodeId,
    requestedPosition: SiblingInsertionPosition,
    source: NodeForest,
    repeat = 1,
    selectAfter = false,
  ): boolean {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked() || source.nodes.length === 0) return false
    if (!canRepeatVimForest(source.nodes, repeat)) return false
    const heading = requestedId === state.location.currentParentId
    if (heading && requestedPosition === 'before') return false
    const { nodeId, position, expandId } = heading
      ? { nodeId: requestedId, position: requestedPosition, expandId: undefined }
      : this.putTarget(state.document, requestedId, requestedPosition, state.expansion)
    if (
      (heading && source.sourceIds.includes(requestedId)) ||
      isPasteIntoSourceDescendant(state.document, nodeId, source.sourceIds)
    ) {
      this.reportError(new Error('Cannot paste a node into one of its descendants.'))
      return false
    }
    const transition = pasteNodeForestTransition(
      state.document,
      state.location,
      nodeId,
      position,
      source,
      this.createId,
      repeat,
      selectAfter,
    )
    if (transition.kind === 'rejected') {
      this.reportError(new Error(transition.message))
      return false
    }
    this.endTextSession()
    this.applyStructural(
      transition.document,
      transition.location,
      this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor),
      this.expansionAfterPut(state.expansion, expandId),
    )
    return true
  }

  public applyNodeVisual(
    command: NodeVisualCommand,
    anchorId: NodeId,
    focusId: NodeId,
    source?: NodeForest,
    insertedText = '',
    repeat = 1,
  ): NodeForest | undefined {
    const state = this.runtime.ready()
    // Vim `dj`, `dk`, `yj`, `yk`, `cj`, `ck`, their dot repeats and whole-node Visual reach real siblings
    // that a keyword view does not list, even when a span clamps to one node, so none acts there (§20.16.4).
    if (state.keywordView !== undefined) return undefined
    if ((command === 'p' || command === 'P') && source !== undefined && !canRepeatVimForest(source.nodes, repeat))
      return undefined
    const result = nodeVisualTransition(
      state.document,
      state.location,
      command,
      anchorId,
      focusId,
      source,
      insertedText,
      !this.isPersistenceLocked(),
      this.createId,
      repeat,
    )
    if (result.kind === 'none') return undefined
    if (result.kind === 'rejected') {
      this.reportError(new Error(result.message))
      return undefined
    }
    if (result.kind === 'yank') return result.register
    this.endTextSession()
    this.applyStructural(
      result.transition.document,
      result.transition.location,
      this.runtime.newFocus(result.transition.focus.nodeId, result.transition.focus.cursor),
    )
    if (result.cleanup) this.queueAttachmentCleanup()
    return result.register
  }

  /**
   * Whole-node or character Visual `>` / `<` (`docs/PRODUCT.md` §20.2.23): moves the sibling range
   * between `anchorId` and `focusId` `count` levels as one undoable command. Tab may opt into
   * keeping an outdent within the current parent; the default retains Vim `<` behavior. Returns
   * whether it changed the document; an impossible request changes nothing and a depth failure is
   * reported.
   */
  public shiftNodeVisual(
    direction: 'in' | 'out',
    anchorId: NodeId,
    focusId: NodeId,
    count = 1,
    cursor?: number,
    confineOutdentToCurrentParent = false,
  ): boolean {
    const state = this.runtime.ready()
    // The real parent a shift reaches is not displayed in a keyword view (§20.16.4).
    if (this.isPersistenceLocked() || state.keywordView !== undefined) return false
    const result = nodeVisualShiftTransition(
      state.document,
      state.location,
      direction,
      anchorId,
      focusId,
      count,
      cursor ?? (state.focus.nodeId === state.location.selectedNodeId ? state.focus.cursor : 0),
      confineOutdentToCurrentParent,
    )
    if (result.kind === 'none') return false
    if (result.kind === 'rejected') {
      this.reportError(new Error(result.message))
      return false
    }
    this.endTextSession()
    const expansion = result.expandIds.reduce(expandNode, state.expansion)
    this.applyStructural(
      result.transition.document,
      result.transition.location,
      this.runtime.newFocus(result.transition.focus.nodeId, result.transition.focus.cursor),
      expansion,
    )
    return true
  }

  /** Whether the Tab shortcut's location boundary permits shifting this range outward. */
  public canShiftNodeVisualOutWithinCurrentParent(anchorId: NodeId, focusId: NodeId): boolean {
    const state = this.runtime.ready()
    return !nodeVisualShiftIsAtCurrentParentBoundary(state.document, state.location, anchorId, focusId)
  }

  /**
   * Normal `gJ` (`docs/PRODUCT.md` §20.2.14) joins the selected node with the following
   * siblings, and whole-node Visual `gJ` joins the range between `range.anchorId` and
   * `range.focusId`. Either is one undoable command; returns whether it changed the document. A
   * range with two attached nodes is reported and changes nothing.
   */
  public joinNodes(target: { count: number } | { anchorId: NodeId; focusId: NodeId }): boolean {
    const state = this.runtime.ready()
    // The following siblings a join merges may not be listed in a keyword view (§20.16.4).
    if (this.isPersistenceLocked() || state.keywordView !== undefined) return false
    const result =
      'count' in target
        ? forwardJoinTransition(state.document, state.location, state.location.selectedNodeId, target.count)
        : nodeVisualJoinTransition(state.document, state.location, target.anchorId, target.focusId)
    if (result.kind === 'none') return false
    if (result.kind === 'rejected') {
      this.reportError(new Error(result.message))
      return false
    }
    this.endTextSession()
    this.applyStructural(
      result.transition.document,
      result.transition.location,
      this.runtime.newFocus(result.transition.focus.nodeId, result.transition.focus.cursor),
    )
    return true
  }

  /**
   * `Cmd+Enter` (`docs/PRODUCT.md` §2.5): toggles the strikethrough of the sibling range between
   * `anchorId` and `focusId` — one node when they are equal, including the current-parent heading —
   * as one undoable command. Selection stays in place.
   * The ordinary pending-change
   * policy saves the change. Returns whether it changed the document.
   */
  public toggleStrikethrough(anchorId: NodeId, focusId: NodeId): boolean {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked() || state.agendaNotebook?.headingSelected === true) return false
    const document = toggleStrikethrough(state.document, anchorId, focusId)
    if (document === undefined) return false
    this.endTextSession()
    this.applyStructural(document, state.location, state.focus)
    return true
  }

  public backspaceAtStart(cursor: number): boolean {
    const state = this.runtime.ready()
    // Its previous sibling may not be listed in a keyword view, so joining there would act out of sight.
    if (this.isPersistenceLocked() || state.keywordView !== undefined || state.agendaNotebook?.headingSelected === true)
      return false
    const transition =
      deletePreviousEmptyTransition(state.document, state.location, cursor, (id) =>
        state.expansion.expandedIds.has(id),
      ) ?? joinPreviousTextTransition(state.document, state.location, cursor)
    if (transition === undefined) return false
    this.endTextSession()
    this.applyStructural(
      transition.document,
      transition.location,
      this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor),
    )
    return true
  }

  public deleteEmptySelected(): void {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked() || state.agendaNotebook?.headingSelected === true) return
    const transition = deleteEmptySelectedTransition(state.document, state.location, (id) =>
      state.expansion.expandedIds.has(id),
    )
    if (transition === undefined) return
    this.endTextSession()
    this.applyStructural(
      transition.document,
      transition.location,
      this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor),
      undefined,
      false,
    )
    this.queueAttachmentCleanup()
  }

  public moveSelectedTo(insertionIndex: number): void {
    const state = this.runtime.ready()
    this.moveNodeTo(state.location.selectedNodeId, insertionIndex)
  }

  public moveNodeTo(nodeId: NodeId, insertionIndex: number): void {
    const state = this.runtime.ready()
    // applyStructural also blocks publication while locked, but this early guard avoids
    // building and allocating a reordered document before reaching that second guard.
    // Keep both guards: a locked command must avoid transition work as well as publication. A keyword
    // view does not display the real siblings a move reorders (§20.16.4).
    if (this.isPersistenceLocked() || state.keywordView !== undefined) return
    const cursor = state.focus.nodeId === nodeId ? state.focus.cursor : 0
    const transition = moveNodeTransition(state.document, state.location, nodeId, insertionIndex, cursor)
    if (transition === undefined) return
    this.endTextSession()
    this.applyStructural(
      transition.document,
      transition.location,
      this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor),
    )
  }

  /**
   * Moves a node with its subtree under another parent, or to the document root with `parentId`
   * `null`, at `index` among that parent's children counted without the moved node. It is one
   * undoable, pending-save change that opens the receiving fold and selects the moved node; the
   * displayed location follows only when the node leaves it. Returns whether it changed the
   * document: a destination inside the moved subtree or the current place changes nothing, and a
   * subtree that would pass the maximum depth is reported.
   */
  public moveNodeToParent(nodeId: NodeId, parentId: NodeId | null, index: number): boolean {
    const state = this.runtime.ready()
    // Keep the early guard: a locked command must avoid building a moved document, not only publishing it.
    // A keyword view does not display the real parents a move changes (§20.16.4).
    if (this.isPersistenceLocked() || state.keywordView !== undefined) return false
    const cursor = state.focus.nodeId === nodeId ? state.focus.cursor : 0
    const result = moveNodeToParentTransition(state.document, state.location, nodeId, parentId, index, cursor)
    if (result.kind === 'none') return false
    if (result.kind === 'rejected') {
      this.reportError(new Error(result.message))
      return false
    }
    this.endTextSession()
    const expansion = result.expandIds.reduce(expandNode, state.expansion)
    this.applyStructural(
      result.transition.document,
      result.transition.location,
      this.runtime.newFocus(result.transition.focus.nodeId, result.transition.focus.cursor),
      expansion,
    )
    return true
  }

  public async paste(nodeId: NodeId, cursor: number, readClipboard?: EditorServices['readClipboard']): Promise<void> {
    if (this.isPersistenceLocked()) return
    this.runtime.ready()
    const state = this.clipboardTarget(nodeId)
    if (state === undefined) return
    const paste = this.beginClipboardEdit('paste', requireNode(state.document, nodeId).node)
    try {
      await this.trackEdit(this.pasteFromClipboard(paste, cursor, readClipboard))
    } finally {
      this.pendingClipboardEdits.delete(paste)
    }
  }

  private beginClipboardEdit(kind: PendingClipboardEdit['kind'], node: TreeNode): PendingClipboardEdit {
    const edit = {
      kind,
      nodeId: node.id,
      order: ++this.clipboardEditOrder,
      expected: kind === 'cut' ? nodeContent(node) : pasteContent(node),
    }
    this.pendingClipboardEdits.add(edit)
    return edit
  }

  public interruptPendingClipboardEdits(nodeId: NodeId): void {
    for (const edit of this.pendingClipboardEdits) {
      if (edit.nodeId === nodeId) edit.expected = undefined
    }
  }

  // A clipboard edit requested before this paste belongs to its starting content.
  // Preserve rapid cut/paste and repeated paste without accepting an unrelated text edit.
  private advancePendingPastes(order: number, before: TreeNode, next: Document): void {
    for (const paste of this.pendingClipboardEdits) {
      if (
        paste.kind === 'paste' &&
        paste.order > order &&
        paste.nodeId === before.id &&
        paste.expected !== undefined &&
        sameNodeContent(before, paste.expected)
      ) {
        paste.expected = pasteContent(requireNode(next, before.id).node)
      }
    }
  }

  private async trackEdit(operation: Promise<void>): Promise<void> {
    this.pendingEdits.add(operation)
    if (this.pendingEdits.size === 1) this.services.onPendingEditsChanged?.(true)
    try {
      await operation
    } finally {
      this.pendingEdits.delete(operation)
      if (this.pendingEdits.size === 0) this.services.onPendingEditsChanged?.(false)
    }
  }

  private clipboardTarget(nodeId: NodeId): ReadySnapshot | undefined {
    const state = this.runtime.snapshot
    if (state.status !== 'ready' || state.location.selectedNodeId !== nodeId) return
    // A selected keyword heading keeps a hidden node in location, as an Agenda row without a node does.
    if (state.keywordView?.headingSelected === true || state.agendaNotebook?.headingSelected === true) return
    return state
  }

  private pasteTarget(paste: PendingClipboardEdit): ReadySnapshot | undefined {
    const state = this.clipboardTarget(paste.nodeId)
    if (state === undefined || this.isPersistenceLocked()) return
    const node = requireNode(state.document, paste.nodeId).node
    if (paste.expected === undefined || !sameNodeContent(node, paste.expected)) {
      this.reportError(new Error(PASTE_CONFLICT_ERROR))
      return
    }
    return state
  }

  private async pasteFromClipboard(
    paste: PendingClipboardEdit,
    cursor: number,
    readClipboard?: EditorServices['readClipboard'],
  ): Promise<void> {
    const { nodeId } = paste
    this.endTextSession()
    await this.pendingClipboardOperation
    if (this.isPersistenceLocked()) return
    const clipboard = await (readClipboard === undefined ? this.services.readClipboard() : readClipboard())
    if (clipboard.kind === 'text' && clipboard.text === '' && !clipboard.links?.length) return
    const current = this.pasteTarget(paste)
    if (current === undefined) return
    if (clipboard.kind === 'image') {
      // The stored size lets the image reserve its space before its bytes load (`docs/PRODUCT.md` §17.1).
      const attachment: AttachmentReference = {
        id: this.createId(),
        mimeType: 'image/png',
        ...readPngDimensions(clipboard.png),
      }
      this.pendingAttachmentIds.add(attachment.id)
      try {
        await this.services.writeAttachment(attachment.id, clipboard.png)
        const latest = this.pasteTarget(paste)
        if (latest === undefined) return
        const transition = imagePasteTransition(latest.document, latest.location, nodeId, attachment, this.createId)
        this.endTextSession()
        const applied = this.applyStructural(
          transition.document,
          transition.location,
          this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor),
        )
        if (!applied) return
        this.requestImmediateSave()
        if (this.imageToTextAvailable && this.imageToTextQueue.enqueueIndex(transition.focus.nodeId, attachment.id)) {
          void this.runImageToTextQueue()
        }
      } finally {
        this.pendingAttachmentIds.delete(attachment.id)
        this.queueAttachmentCleanup()
      }
      return
    }

    const transition = textPasteTransition(
      current.document,
      current.location,
      nodeId,
      cursor,
      clipboard,
      (count) => Array.from({ length: count }, () => this.createId()),
      false,
    )
    const node = requireNode(current.document, nodeId).node
    const position = Math.max(0, Math.min(cursor, node.text.length))
    // At position 0 the index -1 also reads as undefined, so the position guard only documents intent.
    const insertedWords = countPastedWords(clipboard.text, position > 0 ? node.text[position - 1] : undefined)
    this.endTextSession()
    const applied = this.applyStructural(
      transition.document,
      transition.location,
      this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor),
    )
    if (applied) {
      this.advancePendingPastes(paste.order, node, transition.document)
      this.noteChange(insertedWords, clipboardIntroducesLink(clipboard))
    }
  }

  /**
   * `cursor` is the live caret, which the last focus intent does not follow while the caret moves within a node.
   * A change revealed in another tab keeps it for the tab being left (`docs/PRODUCT.md` §27.3).
   */
  public undo(cursor?: number): void {
    this.endTextSession()
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return
    const previous = this.history.undo(state.document, state.location)
    if (previous === undefined) return
    this.applyHistoryState(state, previous.document, previous.location, cursor)
    this.markPersistedChange()
    this.queueAttachmentCleanup()
  }

  /** `cursor` is the live caret, as for `undo`. */
  public redo(cursor?: number): void {
    // A redo entry exists only after an undo, which ended the session, and any edit that could
    // restart one first begins a history entry that discards the redo branch. The session is
    // therefore already closed here; the call states the boundary and removing it changes nothing.
    this.endTextSession()
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return
    const next = this.history.redo(state.document, state.location)
    if (next === undefined) return
    this.applyHistoryState(state, next.document, next.location, cursor)
    this.markPersistedChange()
    this.queueAttachmentCleanup()
  }

  private historyFocus(nodeId: NodeId, cursor: number): FocusIntent {
    return { ...this.runtime.newFocus(nodeId, cursor), revealLine: 'history' }
  }

  /**
   * Publish a restored history snapshot with the caret at the start of the change it made, which is
   * where Vim leaves it after undo and redo. `reconciled` is the reconciled prior location, used
   * only when the two snapshots hold no locatable difference.
   *
   * Only one tab shows Agenda (`docs/PRODUCT.md` §27.3): a change that a Tree tab would reveal in Agenda
   * is revealed in the Agenda tab instead, as if the user had activated that tab first, or in a new tab
   * when there is none. Pending edits already finished, so the tab change records no edit. The tab being
   * left keeps `cursor`, the live caret.
   */
  private applyHistoryState(
    state: ReadySnapshot,
    document: Document,
    reconciled: Location,
    cursor = state.focus.cursor,
  ): void {
    // Retention consumes the views history released, so it runs once. Tabs share the folds, and a change
    // routed to the Agenda tab comes from a Tree tab without a keyword view.
    const retained = this.retained(state, state.expansion, document)
    const next = this.historyState(state, document, reconciled, retained)
    if (
      this.services.workspaceTabs === true &&
      state.agendaNotebook === undefined &&
      next.agendaNotebook !== undefined
    ) {
      // Leaving Tree for Agenda changes the search scope, which closes Find as every tab change does.
      const agendaTab = recentWorkspaceTab(this.workspaceTabs, true)
      if (agendaTab === undefined) {
        this.openWorkspaceTabFrom(state, cursor, { state: next, changedStructure: true })
      } else {
        const switched = switchWorkspaceTab(this.workspaceTabs, agendaTab, this.captureWorkspacePlace(state, cursor))!
        this.enterWorkspaceTab(state, switched.tabs, switched.show, (shown) =>
          this.historyState(shown, document, reconciled, retained),
        )
      }
      return
    }
    this.runtime.replaceReady(next, true)
  }

  private historyState(
    state: ReadySnapshot,
    document: Document,
    reconciled: Location,
    { expansion, keywordView }: Pick<ReadySnapshot, 'expansion' | 'keywordView'>,
  ): ReadySnapshot {
    if (keywordView !== undefined) {
      // Undo and Redo stay in the keyword view: the change site is selected when it is listed. A view lists
      // only Tree nodes, so a change in Agenda keeps the previous selection like any unlisted change.
      const site = changeSiteFocus(state.document, document, state.location, () => true)
      const restored = site === undefined ? reconciled.selectedNodeId : site.focus.nodeId
      const inTree = (id: NodeId): boolean =>
        locateNode(document, id) !== undefined && agendaDayOfNode(document, id) === undefined
      const selectedNodeId = inTree(restored) ? restored : state.location.selectedNodeId
      const fallback = inTree(selectedNodeId) ? selectedNodeId : document.roots[0]!.id
      // Restored nodes that were listed are still members; history lists nothing new.
      return this.settleKeywordView(
        state,
        {
          ...state,
          document,
          expansion,
          keywordView,
          location: { currentParentId: null, selectedNodeId: fallback },
          focus:
            site !== undefined && site.focus.nodeId === fallback
              ? this.historyFocus(fallback, site.focus.cursor)
              : this.runtime.newFocus(fallback, 0),
        },
        false,
      )
    }
    const target = changeSiteFocus(state.document, document, state.location, (id) =>
      isNodeExpanded(state.expansion, id),
    )
    // A change site is a visible row or the heading of its location. The fallback location
    // was recorded earlier and may select a descendant a collapse has since hidden.
    const location =
      target?.location ?? normalizeVisibleLocation(document, reconciled, (id) => isNodeExpanded(state.expansion, id))
    const focus =
      target === undefined
        ? this.runtime.newFocus(location.selectedNodeId, 0)
        : this.historyFocus(target.focus.nodeId, target.focus.cursor)
    const next = { ...state, document, expansion, location, focus }
    const notebook = state.agendaNotebook
    // Undoing the first creation on a date removes even its day root. There is no node to focus,
    // but the corresponding calendar heading is still visible as an empty day.
    if (target === undefined && state.document.agendaDays !== document.agendaDays) {
      const kept = new Set(document.agendaDays?.map((day) => day.id))
      const removed = state.document.agendaDays?.find((day) => day.children.length > 0 && !kept.has(day.id))
      const removedDay = removed === undefined ? undefined : dayFromAgendaId(removed.id)
      if (removedDay !== undefined) {
        return this.notebookDayState(next, {
          ...notebook,
          today: notebook?.today ?? this.agendaToday(),
          mode: notebook?.mode ?? 'day',
          day: removedDay,
          headingSelected: true,
          focusedCollapsed: false,
          origin: notebook?.origin ?? { location: state.location, cursor: state.focus.cursor },
          collapsedDays: notebook?.collapsedDays ?? new Set(this.agendaFoldMemory.persisted?.days),
        })
      }
    }
    const day = agendaDayOfNode(document, location.selectedNodeId)
    if (day !== undefined) {
      const parentId = agendaParentId(document, day)
      const mode = notebook?.mode ?? 'day'
      const origin = notebook?.origin ?? { location: state.location, cursor: state.focus.cursor }
      next.agendaNotebook = {
        ...notebook,
        today: notebook?.today ?? this.agendaToday(),
        day,
        mode,
        origin,
        headingSelected: location.selectedNodeId === parentId,
        focusedCollapsed: false,
        collapsedDays: notebook?.collapsedDays ?? new Set(this.agendaFoldMemory.persisted?.days),
      }
      if (mode === 'week') {
        next.location = { currentParentId: parentId, selectedNodeId: location.selectedNodeId }
        const ancestors = locateNode(document, location.selectedNodeId)?.ancestors ?? []
        next.expansion = ancestors.slice(1).reduce((folds, node) => expandNode(folds, node.id), expansion)
      }
    } else if (notebook !== undefined) {
      if (target === undefined) return this.notebookDayState(next, { ...notebook, headingSelected: true })
      delete next.agendaNotebook
    }
    return next
  }

  private applyStructural(
    document: Document,
    location: Location,
    focus: FocusIntent,
    expansion: ExpansionState = this.runtime.ready().expansion,
    /** Whether nodes this command creates join an open keyword view; a deletion's placeholder root does not. */
    listCreated = true,
  ): boolean {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return false
    if (this.history.begin(state.document, document)) this.queueAttachmentCleanup()
    const next = { ...state, document, location, focus, ...this.retained(state, expansion, document) }
    this.runtime.replaceReady(
      state.keywordView !== undefined && location.currentParentId === null
        ? this.settleKeywordView(state, next, listCreated)
        : next,
      true,
    )
    this.markPersistedChange()
    return true
  }

  /**
   * Drops the views and keyword-view members of nodes that neither `document` nor any undo or redo
   * snapshot contains (`docs/PRODUCT.md` §§2.4, 20.16.4, 22.1).
   */
  private retained(
    state: ReadySnapshot,
    expansion: ExpansionState,
    document: Document,
  ): Pick<ReadySnapshot, 'expansion' | 'keywordView'> {
    const released = this.history.takeReleasedViewOwners()
    return {
      expansion: releaseViews(expansion, document, released),
      ...(state.keywordView === undefined
        ? {}
        : { keywordView: releaseKeywordMembers(state.keywordView, document, released) }),
    }
  }

  private markPersistedChange(): void {
    if (!this.services.readOnly) this.saveScheduler.markPersistedChange()
  }

  private noteChange(insertedWords: number, saveImmediately: boolean): void {
    this.saveScheduler.noteChange(insertedWords, saveImmediately)
  }

  private requestImmediateSave(): void {
    this.saveScheduler.requestImmediateSave()
  }

  private queueAttachmentCleanup(): void {
    if (!this.services.readOnly) this.saveScheduler.requestAttachmentCleanup()
  }

  private referencedAttachmentIds(): Set<AttachmentId> {
    const ids = new Set<AttachmentId>()
    // The coordinator asks for referenced IDs only after it captured a ready state, and a store never
    // leaves ready, so the else branch is an internal defense.
    if (this.runtime.snapshot.status === 'ready') {
      collectAttachmentIds(this.runtime.snapshot.document).forEach((id) => ids.add(id))
    }
    for (const id of this.history.attachmentIds()) ids.add(id)
    this.pendingAttachmentIds.forEach((id) => ids.add(id))
    return ids
  }

  private handlePersistenceResult(result: SaveSchedulerResult): void {
    // Results arrive only for a state the coordinator captured while ready, and a store never leaves
    // ready, so this guard is an internal defense.
    if (this.runtime.snapshot.status !== 'ready') return
    if (result.status === 'success') {
      // Locking and the quit prompt both follow a failure that set saveError, and only this success
      // path clears any of the three, so the saveError check alone decides whether to publish.
      const wasLocked = this.runtime.snapshot.persistenceLocked === true
      const changed =
        this.runtime.snapshot.saveError !== undefined ||
        wasLocked ||
        this.runtime.snapshot.quitWithoutSavingPrompt === true
      const next = { ...this.runtime.snapshot }
      delete next.saveError
      delete next.persistenceLocked
      delete next.quitWithoutSavingPrompt
      this.runtime.snapshot = next
      // Commit any retained renderer draft before publishing that editing is available again.
      if (wasLocked) this.finishPendingEdits()
      if (changed && this.runtime.snapshot === next) this.runtime.emit()
      return
    }
    this.runtime.snapshot = {
      ...this.runtime.snapshot,
      saveError: messageOf(result.error),
      ...(result.lock ? { persistenceLocked: true } : {}),
    }
    this.runtime.emit()
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : GENERIC_OPERATION_ERROR
}

/**
 * What the active tab shows beyond the saved location: Agenda, or a keyword view that Search opened and that
 * therefore stays in its tab (`docs/PRODUCT.md` §27.1). A view opened in place closes with its tab and is not kept.
 */
function savedActiveView(state: ReadySnapshot): { readonly agenda?: true; readonly keyword?: string } {
  if (state.agendaNotebook !== undefined) return { agenda: true }
  return state.keywordView?.keepInWorkspaceTab === true ? { keyword: state.keywordView.label } : {}
}
