import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import type { EditorStore } from '../application/editor-store'
import type { EditorSnapshot } from '../application/editor-store-types'
import { isNodeExpanded } from '../application/expansion-state'
import { displayedNodes, nodePath, requireNode, type TreeNode } from '../domain/document'
import type { EditorFindCommand } from './App'
import { blockingSurfaceOpen } from './blocking-surface'
import { treeDecorations } from './date-decorations'
import { caretLineRect, getSelectionEndpoints, richTextHtml } from './editor-dom'
import { LocationBar } from './LocationBar'
import { LocalSearchPanel } from './LocalSearchPanel'
import { AttachmentImage } from './AttachmentPreview'
import type { AttachmentImageCache } from '../infrastructure/renderer/attachment-image-cache'
import type { VimPendingCommand } from './vim-keyboard-types'
import { NodeList } from './NodeList'
import { SearchCount } from './SearchCount'
import { SearchPrompt } from './SearchPrompt'
import { EmptyArchiveIcon } from './ArchiveIcon'
import { useSearchDecorations } from './search-decorations'
import type { ShortcutProfile } from './shortcut-profile'
import { useLocalSearch } from './use-local-search'
import {
  createOutlineInput,
  interruptOutline,
  outlineKey,
  outlineMarks,
  outlineRow,
  type OutlineCaret,
  selectOutlineText,
  type OutlineMode,
} from './outline-input'
import { copyRange } from './row-caret'
import { navigateReadOnlyOutline } from './read-only-outline-navigation'
import type { DeletedNodeCommands } from './deleted-node-commands'
import { rememberTextVisual } from './vim-command-state'
import { pointerSelectionTransition } from './vim-caret-transition'
import type { VimTextCommandState } from './vim-session-finish'

export interface ReadOnlyOutlineControls {
  vim: Pick<VimTextCommandState, 'mode' | 'commandState'>
  find(command: Exclude<EditorFindCommand, 'all'>): void
  closeFind(): void
  prepareOverlay(): void
  edit(command: 'copy' | 'selectAll' | 'undo' | 'redo'): void
  disableVim(): void
}

const isOutlineRow = (target: Element): boolean => target.matches('.read-only-node')

// Keep the timer and its renders local to the status bar, independent of the outline rows.
export function ReadOnlyNotice({ ref }: { ref: RefObject<(() => void) | null> }) {
  const [visible, setVisible] = useState(false)
  const timer = useRef<number>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  useImperativeHandle(
    ref,
    () => () => {
      window.clearTimeout(timer.current)
      setVisible(true)
      timer.current = window.setTimeout(() => setVisible(false), 5_000)
    },
    [],
  )

  return visible ? <span role="status">Archived nodes are read-only</span> : null
}

export interface ReadOnlyOutlineProps {
  refreshActiveLine(): void
  store: EditorStore
  title: string
  empty?: boolean
  vimEnabled: boolean
  searchBlocked?: boolean
  images?: AttachmentImageCache
  onPreview?: (id: string) => void
  lineNumbers: boolean
  shortcuts: ShortcutProfile
  statusTarget: HTMLElement | null
  onBlockedEdit(): void
  controlsRef: RefObject<ReadOnlyOutlineControls | undefined>
  onClose(): void
  branches: DeletedNodeCommands
  onTextSelection?(hasSelection: boolean): void
  onHistory?(action: 'undo' | 'redo'): void
  handleTabKey?(event: KeyboardEvent, pending: VimPendingCommand | undefined): boolean
}

