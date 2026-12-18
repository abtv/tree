import {
  memo,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react'
import type { NodeId } from '../domain/document'
import type { MarkedNodeItem } from '../application/marked-nodes'
import { onClassicScrollbar } from './blank-press-focus'
import { computeListWindow, shouldWindow, WINDOW_OVERSCAN } from './list-window'
import { MARKS_PANE_IDLE, marksPaneKey } from './marks-pane-keys'
import { currentNoteSize, NOTE_SIZE_COMMAND } from './note-size'
import { SidebarResizer } from './sidebar-column'

// Geometry of the equal-height rows in desktop-workspace.css: an item is twice the text size high (§20.3).
const ITEM_GAP = 2
const itemHeight = (): number => currentNoteSize() * 2

/** Scrolls the list just enough to show the item at `index`, inside the list's scroll padding. */
function revealItem(element: HTMLElement, index: number, height: number): void {
  const top = index * (height + ITEM_GAP)
  const padding = parseFloat(getComputedStyle(element).scrollPaddingTop) || 0
  if (top - padding < element.scrollTop) element.scrollTop = Math.max(0, top - padding)
  else if (top + height + padding > element.scrollTop + element.clientHeight)
    element.scrollTop = top + height + padding - element.clientHeight
}

/** What the application asks of the pane: keyboard focus moves in and out of it (`docs/PRODUCT.md` §27.4). */
export interface MarksPaneControl {
  /** Focuses the list with the cursor on the highlighted item, else on the last cursor, else on the first item. */
  focus(): void
  hasFocus(): boolean
}

/**
 * The marks pane: the marked nodes in a read-only list in the sidebar (`docs/PRODUCT.md` §27.4). The node open in
 * the main view is highlighted. Pressing the pane never takes focus from the editor; choosing an item opens it.
 * Keyboard focus enters only through `control`, and a cursor then marks the item that `Enter` opens.
 * It is memoized: with stable callbacks and the kept item list, typing outside a marked title does not render it
 * (`docs/PRODUCT.md` §22.1).
 */
export const MarksPane = memo(function MarksPane({
  items,
  currentId,
  vimEnabled,
  control,
  onOpen,
  onSearch,
  onCommands,
  onRemovedWithFocus,
  onResize,
}: {
  items: readonly MarkedNodeItem[]
  /** The node open in the main view as the current parent, which the pane highlights. */
  currentId: NodeId | null | undefined
  vimEnabled: boolean
  control: RefObject<MarksPaneControl | null>
  onOpen: (nodeId: NodeId) => void
  onSearch: () => void
  onCommands: () => void
  /** Called after the list left the page while it had focus, so focus can return to the tree. */
  onRemovedWithFocus: () => void
  /** Receives the sidebar width once, when a drag of its right edge ends. */
  onResize: (width: number) => void
}): React.JSX.Element {
  const list = useRef<HTMLDivElement | null>(null)
  const idPrefix = useId()
  const [height, setHeight] = useState(itemHeight)
  useEffect(() => {
    const update = (): void => setHeight(itemHeight())
    window.addEventListener(NOTE_SIZE_COMMAND, update)
    return () => window.removeEventListener(NOTE_SIZE_COMMAND, update)
  }, [])
  const itemOffset = (index: number): number => index * (height + ITEM_GAP)
  const count = items.length
  const windowed = shouldWindow(count)
  const [viewport, setViewport] = useState({ top: 0, height: 640 })
  const updateViewport = (element: HTMLElement): void => {
    const top = element.scrollTop
    const height = element.clientHeight
    setViewport((current) => (current.top === top && current.height === height ? current : { top, height }))
  }
  const currentIndex = currentId == null ? -1 : items.findIndex((item) => item.id === currentId)

  // The cursor follows its item. When the item leaves the list, the cursor takes the next item in its place, or the
  // previous one at the end.
  const [cursor, setCursor] = useState<{ readonly id: NodeId | undefined; readonly index: number }>({
    id: undefined,
    index: 0,
  })
  const found = cursor.id === undefined ? -1 : items.findIndex((item) => item.id === cursor.id)
  const cursorIndex = count === 0 ? -1 : found >= 0 ? found : Math.min(cursor.index, count - 1)
  // Until a move, a click or focus places it, the cursor names no item, so focus finds the first item of the list then.
  if (
    cursor.id !== undefined &&
    cursorIndex >= 0 &&
    (cursorIndex !== cursor.index || items[cursorIndex]!.id !== cursor.id)
  )
    setCursor({ id: items[cursorIndex]!.id, index: cursorIndex })
  const keyState = useRef(MARKS_PANE_IDLE)
  // The keyboard moves the cursor into view; the pointer and the highlight do not move it.
  const [revealRevision, setRevealRevision] = useState(0)
  const moveCursor = (index: number, reveal: boolean): void => {
    setCursor({ id: items[index]!.id, index })
    if (reveal) setRevealRevision((revision) => revision + 1)
  }

  const { start, end } = windowed
    ? computeListWindow({
        count,
        offsets: itemOffset,
        viewportStart: viewport.top,
        viewportEnd: viewport.top + viewport.height,
        overscan: WINDOW_OVERSCAN,
        focusedIndex: undefined,
      })
    : { start: 0, end: count }

  // Keep the highlighted item in view when it or the text size changes, and the window in step with the pane's height.
  useLayoutEffect(() => {
    const element = list.current
    if (!element) return
    const reveal = (): void => {
      if (currentIndex >= 0) revealItem(element, currentIndex, height)
      if (windowed) updateViewport(element)
    }
    reveal()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(reveal)
    observer?.observe(element)
    return () => observer?.disconnect()
  }, [currentIndex, windowed, height])

  // Only a keyboard move asks for this reveal; a later change of the cursor's index does not scroll.
  const revealed = useRef(0)
  useLayoutEffect(() => {
    const element = list.current
    if (revealRevision === revealed.current || !element || cursorIndex < 0) return
    revealed.current = revealRevision
    revealItem(element, cursorIndex, height)
    if (windowed) updateViewport(element)
  }, [revealRevision, cursorIndex, windowed, height])

  useImperativeHandle(control, () => ({
    focus: () => {
      const element = list.current
      if (!element) return
      const index = currentIndex >= 0 ? currentIndex : cursorIndex
      keyState.current = MARKS_PANE_IDLE
      if (index >= 0) moveCursor(index, true)
      element.focus({ preventScroll: true })
    },
    hasFocus: () => list.current !== null && list.current.contains(document.activeElement),
  }))

  const removedWithFocus = useRef(onRemovedWithFocus)
  useLayoutEffect(() => {
    removedWithFocus.current = onRemovedWithFocus
  })
  // React detaches the ref before it removes the list, so focus is still inside the list here.
  const bindList = useCallback((element: HTMLDivElement | null) => {
    list.current = element
    if (element === null) return
    return () => {
      list.current = null
      if (!element.contains(document.activeElement)) return
      // Return focus once the list is gone, outside React's commit.
      queueMicrotask(() => removedWithFocus.current())
    }
  }, [])

  return (
    <div
      className="marks-pane"
      onMouseDown={(event) => {
        // As blank presses do, a middle press and a classic scrollbar keep their native behavior.
        if (event.button !== 0 && event.button !== 2) return
        if (onClassicScrollbar(event.target as Element, event.clientX, event.clientY)) return
        event.preventDefault()
      }}
    >
      {count === 0 ? (
        <p className="marks-pane-empty">No marked nodes</p>
      ) : (
        <div
          ref={bindList}
          className="marks-pane-list"
          role="listbox"
          aria-label="Marked nodes"
          aria-activedescendant={cursorIndex >= start && cursorIndex < end ? `${idPrefix}-${cursorIndex}` : undefined}
          // Focus enters only by the pane focus commands, never by Tab, and lends the editor its focus as Search does.
          tabIndex={-1}
          data-editor-focus-borrow=""
          onScroll={(event) => {
            if (windowed) updateViewport(event.currentTarget)
          }}
          onBlur={() => {
            keyState.current = MARKS_PANE_IDLE
          }}
          onKeyDown={(event) => {
            if (event.defaultPrevented) return
            const result = marksPaneKey(event.nativeEvent, keyState.current, {
              vim: vimEnabled,
              cursor: Math.max(0, cursorIndex),
              length: count,
            })
            if (result === undefined) return
            keyState.current = result.state
            const { action } = result
            if (action.kind === 'pass') return
            event.preventDefault()
            event.stopPropagation()
            if (action.kind === 'move') moveCursor(action.index, true)
            else if (action.kind === 'open' && cursorIndex >= 0) onOpen(items[cursorIndex]!.id)
            else if (action.kind === 'search') onSearch()
            else if (action.kind === 'commands') onCommands()
          }}
        >
          {start > 0 && <div aria-hidden="true" style={{ flex: `0 0 ${itemOffset(start) - ITEM_GAP}px` }} />}
          {items.slice(start, end).map((item, offset) => {
            const index = start + offset
            const current = index === currentIndex
            return (
              <div
                key={item.id}
                id={`${idPrefix}-${index}`}
                role="option"
                aria-selected={current}
                aria-posinset={index + 1}
                aria-setsize={count}
                data-marked-node-id={item.id}
                className={`marks-pane-item${current ? ' marks-pane-item-current' : ''}${
                  index === cursorIndex ? ' marks-pane-item-cursor' : ''
                }`}
                title={item.title}
                onClick={(event) => {
                  if (event.button !== 0) return
                  moveCursor(index, false)
                  onOpen(item.id)
                }}
              >
                <span className="node-mark" aria-hidden="true" />
                <span className={`marks-pane-title${item.struck ? ' node-text-struck' : ''}`}>{item.title}</span>
              </div>
            )
          })}
          {end < count && <div aria-hidden="true" style={{ flex: `0 0 ${itemOffset(count - end) - ITEM_GAP}px` }} />}
        </div>
      )}
      <SidebarResizer onResize={onResize} />
    </div>
  )
})
