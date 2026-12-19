import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { EditorStore } from '../application/editor-store'
import { displayedNodes, locateNode, nodePath, requireNode, type TreeNode } from '../domain/document'
import { COLLAPSED_EXPANSION_STATE, isNodeExpanded } from '../application/expansion-state'
import { OPERATION_ERROR_PREFIX, SAVE_ERROR_PREFIX, SAVE_LOCKED_MESSAGE } from '../domain/product-messages'
import { AttachmentImage, ImagePreview } from './AttachmentPreview'
import { attachmentImageCache } from '../infrastructure/renderer/electron-services'
import type { VimFoldCommand } from './vim-keyboard-types'
import { AlwaysOnTopToggle } from './AlwaysOnTopToggle'
import { LocationBar } from './LocationBar'
import { CompletionPopup } from './CompletionPopup'
import { CommandPanel } from './CommandPanel'
import { createOutlineStore } from '../application/read-only-outline'
import { ReadOnlyNotice, ReadOnlyOutline, type ReadOnlyOutlineControls } from './ReadOnlyOutline'
import { GlobalSearchPopup } from './GlobalSearchPopup'
import { useCommandPanel } from './use-command-panel'
import { prepareVimCommand } from './vim-session-finish'
import { deletedNodeCommands } from './deleted-node-commands'
import { breadcrumbDropTargets } from '../application/drop-targets'
import { showsTreeRoot } from '../application/displayed-place'
import { NodeInput } from './NodeInput'
import { AgentStatus } from './AgentStatus'
import type { OutlineCommand } from '../shared/ipc'
import { availableOutlineCommands, useStandardTextTarget } from './standard-actions'
import { BranchStatus, StandardTools } from './StandardTools'
import { createBlankPressFocus } from './blank-press-focus'
import { NodeList } from './NodeList'
import type { DropTarget } from '../application/drop-targets'
import { QuitWithoutSavingPrompt } from './QuitWithoutSavingPrompt'
import { useNodeInputBindings } from './use-node-input-bindings'
import { SCROLL_VIEWPORT_CLASS } from './scroll-viewport'
import { useScrollRestoration } from './use-scroll-restoration'
import { useLeftCommandKey } from './use-left-command-key'
import type { VimMode } from './vim-editing'
import { APPLE_SHORTCUTS } from './shortcut-profile'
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
import { useInertCloseShortcut } from './use-inert-close-shortcut'

interface AppProps {
  startupPreferences?: EditingPreferences
  onContentReady?: () => void
  onQuitDialogChange?: () => void
  showAbout?: () => void
  menuCommands?: import('../application/menu-commands').MenuCommandSource
  store: EditorStore
  /** The saved Vim editing preference, read before the first render so no frame shows the wrong mode. */
  initialVimEnabled?: boolean
  initialLineNumbers?: boolean
  dataOperations?: DesktopDataOperations
  updateFeedback?: import('./update-feedback').UpdateFeedback
}

const shortcuts = APPLE_SHORTCUTS
const attachmentImages = attachmentImageCache

