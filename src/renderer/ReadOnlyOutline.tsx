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
import { caretLineRect, richTextHtml, textCellAtPoint } from './editor-dom'
import { LocationBar } from './LocationBar'
import { AttachmentImage } from './AttachmentPreview'
import type { AttachmentImageCache } from '../infrastructure/renderer/attachment-image-cache'
import { NodeList } from './NodeList'
import { EmptyArchiveIcon } from './ArchiveIcon'
import { StatusNotice } from './StatusBar'
import { matchesShortcut, type ShortcutModifierEvent, type ShortcutProfile } from './shortcut-profile'
import {
  createOutlineInput,
  interruptOutline,
  outlineKey,
  outlineRow,
  type OutlinePosition,
  selectOutlinePosition,
  type OutlineMode,
} from './outline-input'
import { createViewportReveal } from './viewport-reveal'
import { navigateReadOnlyOutline } from './read-only-outline-navigation'
import type { DeletedNodeCommands } from './deleted-node-commands'
import type { VimTextCommandState } from './vim-session-finish'

export interface ReadOnlyOutlineControls {
  vim: Pick<VimTextCommandState, 'mode' | 'commandState'>
  prepareOverlay(): void
  focusSelectedRow(): void
  edit(command: 'undo' | 'redo'): void
  disableVim(): void
}

const isOutlineRow = (target: Element): boolean => target.matches('.read-only-node')

const hyperlinkAt = (target: EventTarget): Element | null =>
  target instanceof Element ? target.closest('a[href]') : null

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

  return visible ? <StatusNotice>Archived nodes are read-only</StatusNotice> : null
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
  const { mode, position } = outlineRow(
    input,
    state.focus,
    selected.text,
    vimEnabled,
    empty === true,
    selected.attachment !== undefined,
  )
  const imageActive = position.image !== undefined
  const vimMode = mode === 'visual-node' ? mode : 'normal'
  const nodeSelection =
    position.nodeAnchorId === undefined ? undefined : { anchorId: position.nodeAnchorId, focusId: selectedNodeId }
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
  const place = (next: OutlinePosition, nextMode: OutlineMode): void => {
    const before = store.getSnapshot()
    if (before.status !== 'ready') return
    if (before.location.selectedNodeId !== next.key || before.focus.cursor !== next.offset)
      store.selectNode(next.key, next.offset)
    const after = store.getSnapshot()
    if (after.status !== 'ready' || after.location.selectedNodeId !== next.key) return
    setInput(selectOutlinePosition(input, after.focus.token, next, nextMode))
  }

  useLayoutEffect(() => {
    controlsRef.current = {
      vim: { mode: vimMode, commandState },
      prepareOverlay: resetAssembly,
      focusSelectedRow: () => rowElement(selectedNodeId)?.focus({ preventScroll: true }),
      edit(command) {
        navigate()
        onHistory?.(command)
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
        position.offset,
        () => document.activeElement === row,
        { scroller },
      )
      return
    }
    const line = image?.getBoundingClientRect() ?? caretLineRect(row, position.offset)
    const viewport = scroller.getBoundingClientRect()
    if (line.top < viewport.top) scroller.scrollBy(0, line.top - viewport.top)
    else if (line.bottom > viewport.bottom) scroller.scrollBy(0, line.bottom - viewport.bottom)
  }, [
    position.offset,
    imageActive,
    currentParentId,
    rowElement,
    selectedNodeId,
    state.focus.token,
    keyboardTarget,
    reveal,
  ])

  // Moving the selected line can update just this outline without a native selectionchange or an App render.
  useLayoutEffect(refreshActiveLine)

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
        line={node.id !== selectedNodeId ? undefined : imageActive ? 'image' : position.offset}
        onSelect={(offset) => {
          resetAssembly()
          place({ key: node.id, offset }, vimEnabled ? 'normal' : 'standard')
        }}
        opensLink={(event) => shortcuts.isPrimary(event)}
      />
      {node.attachment && onPreview && (
        <AttachmentImage
          attachmentId={node.attachment.id}
          width={node.attachment.width}
          height={node.attachment.height}
          imageCaretActive={node.id === selectedNodeId && imageActive}
          recognitionComplete={node.attachment.searchText !== undefined}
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
              place(position, 'normal')
            } else if (commandState.pending !== undefined) resetAssembly()
            return
          }
          if (!onRow) {
            // Select All selects no text of the page from a control of the outline, such as an image.
            if (matchesShortcut(shortcuts, event, { key: 'a' })) event.preventDefault()
            return
          }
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
            // Space does nothing, so it must not scroll the list either.
            if (event.key === ' ') event.preventDefault()
            else if (!event.ctrlKey && !event.metaKey) onBlockedEdit()
            return
          }
          const key = outlineKey(input, mode, place, navigate, branches.register)
          navigateReadOnlyOutline({
            ...key,
            place(next, preserveViewport = false) {
              // A motion clamped at the first line still reveals it after manual scrolling.
              setKeyboardTarget({ preserveViewport })
              key.place(next)
            },
            event,
            store,
            node: selected,
            position,
            shortcuts,
            viewport: event.currentTarget,
            rowElement,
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
            <div className="current-parent" data-color-depth={path.length - 1} data-starred={current.starred}>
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

/** The text of a row. It shows no caret and no selection: the selected row names its line for the tint. */
function OutlineNodeText({
  node,
  parent,
  line,
  onSelect,
  opensLink,
}: {
  node: TreeNode
  parent: boolean
  /** The selected display line as the offset of a character on it, or the image; absent on other rows. */
  line: number | 'image' | undefined
  onSelect(offset: number): void
  /** Whether a click with these modifiers opens the hyperlink under it. */
  opensLink(event: ShortcutModifierEvent): boolean
}): React.JSX.Element {
  const classes = [
    'node-text read-only-node',
    node.struckThrough && 'node-text-struck',
    parent && 'current-parent-input',
    node.text.length === 0 && node.attachment !== undefined && 'node-input-image-only',
    line === 'image' && 'node-input-image-caret',
  ]
  const Tag = parent ? 'h1' : 'span'
  return (
    <Tag
      className={classes.filter(Boolean).join(' ')}
      data-read-only-node={node.id}
      data-read-only-line={typeof line === 'number' ? line : undefined}
      tabIndex={line === undefined ? -1 : 0}
      // A press selects the row and the display line under the pointer, never text. It does so at once, because a
      // drag or a secondary press is followed by no click. The row takes the focus itself: a pressed hyperlink
      // would keep it. The click that follows still reaches the hyperlink.
      onMouseDown={(event) => {
        event.preventDefault()
        event.currentTarget.focus({ preventScroll: true })
        onSelect(textCellAtPoint(event.currentTarget, event.clientX, event.clientY))
      }}
      // As in notes, a plain click on a hyperlink opens nothing and Cmd+click opens it (PRODUCT.md §12).
      onClick={(event) => {
        const link = hyperlinkAt(event.target)
        if (link === null) return
        event.preventDefault()
        if (opensLink(event)) window.open(link.getAttribute('href')!, '_blank', 'noopener,noreferrer')
      }}
      // A click with the middle button is an auxiliary click, which would open the address by itself.
      onAuxClick={(event) => {
        if (hyperlinkAt(event.target) !== null) event.preventDefault()
      }}
      dangerouslySetInnerHTML={{ __html: richTextHtml(node) }}
    />
  )
}
