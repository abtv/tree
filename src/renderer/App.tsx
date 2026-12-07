import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import type { CommandServices } from '../application/command-registry'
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
import { AgendaLocationBar } from './AgendaLocationBar'
import { KeywordLocationBar } from './KeywordLocationBar'
import { KeywordHeading } from './KeywordHeading'
import { handleKeywordHeadingKey, toggleKeywordAtCaret } from './keyword-heading-keys'
import { AgendaNotebookView } from './AgendaNotebookView'
import { navigateNormalRows } from './vim-vertical-navigation'
import { agendaParentId } from '../domain/document-agenda'
import { agendaWeekStart } from '../application/agenda-state'
import { CompletionPopup } from './CompletionPopup'
import { CommandPanel } from './CommandPanel'
import { GlobalSearchPopup } from './GlobalSearchPopup'
import { useCommandPanel } from './use-command-panel'
import { localToday, treeDecorations } from './date-decorations'
import { beginStructuralChildOpen, cancelVimLeader, type VimLeaderCommand } from './vim-command-state'
import { useVimLeaderRouting } from './vim-leader-keys'
import { VimHelpView, type VimHelpSearchCommand } from './VimHelpView'
import { prepareVimCommand } from './vim-session-finish'
import { breadcrumbDropTargets } from '../application/drop-targets'
import { NodeInput } from './NodeInput'
import { AgentStatus } from './AgentStatus'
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
import type { EditorServices, EditorSnapshot } from '../application/editor-store-types'
import { shortcutProfile, type ShortcutPlatform } from './shortcut-profile'
import type { DesktopDataOperations } from '../application/notes-archive/desktop-data-operations'
import { DesktopDataActivity } from './DataActivityPanel'
import { usePopupNavigation } from './use-popup-navigation'
import { useLineNumbers } from './use-line-numbers'
import { BooleanPreference, type EditingPreferences } from './editing-preferences'
import { UpdateStatus } from './UpdateStatus'
import { useActiveLineHighlight } from './use-active-line-highlight'
import { captureFocusRestoration, getCaret } from './editor-dom'
import { StatusBar } from './StatusBar'
import { WorkspaceTabBar } from './WorkspaceTabBar'
import { useWorkspaceTabs } from './use-workspace-tabs'
import { workspaceTabCommandAction, type WorkspaceTabAction } from './workspace-tab-keys'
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
  registerViewCommands?: (commands: Pick<CommandServices, 'showAgenda' | 'showTree'>) => () => void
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
  menuCommands,
  registerViewCommands,
  onQuitDialogChange,
}: AppProps): React.JSX.Element {
  const shortcuts = shortcutProfile(shortcutPlatform)
  const { lineNumbers, applyLineNumbers } = useLineNumbers(initialLineNumbers, store)
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const treeToday = localToday()
  const search = useSyncExternalStore(store.search.subscribe, store.search.session.getSnapshot)
  const searchResult = useSyncExternalStore(store.search.subscribe, store.search.getResult)
  const searchQuery = search.visible ? (search.draft ?? search.confirmed) : ''
  useEffect(() => () => store.disposeSearch(), [store])
  const [previewAttachmentId, setPreviewAttachmentId] = useState<string>()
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
  const [vimHelpOpen, setVimHelpOpen] = useState(false)
  const [vimHelpStatusTarget, setVimHelpStatusTarget] = useState<HTMLDivElement | null>(null)
  const vimHelpSearchCommands = useRef<((command: VimHelpSearchCommand) => void) | undefined>(undefined)
  const returnFromVimHelp = useRef<(() => void) | undefined>(undefined)
  const closeVimHelp = useCallback((): void => setVimHelpOpen(false), [])
  useLayoutEffect(() => {
    if (vimHelpOpen) return
    const restore = returnFromVimHelp.current
    returnFromVimHelp.current = undefined
    restore?.()
  }, [vimHelpOpen])
  const restoreNotesBeforeViewChange = useCallback((): void => {
    // Agenda captures the live Tree caret. Release the inert notes and restore that caret first.
    if (vimHelpOpen) flushSync(closeVimHelp)
  }, [closeVimHelp, vimHelpOpen])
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
  const agendaNotebook = state.status === 'ready' ? state.agendaNotebook : undefined
  const viewportRef = useRef<HTMLDivElement>(null)
  const lastWeekScroll = useRef<{ weekStart: number; top: number } | undefined>(undefined)
  const priorNotebook = useRef<typeof agendaNotebook>(undefined)
  const captureWeekScroll = (viewport: HTMLDivElement | null): void => {
    if (viewport === null || agendaNotebook?.mode !== 'week') return
    const weekStart = agendaWeekStart(agendaNotebook.day)
    const top = viewport.scrollTop
    if (lastWeekScroll.current?.weekStart !== weekStart || lastWeekScroll.current.top !== top)
      lastWeekScroll.current = { weekStart, top }
  }
  const openedNotebookOrigin = agendaNotebook?.origin
  useLayoutEffect(() => {
    if (openedNotebookOrigin === undefined) return
    const viewport = viewportRef.current
    const heading = viewport?.querySelector<HTMLElement>(
      '[aria-label="Agenda week"] .agenda-notebook-heading[aria-current="date"][data-selected="true"]',
    )
    const section = heading?.closest<HTMLElement>('.agenda-notebook-day')
    if (viewport === null || section === null || section === undefined) return
    const align = () => {
      const bounds = section.getBoundingClientRect()
      if (viewport.clientHeight === 0 || !section.isConnected) return
      const top = bounds.top - viewport.getBoundingClientRect().top + viewport.scrollTop
      const inset = bounds.height > viewport.clientHeight ? 10 : (viewport.clientHeight - bounds.height) / 2
      viewport.scrollTop = Math.max(0, Math.min(top - inset, viewport.scrollHeight - viewport.clientHeight))
    }
    align()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(align)
    observer?.observe(section)
    observer?.observe(viewport)
    const interactions = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const
    const stop = () => {
      observer?.disconnect()
      for (const interaction of interactions) document.removeEventListener(interaction, stop, true)
    }
    for (const interaction of interactions)
      document.addEventListener(interaction, stop, { capture: true, passive: true })
    return stop
  }, [openedNotebookOrigin])
  useLayoutEffect(() => {
    const previous = priorNotebook.current
    priorNotebook.current = agendaNotebook
    if (agendaNotebook === undefined) {
      lastWeekScroll.current = undefined
      return
    }
    const viewport = viewportRef.current
    if (viewport === null || agendaNotebook.mode !== 'week') return
    const saved = lastWeekScroll.current
    const weekStart = agendaWeekStart(agendaNotebook.day)
    if (
      previous?.mode === 'day' &&
      previous.returnToWeek !== undefined &&
      agendaWeekStart(previous.returnToWeek.day) === weekStart &&
      saved?.weekStart === weekStart
    )
      viewport.scrollTop = saved.top
    if (saved?.weekStart !== weekStart) lastWeekScroll.current = { weekStart, top: viewport.scrollTop }
  }, [agendaNotebook])
  // The keyword heading is not an editor: while it holds the selection, no node editor takes focus.
  const focus =
    state.status === 'ready' && state.keywordView?.headingSelected !== true && agendaNotebook?.headingSelected !== true
      ? state.focus
      : undefined
  const selectedNodeId = state.status === 'ready' ? state.location.selectedNodeId : undefined
  const persistenceLocked = state.status === 'ready' && state.persistenceLocked === true
  const isExpanded = useCallback(
    (nodeId: string): boolean =>
      state.status === 'ready' &&
      isNodeExpanded(state.keywordView?.expansion ?? state.expansion ?? COLLAPSED_EXPANSION_STATE, nodeId),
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
  const {
    bindings: nodeInputBindings,
    dragFreeze,
    setVimEditing,
    isEditorComposing,
    vimTextCommandState,
    completionPopup,
    acceptCompletion,
    restoreSearchFocus,
    readSearchCaret,
  } = useNodeInputBindings({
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
  const routeVimLeaderKey = useVimLeaderRouting(vimTextCommandState)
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
  // A tab change prepares the editor as a view change does, and closes Find, which belongs to the place
  // it searched (`docs/PRODUCT.md` §27.3). Returns the caret of the tab being left, read from the live editor.
  const prepareWorkspaceTabChange = (current: Extract<EditorSnapshot, { status: 'ready' }>): number => {
    restoreNotesBeforeViewChange()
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
    return focused instanceof HTMLElement && focused.matches('.node-input') ? getCaret(focused) : current.focus.cursor
  }
  // Show Agenda and Show Tree (`docs/PRODUCT.md` §23.1). On desktop Agenda has its own workspace tab, so a
  // view change is a tab change; the browser switches its one view in place.
  const showView = (view: 'tree' | 'agenda'): void => {
    const current = store.getSnapshot()
    if (current.status !== 'ready' || (current.agendaNotebook !== undefined) === (view === 'agenda')) return
    if (workspaceTabsAvailable) {
      const cursor = prepareWorkspaceTabChange(current)
      if (view === 'agenda') store.showAgendaTab(cursor)
      else store.showTreeTab(cursor)
      return
    }

    beforeViewChange()
    store.search.interruptNavigation()
    if (view === 'tree') store.closeAgenda()
    else {
      const active = document.activeElement
      store.openAgenda(active instanceof HTMLElement && active.matches('.node-input') ? getCaret(active) : undefined)
    }
  }
  // The command panel and the native menu keep one view command, so their registration stays stable.
  const latestShowView = useRef(showView)
  useLayoutEffect(() => {
    latestShowView.current = showView
  })
  const panelShowView = useCallback((view: 'tree' | 'agenda') => latestShowView.current(view), [])
  const switchAgendaView = (): void => {
    const current = store.getSnapshot()
    if (current.status !== 'ready' || updateBlocked) return
    restoreNotesBeforeViewChange()
    showView(current.agendaNotebook === undefined ? 'agenda' : 'tree')
  }
  const searchAction = useRef<(command: EditorFindCommand) => void>(() => undefined)
  // Tab commands need no open dialog, Vim help, update block or command panel (`docs/PRODUCT.md` §27). The panel
  // runs its tab commands after it closes, so it checks the rest.
  const workspaceTabsReady = state.status === 'ready' && !updateBlocked && !vimHelpOpen
  const workspaceTabCommand = useRef<(command: WorkspaceTabCommand) => void>(() => undefined)
  const panelWorkspaceTabs = useMemo(
    () =>
      workspaceTabsAvailable
        ? { ready: workspaceTabsReady, run: (command: WorkspaceTabCommand) => workspaceTabCommand.current(command) }
        : undefined,
    [workspaceTabsAvailable, workspaceTabsReady],
  )
  const {
    bindInput: bindCommandInput,
    cycleAppearance,
    ...commandPanel
  } = useCommandPanel({
    blocked: vimHelpOpen,
    beforeMenuViewChange: restoreNotesBeforeViewChange,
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
    vimMode,
    commandState: vimTextCommandState.commandState,
    isEditorComposing,
    alwaysOnTop,
    toggleAlwaysOnTop: requestAlwaysOnTopToggle,
    applyVimEnabled,
    lineNumbers,
    applyLineNumbers,
    beforeOpen: () => {
      dataOperations?.dismissTransientStatus()
      dismissTransientStatus?.()
      store.search.interruptNavigation()
      const active = document.activeElement
      // The Find panel unmounts under the command panel, so its focus returns to the editor at the last match
      // first, as Find's own restoration places it, and closing the command panel restores that editor.
      const findFocused = active instanceof Element && active.closest('.local-search-panel') !== null
      const drafting = store.search.session.getSnapshot().draft !== undefined
      if (drafting) store.search.cancelDraft()
      if (drafting || findFocused || active?.matches('.open-actions')) restoreSearchFocus()
    },
    showView: panelShowView,
  })
  const canChangeWorkspaceTab = workspaceTabsReady && !commandPanel.open
  const openGlobalSearch = useRef<(() => void) | undefined>(undefined)
  // Dialogs are not React state here, so each tab command also checks for an open one.
  const workspaceTabsChangeable = (fromPanel = false): boolean =>
    (fromPanel ? workspaceTabsReady : canChangeWorkspaceTab) &&
    document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') === null
  const runWorkspaceTabAction = (action: WorkspaceTabAction, fromPanel = false): void => {
    const current = store.getSnapshot()
    if (!workspaceTabsChangeable(fromPanel) || current.status !== 'ready') return
    // Pinning changes neither the place nor the document, so it leaves Find, Visual and pending edits alone.
    if (action === 'pin') {
      store.toggleWorkspaceTabPin()
      return
    }
    const cursor = prepareWorkspaceTabChange(current)
    if (action === 'close') store.closeWorkspaceTab()
    else store.switchWorkspaceTab(action.select, cursor)
  }
  const workspaceTabs = useWorkspaceTabs({
    store,
    shortcuts,
    available: workspaceTabsAvailable,
    canChange: canChangeWorkspaceTab,
    vimCommandState: vimTextCommandState.commandState,
    vim: { enabled: vimEnabled, mode: vimMode, helpOpen: vimHelpOpen },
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
  useActiveLineHighlight(activeLineRoot)
  const localSearch = useLocalSearch({
    vimEnabled,
    completionOpen: completionPopup !== undefined,
    store,
    shortcuts,
    blocked: commandPanel.open || previewAttachmentId !== undefined || vimHelpOpen,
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
      else if (vimHelpOpen) vimHelpSearchCommands.current?.(command)
      else if (command === 'find') localSearch.open()
      else if (command === 'restore-editor') restoreSearchFocus()
      else localSearch.navigate(command === 'next' ? 1 : -1)
    }
  }, [localSearch, restoreSearchFocus, vimHelpOpen])
  useEffect(() => window.treeApi.onFindMenuCommand?.((command) => searchAction.current(command)), [])
  useEffect(() => registerSearchCommands?.((command) => searchAction.current(command)), [registerSearchCommands])
  useLayoutEffect(
    () => registerViewCommands?.(commandPanel.menuViewCommands),
    [registerViewCommands, commandPanel.menuViewCommands],
  )
  useLayoutEffect(() => {
    const apply = (): void => {
      const nextValue = preferences.vim.getSnapshot()
      if (appliedVim.current === nextValue) return
      appliedVim.current = nextValue
      // Disabling Vim hides visible search as Escape does; folds that a text click left to search stay open
      // (§20.2.31). A focused `/` prompt unmounts with it, so the editor takes focus back first.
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
  }, [preferences, setVimEditing, store])
  // Called after the input bindings so the restore aligns the selected row after their initial focus.
  useScrollRestoration(store, state.status === 'ready' && agendaNotebook === undefined)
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
      // The disclosure control's own mousedown handler calls preventDefault to avoid stealing
      // focus while dragging, which also suppresses the browser's default blur on click. Blur the
      // active input explicitly so a pending Insert or Replace session finishes before navigating.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      leaveVisualModes()
      store.selectNode(node.id, 0)
      store.enter()
    },
    [store, leaveVisualModes],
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
      // Only a collapse of the displayed folds hides rows: a strict descendant of the collapsing node, unless
      // a keyword view lists it as its own row. The collapsing node's own row stays visible, and an unrelated
      // row's selection, caret, and focus must stay untouched, so every check runs before the toggle.
      const isHiddenByCollapse = (nodeId: string): boolean =>
        before.status === 'ready' && store.foldHidesRow(node.id, nodeId)
      // While the keyword heading holds the selection, the location's node is not a displayed selection.
      const hidesSelection =
        before.status === 'ready' &&
        before.keywordView?.headingSelected !== true &&
        isHiddenByCollapse(before.location.selectedNodeId)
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
      store.navigateToAncestor(parentId)
    },
    [store, leaveVisualModes],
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
  // Identity changes only with the document's keyword list, so typing does not redraw every row.
  const keywordMatcher = store.keywordMatcher()
  const renderInput = useCallback(
    (node: TreeNode, label: string, match?: TextMatch): React.JSX.Element => (
      <>
        <NodeInput
          imageCaretActive={isImageCaretActive(node)}
          imageOnly={node.text.length === 0 && node.attachment !== undefined}
          node={node}
          label={label}
          decorations={treeDecorations(node, treeToday, keywordMatcher)}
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
      keywordMatcher,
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
            ) : null}
          </div>
        </StatusBar>
      </div>
    )
  }

  const currentParent =
    state.location.currentParentId === null
      ? undefined
      : requireNode(state.document, state.location.currentParentId).node
  const keywordView = state.keywordView
  const nodes =
    keywordView === undefined
      ? displayedNodes(state.document, state.location.currentParentId)
      : store.getKeywordViewNodes()
  const path = state.location.currentParentId === null ? [] : nodePath(state.document, state.location.currentParentId)
  const topLevel = state.location.currentParentId === null && keywordView === undefined
  const notebookAtDayRoot =
    agendaNotebook !== undefined &&
    (agendaNotebook.mode === 'week' ||
      agendaNotebook.headingSelected ||
      state.location.currentParentId === agendaParentId(state.document, agendaNotebook.day))

  const keywordHeadingKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void =>
    handleKeywordHeadingKey(event, {
      store,
      shortcuts,
      normal: vimEnabled && vimMode === 'normal',
      vim: vimEnabled ? vimTextCommandState : undefined,
      persistenceLocked,
      openFind: () => localSearch.open(),
      navigateFind: localSearch.navigate,
    })

  const dispatchLeaderCommand = (command: VimLeaderCommand | 'consumed', fromHelp = false): void => {
    if (command === 'toggle-agenda') {
      switchAgendaView()
      return
    }
    if (fromHelp) {
      // A reference row is not a note. Never send document-changing commands to the hidden editor.
      if (
        command === 'toggle-mark' ||
        command === 'toggle-star' ||
        command === 'toggle-keyword' ||
        command === 'import-notes'
      )
        return
    } else store.search.interruptNavigation()
    if (command === 'global-search') openGlobalSearch.current?.()
    else if (command === 'go-to-root') {
      const current = store.getSnapshot()
      if (
        updateBlocked ||
        current.status !== 'ready' ||
        (!fromHelp &&
          current.agendaNotebook === undefined &&
          current.keywordView === undefined &&
          current.location.currentParentId === null)
      )
        return
      restoreNotesBeforeViewChange()
      beforeViewChange()
      store.navigateToRoot()
    } else if (command === 'quit') void window.treeApi.quit()
    else if (command === 'toggle-mark') store.toggleMarkNode()
    else if (command === 'toggle-keyword') toggleKeywordAtCaret(store, vimTextCommandState)
    else if (command === 'toggle-star') store.toggleStarNode()
    else if (command === 'show-about') showAbout?.()
    else if (command === 'show-vim-help') {
      if (updateBlocked) return
      if (fromHelp) closeVimHelp()
      else {
        returnFromVimHelp.current = captureFocusRestoration(document.activeElement, 'native')
        setVimHelpOpen(true)
      }
    } else if (command === 'export-notes' || command === 'import-notes') {
      if (!updateBlocked) void commandPanel.runFileCommand(command)
    } else if (command === 'toggle-always-on-top') {
      if (alwaysOnTopAvailable && !updateBlocked) toggleAlwaysOnTop()
    } else if (command === 'toggle-fold') {
      prepareVimCommand(vimTextCommandState, 'command')
      const current = store.getSnapshot()
      if (current.status === 'ready' && current.keywordView?.headingSelected !== true) {
        if (current.agendaNotebook?.headingSelected) store.toggleNotebookDay(current.agendaNotebook.day)
        else store.applyFold('toggle', current.location.selectedNodeId)
      }
    } else if (command === 'cycle-appearance') cycleAppearance()
  }

  return (
    <main
      ref={activeLineRoot}
      className={`tree-app vim-state-${vimMode}${leftCommandKeyPressed ? ' left-command-down' : ''}`}
      onMouseDown={(event) => blankPress.press(event.nativeEvent)}
      onContextMenu={() => blankPress.contextMenu()}
      onMouseUp={() => blankPress.settle()}
      onBlurCapture={() => cancelVimLeader(vimTextCommandState.commandState)}
      onPointerDownCapture={() => cancelVimLeader(vimTextCommandState.commandState)}
      onKeyDownCapture={(event) => {
        blankPress.settle()
        if (vimHelpOpen) {
          const target = event.target
          if (!(target instanceof Element) || target.closest('dialog, [role="dialog"]')) return
          if (event.key === 'Escape' && !target.closest('.vim-help-view, .vim-search-line')) {
            event.preventDefault()
            event.stopPropagation()
            closeVimHelp()
          }
          return
        }
        if (!vimEnabled || isEditorComposing(event.target)) return
        const command = routeVimLeaderKey(event)
        if (command !== undefined) dispatchLeaderCommand(command)
      }}
      onKeyDown={(event) => {
        // Cmd+P asks Claude in a node editor (`docs/PRODUCT.md` §28.1); elsewhere it does nothing.
        // Tree has no print command, so the shortcut never opens the browser's Print dialog.
        if (shortcuts.isPrimary(event) && !event.shiftKey && event.key.toLowerCase() === 'p') event.preventDefault()
      }}
    >
      {workspaceTabs.tabs.length > 1 && !vimHelpOpen ? (
        <div className="title-bar title-bar-tabs">
          <WorkspaceTabBar
            document={state.document}
            tabs={workspaceTabs}
            active={{
              currentParentId: state.location.currentParentId,
              agenda: agendaNotebook !== undefined,
              keywordLabel: keywordView?.label,
            }}
            shortcuts={shortcuts}
            onSelect={(index) => {
              if (index !== store.getWorkspaceTabs().active) runWorkspaceTabAction({ select: index })
            }}
            onMove={(from, to) => store.moveWorkspaceTab(from, to)}
            getTabs={store.getWorkspaceTabs}
            canChange={workspaceTabsChangeable}
            onClose={(index) => {
              if (index === store.getWorkspaceTabs().active) runWorkspaceTabAction('close')
              else store.closeWorkspaceTab(index)
            }}
          />
        </div>
      ) : (
        <div className="title-bar" aria-hidden="true">
          Tree
        </div>
      )}
      {vimHelpOpen ? (
        <VimHelpView
          showFloatOnTop={alwaysOnTopAvailable}
          lineNumbers={lineNumbers}
          shortcuts={shortcuts}
          statusTarget={vimHelpStatusTarget}
          searchCommandsRef={vimHelpSearchCommands}
          routeLeader={routeVimLeaderKey}
          onLeaderCommand={(command) => dispatchLeaderCommand(command, true)}
          onClose={closeVimHelp}
        />
      ) : agendaNotebook !== undefined ? (
        <AgendaLocationBar
          agenda={{
            today: agendaNotebook.today,
            presentation:
              agendaNotebook.mode === 'week' ? { kind: 'timeline' } : { kind: 'focused-day', day: agendaNotebook.day },
          }}
          path={agendaNotebook.mode === 'day' && !notebookAtDayRoot ? path.slice(1) : []}
        />
      ) : keywordView !== undefined ? (
        <KeywordLocationBar label={keywordView.label} />
      ) : (
        <LocationBar
          path={path}
          currentParentId={state.location.currentParentId}
          onNavigate={navigateToAncestor}
          dropParentId={breadcrumbTarget}
        />
      )}
      <GlobalSearchPopup
        openRef={openGlobalSearch}
        workspaceTabsAvailable={workspaceTabsAvailable}
        store={store}
        attachmentImages={attachmentImages}
        shortcuts={shortcuts}
        blocked={commandPanel.open || state.quitWithoutSavingPrompt === true}
        isEditorComposing={(target) => isEditorComposing(target) || findPromptComposition.owns(target)}
        beforeOpen={() => {
          if (vimHelpOpen) {
            vimHelpSearchCommands.current?.('prepare-global-search')
            return
          }
          prepareVimCommand(vimTextCommandState, 'focus-borrow')
          store.search.interruptNavigation()
          if (store.search.session.getSnapshot().draft !== undefined) {
            store.search.cancelDraft()
            restoreSearchFocus()
          }
        }}
        beforeVisit={() => {
          restoreNotesBeforeViewChange()
          beforeViewChange()
        }}
        visitDestination={(destination) => {
          if (vimHelpOpen) restoreNotesBeforeViewChange()
          if (destination === 'agenda') {
            showView('agenda')
            return
          }
          const current = store.getSnapshot()
          if (
            current.status !== 'ready' ||
            (current.agendaNotebook === undefined &&
              current.keywordView === undefined &&
              current.location.currentParentId === null)
          )
            return
          store.showRootTab(prepareWorkspaceTabChange(current))
        }}
      />
      <div
        className={SCROLL_VIEWPORT_CLASS}
        ref={viewportRef}
        inert={vimHelpOpen}
        onScroll={(event) => captureWeekScroll(event.currentTarget)}
        onDoubleClickCapture={(event) => captureWeekScroll(event.currentTarget)}
        onKeyDownCapture={(event) => {
          if (event.key === '.' || event.key === 'd') captureWeekScroll(event.currentTarget)
        }}
      >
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
          className={
            agendaNotebook !== undefined
              ? 'editor-shell agenda-shell'
              : topLevel
                ? 'editor-shell editor-shell-top-level'
                : 'editor-shell'
          }
        >
          {notebookAtDayRoot ? (
            <AgendaNotebookView
              notebook={agendaNotebook}
              sections={store.getNotebookSections()}
              store={store}
              shortcuts={shortcuts}
              focusToken={state.focus.token}
              focusCursor={state.focus.cursor}
              vim={vimEnabled ? vimTextCommandState : undefined}
              startVimInsert={(parentId) => {
                beginStructuralChildOpen(vimTextCommandState.commandState, parentId)
                vimTextCommandState.setMode('insert')
              }}
              endVimEditing={
                vimEnabled && vimMode !== 'normal'
                  ? () => {
                      prepareVimCommand(vimTextCommandState, 'navigation')
                      vimTextCommandState.setMode('normal')
                    }
                  : undefined
              }
              onHideDayNotes={beforeViewChange}
              navigateHeading={(input, direction, count) =>
                navigateNormalRows({
                  store,
                  input,
                  cursor: Math.min(input.selectionStart ?? 0, input.value.length - 1),
                  direction,
                  count,
                  vim: vimTextCommandState,
                })
              }
              restoreVisual={() => vimTextCommandState.restoreVisual?.()}
              openFind={localSearch.open}
              navigateFind={localSearch.navigate}
              renderDay={({ nodes, rows }, lineNumberDigits) => (
                <NodeList
                  lineNumbers={lineNumbers}
                  lineNumberDigits={lineNumberDigits}
                  colorDepthOffset={1}
                  dragFreeze={dragFreeze}
                  focusedNodeId={focus?.nodeId}
                  isExpanded={isExpanded}
                  locked={persistenceLocked}
                  nodes={nodes}
                  visibleRows={rows}
                  onActivate={activateNode}
                  visualNodeSelection={vimMode === 'visual-node' ? nodeVisualSelection : undefined}
                  onEnter={enterNode}
                  onDrop={moveNode}
                  onToggleExpansion={onToggleExpansion}
                  renderInput={renderInput}
                  currentMatch={searchResult?.destination}
                  structuralVersion={state.structuralVersion}
                />
              )}
            />
          ) : (
            <>
              {keywordView === undefined ? null : (
                <KeywordHeading
                  label={keywordView.label}
                  selected={keywordView.headingSelected}
                  focusToken={state.focus.token}
                  onSelect={() => {
                    leaveVisualModes()
                    store.selectKeywordHeading()
                  }}
                  onKeyDown={keywordHeadingKeyDown}
                />
              )}
              {currentParent === undefined || keywordView !== undefined ? null : (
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
                    if (
                      target instanceof Element &&
                      target.closest('.node-input, .attachment-button, a, button') !== null
                    )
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
                    decorations={treeDecorations(currentParent, treeToday, keywordMatcher)}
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
                colorDepthOffset={keywordView === undefined ? path.length : 1}
                breadcrumbTargets={breadcrumbTargets}
                onBreadcrumbTarget={setBreadcrumbTarget}
                dragFreeze={dragFreeze}
                focusedNodeId={keywordView?.headingSelected === true ? undefined : focus?.nodeId}
                isExpanded={isExpanded}
                // A keyword view does not display the real parents a drag would change, so no drag starts (§20.16.4).
                locked={persistenceLocked || keywordView !== undefined}
                nodes={nodes}
                visibleRows={store.getVisibleRows()}
                pathGroups={keywordView !== undefined}
                onActivate={activateNode}
                visualNodeSelection={vimMode === 'visual-node' ? nodeVisualSelection : undefined}
                onEnter={enterNode}
                onDrop={moveNode}
                onToggleExpansion={onToggleExpansion}
                renderInput={renderInput}
                currentMatch={searchResult?.destination}
                structuralVersion={state.structuralVersion}
              />
            </>
          )}
        </section>
      </div>
      <CompletionPopup presentation={completionPopup} accept={acceptCompletion} />
      {commandOverlay}
      {!vimHelpOpen && search.visible && !commandPanel.open && !vimEnabled ? (
        <section className="local-search-panel" aria-label="Find in current view" data-editor-focus-borrow>
          <SearchPrompt
            store={store}
            snapshot={search}
            restoreEditor={restoreSearchFocus}
            shortcuts={shortcuts}
            navigate={localSearch.navigate}
            beginEditing={() => localSearch.open(false)}
          />
          <SearchCount
            pending={search.pending}
            label={
              search.count?.capped
                ? '100+'
                : searchResult?.ordinal === undefined
                  ? `${search.count?.total ?? 0}`
                  : `${searchResult.ordinal} / ${search.count?.total ?? 0}`
            }
          />
          <div className="search-controls" data-editor-focus-borrow>
            <button
              type="button"
              aria-label="Previous match"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => localSearch.navigate(-1)}
            >
              ↑
              <span aria-hidden="true" className="search-tooltip">
                Previous match
              </span>
            </button>
            <button
              type="button"
              aria-label="Next match"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => localSearch.navigate(1)}
            >
              ↓
              <span aria-hidden="true" className="search-tooltip">
                Next match
              </span>
            </button>
            <button
              type="button"
              aria-label="Close search"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                store.hideSearch()
                restoreSearchFocus()
              }}
            >
              ×
              <span aria-hidden="true" className="search-tooltip">
                Close search
              </span>
            </button>
          </div>
        </section>
      ) : null}
      <StatusBar>
        <div className="status-notifications">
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
        <div className="status-controls" ref={vimHelpOpen ? setVimHelpStatusTarget : undefined}>
          {!vimHelpOpen && vimEnabled && search.visible && !commandPanel.open ? (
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
              <SearchCount
                pending={search.pending}
                label={
                  search.count?.capped
                    ? '100+'
                    : searchResult?.ordinal === undefined
                      ? `${search.count?.total ?? 0}`
                      : `${searchResult.ordinal} / ${search.count?.total ?? 0}`
                }
              />
            </div>
          ) : null}
          {workspaceTabsAvailable && !vimEnabled && !vimHelpOpen && !commandPanel.open && (
            <button
              className="open-actions"
              data-editor-focus-borrow=""
              type="button"
              title={`Find an action (${shortcuts.format({ key: 'P', shift: true })})`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={commandPanel.openPanel}
            >
              Actions…
            </button>
          )}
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
            <UpdateStatus hidden={commandPanel.open || commandPanel.message !== undefined} />
          )}
          {vimEnabled && !vimHelpOpen ? (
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
    </main>
  )
}
