import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { EditorStore } from '../application/editor-store'
import type { EditorSnapshot } from '../application/editor-store-types'
import { isNodeExpanded } from '../application/expansion-state'
import { displayedNodes, nodePath, requireNode, type TreeNode } from '../domain/document'
import type { EditorFindCommand } from './App'
import { caretMarks, clampCaret, type RowCaret } from './row-caret'
import { blockingSurfaceOpen } from './blocking-surface'
import { caretLineRect, getSelectionEndpoints, richTextHtml } from './editor-dom'
import { LocationBar } from './LocationBar'
import { LocalSearchPanel } from './LocalSearchPanel'
import { AttachmentImage } from './AttachmentPreview'
import type { AttachmentImageCache } from '../infrastructure/renderer/attachment-image-cache'
import type { VimPendingCommand } from './vim-keyboard-types'
import { NodeList } from './NodeList'
import { SearchCount } from './SearchCount'
import { SearchPrompt } from './SearchPrompt'
import { useSearchDecorations } from './search-decorations'
import type { ShortcutProfile } from './shortcut-profile'
import { useLocalSearch } from './use-local-search'
import {
  cancelVimLeader,
  clearCommandAssembly,
  createVimCommandState,
  type VimLeaderCommand,
} from './vim-command-state'
import { navigateVimHelp } from './vim-help-navigation'
import type { VimLeaderRouter } from './vim-leader-keys'
import type { VimTextCommandState } from './vim-session-finish'

type HelpAppLeaderCommand = Exclude<VimLeaderCommand, 'toggle-fold'>

export interface ReadOnlyOutlineControls {
  vim: Pick<VimTextCommandState, 'mode' | 'commandState'>
  find(command: Exclude<EditorFindCommand, 'all'>): void
  closeFind(): void
  prepareOverlay(): void
  disableVim(): void
}

const isHelpRow = (target: Element): boolean => target.matches('.vim-help-node')

export interface ReadOnlyOutlineProps {
  store: EditorStore
  title: string
  section?: boolean
  empty?: boolean
  vimEnabled?: boolean
  searchBlocked?: boolean
  images?: AttachmentImageCache
  onPreview?: (id: string) => void
  lineNumbers: boolean
  shortcuts: ShortcutProfile
  statusTarget: HTMLElement | null
  controlsRef: RefObject<ReadOnlyOutlineControls | undefined>
  routeLeader: VimLeaderRouter
  onLeaderCommand(command: HelpAppLeaderCommand): void
  onClose(): void
  onHistory?(action: 'undo' | 'redo'): void
  handleTabKey?(event: KeyboardEvent, pending: VimPendingCommand | undefined): boolean
}

export function ReadOnlyOutline(props: ReadOnlyOutlineProps): React.JSX.Element {
  const { store, onClose } = props
  const initializing = useRef<EditorStore | null>(null)
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot)
  useEffect(() => {
    if (initializing.current !== store && store.getSnapshot().status === 'loading') {
      initializing.current = store
      void store.initialize()
    }
    return () => store.disposeSearch()
  }, [store])
  if (state.status !== 'ready') {
    return (
      <div className="location-bar">
        <button type="button" className="location-link" onClick={onClose}>
          Back to notes
        </button>
        {state.status === 'error' ? <span role="alert">{state.message}</span> : null}
      </div>
    )
  }

  return <ReadyReadOnlyOutline {...props} state={state} />
}

