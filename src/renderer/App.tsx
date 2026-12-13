import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { TextMatch } from '../domain/text-search'
import { EditorStore } from '../application/editor-store'
import { displayedNodes, locateNode, nodePath, requireNode, type TreeNode } from '../domain/document'
import { COLLAPSED_EXPANSION_STATE, isNodeExpanded } from '../application/expansion-state'
import { OPERATION_ERROR_PREFIX, SAVE_ERROR_PREFIX, SAVE_LOCKED_MESSAGE } from '../domain/product-messages'
import { AttachmentImage, ImagePreview } from './AttachmentPreview'
import type { AttachmentImageCache } from '../infrastructure/renderer/attachment-image-cache'
import { attachmentImageCache } from '../infrastructure/renderer/electron-services'
import type { VimFoldCommand } from './vim-keyboard-types'
import { AlwaysOnTopToggle } from './AlwaysOnTopToggle'
import { LocationBar } from './LocationBar'
import { LocalSearchPanel } from './LocalSearchPanel'
import { toggleKeywordAtCaret } from './application-commands'
import { CompletionPopup } from './CompletionPopup'
import { CommandPanel } from './CommandPanel'
import { createOutlineStore } from '../application/read-only-outline'
import { ReadOnlyNotice, ReadOnlyOutline, type ReadOnlyOutlineControls } from './ReadOnlyOutline'
import { GlobalSearchPopup } from './GlobalSearchPopup'
import { useCommandPanel } from './use-command-panel'
import { localToday, treeDecorations } from './date-decorations'
import { prepareVimCommand } from './vim-session-finish'
import { clearPending } from './vim-command-state'
import { deletedNodeCommands } from './deleted-node-commands'
import { breadcrumbDropTargets } from '../application/drop-targets'
import { showsTreeRoot } from '../application/displayed-place'
import { NodeInput } from './NodeInput'
import { AgentStatus } from './AgentStatus'
import type { OutlineCommand } from '../shared/ipc'
import { availableOutlineCommands, useStandardTextTarget } from './standard-actions'
import { BranchStatus, StandardTools } from './StandardTools'
import { SearchPrompt } from './SearchPrompt'
import { findPromptComposition } from './editor-composition'
import { createBlankPressFocus } from './blank-press-focus'
import { SearchCount } from './SearchCount'
import { useLocalSearch } from './use-local-search'
import { NodeList } from './NodeList'
import type { DropTarget } from '../application/drop-targets'
import { QuitWithoutSavingPrompt } from './QuitWithoutSavingPrompt'
import { useNodeInputBindings } from './use-node-input-bindings'
import { SCROLL_VIEWPORT_CLASS } from './scroll-viewport'
import { useScrollRestoration } from './use-scroll-restoration'
import { useLeftCommandKey } from './use-left-command-key'
import type { VimMode } from './vim-editing'
import type { EditorServices } from '../application/editor-store-types'
import { blockingSurfaceOpen } from './blocking-surface'
import { shortcutProfile, type ShortcutPlatform } from './shortcut-profile'
import type { DesktopDataOperations } from '../application/notes-archive/desktop-data-operations'
import { DesktopDataActivity } from './DataActivityPanel'
import { usePopupNavigation } from './use-popup-navigation'
import { useLineNumbers } from './use-line-numbers'
import { BooleanPreference, type EditingPreferences } from './editing-preferences'
import { UpdateStatus } from './UpdateStatus'
import { useActiveLineHighlight } from './use-active-line-highlight'
import { getCaret } from './editor-dom'
import { NoteSizeStatus, StatusBar } from './StatusBar'
import { NOTE_SIZE_COMMAND } from './note-size'
import { TAB_COLUMN_WIDTH_PROPERTY, WorkspaceTabBar } from './WorkspaceTabBar'
import { tabColumnWidth } from './workspace-tab-drag'
import { useWorkspaceTabs } from './use-workspace-tabs'
import { hasWorkspaceTabColumn } from '../application/workspace-tabs'
import { workspaceTabCommandAction, workspaceTabVimCommand, type WorkspaceTabAction } from './workspace-tab-keys'
import type { WorkspaceTabCommand } from '../application/command-registry'
import type { TabMenuCommand, TabMenuState } from '../shared/ipc'

export type EditorFindCommand = import('../shared/ipc').FindMenuCommand | 'restore-editor'

interface AppProps {
  startupPreferences?: EditingPreferences
  onQuitDialogChange?: () => void
  platformStatus?: React.ReactNode
  dismissTransientStatus?: () => void
  showAbout?: () => void
  registerSearchCommands?: (run: (command: EditorFindCommand) => void) => () => void
  menuCommands?: import('../application/menu-commands').MenuCommandSource
  store: EditorStore
  /** The saved Vim editing preference, read before the first render so no frame shows the wrong mode. */
  initialVimEnabled?: boolean
  initialLineNumbers?: boolean
  /** Platforms that do not offer Vim also omit its command-panel entry. */
  vimAvailable?: boolean
  /** Whether the host can float its window above other applications. */
  alwaysOnTopAvailable?: boolean
  /** Workspace tabs are a desktop feature (`docs/PRODUCT.md` §27); the browser owns its tab shortcuts. */
  workspaceTabsAvailable?: boolean
  /** Connects the native tab menu commands; returns the disconnect function. */
  registerTabCommands?: (run: (command: TabMenuCommand) => void) => () => void
  /** Reports which native tab menu commands apply. */
  onTabMenuStateChange?: (state: TabMenuState) => void
  /** Enable native rich editing only in text-entry modes in the browser adapter. */
  deferRichEditing?: boolean
  capturePasteClipboard?: (data: DataTransfer) => EditorServices['readClipboard']
  /** The platform whose primary-modifier convention shortcuts follow (`docs/ARCHITECTURE.md` §8). */
  shortcutPlatform?: ShortcutPlatform
  /** Decoded attachment images; the browser adapter supplies a smaller memory budget. */
  attachmentImages?: AttachmentImageCache
  dataOperations?: DesktopDataOperations
  updateFeedback?: import('./update-feedback').UpdateFeedback
}

