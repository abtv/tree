import {
  retainedAttachmentSummary,
  collectAttachmentIds,
  forestAttachmentSummary,
  createInitialDocument,
  displayedNodes,
  deleteLink,
  editNodeContent,
  insertSubtreeSiblings,
  isTabColumnWidth,
  isValidLocation,
  locateNode,
  normalizeVisibleLocation,
  parsePersistedState,
  releaseMovedNodes,
  removeFromTrash,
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
  moveSelectionTransition,
  openBelowTransition,
  type LocationTransition,
  type SiblingInsertionPosition,
  type StructuralTransition,
} from './editor-command-transitions'
import { clipboardIntroducesLink, nodeContent, sameNodeContent } from './editor-content-changes'
import { EditorHistory, type HistoryRestore } from './editor-history'
import { EditorRuntimeState, type ReadySnapshot } from './editor-runtime-state'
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
import { changeSiteFocus, locateChangeSite } from './editor-undo-focus'
import { EditorTextSession } from './editor-text-session'
import { markedAndStarredNodes } from './starred-nodes'
import { countDocumentNodes } from './node-count'
import {
  NotesRecoveryRequiredError,
  systemClock,
  type AgentRequestView,
  type Clock,
  type EditorServices,
  type EditorSnapshot,
  type FocusIntent,
} from './editor-store-types'
import { countInsertedWords, countPastedWords, DEFAULT_SAVE_TIMING, type SaveTiming } from './save-policy'
import {
  applyNodeFold,
  activateExpansionView,
  archiveExpansion,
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
import { searchResultLocation, type WorkspacePlace } from './workspace-place'
import { markedNodeItems, marksPaneShown, type SidebarView } from './marked-nodes'
import { ReturnPositions } from './return-positions'
import { EmojiHistory } from './emoji-history'
import { runGlobalSearch } from './node-search'
import type { NodeResult } from './node-result'
import { imageSearchTextEnrichment } from '../domain/image-search-text'
import { characterStart } from '../domain/text-characters'
import { ImageToTextQueue } from './image-to-text-queue'
import { canRepeatVimForest } from '../domain/vim-repeat-limits'
import { documentKeywords, keywordPhraseAt, toggleKeyword } from '../domain/keywords'

export type { ClipboardValue, Clock, EditorServices, EditorSnapshot, FocusIntent } from './editor-store-types'
export type { NodeForest, NodeVisualCommand } from './editor-node-visual-transitions'

/** A keyword that `toggleKeyword` added or removed, in its stored spelling (`docs/PRODUCT.md` §20.16.1). */
export interface KeywordToggleResult {
  readonly keyword: string
  readonly added: boolean
}

// Long enough to gather the images of one screen as they finish decoding.
const ATTACHMENT_SIZE_BATCH_DELAY_MS = 100

/** Claude requests of the whole application at once (`docs/PRODUCT.md` §28.3). */
const MAX_AGENT_REQUESTS = 4
const AGENT_NOTICE_MILLISECONDS = 15_000

// Document nodes are immutable. Retain their text and links without retaining the subtree.
function pasteContent({ text, links = [] }: TreeNode) {
  return { text, links }
}

interface PendingClipboardEdit {
  readonly kind: 'cut' | 'paste'
  selection?: { start: number; end: number } | undefined
  readonly nodeId: NodeId
  readonly order: number
  // Starting a local editing draft invalidates the original target even before its text is committed.
  expected: ReturnType<typeof pasteContent> | undefined
}

/** The notes view Archive returns to (`docs/PRODUCT.md` §27.6). */
interface NotesDestination {
  readonly state: ReadySnapshot
  readonly returnPositions: ReturnPositions
}

const EMPTY_OUTLINE: readonly TreeNode[] = [{ id: 'empty-trash', text: '', children: [] }]

export class EditorStore {
  public readonly emojiHistory: EmojiHistory
  private returnPositions = new ReturnPositions()
  /** While Archive is shown, the notes place it returns to; undefined while notes are shown. */
  private archivePlace: WorkspacePlace | undefined
  /** Whether Archive was opened in this session, so its separate outline keeps its place. */
  private archiveVisited = false
  private readonly workspaceViewListeners = new Set<() => void>()
  private readonly tabColumnListeners = new Set<() => void>()
  private readonly viewActivationListeners = new Set<() => void>()
  private visibleRowsCache:
    | {
        document: Document
        parentId: NodeId | null
        expansion: ExpansionState
        rows: readonly VisibleRow[]
      }
    | undefined
  private readonly runtime = new EditorRuntimeState((state) => {
    this.imageToTextQueue.reconcile(state.document)
    this.returnPositions.retainPath(state.document, state.location.currentParentId, state.structuralVersion)
  })
  // History records only the published document, so departing owners come from the published views.
  private readonly history = new EditorHistory(retainedAttachmentSummary, (recorded, replacement) =>
    departedViewOwners(this.runtime.ready().expansion, recorded, replacement),
  )
  private readonly imageToTextQueue = new ImageToTextQueue()
  private readonly pendingAttachmentIds = new Set<AttachmentId>()
  // Decoded image sizes that differ from the stored ones, applied together after a short delay.
  private readonly pendingAttachmentSizes = new Map<AttachmentId, AttachmentDimensions>()
  private attachmentSizeTimer: unknown
  private readonly clock: Clock
  private readonly textSession: EditorTextSession
  private readonly saveScheduler: EditorSaveScheduler
  private readonly pendingEditFinishers = new Set<() => boolean>()
  private readonly attachmentSources = new Set<() => readonly (NodeForest | undefined)[]>()
  private pendingCommandHistoryWrite: Promise<void> | undefined
  private pendingClipboardOperation: Promise<void> | undefined
  private readonly pendingClipboardEdits = new Set<PendingClipboardEdit>()
  private clipboardEditOrder = 0
  private readonly pendingEdits = new Set<Promise<void>>()
  private afterClipboardEdits: (() => void) | undefined
  private readonly editSeals = new Set<AbortSignal>()
  // Where the selected row sits in the window lives outside the snapshot: it changes on every scroll
  // frame and no rendered state depends on it. The renderer measures it; the store reads it when it
  // captures state for a save, so every save carries the live value.
  private selectedRowTop: number | undefined
  private restoredSelectedRowTop: number | undefined
  private readSelectedRowTop: ((nodeId?: NodeId) => number | undefined) | undefined
  private tabColumnWidth: number | undefined
  private sidebarView: SidebarView = { hidden: false, showsEmpty: false }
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
          this.captureTreeRowTop()
          const { expandedIds, starredExpandedIds } = savedExpansionViews(state.expansion)
          const selectedRowTop = this.selectedRowTop
          const view = {
            expandedIds,
            starredExpandedIds,
            ...(selectedRowTop === undefined ? {} : { selectedRowTop }),
            ...(this.tabColumnWidth === undefined ? {} : { tabColumnWidth: this.tabColumnWidth }),
            ...(this.sidebarView.hidden ? { tabColumnHidden: true as const } : {}),
          }
          return { document: state.document, location: state.location, view }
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

  public initialSearchResults(): readonly NodeResult[] {
    return markedAndStarredNodes(this.runtime.ready().document)
  }

  /** The largest possible Search result count, which sizes the stable result counter. */
  public searchResultCapacity(): number {
    return countDocumentNodes(this.runtime.ready().document)
  }

  public get starTarget(): TreeNode | undefined {
    return this.flagTarget()
  }

  private flagTarget(id?: NodeId): TreeNode | undefined {
    const state = this.getSnapshot()
    if (state.status !== 'ready' || this.isPersistenceLocked()) return undefined
    return locateNode(state.document, id ?? state.location.selectedNodeId)?.node
  }

  public toggleStarNode(id?: NodeId): boolean {
    const target = this.flagTarget(id)
    if (target === undefined) return false
    this.finishPendingEdits()
    const state = this.runtime.ready()
    this.applyStructural(toggleStarNode(state.document, target.id), state.location, state.focus)
    return true
  }

  /** Marks or unmarks the node `starTarget` names (`docs/PRODUCT.md` §2.7). */
  public toggleMarkNode(id?: NodeId): boolean {
    const target = this.flagTarget(id)
    if (target === undefined) return false
    this.finishPendingEdits()
    const state = this.runtime.ready()
    this.applyStructural(toggleMarkNode(state.document, target.id), state.location, state.focus)
    return true
  }

  /** The document's keywords in their stored spelling, which completion offers (`docs/PRODUCT.md` §20.16.5). */
  public keywords(): readonly string[] {
    const state = this.runtime.snapshot
    return state.status === 'ready' ? documentKeywords(state.document) : []
  }

  /**
   * Adds the phrase under the caret or selection as a keyword, or removes the keyword with the same identity,
   * as one undoable change (`docs/PRODUCT.md` §20.16.1). Returns the keyword that changed, or undefined when
   * there is no word to mark or the notes cannot change.
   */
  public toggleKeyword(nodeId: NodeId, start: number, end: number): KeywordToggleResult | undefined {
    if (this.runtime.snapshot.status !== 'ready' || this.isPersistenceLocked()) return undefined
    // The caret positions refer to the text the editor shows, so a pending edit, such as a Vim Replace
    // draft, finishes before the phrase is read.
    this.finishPendingEdits()
    const state = this.runtime.ready()
    const node = locateNode(state.document, nodeId)?.node
    const phrase = node === undefined ? undefined : keywordPhraseAt(node.text, start, end)
    if (phrase === undefined) return undefined
    const toggled = toggleKeyword(state.document, phrase)
    if (toggled === undefined || !this.applyStructural(toggled.document, state.location, state.focus)) return undefined
    return { keyword: toggled.keyword, added: toggled.added }
  }

  /**
   * Whether toggling the fold of `foldId` hides the displayed row of `nodeId`. Only a collapse hides rows,
   * and only rows inside the collapsing node.
   */
  public foldHidesRow(foldId: NodeId, nodeId: NodeId): boolean {
    const state = this.runtime.ready()
    if (!isNodeExpanded(state.expansion, foldId)) return false
    const located = locateNode(state.document, nodeId)
    return located !== undefined && located.ancestors.some((ancestor) => ancestor.id === foldId)
  }

  public searchAll(query: string, publish: (results: readonly NodeResult[]) => void): () => void {
    if (query === '') {
      publish([])
      return () => undefined
    }
    const state = this.runtime.ready()
    return runGlobalSearch(state.document, query, publish)
  }

  /** Whether Archive is shown in the main view instead of the notes (`docs/PRODUCT.md` §27.6). */
  public isArchiveOpen = (): boolean => this.archivePlace !== undefined

  /** Whether Archive was opened in this session; its outline then keeps its place until Tree quits. */
  public wasArchiveOpened = (): boolean => this.archiveVisited

  public subscribeWorkspaceView = (listener: () => void): (() => void) => {
    this.workspaceViewListeners.add(listener)
    return () => this.workspaceViewListeners.delete(listener)
  }

  /** Lets the editor end its current input mode after pending edits finish and before the other view is installed. */
  public onViewActivation = (listener: () => void): (() => void) => {
    this.viewActivationListeners.add(listener)
    return () => this.viewActivationListeners.delete(listener)
  }

  /**
   * Shows Archive in the main view (`docs/PRODUCT.md` §27.6). The notes keep their place for the return;
   * `cursor` is the live caret there.
   */
  public openArchive(cursor: number): void {
    if (this.services.desktopWorkspace !== true || this.archivePlace !== undefined) return
    if (this.deferWorkspaceNavigation(cursor, (leaving) => this.openArchive(leaving))) return
    this.finishPendingEdits()
    this.endTextSession()
    const place = this.captureWorkspacePlace(this.runtime.ready(), cursor)
    this.viewActivationListeners.forEach((listener) => listener())
    this.archivePlace = place
    this.archiveVisited = true
    this.emitWorkspaceView()
  }

  /** Returns from Archive to the notes place it was opened from (`docs/PRODUCT.md` §27.6). */
  public closeArchive(): void {
    if (this.archivePlace === undefined) return
    if (this.deferWorkspaceNavigation(undefined, () => this.closeArchive())) return
    this.finishPendingEdits()
    this.endTextSession()
    const place = this.archivePlace
    this.showNotes({
      state: this.workspacePlaceState(this.runtime.ready(), place),
      returnPositions: place.returnPositions,
    })
  }

  /** The house button: the notes Top level, also from Archive (`docs/PRODUCT.md` §2.2). */
  public showNotesRoot(cursor: number): void {
    const place = this.archivePlace
    if (place === undefined) {
      this.navigateToRoot(cursor)
      return
    }
    if (this.deferWorkspaceNavigation(cursor, (leaving) => this.showNotesRoot(leaving))) return
    this.finishPendingEdits()
    this.endTextSession()
    const current = this.runtime.ready()
    const transition = ancestorNavigationTransition(current.document, current.location, null)
    this.showNotes({
      state:
        transition === undefined
          ? this.workspacePlaceState(current, place)
          : { ...current, location: transition.location, focus: this.returnFocus(transition, place.returnPositions) },
      returnPositions: place.returnPositions,
    })
  }

  /** Installs a notes place, leaving Archive when it is shown. The location waits for the next save (§16.1). */
  private showNotes(destination: NotesDestination): void {
    const leavingArchive = this.archivePlace !== undefined
    if (leavingArchive) this.viewActivationListeners.forEach((listener) => listener())
    this.archivePlace = undefined
    this.returnPositions = destination.returnPositions
    this.runtime.installReady(destination.state, true)
    this.markPersistedChange()
    this.runtime.emit()
    if (leavingArchive) this.emitWorkspaceView()
  }

  /** Keep only the latest requested destination while a cut or paste can still publish its place and caret. */
  private deferWorkspaceNavigation(cursor: number | undefined, navigate: (cursor: number) => void): boolean {
    if (this.services.desktopWorkspace !== true || this.pendingEdits.size === 0) return false
    const token = this.runtime.ready().focus.token
    this.afterClipboardEdits = () => {
      const focus = this.runtime.ready().focus
      navigate(cursor !== undefined && focus.token === token ? cursor : focus.cursor)
    }
    return true
  }

  /** The width the sidebar was dragged to (`docs/PRODUCT.md` §27.4), or undefined for the default. */
  public getTabColumnWidth = (): number | undefined => this.tabColumnWidth

  /**
   * Records a dragged sidebar width. It changes nothing in the document or the place and waits for the next
   * ordinary save. Only the desktop workspace keeps it.
   */
  public setTabColumnWidth(width: number): void {
    if (this.services.desktopWorkspace !== true || !isTabColumnWidth(width) || width === this.tabColumnWidth) return
    this.tabColumnWidth = width
    this.markPersistedChange()
  }

  /** Whether the user hid the sidebar (`docs/PRODUCT.md` §27.4). */
  public isTabColumnHidden = (): boolean => this.sidebarView.hidden

  /**
   * The user's sidebar choices: the saved choice to hide it, and the session's choice to show it while nothing is
   * marked (`docs/PRODUCT.md` §27.4). `marksPaneShown` combines them with the number of marked nodes.
   */
  public getSidebarView = (): SidebarView => this.sidebarView

  public subscribeTabColumn = (listener: () => void): (() => void) => {
    this.tabColumnListeners.add(listener)
    return () => this.tabColumnListeners.delete(listener)
  }

  /**
   * Hides the sidebar while it is shown and shows it otherwise, also while nothing is marked. Only hiding or showing
   * a sidebar the user hid changes the saved choice, which waits for the next ordinary save. Only the desktop
   * workspace keeps it.
   */
  public toggleSidebar(): void {
    if (this.services.desktopWorkspace !== true) return
    const state = this.runtime.snapshot
    if (state.status !== 'ready') return
    const markedCount = markedNodeItems(state.document).length
    const { hidden } = this.sidebarView
    const next = marksPaneShown({ ...this.sidebarView, markedCount })
      ? { hidden: true, showsEmpty: false }
      : { hidden: false, showsEmpty: markedCount === 0 }
    this.sidebarView = next
    if (next.hidden !== hidden) this.markPersistedChange()
    this.tabColumnListeners.forEach((listener) => listener())
  }

  /**
   * Opens a marked node from the marks pane as the current parent with its heading selected, leaving Archive when it
   * is shown (`docs/PRODUCT.md` §27.4). Choosing a node is a change of place, so the editor ends its input mode first.
   * The node open already is no change of place: its selection, caret and mode stay.
   */
  public openMarkedNode(nodeId: NodeId): void {
    if (this.services.desktopWorkspace !== true || this.isMarkedNodeOpen(nodeId)) return
    if (this.deferWorkspaceNavigation(undefined, () => this.openMarkedNode(nodeId))) return
    this.finishPendingEdits()
    const current = this.runtime.ready()
    if (locateNode(current.document, nodeId) === undefined) return
    this.endTextSession()
    const location = { currentParentId: nodeId, selectedNodeId: nodeId }
    const state = { ...current, location, focus: this.runtime.newFocus(nodeId, 0) }
    if (this.archivePlace !== undefined) {
      this.showNotes({ state, returnPositions: this.archivePlace.returnPositions })
      return
    }
    this.viewActivationListeners.forEach((listener) => listener())
    this.runtime.replaceReady(state, true)
    this.markPersistedChange()
  }

  /** Whether the notes main view shows this node as the current parent, which the marks pane highlights. */
  public isMarkedNodeOpen = (nodeId: NodeId): boolean => {
    const state = this.runtime.snapshot
    return this.archivePlace === undefined && state.status === 'ready' && state.location.currentParentId === nodeId
  }

  private emitWorkspaceView(): void {
    this.workspaceViewListeners.forEach((listener) => listener())
  }

  private captureWorkspacePlace(state: ReadySnapshot, cursor: number): WorkspacePlace {
    const rowTop = this.treeRowTop()
    return {
      location: state.location,
      cursor,
      ...(rowTop === undefined || !Number.isFinite(rowTop) ? {} : { rowTop }),
      returnPositions: this.returnPositions,
    }
  }

  /**
   * Shows a kept place over the current document. Archive may have changed the document or the shared folds
   * meanwhile: a place that is no longer valid keeps its current parent with the heading selected while that
   * parent exists, and otherwise shows the top level; a selection that a fold now hides moves to its nearest
   * displayed ancestor (§2.4).
   */
  private workspacePlaceState(
    state: ReadySnapshot,
    place: Pick<WorkspacePlace, 'location' | 'cursor' | 'rowTop'>,
  ): ReadySnapshot {
    const valid = isValidLocation(state.document, place.location)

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
      ...state,
      location,
      focus: kept && place.rowTop !== undefined ? { ...focus, returnRowTop: place.rowTop } : focus,
    }
  }

  public getVisibleRows(): readonly VisibleRow[] {
    const state = this.runtime.ready()
    const cached = this.visibleRowsCache
    if (
      cached?.document === state.document &&
      cached.parentId === state.location.currentParentId &&
      cached.expansion === state.expansion
    )
      return cached.rows
    const isExpanded = (id: NodeId): boolean => isNodeExpanded(state.expansion, id)
    const rows = buildVisibleRows(
      displayedNodes(state.document, state.location.currentParentId),
      isExpanded,
      state.location.currentParentId,
    )
    this.visibleRowsCache = {
      document: state.document,
      parentId: state.location.currentParentId,
      expansion: state.expansion,
      rows,
    }
    return rows
  }

  /**
   * The selected row's distance from the top of the window when the document was saved, for the
   * renderer to restore at launch (`docs/PRODUCT.md` §16.1).
   */
  public getRestoredSelectedRowTop(): number | undefined {
    return this.restoredSelectedRowTop
  }

  private treeRowTop(): number | undefined {
    return this.readSelectedRowTop?.()
  }

  private captureTreeRowTop(): void {
    // While Archive is shown the notes are not rendered; the place kept for the return holds their row.
    const measured = this.archivePlace === undefined ? this.treeRowTop() : this.archivePlace.rowTop
    if (measured !== undefined && Number.isFinite(measured)) this.selectedRowTop = Math.max(0, Math.round(measured))
  }

  /**
   * Registers the renderer's measurement of the selected row's distance from the top of the window.
   * It is read whenever state is captured for a save; `undefined` keeps the last known value.
   */
  public registerSelectedRowTopReader(read: (nodeId?: NodeId) => number | undefined): () => void {
    this.readSelectedRowTop = read
    return () => {
      if (this.readSelectedRowTop === read) this.readSelectedRowTop = undefined
    }
  }

  /**
   * The user scrolled the page: a pending change in Tree. Unlike a selection change it never postpones
   * an idle save already armed, because scroll events arrive continuously.
   */
  public noteViewportChange(): void {
    if (this.runtime.snapshot.status !== 'ready') return
    this.saveScheduler.markPersistedChangeWithoutDelay()
  }

  public toggleExpansion(nodeId: NodeId): void {
    const state = this.runtime.ready()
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
    const state = this.runtime.ready()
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

  /** Read transient paste sources only when cleanup needs its keep set. */
  public registerAttachmentSources(read: () => readonly (NodeForest | undefined)[]): () => void {
    this.attachmentSources.add(read)
    return () => this.attachmentSources.delete(read)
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

  /** Asking requires a writable editor so the question includes pending text edits (§28.1). */
  public canAskAgent(): boolean {
    return (
      this.services.askAgent !== undefined && this.services.isAgentEnabled?.() === true && !this.isPersistenceLocked()
    )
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
    // displayed asks nothing: the current parent, like `P` (§20.2.13).
    if (nodeId === location.currentParentId) return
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
      // A canceled request keeps showing `canceling`: main may have sent an activity before the cancel reached it.
      if (request === undefined || this.agentCanceled.has(key)) return
      this.agentRequests.set(key, { ...request, activity })
      this.publishAgentRequests()
    })
    this.agentRequests.set(conversation, { conversation, nodeId, startedAt: this.services.now?.() ?? 0 })
    this.publishAgentRequests()
    try {
      const answer = await askAgent(prompt, conversation)
      // Main may have sent the answer before the cancel reached it.
      if (this.agentCanceled.has(conversation)) {
        this.showAgentNotice('Claude request canceled.')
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
      this.applyStructural(document, state.location, state.focus, expansion)
      if (answer.usage !== undefined) this.showAgentNotice(agentUsageSummary(answer.usage))
    } catch (error) {
      if (this.agentCanceled.has(conversation)) this.showAgentNotice('Claude request canceled.')
      else this.showAgentNotice(`Claude: ${messageOf(error)}`)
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
  private agentNoticeTimer: unknown

  /** Shows a short Claude status notice; it clears itself. */
  private showAgentNotice(message: string): void {
    if (this.runtime.snapshot.status !== 'ready') return
    this.runtime.snapshot = { ...this.runtime.snapshot, agentNotice: message }
    this.runtime.emit()
    if (this.agentNoticeTimer !== undefined) this.clock.clearTimeout(this.agentNoticeTimer)
    this.agentNoticeTimer = this.clock.setTimeout(() => {
      this.agentNoticeTimer = undefined
      if (this.runtime.snapshot.status !== 'ready' || this.runtime.snapshot.agentNotice === undefined) return
      const next = { ...this.runtime.snapshot }
      delete next.agentNotice
      this.runtime.snapshot = next
      this.runtime.emit()
    }, AGENT_NOTICE_MILLISECONDS)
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
      // A host without the desktop sidebar drops its saved width and hidden choice on its next save.
      this.tabColumnWidth = this.services.desktopWorkspace === true ? parsed.view?.tabColumnWidth : undefined
      this.sidebarView = {
        hidden: this.services.desktopWorkspace === true && parsed.view?.tabColumnHidden === true,
        showsEmpty: false,
      }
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
      this.runtime.emit()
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

  public selectNode(nodeId: NodeId, cursor: number): void {
    const state = this.runtime.ready()
    const location = { currentParentId: state.location.currentParentId, selectedNodeId: nodeId }
    if (!isValidLocation(state.document, location)) {
      return
    }
    this.endTextSession()
    this.runtime.replaceReady({
      ...state,
      location,
      focus: this.runtime.newFocus(nodeId, cursor),
    })
    this.markPersistedChange()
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
    this.runtime.replaceReady({ ...state, document: next, expansion: this.retainedExpansion(state.expansion, next) })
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
        this.advancePendingPastes(cut.order, current, next, transition.from, transition.to)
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
    // `applyStructural` ends typing for every structural change. Commands call this for the other
    // boundaries of `docs/PRODUCT.md` §10, and a clipboard command also at the moment it is invoked.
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

  public moveSelection(direction: 'up' | 'down', cursor: number, rowIndex?: number): void {
    const state = this.runtime.ready()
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

  public moveHorizontal(direction: 'left' | 'right', cursor: number): boolean {
    const state = this.runtime.ready()
    const target = moveHorizontalTransition(state.document, state.location, this.getVisibleRows(), direction, cursor)
    if (target === undefined) return false
    this.selectNode(target.nodeId, target.cursor)
    return true
  }

  public enter(cursor?: number, targetId?: NodeId): void {
    const state = this.runtime.ready()
    const location = targetId === undefined ? state.location : { ...state.location, selectedNodeId: targetId }
    this.navigateLevel(enterTransition(state.document, location), 'down', cursor)
  }

  /**
   * Shows and selects a Search target (`docs/PRODUCT.md` §20.14): a target with children is entered and
   * selected as the editable parent heading; a leaf is selected within its parent unless the desktop main view
   * already shows it as the current parent. A live result shown from Archive returns to the notes. `cursor` is
   * the live caret where Search opened. `firstMatch` is where the query first matches the target's own text:
   * the caret goes to the character there, in every case below.
   */
  public openSearchResult(nodeId: NodeId, cursor?: number, firstMatch?: number): void {
    if (this.deferWorkspaceNavigation(cursor, (leaving) => this.openSearchResult(nodeId, leaving, firstMatch))) return
    const desktop = this.services.desktopWorkspace === true
    if (desktop) this.finishPendingEdits()
    const found = locateNode(this.runtime.ready().document, nodeId)
    if (found === undefined) return

    this.endTextSession()
    const current = this.runtime.ready()
    const location = desktop
      ? searchResultLocation(found, current.location)
      : searchResultLocation(found, { currentParentId: null, selectedNodeId: nodeId })
    // Segment only the chosen node's text: a match can start inside a visible character.
    const match = firstMatch === undefined ? undefined : characterStart(found.node.text, firstMatch)
    const archive = this.archivePlace
    if (archive !== undefined) {
      this.showNotes({
        state: this.searchResultState(current, location, match),
        returnPositions: archive.returnPositions,
      })
      return
    }
    if (desktop && location.currentParentId === current.location.currentParentId) {
      this.runtime.replaceReady(this.revealSearchSelection(current, location, cursor ?? current.focus.cursor, match))
      if (current.location.selectedNodeId !== nodeId) this.markPersistedChange()
      return
    }
    this.runtime.replaceReady(this.searchResultState(current, location, match), true)
    this.markPersistedChange()
  }

  /** Selects a Search target where it is already shown: an unmatched target that is selected keeps `cursor`. */
  private revealSearchSelection(
    state: ReadySnapshot,
    location: Location,
    cursor: number,
    match: number | undefined,
  ): ReadySnapshot {
    const sameNode = state.location.selectedNodeId === location.selectedNodeId
    return {
      ...state,
      location,
      focus: {
        ...this.runtime.newFocus(location.selectedNodeId, match ?? (sameNode ? cursor : 0)),
        revealOnlyIfNeeded: true,
        ...(match === undefined ? {} : { revealLine: true as const }),
      },
    }
  }

  private searchResultState(current: ReadySnapshot, location: Location, match?: number): ReadySnapshot {
    const focus = this.runtime.newFocus(location.selectedNodeId, match ?? 0)
    return { ...current, location, focus: match === undefined ? focus : { ...focus, revealLine: true } }
  }

  public leave(cursor?: number): void {
    const state = this.runtime.ready()
    this.navigateLevel(leaveTransition(state.document, state.location), 'up', cursor)
  }

  /** Going back returns the entered node's row to where it stood (`docs/PRODUCT.md` §7.1). */
  private returnFocus(transition: LocationTransition, positions = this.returnPositions): FocusIntent {
    const focus = this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor)
    const { currentParentId, selectedNodeId } = transition.location
    const returnRowTop = positions.take(selectedNodeId, currentParentId)
    return returnRowTop === undefined ? focus : { ...focus, returnRowTop }
  }

  public navigateToAncestor(parentId: NodeId | null, cursor?: number): void {
    const state = this.runtime.ready()
    this.navigateLevel(ancestorNavigationTransition(state.document, state.location, parentId), 'up', cursor)
  }

  private navigateLevel(transition: LocationTransition | undefined, direction: 'up' | 'down', cursor?: number): void {
    if (transition === undefined) return
    const parent = transition.location.currentParentId
    if (
      this.deferWorkspaceNavigation(cursor, (leaving) => {
        if (direction === 'up') this.navigateToAncestor(parent, leaving)
        else if (parent !== null && locateNode(this.runtime.ready().document, parent)) this.enter(leaving, parent)
      })
    )
      return
    const state = this.runtime.ready()
    this.endTextSession()
    const positions = this.returnPositions
    const entered = transition.location.currentParentId
    if (direction === 'down' && entered !== null) {
      const rowTop = this.readSelectedRowTop?.(entered === state.location.selectedNodeId ? undefined : entered)
      if (rowTop !== undefined && Number.isFinite(rowTop))
        positions.remember(entered, state.location.currentParentId, rowTop)
    }
    const focus =
      direction === 'up'
        ? this.returnFocus(transition, positions)
        : this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor)
    const next = { ...state, location: transition.location, focus }
    this.runtime.replaceReady(next, true)
    this.markPersistedChange()
  }

  /** Shows the Tree root, using the same destination as its breadcrumb. */
  public navigateToRoot(cursor?: number): void {
    this.navigateToAncestor(null, cursor)
  }

  public createSiblingOrFirstChild(cursor: number): boolean {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return false
    const transition = createSiblingOrFirstChildTransition(
      state.document,
      state.location,
      cursor,
      this.createId,
      isNodeExpanded(state.expansion, state.location.selectedNodeId),
    )
    if (transition.kind === 'rejected') {
      this.reportError(new Error(transition.message))
      return false
    }
    this.applyStructural(
      transition.document,
      transition.location,
      this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor),
    )
    return true
  }

  /** Explicit row actions keep the current view and do not depend on the fold state. */
  public addOutlineItem(action: 'child' | 'below' | 'duplicate'): boolean {
    if (this.isPersistenceLocked()) return false
    const { document, location, expansion } = this.runtime.ready()
    const id = location.selectedNodeId
    if (id === location.currentParentId && action !== 'child') return false
    const transition =
      action === 'child'
        ? createFirstChildTransition(document, location, this.createId)
        : action === 'below'
          ? createSiblingTransition(document, location, 'after', this.createId)
          : pasteNodeForestTransition(
              document,
              location,
              id,
              'after',
              { nodes: [requireNode(document, id).node], sourceIds: [id] },
              this.createId,
            )
    if (transition.kind === 'rejected') {
      this.reportError(new Error(transition.message))
      return false
    }
    return this.applyStructural(
      transition.document,
      { ...location, selectedNodeId: transition.focus.nodeId },
      this.runtime.newFocus(transition.focus.nodeId, 0),
      action === 'child' ? expandNode(expansion, id) : expansion,
    )
  }

  public createSibling(position: 'before' | 'after'): boolean {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return false
    const transition = this.openTransition(state, position)
    this.applyStructural(
      transition.document,
      transition.location,
      this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor),
      this.expansionAfterOpen(state.expansion, transition),
    )
    return true
  }

  private openTransition(
    state: { document: Document; location: Location; expansion: ExpansionState },
    position: 'before' | 'after',
  ): StructuralTransition & { expandId?: NodeId } {
    return position === 'after'
      ? openBelowTransition(
          state.document,
          state.location,
          this.createId,
          isNodeExpanded(state.expansion, state.location.selectedNodeId),
        )
      : createSiblingTransition(state.document, state.location, position, this.createId)
  }

  private expansionAfterOpen(expansion: ExpansionState, transition: { expandId?: NodeId }): ExpansionState {
    return transition.expandId === undefined ? expansion : expandNode(expansion, transition.expandId)
  }

  public createChild(): boolean {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return false
    const transition = createFirstChildTransition(state.document, state.location, this.createId)
    if (transition.kind === 'rejected') {
      this.reportError(new Error(transition.message))
      return false
    }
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
    const transition = this.openTransition(state, position)
    // Editing the freshly created empty node to empty text is an identity operation;
    // malformed default link entries are discarded by domain normalization.
    const document =
      text === '' ? transition.document : editNodeContent(transition.document, transition.focus.nodeId, text, [])
    this.applyStructural(
      document,
      transition.location,
      this.runtime.newFocus(transition.focus.nodeId, text.length),
      this.expansionAfterOpen(state.expansion, transition),
    )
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
    this.applyStructural(document, transition.location, this.runtime.newFocus(transition.focus.nodeId, text.length))
    // Empty text adds no words; applyStructural already marks the change pending.
    if (text !== '') this.noteChange(countInsertedWords('', text), false)
  }

  public deleteSelected(): boolean {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return false
    const transition = deleteSelectedTransition(
      state.document,
      state.location,
      this.createId,
      this.services.desktopWorkspace,
    )
    if (transition === undefined) return false
    this.applyStructural(
      transition.document,
      transition.location,
      this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor),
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
    if (this.isPersistenceLocked()) return undefined
    const result = deleteSiblingRangeTransition(
      state.document,
      state.location,
      count,
      this.createId,
      this.services.desktopWorkspace,
    )
    if (result === undefined) return undefined
    const { transition, removed } = result
    this.applyStructural(
      transition.document,
      transition.location,
      this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor),
    )
    this.queueAttachmentCleanup()
    return removed
  }

  private pendingArchivePlace: { location: Location; cursor: number; expansion: ExpansionState } | undefined

  /** Only the separate outline projects archived roots into its own rows and focus. */
  public showDeletedNodes(roots: readonly TreeNode[] | undefined, active: boolean, history = false): void {
    if (!this.services.readOnly) return
    const previous = this.runtime.snapshot
    // The outline store is created on the first visit, so the archive is never indexed before Archive is shown.
    if (!active && previous.status === 'loading') return
    const document = { roots: roots?.length ? roots : EMPTY_OUTLINE }
    const first = document.roots[0]!.id
    const location = { currentParentId: null, selectedNodeId: first }
    if (previous.status === 'ready') {
      const changed = previous.document.roots !== document.roots
      if (!changed && (!active || !this.pendingArchivePlace)) return

      if (!active) {
        // A history step involving notes adds or removes whole archive roots. Find the changed
        // sibling now, but defer indexing and activating its expansion view until Archive is shown again.
        const site = history ? locateChangeSite(previous.document, document) : undefined
        const place = this.pendingArchivePlace ?? {
          location: previous.location,
          cursor: previous.focus.cursor,
          expansion: previous.expansion,
        }
        this.pendingArchivePlace = site
          ? { ...place, location: { currentParentId: site.parentId, selectedNodeId: site.nodeId }, cursor: site.cursor }
          : place
      } else {
        const place = this.pendingArchivePlace
        this.pendingArchivePlace = undefined
        const next =
          place && !changed
            ? this.workspacePlaceState(
                { ...previous, expansion: archiveExpansion(place.expansion, previous.document) },
                place,
              )
            : this.historyState(previous, document, location, previous.expansion)
        this.runtime.replaceReady(next, changed)
        return
      }
    }

    this.runtime.replaceReady(
      {
        status: 'ready',
        document,
        location,
        focus: this.runtime.newFocus(first, 0),
        structuralVersion: this.runtime.getStructuralVersion(),
        expansion: COLLAPSED_EXPANSION_STATE,
      },
      true,
    )
  }

  public deleteFromTrash(view: EditorSnapshot, count: number): readonly TreeNode[] | undefined {
    const state = this.runtime.ready()
    if (
      this.isPersistenceLocked() ||
      this.archivePlace === undefined ||
      view.status !== 'ready' ||
      view.document.roots !== state.document.trash
    )
      return undefined

    const result = deleteSiblingRangeTransition(view.document, view.location, count, () => 'empty-trash')
    if (!result) return undefined
    const { removed, transition } = result
    const remaining =
      removed.length === view.document.roots.length && view.document.roots[0] === removed[0]
        ? []
        : transition.document.roots
    const next = removeFromTrash(state.document, remaining, removed)
    if (!this.applyStructural(next, state.location, state.focus)) return undefined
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
      releaseMovedNodes(state.document, source.nodes),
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
      this.services.desktopWorkspace,
    )
    if (result.kind === 'none') return undefined
    if (result.kind === 'rejected') {
      this.reportError(new Error(result.message))
      return undefined
    }
    if (result.kind === 'yank') return result.register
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
   * the number of sibling nodes it moved, or 0 when it changed nothing; an impossible request
   * changes nothing and a depth failure is reported.
   */
  public shiftNodeVisual(
    direction: 'in' | 'out',
    anchorId: NodeId,
    focusId: NodeId,
    count = 1,
    cursor?: number,
    confineOutdentToCurrentParent = false,
  ): number {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return 0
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
    if (result.kind === 'none') return 0
    if (result.kind === 'rejected') {
      this.reportError(new Error(result.message))
      return 0
    }
    const expansion = result.expandIds.reduce(expandNode, state.expansion)
    this.applyStructural(
      result.transition.document,
      result.transition.location,
      this.runtime.newFocus(result.transition.focus.nodeId, result.transition.focus.cursor),
      expansion,
    )
    return result.span
  }

  /** Whether the Tab shortcut's location boundary permits shifting this range outward. */
  public canShiftNodeVisualOutWithinCurrentParent(anchorId: NodeId, focusId: NodeId): boolean {
    const state = this.runtime.ready()
    return !nodeVisualShiftIsAtCurrentParentBoundary(state.document, state.location, anchorId, focusId)
  }

  /**
   * Normal `gJ` (`docs/PRODUCT.md` §20.2.14) joins the selected node with the following
   * siblings, and whole-node Visual `gJ` joins the range between `range.anchorId` and
   * `range.focusId`. Either is one undoable command; returns the number of sibling nodes it joined,
   * or 0 when it changed nothing. A range with two attached nodes is reported and changes nothing.
   */
  public joinNodes(target: { count: number } | { anchorId: NodeId; focusId: NodeId }): number {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return 0
    const result =
      'count' in target
        ? forwardJoinTransition(state.document, state.location, state.location.selectedNodeId, target.count)
        : nodeVisualJoinTransition(state.document, state.location, target.anchorId, target.focusId)
    if (result.kind === 'none') return 0
    if (result.kind === 'rejected') {
      this.reportError(new Error(result.message))
      return 0
    }
    this.applyStructural(
      result.transition.document,
      result.transition.location,
      this.runtime.newFocus(result.transition.focus.nodeId, result.transition.focus.cursor),
    )
    return result.span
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
    if (this.isPersistenceLocked()) return false
    const document = toggleStrikethrough(state.document, anchorId, focusId)
    if (document === undefined) return false
    this.applyStructural(document, state.location, state.focus)
    return true
  }

  public backspaceAtStart(cursor: number): boolean {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return false
    const transition =
      deletePreviousEmptyTransition(
        state.document,
        state.location,
        cursor,
        (id) => state.expansion.expandedIds.has(id),
        this.services.desktopWorkspace,
      ) ?? joinPreviousTextTransition(state.document, state.location, cursor)
    if (transition === undefined) return false
    this.applyStructural(
      transition.document,
      transition.location,
      this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor),
    )
    return true
  }

  public deleteEmptySelected(): boolean {
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return false
    const transition = deleteEmptySelectedTransition(
      state.document,
      state.location,
      (id) => state.expansion.expandedIds.has(id),
      this.services.desktopWorkspace,
    )
    if (transition === undefined) return false
    this.applyStructural(
      transition.document,
      transition.location,
      this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor),
    )
    this.queueAttachmentCleanup()
    return true
  }

  /**
   * Moves a node with its subtree under another parent, or to the document root with `parentId`
   * `null`, at `index` among that parent's children counted without the moved node. It is one
   * undoable, pending-save change that opens the receiving fold and selects the moved node; the
   * displayed location follows only when the node leaves it. Returns whether it changed the
   * document: a destination inside the moved subtree or the current place changes nothing, and a
   * subtree that would pass the maximum depth is reported.
   */
  public moveNodeToParent(nodeId: NodeId, parentId: NodeId | null, index: number, caret?: number): boolean {
    const state = this.runtime.ready()
    // Keep the early guard: a locked command must avoid building a moved document, not only publishing it.
    if (this.isPersistenceLocked()) return false
    const cursor = caret ?? (state.focus.nodeId === nodeId ? state.focus.cursor : 0)
    const result = moveNodeToParentTransition(state.document, state.location, nodeId, parentId, index, cursor)
    if (result.kind === 'none') return false
    if (result.kind === 'rejected') {
      this.reportError(new Error(result.message))
      return false
    }
    const expansion = result.expandIds.reduce(expandNode, state.expansion)
    this.applyStructural(
      result.transition.document,
      result.transition.location,
      this.runtime.newFocus(result.transition.focus.nodeId, result.transition.focus.cursor),
      expansion,
    )
    return true
  }

  public async paste(
    nodeId: NodeId,
    cursor: number,
    readClipboard?: EditorServices['readClipboard'],
    selectionEnd?: number,
  ): Promise<void> {
    if (this.isPersistenceLocked()) return
    this.runtime.ready()
    const state = this.clipboardTarget(nodeId)
    if (state === undefined) return
    const paste = this.beginClipboardEdit('paste', requireNode(state.document, nodeId).node)
    if (selectionEnd !== undefined && selectionEnd > cursor) paste.selection = { start: cursor, end: selectionEnd }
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
  private advancePendingPastes(
    order: number,
    before: TreeNode,
    next: Document,
    from: number,
    to: number,
    split = false,
  ): void {
    for (const paste of this.pendingClipboardEdits) {
      if (
        paste.kind === 'paste' &&
        paste.order > order &&
        paste.nodeId === before.id &&
        paste.expected !== undefined &&
        sameNodeContent(before, paste.expected)
      ) {
        paste.expected = pasteContent(requireNode(next, before.id).node)
        // Keep a disjoint selection anchored to the original text. Overlap consumes it only once.
        const range = paste.selection
        if (!range) continue
        if (split && from < range.end) {
          // Returning to the original row cannot restore a selection moved into a new sibling.
          paste.expected = undefined
        } else if (to <= range.start) {
          const delta = paste.expected.text.length - before.text.length
          range.start += delta
          range.end += delta
        } else if (from < range.end) paste.selection = undefined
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
      if (this.pendingEdits.size === 0) {
        const navigate = this.afterClipboardEdits
        this.afterClipboardEdits = undefined
        navigate?.()
        this.services.onPendingEditsChanged?.(false)
      }
    }
  }

  private clipboardTarget(nodeId: NodeId): ReadySnapshot | undefined {
    const state = this.runtime.snapshot
    if (state.status !== 'ready' || state.location.selectedNodeId !== nodeId) return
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
    requestedCursor: number,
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

    // Replace only after the clipboard read succeeds. Publish the replacement as one undo step.
    const cursor = paste.selection?.start ?? requestedCursor
    const transition = textPasteTransition(
      current.document,
      current.location,
      nodeId,
      cursor,
      clipboard,
      (count) => Array.from({ length: count }, () => this.createId()),
      paste.selection?.end,
    )
    const node = requireNode(current.document, nodeId).node
    const position = Math.max(0, Math.min(cursor, node.text.length))
    // At position 0 the index -1 also reads as undefined, so the position guard only documents intent.
    const insertedWords = countPastedWords(clipboard.text, position > 0 ? node.text[position - 1] : undefined)
    const applied = this.applyStructural(
      transition.document,
      transition.location,
      this.runtime.newFocus(transition.focus.nodeId, transition.focus.cursor),
    )
    if (applied) {
      this.advancePendingPastes(
        paste.order,
        node,
        transition.document,
        cursor,
        paste.selection?.end ?? cursor,
        transition.focus.nodeId !== nodeId,
      )
      this.noteChange(insertedWords, clipboardIntroducesLink(clipboard))
    }
  }

  get canUndo(): boolean {
    return this.history.canUndo
  }
  get canRedo(): boolean {
    return this.history.canRedo
  }

  public undo(): void {
    this.endTextSession()
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return
    const previous = this.history.undo(state.document, state.location)
    if (previous === undefined) return
    this.applyHistoryState(state, previous)
    this.markPersistedChange()
    this.queueAttachmentCleanup()
  }

  public redo(): void {
    // A redo entry exists only after an undo, which ended the session, and any edit that could
    // restart one first begins a history entry that discards the redo branch. The session is
    // therefore already closed here; the call states the boundary and removing it changes nothing.
    this.endTextSession()
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return
    const next = this.history.redo(state.document, state.location)
    if (next === undefined) return
    this.applyHistoryState(state, next)
    this.markPersistedChange()
    this.queueAttachmentCleanup()
  }

  private historyFocus(nodeId: NodeId, cursor: number): FocusIntent {
    return { ...this.runtime.newFocus(nodeId, cursor), revealLine: 'history' }
  }

  /**
   * Publish a restored history snapshot with the caret at the start of the change it made, which is
   * where Vim leaves it after undo and redo. The reconciled prior location is used
   * only when the two snapshots hold no locatable difference.
   */
  private applyHistoryState(state: ReadySnapshot, restored: HistoryRestore): void {
    const { document, location, archiveOnly } = restored
    // Retention consumes the views history released, so it runs once.
    const expansion = this.retainedExpansion(state.expansion, document)
    const archive = this.archivePlace
    if (archive === undefined) {
      this.runtime.replaceReady(this.historyState(state, document, location, expansion), true)
      return
    }
    // Undo and Redo in Archive stay there for a change confined to deleted branches (`docs/PRODUCT.md` §27.6).
    if (archiveOnly) {
      this.runtime.replaceReady({ ...state, document, expansion }, true)
      return
    }
    this.showNotes({
      state: this.historyState(state, document, location, expansion),
      returnPositions: archive.returnPositions,
    })
  }

  private historyState(
    state: ReadySnapshot,
    document: Document,
    reconciled: Location,
    expansion: ExpansionState,
  ): ReadySnapshot {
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
    return { ...state, document, expansion, location, focus }
  }

  private applyStructural(
    document: Document,
    location: Location,
    focus: FocusIntent,
    expansion: ExpansionState = this.runtime.ready().expansion,
  ): boolean {
    // A structural change ends typing (`docs/PRODUCT.md` §10). Ending it where the change applies also covers
    // a change that applies after an await, so typing in another node meanwhile stays out of its undo step.
    this.textSession.end()
    const state = this.runtime.ready()
    if (this.isPersistenceLocked()) return false
    if (this.history.begin(state.document, document)) this.queueAttachmentCleanup()
    const retained = this.retainedExpansion(expansion, document)
    this.runtime.replaceReady({ ...state, document, location, focus, expansion: retained }, true)
    this.markPersistedChange()
    return true
  }

  /**
   * Drops the views of nodes that neither `document` nor any undo or redo snapshot contains
   * (`docs/PRODUCT.md` §§2.4, 22.1).
   */
  private retainedExpansion(expansion: ExpansionState, document: Document): ExpansionState {
    return releaseViews(expansion, document, this.history.takeReleasedViewOwners())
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
    for (const read of this.attachmentSources) {
      for (const source of read()) {
        if (source) for (const id of forestAttachmentSummary(source.nodes).keys()) ids.add(id)
      }
    }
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