function ReadyReadOnlyOutline({
  store,
  state,
  title,
  section,
  empty,
  lineNumbers,
  shortcuts,
  statusTarget,
  controlsRef,
  routeLeader,
  onLeaderCommand,
  onClose,
  onHistory,
  handleTabKey,
  vimEnabled = true,
  images,
  onPreview,
  searchBlocked = false,
}: ReadOnlyOutlineProps & { state: Extract<EditorSnapshot, { status: 'ready' }> }): React.JSX.Element {
  const { currentParentId, selectedNodeId } = state.location
  const path = currentParentId === null ? [] : nodePath(state.document, currentParentId)
  const current = path.at(-1)
  const selected = requireNode(state.document, selectedNodeId).node
  const [mode, setMode] = useState<'normal' | 'visual'>('normal')
  const [commandState] = useState(createVimCommandState)
  const vim: VimTextCommandState = {
    mode,
    setMode: (next) => setMode(next === 'visual' ? 'visual' : 'normal'),
    commandState,
  }
  const [localCaret, setLocalCaret] = useState<{ token: number; caret: RowCaret }>()
  const caret = clampCaret(
    localCaret?.token === state.focus.token
      ? localCaret.caret
      : { key: selectedNodeId, anchor: state.focus.cursor, focus: state.focus.cursor },
    selected.text,
    mode,
  )
  const view = useRef<HTMLElement>(null)
  const viewportElement = useCallback(() => view.current ?? undefined, [])
  const lastParentId = useRef(currentParentId)
  const rowElement = useCallback(
    (id: string) => view.current?.querySelector<HTMLElement>(`[data-help-node="${CSS.escape(id)}"]`) ?? null,
    [],
  )
  const search = useSyncExternalStore(store.search.subscribe, store.search.session.getSnapshot)
  const searchResult = useSyncExternalStore(store.search.subscribe, store.search.getResult)
  const restoreRow = useCallback(() => {
    const latest = store.getSnapshot()
    if (latest.status === 'ready') rowElement(latest.location.selectedNodeId)?.focus({ preventScroll: true })
  }, [rowElement, store])
  const readCaret = (): number => caret.focus
  const resetAssembly = (): void => clearCommandAssembly(commandState)
  const { open: openFind, navigate: repeatFind } = useLocalSearch({
    store,
    shortcuts,
    blocked: searchBlocked,
    readEditorCaret: readCaret,
    restoreEditor: restoreRow,
    beforeOpen: resetAssembly,
    beforeJump: () => setMode('normal'),
    vimEnabled,
    completionOpen: false,
  })
  useLayoutEffect(() => {
    const closeFind = (): void => {
      const fromFind = document.activeElement?.closest('.local-search-panel, .vim-search-line') != null
      store.hideSearch()
      if (fromFind) restoreRow()
    }
    controlsRef.current = {
      vim: { mode, commandState },
      find(command) {
        if (command === 'find') openFind()
        else if (command === 'restore-editor') restoreRow()
        else repeatFind(command === 'next' ? 1 : -1)
      },
      closeFind,
      prepareOverlay() {
        clearCommandAssembly(commandState)
        store.search.interruptNavigation()
        const fromFind = document.activeElement?.closest('.local-search-panel, .vim-search-line, .open-actions') != null
        const drafting = store.search.session.getSnapshot().draft !== undefined
        if (drafting) store.search.cancelDraft()
        if (drafting || fromFind) restoreRow()
      },
      disableVim() {
        clearCommandAssembly(commandState)
        setMode('normal')
        closeFind()
      },
    }
    return () => {
      controlsRef.current = undefined
    }
  }, [commandState, controlsRef, mode, openFind, repeatFind, restoreRow, store])

  useLayoutEffect(() => {
    const scroller = view.current
    const row = rowElement(selectedNodeId)
    if (scroller === null || row === null || search.draft !== undefined) return
    if (lastParentId.current !== currentParentId) {
      lastParentId.current = currentParentId
      scroller.scrollTop = 0
    }
    if (blockingSurfaceOpen()) return
    if (!document.activeElement?.closest('.local-search-panel')) row.focus({ preventScroll: true })
    const line = caretLineRect(row, caret.focus)
    const viewport = scroller.getBoundingClientRect()
    if (line.top < viewport.top) scroller.scrollBy(0, line.top - viewport.top)
    else if (line.bottom > viewport.bottom) scroller.scrollBy(0, line.bottom - viewport.bottom)
  }, [caret.focus, currentParentId, rowElement, search.draft, selectedNodeId, state.focus.token])

  const place = (next: RowCaret): void => {
    const before = store.getSnapshot()
    if (before.status !== 'ready') return
    if (before.location.selectedNodeId !== next.key || (section && before.focus.cursor !== next.focus))
      store.selectNode(next.key, next.focus)
    const after = store.getSnapshot()
    if (after.status !== 'ready' || after.location.selectedNodeId !== next.key) return
    setLocalCaret({ token: after.focus.token, caret: next })
  }
  const goTo = (id: string | null): void => {
    resetAssembly()
    setMode('normal')
    if (id === null) onClose()
    else store.navigateToAncestor(id)
  }
  const query = search.visible ? (search.draft ?? search.confirmed) : ''
  const renderText = (node: TreeNode, parent = false): React.JSX.Element => (
    <>
      <OutlineNodeText
        node={node}
        parent={parent}
        selected={node.id === selectedNodeId}
        caret={caret}
        mode={mode}
        query={query}
        vimEnabled={vimEnabled}
        currentMatch={searchResult?.destination?.nodeId === node.id ? searchResult.destination : undefined}
        onSelect={(anchor, focus) => {
          resetAssembly()
          setMode(vimEnabled && anchor !== focus ? 'visual' : 'normal')
          place({ key: node.id, anchor, focus })
        }}
      />
      {node.attachment && onPreview && (
        <AttachmentImage
          attachmentId={node.attachment.id}
          width={node.attachment.width}
          height={node.attachment.height}
          recognitionComplete
          images={images!}
          onOpen={onPreview}
        />
      )}
    </>
  )

  return (
    <>
      <LocationBar
        path={path}
        currentParentId={currentParentId}
        rootLabel={section ? 'Top level' : 'Back to notes (Esc)'}
        section={section ? { title, onSelect: () => store.navigateToRoot() } : undefined}
        onNavigate={goTo}
      />
      <section
        className={`vim-help-view vim-state-${mode}`}
        aria-label={`${title} (read only)`}
        data-editor-focus-borrow
        ref={view}
        onBlurCapture={(event) => {
          if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget))
            cancelVimLeader(commandState)
        }}
        onPointerDownCapture={() => cancelVimLeader(commandState)}
        onKeyDown={(event) => {
          const target = event.target
          if (event.defaultPrevented || event.nativeEvent.isComposing || !(target instanceof Element)) return
          const onRow = isHelpRow(target)
          if (onRow && vimEnabled && mode === 'normal' && handleTabKey?.(event.nativeEvent, commandState.pending)) {
            resetAssembly()
            event.preventDefault()
            return
          }
          const leader = onRow && vimEnabled ? routeLeader(event, { vim, isTarget: isHelpRow }) : undefined
          if (leader !== undefined) {
            store.search.interruptNavigation()
            if (leader === 'toggle-fold') store.applyFold('toggle', selectedNodeId)
            else if (leader !== 'consumed') onLeaderCommand(leader)
            return
          }
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            if (commandState.pending !== undefined) resetAssembly()
            else if (mode === 'visual') setMode('normal')
            else if (search.visible) {
              store.hideSearch()
              restoreRow()
            } else if (!section) onClose()
            return
          }
          if (!onRow) return
          if (onHistory && !event.altKey) {
            const primaryZ = shortcuts.isPrimary(event) && event.key.toLowerCase() === 'z'
            const vimNormal = vimEnabled && mode === 'normal' && !event.metaKey && !event.shiftKey
            const undo = vimNormal && !event.ctrlKey && event.key === 'u' && !commandState.pending?.awaiting
            const redo = vimNormal && event.ctrlKey && event.key === 'r'
            if (primaryZ || undo || redo) {
              event.preventDefault()
              const pending = commandState.pending
              resetAssembly()
              if (primaryZ || pending === undefined) onHistory(redo || event.shiftKey ? 'redo' : 'undo')
              return
            }
          }
          if (!vimEnabled && event.key.length === 1 && !shortcuts.isPrimary(event)) return
          navigateVimHelp({
            event,
            store,
            node: selected,
            caret,
            vim,
            shortcuts,
            viewport: event.currentTarget,
            rowElement,
            place,
            copy: (text) => {
              if (text) void window.treeApi.writeClipboardContent?.({ kind: 'text', text }).catch(() => undefined)
            },
            openFind,
          })
        }}
      >
        <div className={section && !current ? 'editor-shell editor-shell-top-level' : 'editor-shell'}>
          {current === undefined ? null : (
            <div className="current-parent" data-color-depth={path.length - 1}>
              {renderText(current, true)}
            </div>
          )}
          {empty ? (
            renderText(selected)
          ) : (
            <NodeList
              readOnly
              {...(section
                ? {
                    windowIn: viewportElement,
                    visibleRows: store.getVisibleRows(),
                    structuralVersion: state.structuralVersion,
                  }
                : {})}
              lineNumbers={lineNumbers}
              nodes={displayedNodes(state.document, currentParentId)}
              colorDepthOffset={path.length}
              focusedNodeId={selectedNodeId}
              isExpanded={(id) => isNodeExpanded(state.expansion, id)}
              onToggleExpansion={(node) => {
                resetAssembly()
                store.toggleExpansion(node.id)
              }}
              onEnter={(node) => {
                resetAssembly()
                setMode('normal')
                store.selectNode(node.id, 0)
                store.enter()
              }}
              renderText={renderText}
            />
          )}
        </div>
      </section>
      {!vimEnabled && search.visible && !searchBlocked && (
        <LocalSearchPanel
          store={store}
          search={search}
          ordinal={searchResult?.ordinal}
          restoreEditor={restoreRow}
          shortcuts={shortcuts}
          navigate={repeatFind}
          open={openFind}
        />
      )}
      {statusTarget === null
        ? null
        : createPortal(
            <>
              {vimEnabled && search.visible && !searchBlocked ? (
                <div className="vim-search-line" aria-label={`Find in ${title}`}>
                  {search.draft !== undefined ? (
                    <SearchPrompt
                      vim
                      store={store}
                      snapshot={search}
                      shortcuts={shortcuts}
                      restoreEditor={restoreRow}
                      navigate={repeatFind}
                    />
                  ) : (
                    <span>/{search.confirmed}</span>
                  )}
                  <SearchCount pending={search.pending} count={search.count} ordinal={searchResult?.ordinal} />
                </div>
              ) : null}
              <span className={`vim-mode vim-mode-${mode}`}>{mode === 'visual' ? 'VISUAL' : 'READ ONLY'}</span>
            </>,
            statusTarget,
          )}
    </>
  )
}