export function ReadOnlyOutline(props: ReadOnlyOutlineProps): React.JSX.Element {
  const { store, onClose } = props
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot)
  useEffect(() => () => store.disposeSearch(), [store])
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
  refreshActiveLine,
  store,
  state,
  title,
  empty,
  lineNumbers,
  shortcuts,
  statusTarget,
  onBlockedEdit,
  controlsRef,
  onClose,
  branches,
  onHistory,
  onTextSelection,
  handleTabKey,
  vimEnabled,
  images,
  onPreview,
  searchBlocked = false,
}: ReadOnlyOutlineProps & { state: Extract<EditorSnapshot, { status: 'ready' }> }): React.JSX.Element {
  const { currentParentId, selectedNodeId } = state.location
  const path = currentParentId === null ? [] : nodePath(state.document, currentParentId)
  const current = path.at(-1)
  const selected = requireNode(state.document, selectedNodeId).node
  const [input, setInput] = useState(createOutlineInput)
  const { commands: commandState } = input
  const { mode, caret } = outlineRow(
    input,
    state.focus,
    selected.text,
    vimEnabled,
    empty === true,
    selected.attachment !== undefined,
  )
  const imageActive = caret.image !== undefined
  const vimMode = mode === 'visual' || mode === 'visual-node' ? mode : 'normal'
  const nodeSelection =
    caret.nodeAnchorId === undefined ? undefined : { anchorId: caret.nodeAnchorId, focusId: selectedNodeId }
  const resetAssembly = useCallback(() => interruptOutline(input, 'borrow'), [input])
  const navigate = useCallback(() => setInput(interruptOutline(input, 'navigate')), [input, setInput])
  const view = useRef<HTMLElement>(null)
  const viewportElement = useCallback(() => view.current ?? undefined, [])
  const lastParentId = useRef(currentParentId)
  const rowElement = useCallback(
    (id: string) => view.current?.querySelector<HTMLElement>(`[data-read-only-node="${CSS.escape(id)}"]`) ?? null,
    [],
  )
  const search = useSyncExternalStore(store.search.subscribe, store.search.session.getSnapshot)
  const searchResult = useSyncExternalStore(store.search.subscribe, store.search.getResult)
  const restoreRow = useCallback(() => {
    const latest = store.getSnapshot()
    if (latest.status === 'ready') rowElement(latest.location.selectedNodeId)?.focus({ preventScroll: true })
  }, [rowElement, store])
  const readCaret = (): number => caret.focus
  const { open: openFind, navigate: repeatFind } = useLocalSearch({
    store,
    shortcuts,
    blocked: searchBlocked,
    readEditorCaret: readCaret,
    restoreEditor: restoreRow,
    beforeOpen: resetAssembly,
    beforeJump: resetAssembly,
    onEmptyNavigation: resetAssembly,
    vimEnabled,
    completionOpen: false,
  })
  const place = (next: OutlineCaret, nextMode: OutlineMode): void => {
    const before = store.getSnapshot()
    if (before.status !== 'ready') return
    if (before.location.selectedNodeId !== next.key || before.focus.cursor !== next.focus)
      store.selectNode(next.key, next.focus)
    const after = store.getSnapshot()
    if (after.status !== 'ready' || after.location.selectedNodeId !== next.key) return
    if (nextMode === 'visual') {
      const text = requireNode(after.document, next.key).node.text
      rememberTextVisual(branches.commandState, next.key, next.anchor, next.focus, text.length > 0)
    }
    setInput(selectOutlineText(input, after.focus.token, next, nextMode))
  }

  useLayoutEffect(() => {
    const closeFind = (): void => {
      const fromFind = document.activeElement?.closest('.local-search-panel, .vim-search-line') != null
      store.hideSearch()
      if (fromFind) restoreRow()
    }
    controlsRef.current = {
      vim: { mode: vimMode, commandState },
      find(command) {
        if (command === 'find') openFind()
        else if (command === 'restore-editor') restoreRow()
        else repeatFind(command === 'next' ? 1 : -1)
      },
      closeFind,
      prepareOverlay() {
        resetAssembly()
        store.search.interruptNavigation()
        const fromFind = document.activeElement?.closest('.local-search-panel, .vim-search-line') != null
        const drafting = store.search.session.getSnapshot().draft !== undefined
        if (drafting) store.search.cancelDraft()
        if (drafting || fromFind) restoreRow()
      },
      edit(command) {
        if (command === 'undo' || command === 'redo') {
          navigate()
          onHistory?.(command)
        } else if (command === 'selectAll') {
          place({ key: selected.id, anchor: 0, focus: selected.text.length }, 'standard')
        } else {
          const range = copyRange(caret, selected.text, 'insert')
          const value = window.getSelection()?.toString() || selected.text.slice(range.start, range.end)
          if (value) branches.copyText(value)
        }
      },
      disableVim() {
        navigate()
        closeFind()
      },
    }
    return () => {
      controlsRef.current = undefined
    }
  })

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
    const image = imageActive ? scroller.querySelector('.attachment-image-caret') : null
    const line = image?.getBoundingClientRect() ?? caretLineRect(row, caret.focus)
    const viewport = scroller.getBoundingClientRect()
    if (line.top < viewport.top) scroller.scrollBy(0, line.top - viewport.top)
    else if (line.bottom > viewport.bottom) scroller.scrollBy(0, line.bottom - viewport.bottom)
  }, [caret.focus, imageActive, currentParentId, rowElement, search.draft, selectedNodeId, state.focus.token])

  // Moving a drawn caret can update just this outline without a native selectionchange or an App render.
  useLayoutEffect(refreshActiveLine)
  const hasSelection = mode === 'standard' && caret.anchor !== caret.focus
  useLayoutEffect(() => onTextSelection?.(hasSelection), [onTextSelection, hasSelection])

  const goTo = (id: string | null): void => {
    navigate()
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
        currentMatch={searchResult?.destination?.nodeId === node.id ? searchResult.destination : undefined}
        onSelect={(anchor, focus) => {
          resetAssembly()
          if (search.visible) store.hideSearchAtPointer()
          const caret = { key: node.id, anchor, focus }
          if (!vimEnabled) return place(caret, 'standard')
          const next = pointerSelectionTransition(node.text, caret)
          place(next.mode === 'visual' ? { key: node.id, anchor: next.anchor, focus: next.focus } : caret, next.mode)
        }}
      />
      {node.attachment && onPreview && (
        <AttachmentImage
          attachmentId={node.attachment.id}
          width={node.attachment.width}
          height={node.attachment.height}
          imageCaretActive={node.id === selectedNodeId && imageActive}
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
        rootLabel="Top level"
        section={{
          title,
          onSelect: () => {
            navigate()
            store.navigateToRoot()
          },
        }}
        onNavigate={goTo}
      />
      <section
        className={`read-only-outline vim-state-${vimMode}`}
        aria-label={title}
        data-editor-focus-borrow
        ref={view}
        onBlur={() => {
          if (commandState.pending !== undefined) resetAssembly()
        }}
        onKeyDown={(event) => {
          const target = event.target
          if (event.defaultPrevented || event.nativeEvent.isComposing || !(target instanceof Element)) return
          const onRow = isOutlineRow(target)
          const vimNormal = vimEnabled && vimMode === 'normal'
          if (onRow && vimNormal && handleTabKey?.(event.nativeEvent, commandState.pending)) {
            resetAssembly()
            event.preventDefault()
            return
          }
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            if (mode === 'visual-node') {
              resetAssembly()
              place(caret, 'normal')
            } else if (commandState.pending !== undefined) resetAssembly()
            else if (mode === 'visual' || caret.anchor !== caret.focus) navigate()
            else if (search.visible) {
              store.hideSearch()
              restoreRow()
            }
            return
          }
          if (!onRow) return
          if (onHistory && !event.altKey) {
            const primaryZ = shortcuts.isPrimary(event) && event.key.toLowerCase() === 'z'
            const historyKey = vimNormal && !event.metaKey && !event.shiftKey
            const pending = commandState.pending
            const undoKey = historyKey && !event.ctrlKey && event.key === 'u'
            const undo = undoKey && !pending?.awaiting && !pending?.operator && !pending?.prefix
            const redo = historyKey && event.ctrlKey && event.key === 'r'
            if (primaryZ || undo || redo) {
              event.preventDefault()
              if (imageActive && !nodeSelection) resetAssembly()
              else navigate()
              if (primaryZ || pending === undefined) onHistory(redo || event.shiftKey ? 'redo' : 'undo')
              return
            }
          }
          if (!vimEnabled && event.key.length === 1 && !shortcuts.isPrimary(event)) {
            if (!event.ctrlKey && !event.metaKey && event.key !== ' ') onBlockedEdit()
            return
          }
          navigateReadOnlyOutline({
            ...outlineKey(input, mode, place, navigate, branches.register),
            event,
            store,
            node: selected,
            caret,
            shortcuts,
            viewport: event.currentTarget,
            rowElement,
            copy: (text) => {
              if (text) void window.treeApi.writeClipboardContent?.({ kind: 'text', text }).catch(() => undefined)
            },
            openFind,
            onBlockedEdit,
            branches: vimEnabled && !empty ? branches : undefined,
          })
        }}
      >
        <div className={empty ? 'empty-archive' : current ? 'editor-shell' : 'editor-shell editor-shell-top-level'}>
          {current === undefined ? null : (
            <div
              className="current-parent"
              data-color-depth={path.length - 1}
              data-starred={current.starred}
              data-marked={current.marked}
            >
              {renderText(current, true)}
            </div>
          )}
          {empty ? (
            <div className="read-only-node" data-read-only-node={selectedNodeId} tabIndex={0}>
              <EmptyArchiveIcon />
              Archive is empty
            </div>
          ) : (
            <NodeList
              readOnly
              windowIn={viewportElement}
              visibleRows={store.getVisibleRows()}
              structuralVersion={state.structuralVersion}
              lineNumbers={lineNumbers}
              nodes={displayedNodes(state.document, currentParentId)}
              colorDepthOffset={path.length}
              focusedNodeId={selectedNodeId}
              visualNodeSelection={nodeSelection}
              isExpanded={(id) => isNodeExpanded(state.expansion, id)}
              onToggleExpansion={(node) => {
                resetAssembly()
                store.toggleExpansion(node.id)
              }}
              onEnter={(node) => {
                navigate()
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
              <span className={`vim-mode vim-mode-${vimMode}`}>
                {mode === 'empty' || mode === 'standard' ? 'READ ONLY' : mode.replace('-', ' ').toUpperCase()}
              </span>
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
  query,
  currentMatch,
  onSelect,
}: {
  node: TreeNode
  parent: boolean
  selected: boolean
  caret: OutlineCaret
  mode: OutlineMode
  query: string
  currentMatch: { start: number; end: number } | undefined
  onSelect(anchor: number, focus: number): void
}): React.JSX.Element {
  const matches = useSearchDecorations(node.text, query)
  const search = matches.map((match) =>
    currentMatch?.start === match.start && currentMatch.end === match.end
      ? { ...match, className: 'search-match search-match-current' }
      : match,
  )
  const dates = useMemo(() => treeDecorations(node), [node])
  const decorations = dates ? [...dates, ...search] : search
  const classes = [
    'node-text read-only-node',
    node.struckThrough && 'node-text-struck',
    parent && 'current-parent-input',
    node.text.length === 0 && node.attachment !== undefined && 'node-input-image-only',
    selected && caret.image && 'node-input-image-caret',
  ]
  const Tag = parent ? 'h1' : 'span'
  return (
    <Tag
      className={classes.filter(Boolean).join(' ')}
      data-read-only-node={node.id}
      data-caret-end={selected && caret.focus < caret.anchor ? 'start' : undefined}
      data-read-only-cursor={selected && (mode === 'standard' || mode === 'visual-node') ? caret.focus : undefined}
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
        __html: richTextHtml(node, decorations, selected ? outlineMarks(mode, caret, node.text) : []),
      }}
    />
  )
}