/** The saved tab column width as the custom property the stylesheet reads, or no style for the default width. */
function tabColumnStyle(width: number | undefined): React.CSSProperties | undefined {
  if (width === undefined) return undefined
  return { [TAB_COLUMN_WIDTH_PROPERTY]: `${tabColumnWidth(width)}px` } as React.CSSProperties
}

export function App({
  platformStatus,
  dismissTransientStatus,
  showAbout,
  registerSearchCommands,
  store,
  initialVimEnabled = false,
  startupPreferences,
  initialLineNumbers = false,
  vimAvailable = true,
  alwaysOnTopAvailable = true,
  workspaceTabsAvailable = true,
  registerTabCommands,
  onTabMenuStateChange,
  deferRichEditing = false,
  capturePasteClipboard,
  shortcutPlatform = 'apple',
  attachmentImages = attachmentImageCache,
  dataOperations,
  updateFeedback,
  menuCommands,
  onQuitDialogChange,
}: AppProps): React.JSX.Element {
  const shortcuts = shortcutProfile(shortcutPlatform)
  const { lineNumbers, applyLineNumbers } = useLineNumbers(initialLineNumbers, store)
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const treeToday = localToday()
  const search = useSyncExternalStore(store.search.subscribe, store.search.session.getSnapshot)
  const searchResult = useSyncExternalStore(store.search.subscribe, store.search.getResult)
  const tabColumnHidden = useSyncExternalStore(store.subscribeTabColumn, store.isTabColumnHidden)
  const searchQuery = search.visible ? (search.draft ?? search.confirmed) : ''
  useEffect(() => () => store.disposeSearch(), [store])
  const [previewAttachmentId, setPreviewAttachmentId] = useState<string>()
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false)
  const tabs = useSyncExternalStore(store.subscribeWorkspaceTabs, store.getWorkspaceTabs)
  const trashOpen = workspaceTabsAvailable && tabs.tabs[tabs.active]?.trash === true
  const hasTrash = workspaceTabsAvailable && tabs.tabs.some((tab) => tab.trash)
  const deletedRoots = state.status === 'ready' ? state.document.trash : undefined
  const historyFocus = state.status === 'ready' && state.focus.revealLine === 'history'
  const trashStore = useMemo(() => (hasTrash ? createOutlineStore() : undefined), [hasTrash])
  useLayoutEffect(() => {
    trashStore?.showDeletedNodes(deletedRoots, trashOpen, historyFocus)
  }, [trashStore, deletedRoots, trashOpen, historyFocus])
  const updateBlocked =
    previewAttachmentId !== undefined || (state.status === 'ready' && state.quitWithoutSavingPrompt === true)
  useEffect(() => {
    void window.treeApi.setAppUpdateBlocked?.(updateBlocked).catch((error: unknown) => store.reportError(error))
  }, [store, updateBlocked])
  const [breadcrumbTarget, setBreadcrumbTarget] = useState<string | null>()
  const readyDocument = state.status === 'ready' ? state.document : undefined
  const readyParentId = state.status === 'ready' ? state.location.currentParentId : null
  const breadcrumbTargets = useMemo(
    () => (readyDocument === undefined ? undefined : breadcrumbDropTargets(readyDocument, readyParentId)),
    [readyDocument, readyParentId],
  )
  const [imageCaretNodeId, setImageCaretNodeId] = useState<string>()
  const [preferences] = useState(
    () =>
      startupPreferences ?? {
        vim: new BooleanPreference(initialVimEnabled),
        alwaysOnTop: new BooleanPreference(false),
      },
  )
  const alwaysOnTop = useSyncExternalStore(preferences.alwaysOnTop.subscribe, preferences.alwaysOnTop.getSnapshot)
  const vimEnabled = useSyncExternalStore(preferences.vim.subscribe, preferences.vim.getSnapshot)
  const appliedVim = useRef(vimEnabled)
  usePopupNavigation(vimEnabled)
  const [vimMode, setVimMode] = useState<VimMode>(vimEnabled ? 'normal' : 'insert')
  const [outlineStatusTarget, setOutlineStatusTarget] = useState<HTMLDivElement | null>(null)
  const outlineControls = useRef<ReadOnlyOutlineControls | undefined>(undefined)
  const showReadOnlyNotice = useRef<(() => void) | null>(null)
  const richEditingEnabled = !deferRichEditing || !vimEnabled || vimMode === 'insert' || vimMode === 'replace'
  const [nodeVisualSelection, setNodeVisualSelection] = useState<{ anchorId: string; focusId: string }>()
  const leftCommandKeyPressed = useLeftCommandKey(shortcuts)
  useLayoutEffect(() => {
    if (startupPreferences) return
    const pin = preferences.alwaysOnTop.observe(
      window.treeApi.getAlwaysOnTop,
      window.treeApi.onAlwaysOnTopChanged,
      (error) => store.reportError(error),
    )
    const stopVim = window.treeApi.onVimEnabledChanged?.(preferences.vim.set)
    return () => {
      pin.dispose()
      stopVim?.()
    }
  }, [preferences, startupPreferences, store])
  const focus = state.status === 'ready' ? state.focus : undefined
  const selectedNodeId = state.status === 'ready' ? state.location.selectedNodeId : undefined
  const persistenceLocked = state.status === 'ready' && state.persistenceLocked === true
  const isExpanded = useCallback(
    (nodeId: string): boolean =>
      state.status === 'ready' && isNodeExpanded(state.expansion ?? COLLAPSED_EXPANSION_STATE, nodeId),
    [state],
  )
  const selectedImage =
    state.status === 'ready' && vimMode === 'normal'
      ? locateNode(state.document, state.location.selectedNodeId)?.node
      : undefined
  const activeImageId =
    selectedImage?.attachment && (selectedImage.id === imageCaretNodeId || !selectedImage.text)
      ? selectedImage.id
      : undefined
  const isImageCaretActive = useCallback((node: TreeNode): boolean => node.id === activeImageId, [activeImageId])
  const requestAlwaysOnTopToggle = useCallback(
    () => preferences.alwaysOnTop.toggle(window.treeApi.setAlwaysOnTop, window.treeApi.getAlwaysOnTop),
    [preferences],
  )
  const toggleAlwaysOnTop = useCallback((): void => {
    void requestAlwaysOnTopToggle().catch((error: unknown) => store.reportError(error))
  }, [requestAlwaysOnTopToggle, store])
  const applyFoldCommand = useCallback(
    (command: VimFoldCommand, nodeId: string): void => store.applyFold(command, nodeId),
    [store],
  )
  const standardEnabled = workspaceTabsAvailable && !vimEnabled
  const {
    bindings: nodeInputBindings,
    shiftFocusedNode,
    setSelectAllNodeId,
    dragFreeze,
    setVimEditing,
    isEditorComposing,
    vimTextCommandState,
    completionPopup,
    acceptCompletion,
    restoreSearchFocus,
    readSearchCaret,
  } = useNodeInputBindings({
    standardActions: standardEnabled,
    store,
    selectedNodeId,
    focus,
    onPreviewAttachment: setPreviewAttachmentId,
    capturePasteClipboard,
    persistenceLocked,
    vimEnabled,
    vimMode,
    setVimMode,
    setImageCaretNodeId,
    nodeVisualSelection,
    setNodeVisualSelection,
    onFoldCommand: applyFoldCommand,
    shortcuts,
  })
  useEffect(() => {
    const resetColumn = () => {
      vimTextCommandState.commandState.verticalGoal = undefined
      const outline = outlineControls.current
      if (outline) outline.vim.commandState.verticalGoal = undefined
    }
    window.addEventListener(NOTE_SIZE_COMMAND, resetColumn)
    return () => window.removeEventListener(NOTE_SIZE_COMMAND, resetColumn)
  }, [vimTextCommandState])

  const applyVimEnabled = useCallback(
    async (nextValue: boolean): Promise<void> => {
      preferences.vim.set(nextValue)
      // The editing mode already changed for this session; a failed write only loses the saved choice.
      await window.treeApi.setVimEnabled(nextValue)
    },
    [preferences],
  )
  useLayoutEffect(() => {
    if (!vimEnabled) return
    return store.onWorkspaceTabActivation(() => {
      if (vimTextCommandState.mode === 'normal') return
      if (vimTextCommandState.mode === 'visual-node') vimTextCommandState.nodeVisual?.exit()
      vimTextCommandState.setMode('normal')
    })
  }, [store, vimEnabled, vimTextCommandState])
  const beforeViewChange = useCallback(() => {
    const active = document.activeElement
    prepareVimCommand(
      vimTextCommandState,
      'view-change',
      active instanceof HTMLElement && active.matches('.node-input') ? active : undefined,
    )
  }, [vimTextCommandState])
  // The one preparation for every change of place (`docs/PRODUCT.md` §20.7): a workspace tab change, going to the
  // root, and a Search result or destination. It prepares the editor as a view change does, and closes Find, which
  // belongs to the place it searched (§27.3), with focus back in the editor. Returns the caret of the place being
  // left, read from the live editor, when one has focus.
  const prepareForPlaceChange = (): number | undefined => {
    if (trashOpen) {
      outlineControls.current?.closeFind()
      return undefined
    }
    beforeViewChange()
    store.search.interruptNavigation()
    const focusedFind = document.activeElement
    const findFocused =
      focusedFind instanceof Element && focusedFind.closest('.local-search-panel, .search-input-line') !== null
    const drafting = store.search.session.getSnapshot().draft !== undefined
    if (drafting) store.search.cancelDraft()
    if (drafting || findFocused) restoreSearchFocus()
    if (store.search.session.getSnapshot().visible) store.hideSearch()
    const focused = document.activeElement
    return focused instanceof HTMLElement && focused.matches('.node-input') ? getCaret(focused) : undefined
  }
  const panelToggleKeyword = useCallback(
    () => toggleKeywordAtCaret(store, vimEnabled ? vimTextCommandState : undefined),
    [store, vimEnabled, vimTextCommandState],
  )
  const searchAction = useRef<(command: EditorFindCommand) => void>(() => undefined)
  const showArchive = (): void => {
    if (!workspaceTabsAvailable || state.status !== 'ready' || trashOpen) return
    const cursor = prepareForPlaceChange() ?? state.focus.cursor
    store.openWorkspaceTab(cursor, 'trash')
  }
  const closeTrashView = (): void => {
    const cursor = prepareForPlaceChange()
    const current = store.getSnapshot()
    if (current.status === 'ready') store.showRootTab(cursor ?? current.focus.cursor)
  }
  // Tab commands need no open dialog, update block or command panel (`docs/PRODUCT.md` §27). The panel runs its tab
  // commands after it closes, so it checks the rest.
  const workspaceTabsReady = state.status === 'ready' && !updateBlocked
  const workspaceTabCommand = useRef<(command: WorkspaceTabCommand) => void>(() => undefined)
  const panelWorkspaceTabs = useMemo(
    () =>
      workspaceTabsAvailable
        ? { ready: workspaceTabsReady, run: (command: WorkspaceTabCommand) => workspaceTabCommand.current(command) }
        : undefined,
    [workspaceTabsAvailable, workspaceTabsReady],
  )
  const { textTarget, setArchiveRange } = useStandardTextTarget(standardEnabled, trashOpen)
  const standardCommand = useRef<((command: OutlineCommand) => void) | null>(null)
  const archive = trashOpen ? trashStore : undefined
  const { bindInput: bindCommandInput, ...commandPanel } = useCommandPanel({
    standard: standardEnabled
      ? {
          enabled: availableOutlineCommands({ store, archive, session: vimTextCommandState, textTarget }),
          run: (command) => standardCommand.current?.(command),
        }
      : undefined,
    readOnly: trashOpen,
    showArchive,
    showAbout,
    searchCommand: (command) => {
      window.setTimeout(() => searchAction.current(command), 0)
    },
    menuCommands: menuCommands ?? dataOperations?.menuCommands,
    workspaceTabs: panelWorkspaceTabs,
    vimAvailable,
    alwaysOnTopAvailable,
    shortcuts,
    store,
    vimEnabled,
    getVimState: () => (trashOpen ? outlineControls.current?.vim : vimTextCommandState),
    isEditorComposing,
    alwaysOnTop,
    toggleAlwaysOnTop: requestAlwaysOnTopToggle,
    applyVimEnabled,
    lineNumbers,
    applyLineNumbers,
    beforeOpen: () => {
      updateFeedback?.dismissError()
      dataOperations?.dismissTransientStatus()
      dismissTransientStatus?.()
      if (trashOpen) {
        outlineControls.current?.prepareOverlay()
        return
      }
      store.search.interruptNavigation()
      const active = document.activeElement
      // The Find panel unmounts under the command panel, so its focus returns to the editor at the last match
      // first, as Find's own restoration places it, and closing the command panel restores that editor.
      const findFocused = active instanceof Element && active.closest('.local-search-panel') !== null
      const drafting = store.search.session.getSnapshot().draft !== undefined
      if (drafting) store.search.cancelDraft()
      if (drafting || findFocused) restoreSearchFocus()
      if (vimEnabled && vimTextCommandState.mode === 'insert') {
        // Interrupt typing without recording a dot repeat, then capture the Normal block for dismissal.
        beforeViewChange()
        setVimEditing(true)
      }
    },
    toggleKeyword: panelToggleKeyword,
  })
  const canChangeWorkspaceTab = workspaceTabsReady && !commandPanel.open
  const openGlobalSearch = useRef<(() => void) | undefined>(undefined)
  // Dialogs are not React state here, so each tab command also checks for an open one.
  const workspaceTabsChangeable = (fromPanel = false): boolean =>
    (fromPanel ? workspaceTabsReady : canChangeWorkspaceTab) && !blockingSurfaceOpen()
  const tabPreparation = useRef<(fromPanel: boolean) => number | undefined | false>(() => false)
  useLayoutEffect(() => {
    tabPreparation.current = (fromPanel) => workspaceTabsChangeable(fromPanel) && prepareForPlaceChange()
    return () => {
      tabPreparation.current = () => false
    }
  })
  const runWorkspaceTabAction = (action: WorkspaceTabAction, fromPanel = false): void => {
    const current = store.getSnapshot()
    if (!workspaceTabsChangeable(fromPanel) || current.status !== 'ready') return
    if (action === 'sidebar') {
      store.toggleTabColumn()
      return
    }
    const prepare = () => tabPreparation.current(fromPanel)
    if (action === 'close') store.closeWorkspaceTab(undefined, prepare)
    else store.switchWorkspaceTab(action.select, readSearchCaret(), prepare)
  }
  const workspaceTabs = useWorkspaceTabs({
    store,
    shortcuts,
    available: workspaceTabsAvailable,
    canChange: canChangeWorkspaceTab && !globalSearchOpen,
    vimCommandState: vimTextCommandState.commandState,
    vim: { enabled: vimEnabled, mode: vimMode, readOnlyOpen: trashOpen },
    sidebarHidden: tabColumnHidden,
    run: runWorkspaceTabAction,
    registerMenuCommands: registerTabCommands,
    onMenuStateChange: onTabMenuStateChange,
  })
  useLayoutEffect(() => {
    workspaceTabCommand.current = (command) => {
      const action = workspaceTabCommandAction(command, store.getWorkspaceTabs())
      if (action !== undefined) runWorkspaceTabAction(action, true)
    }
  })
  const activeLineRoot = useRef<HTMLElement | null>(null)
  const blankPress = useMemo(() => createBlankPressFocus(), [])
  const refreshActiveLine = useActiveLineHighlight(activeLineRoot)
  const localSearch = useLocalSearch({
    vimEnabled,
    completionOpen: completionPopup !== undefined,
    store,
    shortcuts,
    blocked: commandPanel.open || previewAttachmentId !== undefined || trashOpen,
    readEditorCaret: readSearchCaret,
    restoreEditor: restoreSearchFocus,
    beforeOpen: () => {
      const active = document.activeElement
      prepareVimCommand(
        vimTextCommandState,
        'search-open',
        active instanceof HTMLElement && active.matches('.node-input') ? active : undefined,
      )
    },
    beforeNavigate: () => clearPending(vimTextCommandState.commandState),
    beforeJump: () => {
      const active = document.activeElement
      prepareVimCommand(
        vimTextCommandState,
        'search-jump',
        active instanceof HTMLElement && active.matches('.node-input') ? active : undefined,
      )
    },
  })
  useEffect(() => {
    return store.search.onJump(() => {
      const mode = vimTextCommandState.mode
      if (mode === 'visual' || mode === 'visual-node' || mode === 'replace') {
        setNodeVisualSelection(undefined)
        vimTextCommandState.setMode('normal')
      }
    })
  }, [store, vimTextCommandState, setNodeVisualSelection])
  useLayoutEffect(() => {
    searchAction.current = (command) => {
      if (command === 'all') openGlobalSearch.current?.()
      else if (trashOpen) outlineControls.current?.find(command)
      else if (command === 'find') localSearch.open()
      else if (command === 'restore-editor') restoreSearchFocus()
      else localSearch.navigate(command === 'next' ? 1 : -1)
    }
  }, [localSearch, restoreSearchFocus, trashOpen])
  useEffect(() => window.treeApi.onFindMenuCommand?.((command) => searchAction.current(command)), [])
  useEffect(() => registerSearchCommands?.((command) => searchAction.current(command)), [registerSearchCommands])
  useLayoutEffect(() => {
    const apply = (): void => {
      const nextValue = preferences.vim.getSnapshot()
      if (appliedVim.current === nextValue) return
      appliedVim.current = nextValue
      // Disabling Vim hides visible search as Escape does; folds that a text click left to search stay open
      // (§20.2.31). A focused `/` prompt unmounts with it, so the editor takes focus back first.
      if (!nextValue && trashOpen) outlineControls.current?.disableVim()
      if (!nextValue && store.search.session.getSnapshot().visible) {
        const active = document.activeElement
        const prompted = active instanceof Element && active.closest('.search-input-line') !== null
        store.hideSearch()
        if (prompted) searchAction.current('restore-editor')
      }
      setVimEditing(nextValue)
    }
    const remove = preferences.vim.subscribe(apply)
    apply()
    return remove
  }, [preferences, setVimEditing, store, trashOpen])
  // Called after the input bindings so the restore aligns the selected row after their initial focus.
  useScrollRestoration(store, state.status === 'ready')
  useLayoutEffect(() => {
    if (state.status !== 'loading') dataOperations?.presentStartupImportNotice()
  }, [dataOperations, state.status])
  // Reaching another level ends both Visual modes: a whole-node range is relative to the displayed
  // level, and a character range belongs to the node being left (PRODUCT §20.2.6). The mode changes
  // through the bindings' one writer, which clears the character range with it.
  const leaveVisualModes = useCallback((): void => {
    const mode = vimTextCommandState.mode
    if (mode !== 'visual' && mode !== 'visual-node') return
    setNodeVisualSelection(undefined)
    vimTextCommandState.setMode('normal')
  }, [vimTextCommandState, setNodeVisualSelection])
  const enterNode = useCallback(
    (node: TreeNode): void => {
      const cursor = readSearchCaret()
      // The disclosure control's own mousedown handler calls preventDefault to avoid stealing
      // focus while dragging, which also suppresses the browser's default blur on click. Blur the
      // active input explicitly so a pending Insert or Replace session finishes before navigating.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      leaveVisualModes()
      store.enter(cursor, node.id)
    },
    [store, leaveVisualModes, readSearchCaret],
  )
  const activateNode = useCallback(
    (node: TreeNode): void => {
      store.selectNode(node.id, 0)
    },
    [store],
  )
  const moveNode = useCallback(
    (nodeId: string, target: DropTarget): void => {
      const before = store.getSnapshot()
      if (before.status !== 'ready') return
      const sourceParent = requireNode(before.document, nodeId).ancestors.at(-1)?.id ?? null
      const moved = store.moveNodeToParent(nodeId, target.parentId, target.index)
      if (moved && sourceParent !== target.parentId && vimTextCommandState.mode === 'visual-node') {
        setNodeVisualSelection(undefined)
        vimTextCommandState.setMode('normal')
      }
    },
    [store, vimTextCommandState, setNodeVisualSelection],
  )
  const onToggleExpansion = useCallback(
    (node: TreeNode): void => {
      const before = store.getSnapshot()
      // Only a collapse of the displayed folds hides rows: a strict descendant of the collapsing node. The
      // collapsing node's own row stays visible, and an unrelated row's selection, caret, and focus must stay
      // untouched, so every check runs before the toggle.
      const isHiddenByCollapse = (nodeId: string): boolean =>
        before.status === 'ready' && store.foldHidesRow(node.id, nodeId)
      const hidesSelection = before.status === 'ready' && isHiddenByCollapse(before.location.selectedNodeId)
      const hidesVisualSelection =
        nodeVisualSelection !== undefined &&
        (isHiddenByCollapse(nodeVisualSelection.anchorId) || isHiddenByCollapse(nodeVisualSelection.focusId))
      // Finish a pending edit session before it is hidden, the same way entering or leaving a node
      // does; an unrelated collapse must not blur the currently focused row.
      if (hidesSelection && search.draft === undefined && document.activeElement instanceof HTMLElement)
        document.activeElement.blur()
      // A hidden selection takes its character Visual range with it.
      if (hidesSelection && vimTextCommandState.mode === 'visual') vimTextCommandState.setMode('normal')
      store.toggleExpansion(node.id)
      if (hidesVisualSelection) {
        setNodeVisualSelection(undefined)
        vimTextCommandState.setMode('normal')
      }
    },
    [store, nodeVisualSelection, setNodeVisualSelection, vimTextCommandState, search.draft],
  )
  const navigateToAncestor = useCallback(
    (parentId: string | null): void => {
      leaveVisualModes()
      store.navigateToAncestor(parentId, readSearchCaret())
    },
    [store, leaveVisualModes, readSearchCaret],
  )
  const dismissQuitWithoutSaving = useCallback((): void => {
    store.dismissQuitWithoutSavingPrompt()
  }, [store])
  const quitWithoutSaving = useCallback((): void => {
    void window.treeApi.quitWithoutSaving()
  }, [])
  const recordImageSize = useCallback(
    (attachmentId: string, width: number, height: number) =>
      store.recordAttachmentDimensions(attachmentId, width, height),
    [store],
  )
  const renderInput = useCallback(
    (node: TreeNode, label: string, match?: TextMatch): React.JSX.Element => (
      <>
        <NodeInput
          imageCaretActive={isImageCaretActive(node)}
          imageOnly={node.text.length === 0 && node.attachment !== undefined}
          node={node}
          label={label}
          decorations={treeDecorations(node, treeToday)}
          searchQuery={searchQuery}
          currentMatch={match}
          richEditingEnabled={richEditingEnabled}
          {...nodeInputBindings(node)}
        />
        {node.attachment === undefined ? null : (
          <AttachmentImage
            attachmentId={node.attachment.id}
            width={node.attachment.width}
            height={node.attachment.height}
            recognitionComplete={node.attachment.searchText !== undefined}
            imageCaretActive={isImageCaretActive(node)}
            images={attachmentImages}
            onOpen={setPreviewAttachmentId}
            onNaturalSize={recordImageSize}
          />
        )}
      </>
    ),
    [
      attachmentImages,
      isImageCaretActive,
      nodeInputBindings,
      recordImageSize,
      richEditingEnabled,
      searchQuery,
      treeToday,
    ],
  )
  const commandList = commandPanel.open ? (
    <CommandPanel
      matches={commandPanel.matches}
      selected={commandPanel.selected}
      context={commandPanel.context}
      run={commandPanel.run}
      shortcuts={shortcuts}
      targetTitle={workspaceTabsAvailable ? commandPanel.targetTitle : undefined}
    />
  ) : null
  const commandInput = (
    <label className="command-input-line">
      {vimEnabled && !workspaceTabsAvailable ? <span aria-hidden="true">:</span> : null}
      <input
        ref={bindCommandInput}
        placeholder={workspaceTabsAvailable ? 'Find an action…' : vimEnabled ? undefined : 'Run Command'}
        value={commandPanel.input}
        onChange={(event) => commandPanel.changeInput(event.target.value)}
        aria-label="Command"
        role="combobox"
        aria-expanded="true"
        aria-controls="command-panel"
        aria-autocomplete="list"
        autoComplete="off"
        spellCheck={false}
        aria-activedescendant={
          commandPanel.matches[commandPanel.selected] === undefined
            ? undefined
            : `command-${commandPanel.matches[commandPanel.selected]?.name}`
        }
      />
    </label>
  )

  const desktopPalette = workspaceTabsAvailable && commandPanel.open
  const commandOverlay = desktopPalette ? (
    <div
      className="action-palette"
      role="dialog"
      aria-label="Actions"
      onMouseDown={(event) => {
        if (event.target instanceof Element && !event.target.closest('.command-input-line, .command-panel'))
          event.preventDefault()
      }}
    >
      {commandInput}
      {commandList}
      {commandPanel.matches.length === 0 && <div className="action-empty">No matching actions</div>}
      <footer>
        <span className="command-count">
          {commandPanel.matches.length} of {commandPanel.total}
        </span>
        <span>↑ ↓ Navigate</span>
        <span>↵ Run</span>
        <span>Esc Close</span>
      </footer>
    </div>
  ) : (
    commandList
  )

  if (state.status === 'loading')
    return (
      <main className="app-shell">
        <p>Loading document…</p>
      </main>
    )
  const updateStatus = updateFeedback ? (
    <UpdateStatus
      feedback={updateFeedback}
      hidden={
        commandPanel.open ||
        commandPanel.message !== undefined ||
        state.operationError !== undefined ||
        (state.status === 'ready' &&
          (state.saveError !== undefined ||
            persistenceLocked ||
            state.agentNotices?.[tabs.tabs[tabs.active]!.id] !== undefined ||
            state.agentRequests?.some((request) => request.tabId === tabs.tabs[tabs.active]!.id) === true))
      }
    />
  ) : (
    <span aria-hidden="true" className="status-bar-spacer" />
  )
  const operationError =
    state.operationError === undefined ? null : (
      <span className="save-error" role="alert">
        {OPERATION_ERROR_PREFIX} {state.operationError}
      </span>
    )
  if (state.status === 'error') {
    return (
      <div className="tree-app">
        <main className="app-shell error-state" role="alert">
          <h1>Tree could not open this document</h1>
          <p>{state.message}</p>
          <p>
            {state.notesRecoveryRequired
              ? 'Restart Tree to complete the notes import.'
              : 'The existing data was left unchanged.'}
          </p>
        </main>
        {commandOverlay}
        <StatusBar>
          <div className="status-notifications">
            {operationError}
            {dataOperations === undefined ? null : <DesktopDataActivity operations={dataOperations} />}
            {platformStatus}
          </div>
          <div className="status-controls">
            {commandPanel.open && !desktopPalette ? commandInput : commandPanel.message}
            {commandPanel.open && !desktopPalette ? (
              <span className="command-count">
                {commandPanel.matches.length} of {commandPanel.total}
              </span>
            ) : (
              updateStatus
            )}
          </div>
        </StatusBar>
      </div>
    )
  }

  const currentParent =
    state.location.currentParentId === null
      ? undefined
      : requireNode(state.document, state.location.currentParentId).node
  const nodes = displayedNodes(state.document, state.location.currentParentId)
  const path = state.location.currentParentId === null ? [] : nodePath(state.document, state.location.currentParentId)
  const topLevel = showsTreeRoot(state)

  const hasTabColumn = workspaceTabsAvailable && hasWorkspaceTabColumn(workspaceTabs)
  const showsTabColumn = hasTabColumn && !tabColumnHidden
  const tabColumnAction = showsTabColumn ? 'Hide Sidebar' : 'Show Sidebar'

  const content = (
    <>
      {showsTabColumn ? (
        <WorkspaceTabBar
          document={state.document}
          tabs={workspaceTabs}
          active={{ currentParentId: state.location.currentParentId }}
          onSelect={(index) => runWorkspaceTabAction({ select: index })}
          onMove={(from, to) => store.moveWorkspaceTab(from, to)}
          onResize={(width) => store.setTabColumnWidth(width)}
          getTabs={store.getWorkspaceTabs}
          onActivation={store.onWorkspaceTabActivation}
          canChange={workspaceTabsChangeable}
          onClose={(index) => {
            if (index === store.getWorkspaceTabs().active) runWorkspaceTabAction('close')
            else store.closeWorkspaceTab(index)
          }}
        />
      ) : null}
      {trashOpen && trashStore ? (
        <ReadOnlyOutline
          refreshActiveLine={refreshActiveLine}
          store={trashStore}
          title="Archive"
          empty={!deletedRoots?.length}
          vimEnabled={vimEnabled}
          searchBlocked={commandPanel.open || updateBlocked}
          images={attachmentImages}
          onPreview={setPreviewAttachmentId}
          lineNumbers={lineNumbers}
          shortcuts={shortcuts}
          statusTarget={outlineStatusTarget}
          onBlockedEdit={() => showReadOnlyNotice.current?.()}
          controlsRef={outlineControls}
          onTextSelection={setArchiveRange}
          onClose={closeTrashView}
          branches={deletedNodeCommands(store, trashStore, vimTextCommandState)}
          onHistory={(action) => {
            store[action]()
            const { tabs, active } = store.getWorkspaceTabs()
            if (!tabs[active]?.trash) trashStore.hideSearch()
          }}
          handleTabKey={(event, pending) => {
            const index = workspaceTabVimCommand(event, pending, workspaceTabs)
            if (index === undefined) return false
            if (index !== null) runWorkspaceTabAction({ select: index })
            return true
          }}
        />
      ) : (
        <LocationBar
          path={path}
          currentParentId={state.location.currentParentId}
          onNavigate={navigateToAncestor}
          dropParentId={breadcrumbTarget}
        />
      )}
      {/* Electron processes drag regions in document order. Exclude the controls after the column and the bar. */}
      {showsTabColumn && (
        <button
          type="button"
          className={`tab-column-root${breadcrumbTarget === null ? ' location-drop-target' : ''}`}
          aria-label="Open Top level"
          disabled={!canChangeWorkspaceTab || globalSearchOpen}
          onMouseDown={(event) => event.preventDefault()}
          onClick={trashOpen ? closeTrashView : () => store.navigateToRoot(prepareForPlaceChange())}
        >
          Top level
        </button>
      )}
      {hasTabColumn && (
        <button
          type="button"
          className="tab-column-toggle"
          aria-label={tabColumnAction}
          aria-expanded={showsTabColumn}
          disabled={!canChangeWorkspaceTab || globalSearchOpen}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => runWorkspaceTabAction('sidebar')}
        >
          <svg aria-hidden="true" width="20" height="16" viewBox="0 0 20 16" fill="none">
            <g stroke="currentColor" strokeWidth="1.5">
              <rect x=".75" y=".75" width="18.5" height="14.5" rx="3" />
              <path d="M7 .75v14.5" />
            </g>
            <path
              d="M3.5 4.75h.75M3.5 8h.75M3.5 11.25h.75"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
          </svg>
          <span aria-hidden="true" className="status-tooltip">
            {tabColumnAction} {shortcuts.format({ key: 'S', withControl: true })}
          </span>
        </button>
      )}
      <GlobalSearchPopup
        openRef={openGlobalSearch}
        onOpenChange={workspaceTabsAvailable ? setGlobalSearchOpen : undefined}
        workspaceTabsAvailable={workspaceTabsAvailable}
        store={store}
        attachmentImages={attachmentImages}
        shortcuts={shortcuts}
        blocked={commandPanel.open || state.quitWithoutSavingPrompt === true}
        isEditorComposing={(target) => isEditorComposing(target) || findPromptComposition.owns(target)}
        beforeOpen={() => {
          if (trashOpen) {
            outlineControls.current?.prepareOverlay()
            return
          }
          prepareVimCommand(vimTextCommandState, 'focus-borrow')
          store.search.interruptNavigation()
          if (store.search.session.getSnapshot().draft !== undefined) {
            store.search.cancelDraft()
            restoreSearchFocus()
          }
        }}
        beforeVisit={prepareForPlaceChange}
        visitDestination={(destination) => {
          if (destination === 'trash') {
            showArchive()
            return
          }
          const current = store.getSnapshot()
          if (current.status !== 'ready' || (!trashOpen && showsTreeRoot(current))) return
          store.showRootTab(prepareForPlaceChange() ?? current.focus.cursor)
        }}
      />
      <div className={SCROLL_VIEWPORT_CLASS} inert={trashOpen}>
        <section
          onClick={(event) => {
            if (
              event.button === 0 &&
              search.visible &&
              event.target instanceof Element &&
              event.target.closest('.node-input')
            )
              store.hideSearchAtPointer()
          }}
          className={topLevel ? 'editor-shell editor-shell-top-level' : 'editor-shell'}
        >
          {currentParent === undefined ? null : (
            <section
              aria-label="Current parent"
              className="current-parent"
              data-starred={currentParent.starred}
              data-marked={currentParent.marked}
              data-color-depth={path.length - 1}
              data-has-attachment={currentParent.attachment !== undefined}
              onClick={(event) => {
                if (currentParent.text.length !== 0 || currentParent.attachment === undefined) return
                const target = event.target
                if (target instanceof Element && target.closest('.node-input, .attachment-button, a, button') !== null)
                  return
                activateNode(currentParent)
              }}
            >
              <NodeInput
                imageCaretActive={isImageCaretActive(currentParent)}
                imageOnly={currentParent.text.length === 0 && currentParent.attachment !== undefined}
                node={currentParent}
                label="Current parent"
                parent
                decorations={treeDecorations(currentParent, treeToday)}
                searchQuery={searchQuery}
                currentMatch={
                  searchResult?.destination?.nodeId === currentParent.id ? searchResult.destination : undefined
                }
                richEditingEnabled={richEditingEnabled}
                {...nodeInputBindings(currentParent)}
              />
              {currentParent.attachment === undefined ? null : (
                <AttachmentImage
                  attachmentId={currentParent.attachment.id}
                  width={currentParent.attachment.width}
                  height={currentParent.attachment.height}
                  recognitionComplete={currentParent.attachment.searchText !== undefined}
                  imageCaretActive={isImageCaretActive(currentParent)}
                  images={attachmentImages}
                  onOpen={setPreviewAttachmentId}
                  onNaturalSize={recordImageSize}
                />
              )}
            </section>
          )}
          <NodeList
            lineNumbers={lineNumbers}
            colorDepthOffset={path.length}
            breadcrumbTargets={breadcrumbTargets}
            onBreadcrumbTarget={setBreadcrumbTarget}
            dragFreeze={dragFreeze}
            focusedNodeId={focus?.nodeId}
            isExpanded={isExpanded}
            locked={persistenceLocked}
            nodes={nodes}
            visibleRows={store.getVisibleRows()}
            onActivate={activateNode}
            visualNodeSelection={vimMode === 'visual-node' ? nodeVisualSelection : undefined}
            onEnter={enterNode}
            onDrop={moveNode}
            onToggleExpansion={onToggleExpansion}
            renderInput={renderInput}
            currentMatch={searchResult?.destination}
            structuralVersion={state.structuralVersion}
          />
        </section>
      </div>
      <CompletionPopup presentation={completionPopup} accept={acceptCompletion} />
      {commandOverlay}
      {!trashOpen && search.visible && !commandPanel.open && !vimEnabled ? (
        <LocalSearchPanel
          store={store}
          search={search}
          ordinal={searchResult?.ordinal}
          restoreEditor={restoreSearchFocus}
          shortcuts={shortcuts}
          navigate={localSearch.navigate}
          open={localSearch.open}
        />
      ) : null}
      <StatusBar>
        <div className="status-notifications">
          {workspaceTabsAvailable && <NoteSizeStatus shortcuts={shortcuts} />}
          {trashOpen && !!deletedRoots?.length && <ReadOnlyNotice ref={showReadOnlyNotice} />}
          <BranchStatus />
          {state.saveError === undefined ? null : (
            <span className="save-error" role="status">
              {SAVE_ERROR_PREFIX} {state.saveError}
            </span>
          )}
          {operationError}
          {/* Each workspace tab shows only its own Claude notices and requests. */}
          {state.agentNotices?.[workspaceTabs.tabs[workspaceTabs.active]!.id] === undefined ? null : (
            <span className="agent-notice" role="status">
              {state.agentNotices[workspaceTabs.tabs[workspaceTabs.active]!.id]}
            </span>
          )}
          {state.agentRequests === undefined ? null : (
            <AgentStatus requests={state.agentRequests} tabId={workspaceTabs.tabs[workspaceTabs.active]!.id} />
          )}
          {persistenceLocked ? (
            <span className="save-error persistence-locked" role="alert">
              {SAVE_LOCKED_MESSAGE}
            </span>
          ) : null}
          {dataOperations === undefined ? null : <DesktopDataActivity operations={dataOperations} />}
          {platformStatus}
        </div>
        <div className="status-controls">
          {!trashOpen && vimEnabled && search.visible && !commandPanel.open ? (
            <div className="vim-search-line" aria-label="Find in current view" data-editor-focus-borrow>
              {search.draft !== undefined ? (
                <SearchPrompt
                  store={store}
                  snapshot={search}
                  restoreEditor={restoreSearchFocus}
                  shortcuts={shortcuts}
                  navigate={localSearch.navigate}
                  vim
                />
              ) : (
                <span>/{search.confirmed}</span>
              )}
              <SearchCount pending={search.pending} count={search.count} ordinal={searchResult?.ordinal} />
            </div>
          ) : null}
          {commandPanel.open && !desktopPalette ? (
            commandInput
          ) : commandPanel.message !== undefined ? (
            <span className="command-error" role="status">
              {commandPanel.message}
            </span>
          ) : null}
          {commandPanel.open && !desktopPalette ? (
            <span className="command-count">
              {commandPanel.matches.length} of {commandPanel.total}
            </span>
          ) : (
            updateStatus
          )}
          {trashOpen ? (
            <div ref={setOutlineStatusTarget} style={{ display: 'contents' }} />
          ) : vimEnabled ? (
            <div className={`vim-mode vim-mode-${vimMode}`} aria-label="Vim mode">
              {vimMode === 'visual-node' ? 'VISUAL NODE' : vimMode.toUpperCase()}
            </div>
          ) : null}
          <AlwaysOnTopToggle alwaysOnTop={alwaysOnTop} onToggle={toggleAlwaysOnTop} />
        </div>
      </StatusBar>
      {state.quitWithoutSavingPrompt === true ? (
        <QuitWithoutSavingPrompt
          onCancel={dismissQuitWithoutSaving}
          onQuit={quitWithoutSaving}
          onChange={onQuitDialogChange}
        />
      ) : null}
      {previewAttachmentId === undefined ? null : (
        <ImagePreview
          key={previewAttachmentId}
          attachmentId={previewAttachmentId}
          images={attachmentImages}
          vimEnabled={vimEnabled}
          shortcuts={shortcuts}
          onClose={() => setPreviewAttachmentId(undefined)}
        />
      )}
    </>
  )

  return (
    <main
      ref={activeLineRoot}
      className={`tree-app vim-state-${vimMode}${leftCommandKeyPressed ? ' left-command-down' : ''}${
        showsTabColumn ? ' tree-app-tab-column' : ''
      }`}
      style={tabColumnStyle(store.getTabColumnWidth())}
      onMouseDown={(event) => blankPress.press(event.nativeEvent)}
      onContextMenu={() => blankPress.contextMenu()}
      onMouseUp={() => blankPress.settle()}
      onKeyDownCapture={() => blankPress.settle()}
      onKeyDown={(event) => {
        // Cmd+P asks Claude in a node editor (`docs/PRODUCT.md` §28.1); elsewhere it does nothing.
        // Tree has no print command, so the shortcut never opens the browser's Print dialog.
        if (shortcuts.isPrimary(event) && !event.shiftKey && event.key.toLowerCase() === 'p') event.preventDefault()
      }}
    >
      <StandardTools
        enabled={standardEnabled}
        blocked={updateBlocked || globalSearchOpen}
        panelOpen={commandPanel.open}
        tabId={tabs.tabs[tabs.active]?.id}
        runRef={standardCommand}
        textTarget={textTarget}
        shiftFocusedNode={shiftFocusedNode}
        setSelectAllNodeId={setSelectAllNodeId}
        outlineControls={outlineControls}
        store={store}
        archive={archive}
        session={vimTextCommandState}
        showArchive={showArchive}
        commands={commandPanel.openPanel}
        search={() => searchAction.current('all')}
      >
        {content}
      </StandardTools>
    </main>
  )
}
