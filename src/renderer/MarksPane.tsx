import { memo, useLayoutEffect, useRef, useState } from 'react'
import type { NodeId } from '../domain/document'
import type { MarkedNodeItem } from '../application/marked-nodes'
import { onClassicScrollbar } from './blank-press-focus'
import { computeListWindow, shouldWindow, WINDOW_OVERSCAN } from './list-window'
import { SidebarResizer } from './sidebar-column'

// Geometry of the equal-height rows in desktop-workspace.css.
const ITEM_HEIGHT = 30
const ITEM_GAP = 2
const itemOffset = (index: number): number => index * (ITEM_HEIGHT + ITEM_GAP)

/**
 * The marks pane: the marked nodes in a read-only list in the sidebar (`docs/PRODUCT.md` §27.4). The node open in
 * the main view is highlighted. Pressing the pane never takes focus from the editor; choosing an item opens it.
 * It is memoized: with stable callbacks and the kept item list, typing outside a marked title does not render it
 * (`docs/PRODUCT.md` §22.1).
 */
export const MarksPane = memo(function MarksPane({
  items,
  currentId,
  onOpen,
  onResize,
}: {
  items: readonly MarkedNodeItem[]
  /** The node open in the main view as the current parent, which the pane highlights. */
  currentId: NodeId | null | undefined
  onOpen: (nodeId: NodeId) => void
  /** Receives the sidebar width once, when a drag of its right edge ends. */
  onResize: (width: number) => void
}): React.JSX.Element {
  const list = useRef<HTMLDivElement>(null)
  const count = items.length
  const windowed = shouldWindow(count)
  const [viewport, setViewport] = useState({ top: 0, height: 640 })
  const updateViewport = (element: HTMLElement): void => {
    const top = element.scrollTop
    const height = element.clientHeight
    setViewport((current) => (current.top === top && current.height === height ? current : { top, height }))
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
  const currentIndex = currentId == null ? -1 : items.findIndex((item) => item.id === currentId)

  // Keep the highlighted item in view when it changes, and the window in step with the pane's height.
  useLayoutEffect(() => {
    const element = list.current
    if (!element) return
    const reveal = (): void => {
      if (currentIndex >= 0) {
        const top = itemOffset(currentIndex)
        const padding = parseFloat(getComputedStyle(element).scrollPaddingTop) || 0
        if (top - padding < element.scrollTop) element.scrollTop = Math.max(0, top - padding)
        else if (top + ITEM_HEIGHT + padding > element.scrollTop + element.clientHeight)
          element.scrollTop = top + ITEM_HEIGHT + padding - element.clientHeight
      }
      if (windowed) updateViewport(element)
    }
    reveal()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(reveal)
    observer?.observe(element)
    return () => observer?.disconnect()
  }, [currentIndex, windowed])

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
          ref={list}
          className="marks-pane-list"
          role="listbox"
          aria-label="Marked nodes"
          onScroll={(event) => {
            if (windowed) updateViewport(event.currentTarget)
          }}
        >
          {start > 0 && <div aria-hidden="true" style={{ flex: `0 0 ${itemOffset(start) - ITEM_GAP}px` }} />}
          {items.slice(start, end).map((item, offset) => {
            const current = start + offset === currentIndex
            return (
              <div
                key={item.id}
                role="option"
                aria-selected={current}
                aria-posinset={start + offset + 1}
                aria-setsize={count}
                data-marked-node-id={item.id}
                className={`marks-pane-item${current ? ' marks-pane-item-current' : ''}`}
                title={item.title}
                onClick={(event) => {
                  if (event.button === 0) onOpen(item.id)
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
