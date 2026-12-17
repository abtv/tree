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
import { blockingSurfaceOpen } from './blocking-surface'
import { treeDecorations } from './date-decorations'
import { caretLineRect, getSelectionEndpoints, richTextHtml } from './editor-dom'
import { LocationBar } from './LocationBar'
import { AttachmentImage } from './AttachmentPreview'
import type { AttachmentImageCache } from '../infrastructure/renderer/attachment-image-cache'
import { NodeList } from './NodeList'
import { EmptyArchiveIcon } from './ArchiveIcon'
import type { ShortcutProfile } from './shortcut-profile'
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
import { createViewportReveal } from './viewport-reveal'
import { navigateReadOnlyOutline } from './read-only-outline-navigation'
import type { DeletedNodeCommands } from './deleted-node-commands'
import { rememberTextVisual } from './vim-command-state'
import { pointerSelectionTransition } from './vim-caret-transition'
import type { VimTextCommandState } from './vim-session-finish'

export interface ReadOnlyOutlineControls {
  vim: Pick<VimTextCommandState, 'mode' | 'commandState'>
  prepareOverlay(): void
  focusSelectedRow(): void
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
  images?: AttachmentImageCache
  onPreview?: (id: string) => void
  lineNumbers: boolean
  shortcuts: ShortcutProfile
  statusTarget: HTMLElement | null
  onBlockedEdit(): void
  controlsRef: RefObject<ReadOnlyOutlineControls | undefined>
  /** The Top level breadcrumb: the notes top level. */
  onClose(): void
  /** Going back from the top list: the notes place Archive was opened from. */
  onLeaveTop?(): void
  branches: DeletedNodeCommands
  onTextSelection?(hasSelection: boolean): void
  onHistory?(action: 'undo' | 'redo'): void
}

export function ReadOnlyOutline(props: ReadOnlyOutlineProps): React.JSX.Element {
  const { store, onClose } = props
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot)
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
  onLeaveTop,
  branches,
  onHistory,
  onTextSelection,
  vimEnabled,
  images,
  onPreview,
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
  const [keyboardTarget, setKeyboardTarget] = useState<{ preserveViewport: boolean }>()
  const lastReveal = useRef<typeof keyboardTarget>(undefined)
  const reveal = useMemo(() => createViewportReveal(), [])
  useEffect(() => reveal.mount(), [reveal])
  const rowElement = useCallback(
    (id: string) => view.current?.querySelector<HTMLElement>(`[data-read-only-node="${CSS.escape(id)}"]`) ?? null,
    [],
  )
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
    controlsRef.current = {
      vim: { mode: vimMode, commandState },
      prepareOverlay: resetAssembly,
      focusSelectedRow: () => rowElement(selectedNodeId)?.focus({ preventScroll: true }),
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
      disableVim: navigate,
    }
    return () => {
      controlsRef.current = undefined
    }
  })

  useLayoutEffect(() => {
    const keyboard = keyboardTarget !== lastReveal.current
    lastReveal.current = keyboardTarget
    reveal.cancel()
    const scroller = view.current
    const row = rowElement(selectedNodeId)
    if (scroller === null || row === null) return
    if (lastParentId.current !== currentParentId) {
      lastParentId.current = currentParentId
      scroller.scrollTop = 0
    }
    if (blockingSurfaceOpen()) return
    row.focus({ preventScroll: true })
    if (keyboard && keyboardTarget?.preserveViewport) return
    const image = imageActive ? scroller.querySelector('.attachment-image-caret') : null
    if (keyboard && !image) {
      reveal.beginLine(
        () => rowElement(selectedNodeId) ?? undefined,
        caret.focus,
        () => document.activeElement === row,
        { scroller },
      )
      return
    }
    const line = image?.getBoundingClientRect() ?? caretLineRect(row, caret.focus)
    const viewport = scroller.getBoundingClientRect()
    if (line.top < viewport.top) scroller.scrollBy(0, line.top - viewport.top)
    else if (line.bottom > viewport.bottom) scroller.scrollBy(0, line.bottom - viewport.bottom)
  }, [caret.focus, imageActive, currentParentId, rowElement, selectedNodeId, state.focus.token, keyboardTarget, reveal])

  // Moving a drawn caret can update just this outline without a native selectionchange or an App render.
  useLayoutEffect(refreshActiveLine)
  const hasSelection = mode === 'standard' && caret.anchor !== caret.focus
  useLayoutEffect(() => onTextSelection?.(hasSelection), [onTextSelection, hasSelection])

  const goTo = (id: string | null): void => {
    navigate()
    if (id === null) onClose()
    else store.navigateToAncestor(id)
  }
  const renderText = (node: TreeNode, parent = false): React.JSX.Element => (
    <>
      <OutlineNodeText
        node={node}
        parent={parent}
        selected={node.id === selectedNodeId}
        caret={caret}
        mode={mode}
        onSelect={(anchor, focus) => {
          resetAssembly()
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
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            if (mode === 'visual-node') {
              resetAssembly()
              place(caret, 'normal')
            } else if (commandState.pending !== undefined) resetAssembly()
            else if (mode === 'visual' || caret.anchor !== caret.focus) navigate()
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
          const key = outlineKey(input, mode, place, navigate, branches.register)
          navigateReadOnlyOutline({
            ...key,
            place(next, preserveViewport = false) {
              // A motion clamped at the first line still reveals it after manual scrolling.
              if (vimNormal && key.vim.mode === 'normal') setKeyboardTarget({ preserveViewport })
              key.place(next)
            },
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
            onBlockedEdit,
            branches: vimEnabled && !empty ? branches : undefined,
            onLeaveTop:
              onLeaveTop === undefined
                ? undefined
                : () => {
                    navigate()
                    onLeaveTop()
                  },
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
      {statusTarget === null
        ? null
        : createPortal(
            <span className={`vim-mode vim-mode-${vimMode}`}>
              {mode === 'empty' || mode === 'standard' ? 'READ ONLY' : mode.replace('-', ' ').toUpperCase()}
            </span>,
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
  onSelect,
}: {
  node: TreeNode
  parent: boolean
  selected: boolean
  caret: OutlineCaret
  mode: OutlineMode
  onSelect(anchor: number, focus: number): void
}): React.JSX.Element {
  const decorations = useMemo(() => treeDecorations(node), [node])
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