export function App({
  showAbout,
  store,
  initialVimEnabled = false,
  startupPreferences,
  onContentReady,
  initialLineNumbers = false,
  dataOperations,
  updateFeedback,
  menuCommands,
  onQuitDialogChange,
}: AppProps): React.JSX.Element {
  const { lineNumbers, applyLineNumbers } = useLineNumbers(initialLineNumbers, store)
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const [previewAttachmentId, setPreviewAttachmentId] = useState<string>()
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false)
  const archiveShown = useSyncExternalStore(store.subscribeWorkspaceView, store.isArchiveOpen)
  const archiveVisited = useSyncExternalStore(store.subscribeWorkspaceView, store.wasArchiveOpened)
  const trashOpen = archiveShown
  const hasTrash = archiveVisited
  const deletedRoots = state.status === 'ready' ? state.document.trash : undefined
  const historyFocus = state.status === 'ready' && state.focus.revealLine === 'history'
  const trashStore = useMemo(() => (hasTrash ? createOutlineStore() : undefined), [hasTrash])
  useLayoutEffect(() => {
    trashStore?.showDeletedNodes(deletedRoots, trashOpen, historyFocus)
  }, [trashStore, deletedRoots, trashOpen, historyFocus])
  const updateBlocked =
    previewAttachmentId !== undefined || (state.status === 'ready' && state.quitWithoutSavingPrompt === true)
  useEffect(() => {
    void window.treeApi.setAppUpdateBlocked(updateBlocked).catch((error: unknown) => store.reportError(error))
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
  const [nodeVisualSelection, setNodeVisualSelection] = useState<{ anchorId: string; focusId: string }>()
  const leftCommandKeyPressed = useLeftCommandKey(shortcuts)
  useLayoutEffect(() => {
    if (startupPreferences) return
    const pin = preferences.alwaysOnTop.observe(
      window.treeApi.getAlwaysOnTop,
      window.treeApi.onAlwaysOnTopChanged,
      (error) => store.reportError(error),
    )
    const stopVim = window.treeApi.onVimEnabledChanged(preferences.vim.set)
    return () => {
      pin.dispose()
      stopVim()
    }
  }, [preferences, startupPreferences, store])
  const focus = state.status === 'ready' ? state.focus : undefined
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
  const standardEnabled = !vimEnabled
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
    readEditorCaret,
  } = useNodeInputBindings({
    standardActions: standardEnabled,
    store,
    focus,
    onPreviewAttachment: setPreviewAttachmentId,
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
    return store.onViewActivation(() => {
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
  // The one preparation for every change of place (`docs/PRODUCT.md` §20.7): opening or leaving Archive, going to
  // the root, and a Search result or destination. It prepares the editor as a view change does. Returns the caret of
  // the place being left, read from the live editor, when one has focus.
  const prepareForPlaceChange = (): number | undefined => {
    if (trashOpen) return undefined
    beforeViewChange()
    const focused = document.activeElement
    return focused instanceof HTMLElement && focused.matches('.node-input') ? getCaret(focused) : undefined
  }
  const openGlobalSearch = useRef<(() => void) | undefined>(undefined)
  const showArchive = (): void => {
    if (state.status !== 'ready' || trashOpen) return
    const cursor = prepareForPlaceChange() ?? state.focus.cursor
    store.openArchive(cursor)
  }
  /** The house button and the Top level breadcrumb show the notes top level, also from Archive. */
  const showNotesRoot = (): void => {
    const cursor = prepareForPlaceChange()
    const current = store.getSnapshot()
    if (current.status === 'ready') store.showNotesRoot(cursor ?? current.focus.cursor)
  }
  // Workspace commands need no update block (`docs/PRODUCT.md` §27).
  const workspaceReady = state.status === 'ready' && !updateBlocked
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
    openSearch: () => {
      window.setTimeout(() => openGlobalSearch.current?.(), 0)
    },
    menuCommands: menuCommands ?? dataOperations?.menuCommands,
    workspaceReady,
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
      if (trashOpen) {
        outlineControls.current?.prepareOverlay()
        return
      }
      if (vimEnabled && vimTextCommandState.mode === 'insert') {
        // Interrupt typing without recording a dot repeat, then capture the Normal block for dismissal.
        beforeViewChange()
        setVimEditing(true)
      }
    },
  })
  useInertCloseShortcut(shortcuts)
  const activeLineRoot = useRef<HTMLElement | null>(null)
  const blankPress = useMemo(() => createBlankPressFocus(), [])
  const refreshActiveLine = useActiveLineHighlight(activeLineRoot)
  useEffect(() => window.treeApi.onSearchMenuCommand(() => openGlobalSearch.current?.()), [])
  useLayoutEffect(() => {
    const apply = (): void => {
      const nextValue = preferences.vim.getSnapshot()
      if (appliedVim.current === nextValue) return
      appliedVim.current = nextValue
      if (!nextValue && trashOpen) outlineControls.current?.disableVim()
      setVimEditing(nextValue)
    }
    const remove = preferences.vim.subscribe(apply)
    apply()
    return remove
  }, [preferences, setVimEditing, trashOpen])
  // Called after the input bindings so the restore aligns the selected row after their initial focus.
  useScrollRestoration(store, state.status === 'ready', lineNumbers)
  useLayoutEffect(() => {
    if (state.status === 'loading') return
    onContentReady?.()
    dataOperations?.presentStartupImportNotice()
  }, [dataOperations, onContentReady, state.status])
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
      const cursor = readEditorCaret()
      // The disclosure control's own mousedown handler calls preventDefault to avoid stealing
      // focus while dragging, which also suppresses the browser's default blur on click. Blur the
      // active input explicitly so a pending Insert or Replace session finishes before navigating.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      leaveVisualModes()
      store.enter(cursor, node.id)
    },
    [store, leaveVisualModes, readEditorCaret],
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
      if (hidesSelection && document.activeElement instanceof HTMLElement) document.activeElement.blur()
      // A hidden selection takes its character Visual range with it.
      if (hidesSelection && vimTextCommandState.mode === 'visual') vimTextCommandState.setMode('normal')
      store.toggleExpansion(node.id)
      if (hidesVisualSelection) {
        setNodeVisualSelection(undefined)
        vimTextCommandState.setMode('normal')
      }
    },
    [store, nodeVisualSelection, setNodeVisualSelection, vimTextCommandState],
  )
  const navigateToAncestor = useCallback(
    (parentId: string | null): void => {
      leaveVisualModes()
      store.navigateToAncestor(parentId, readEditorCaret())
    },
    [store, leaveVisualModes, readEditorCaret],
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
  // Each row passes its own image-caret state, so a caret change renders only the rows it concerns.
  const renderInput = useCallback(
    (node: TreeNode, label: string, imageCaretActive = false): React.JSX.Element => (
      <>
        <NodeInput
          imageCaretActive={imageCaretActive}
          imageOnly={node.text.length === 0 && node.attachment !== undefined}
          node={node}
          label={label}
          {...nodeInputBindings(node)}
        />
        {node.attachment === undefined ? null : (
          <AttachmentImage
            attachmentId={node.attachment.id}
            width={node.attachment.width}
            height={node.attachment.height}
            recognitionComplete={node.attachment.searchText !== undefined}
            imageCaretActive={imageCaretActive}
            images={attachmentImages}
            onOpen={setPreviewAttachmentId}
            onNaturalSize={recordImageSize}
          />
        )}
      </>
    ),
    [nodeInputBindings, recordImageSize],
  )
  const commandList = commandPanel.open ? (
    <CommandPanel
      matches={commandPanel.matches}
      selected={commandPanel.selected}
      context={commandPanel.context}
      run={commandPanel.run}
      shortcuts={shortcuts}
    />
  ) : null
  const commandInput = (
    <label className="command-input-line">
      <input
        ref={bindCommandInput}
        placeholder="Find an action…"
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

  const commandOverlay = commandPanel.open ? (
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
  ) : null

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
            state.agentNotice !== undefined ||
            (state.agentRequests?.length ?? 0) > 0))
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
            <NoteSizeStatus shortcuts={shortcuts} />
            {operationError}
            {dataOperations === undefined ? null : <DesktopDataActivity operations={dataOperations} />}
          </div>
          <div className="status-controls">
            {commandPanel.message}
            {updateStatus}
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

  const content = (
    <>
      {trashOpen && trashStore ? (
        <ReadOnlyOutline
          refreshActiveLine={refreshActiveLine}
          store={trashStore}
          title="Archive"
          empty={!deletedRoots?.length}
          vimEnabled={vimEnabled}
          images={attachmentImages}
          onPreview={setPreviewAttachmentId}
          lineNumbers={lineNumbers}
          shortcuts={shortcuts}
          statusTarget={outlineStatusTarget}
          onBlockedEdit={() => showReadOnlyNotice.current?.()}
          controlsRef={outlineControls}
          onTextSelection={setArchiveRange}
          onClose={showNotesRoot}
          onLeaveTop={() => store.closeArchive()}
          branches={deletedNodeCommands(store, trashStore, vimTextCommandState)}
          onHistory={(action) => store[action]()}
        />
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
        onOpenChange={setGlobalSearchOpen}
        // Search follows the main view: Archive searches its deleted branches (`docs/PRODUCT.md` §20.14).
        store={trashOpen && trashStore ? trashStore : store}
        attachmentImages={attachmentImages}
        shortcuts={shortcuts}
        blocked={commandPanel.open || state.quitWithoutSavingPrompt === true}
        isEditorComposing={isEditorComposing}
        vimEnabled={vimEnabled}
        getVimState={() => (trashOpen ? outlineControls.current?.vim : vimTextCommandState)}
        beforeOpen={() => {
          commandPanel.dismissMessage()
          if (trashOpen) {
            outlineControls.current?.prepareOverlay()
            return
          }
          const active = document.activeElement
          prepareVimCommand(
            vimTextCommandState,
            'search-open',
            active instanceof HTMLElement && active.matches('.node-input') ? active : undefined,
          )
        }}
        beforeVisit={prepareForPlaceChange}
        visitDestination={(destination) => {
          if (destination === 'trash') {
            showArchive()
            return
          }
          const current = store.getSnapshot()
          if (current.status !== 'ready' || (!trashOpen && showsTreeRoot(current))) return
          store.showNotesRoot(prepareForPlaceChange() ?? current.focus.cursor)
        }}
      />
      <div className={SCROLL_VIEWPORT_CLASS} inert={trashOpen}>
        <section className={topLevel ? 'editor-shell editor-shell-top-level' : 'editor-shell'}>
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
                imageCaretActive={currentParent.id === activeImageId}
                imageOnly={currentParent.text.length === 0 && currentParent.attachment !== undefined}
                node={currentParent}
                label="Current parent"
                parent
                {...nodeInputBindings(currentParent)}
              />
              {currentParent.attachment === undefined ? null : (
                <AttachmentImage
                  attachmentId={currentParent.attachment.id}
                  width={currentParent.attachment.width}
                  height={currentParent.attachment.height}
                  recognitionComplete={currentParent.attachment.searchText !== undefined}
                  imageCaretActive={currentParent.id === activeImageId}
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
            activeImageNodeId={activeImageId}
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
            structuralVersion={state.structuralVersion}
          />
        </section>
      </div>
      <CompletionPopup presentation={completionPopup} accept={acceptCompletion} />
      {commandOverlay}
      <StatusBar overlay={!vimEnabled && !trashOpen}>
        <div className="status-notifications">
          <NoteSizeStatus shortcuts={shortcuts} />
          {trashOpen && !!deletedRoots?.length && <ReadOnlyNotice ref={showReadOnlyNotice} />}
          <BranchStatus />
          {state.saveError === undefined ? null : (
            <span className="save-error" role="status">
              {SAVE_ERROR_PREFIX} {state.saveError}
            </span>
          )}
          {operationError}
          {state.agentNotice === undefined ? null : (
            <span className="agent-notice" role="status">
              {state.agentNotice}
            </span>
          )}
          {state.agentRequests === undefined ? null : <AgentStatus requests={state.agentRequests} />}
          {persistenceLocked ? (
            <span className="save-error persistence-locked" role="alert">
              {SAVE_LOCKED_MESSAGE}
            </span>
          ) : null}
          {dataOperations === undefined ? null : <DesktopDataActivity operations={dataOperations} />}
        </div>
        <div className="status-controls">
          {commandPanel.message !== undefined ? (
            <span className="command-error" role="status">
              {commandPanel.message}
            </span>
          ) : null}
          {updateStatus}
          {trashOpen ? (
            <div ref={setOutlineStatusTarget} style={{ display: 'contents' }} />
          ) : vimEnabled ? (
            <div className={`vim-mode vim-mode-${vimMode}`} aria-label="Vim mode">
              {vimMode === 'visual-node' ? 'VISUAL NODE' : vimMode.toUpperCase()}
            </div>
          ) : null}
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
      className={`tree-app vim-state-${vimMode}${leftCommandKeyPressed ? ' left-command-down' : ''}`}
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
        view={trashOpen ? 'archive' : 'notes'}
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
        search={() => openGlobalSearch.current?.()}
      >
        {content}
      </StandardTools>
      <div className="window-pin">
        <AlwaysOnTopToggle alwaysOnTop={alwaysOnTop} onToggle={toggleAlwaysOnTop} />
      </div>
    </main>
  )
}