function OutlineNodeText({
  node,
  parent,
  selected,
  caret,
  mode,
  vimEnabled,
  query,
  currentMatch,
  onSelect,
}: {
  node: TreeNode
  parent: boolean
  selected: boolean
  caret: RowCaret
  mode: 'normal' | 'visual'
  vimEnabled: boolean
  query: string
  currentMatch: { start: number; end: number } | undefined
  onSelect(anchor: number, focus: number): void
}): React.JSX.Element {
  const matches = useSearchDecorations(node.text, query)
  const decorations = matches.map((match) =>
    currentMatch?.start === match.start && currentMatch.end === match.end
      ? { ...match, className: 'search-match search-match-current' }
      : match,
  )
  const Tag = parent ? 'h1' : 'span'
  return (
    <Tag
      className={`node-text vim-help-node${node.struckThrough ? ' node-text-struck' : ''}${parent ? ' current-parent-input' : ''}`}
      data-help-node={node.id}
      tabIndex={selected ? 0 : -1}
      onClick={(event) => {
        const text = document.getSelection()
        if (text?.anchorNode === null || !event.currentTarget.contains(text?.anchorNode ?? null)) {
          onSelect(0, 0)
          return
        }
        const { anchor, focus } = getSelectionEndpoints(event.currentTarget)
        onSelect(anchor, focus)
      }}
      dangerouslySetInnerHTML={{
        __html: richTextHtml(node, decorations, selected && vimEnabled ? caretMarks(caret, node.text, mode) : []),
      }}
    />
  )
}
