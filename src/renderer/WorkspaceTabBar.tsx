import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Document, NodeId } from '../domain/document'
import {
  canCloseWorkspaceTab,
  workspaceTabForParent,
  workspaceTabGroup,
  workspaceTabTitle,
  type WorkspaceTabs,
  type WorkspaceTabTitle,
} from '../application/workspace-tabs'
import { ArchiveIcon } from './ArchiveIcon'
import { tabColumnWidth, workspaceTabDragStep } from './workspace-tab-drag'
import { autoScrollStep, computeListWindow, shouldWindow, WINDOW_OVERSCAN } from './list-window'

export interface ActiveWorkspacePlace {
  readonly currentParentId: NodeId | null
}

/** A pointer movement shorter than this is a press, not a drag. */
const DRAG_THRESHOLD = 4
// Geometry of the equal-height rows in desktop-workspace.css.
const TAB_HEIGHT = 30
const TAB_GAP = 2
const tabOffset = (index: number): number => index * (TAB_HEIGHT + TAB_GAP)

// Top level keeps its tab number but takes no space in the scrolling list.
function rowForTab(index: number, root: number | undefined): number {
  return root !== undefined && index > root ? index - 1 : index
}

function tabForRow(row: number, root: number | undefined): number {
  return root !== undefined && row >= root ? row + 1 : row
}

/**
 * The custom property on `.tree-app` that holds the tab column width. The stylesheet reserves the column's room
 * with it and narrows the column in a small window (`docs/PRODUCT.md` §27.4).
 */
export const TAB_COLUMN_WIDTH_PROPERTY = '--tab-column-requested-width'

/**
 * Workspace tabs in a column at the left edge of the window, shown for multiple tabs or a single flagged tab
 * (`docs/PRODUCT.md` §27.4). Pressing the column never takes focus from the editor.
 */
export function WorkspaceTabBar({
  document,
  tabs,
  active,
  onSelect,
  onClose,
  onMove,
  onResize,
  getTabs,
  onActivation,
  canChange,
}: {
  document: Document
  tabs: WorkspaceTabs
  active: ActiveWorkspacePlace
  onSelect: (index: number) => void
  onClose: (index: number) => void
  onMove: (from: number, to: number) => void
  /** Receives the column width once, when a drag of its right edge ends. */
  onResize: (width: number) => void
  /** The live tab order: several pointer moves can arrive before the next render. */
  getTabs: () => WorkspaceTabs
  onActivation: (listener: () => void) => () => void
  /** Whether tabs can change now; a press while they cannot selects, closes and drags nothing. */
  canChange: () => boolean
}): React.JSX.Element {
  // The list, not the tab, captures the pointer: reordering moves the tab's DOM node, which would
  // release a capture held by the tab itself.
  const drag = useRef<
    { id: number; pointerId: number; originY: number; clientY: number; height: number; dragging: boolean } | undefined
  >(undefined)
  const [dragOffset, setDragOffset] = useState<{ id: number; y: number }>()
  const list = useRef<HTMLDivElement>(null)
  const inactiveRoot = useMemo(() => workspaceTabForParent(tabs, null), [tabs])
  const root = !tabs.tabs[tabs.active]!.trash && active.currentParentId === null ? tabs.active : inactiveRoot
  const pinnedId = root === undefined ? undefined : tabs.tabs[root]!.id
  const count = rowForTab(tabs.tabs.length, root)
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
        offsets: tabOffset,
        viewportStart: viewport.top,
        viewportEnd: viewport.top + viewport.height,
        overscan: WINDOW_OVERSCAN,
        focusedIndex: undefined,
      })
    : { start: 0, end: count }
  const indices = Array.from({ length: end - start }, (_, offset) => tabForRow(start + offset, root))
  if (root !== undefined) indices.splice(Math.max(0, root - start), 0, root)
  const [scrollStep, setScrollStep] = useState(0)
  const cancelDrag = useCallback(() => {
    const current = drag.current
    if (!current) return
    drag.current = undefined
    if (list.current?.hasPointerCapture?.(current.pointerId)) list.current.releasePointerCapture(current.pointerId)
    setScrollStep(0)
    setDragOffset(undefined)
  }, [])
  useLayoutEffect(() => onActivation(cancelDrag), [onActivation, cancelDrag])
  useLayoutEffect(() => {
    // A key press or selecting an older root tab can pin the tab under the pointer.
    if (pinnedId !== undefined && drag.current?.id === pinnedId) cancelDrag()
  }, [pinnedId, cancelDrag])
  useEffect(() => {
    const element = list.current
    if (!element || scrollStep === 0) return
    const timer = window.setInterval(() => {
      if (drag.current?.dragging) element.scrollTop += scrollStep
    }, 16)
    return () => window.clearInterval(timer)
  }, [scrollStep])
  useLayoutEffect(() => {
    const element = list.current
    if (!element) return
    const revealActive = (): void => {
      if (windowed) {
        if (tabs.active !== root && !drag.current?.dragging) {
          const top = tabOffset(rowForTab(tabs.active, root))
          const padding = parseFloat(getComputedStyle(element).scrollPaddingTop) || 0
          if (top - padding < element.scrollTop) element.scrollTop = Math.max(0, top - padding)
          else if (top + TAB_HEIGHT + padding > element.scrollTop + element.clientHeight)
            element.scrollTop = top + TAB_HEIGHT + padding - element.clientHeight
        }
        updateViewport(element)
        return
      }
      if (tabs.active === root || element.scrollHeight <= element.clientHeight || drag.current?.dragging) return
      const activeTab = element.querySelector<HTMLElement>('[aria-selected="true"]')
      activeTab?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    revealActive()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(revealActive)
    observer?.observe(element)
    return () => observer?.disconnect()
  }, [tabs.active, tabs.tabs.length, windowed, root])

  const pressTab = (event: React.PointerEvent<HTMLDivElement>, id: number, index: number, closable: boolean): void => {
    if (!canChange()) return
    if (event.button === 1) {
      event.preventDefault()
      if (closable) onClose(index)
      return
    }
    if (event.button !== 0) return
    onSelect(index)
    if (id === pinnedId) return
    const selected = getTabs()
    if (selected.tabs[selected.active]?.id !== id) return
    list.current?.setPointerCapture(event.pointerId)
    // A slot is a tab and the gap after it, so the dragged tab stays under the pointer as it passes neighbors.
    const gap = list.current === null ? 0 : Number.parseFloat(getComputedStyle(list.current).rowGap) || 0
    drag.current = {
      id,
      pointerId: event.pointerId,
      originY: event.clientY + (list.current?.scrollTop ?? 0),
      clientY: event.clientY,
      height: event.currentTarget.getBoundingClientRect().height + gap,
      dragging: false,
    }
  }

  const positionDrag = (): void => {
    const current = drag.current
    if (!current) return
    const offset = current.clientY + (list.current?.scrollTop ?? 0) - current.originY
    if (!current.dragging && Math.abs(offset) < DRAG_THRESHOLD) return
    current.dragging = true
    const live = getTabs().tabs
    const index = live.findIndex(({ id }) => id === current.id)
    if (index < 0) return
    const group = workspaceTabGroup(live[index]!)
    const first = live.findIndex((tab) => workspaceTabGroup(tab) === group)
    const nextGroup = live.findIndex((tab) => workspaceTabGroup(tab) > group)
    const end = nextGroup < 0 ? live.length : nextGroup
    const pinned = pinnedId === undefined ? undefined : live.findIndex((tab) => tab.id === pinnedId)
    const firstRow = rowForTab(first, pinned)
    const rows = rowForTab(end, pinned) - firstRow
    const step = workspaceTabDragStep(offset, current.height, rowForTab(index, pinned) - firstRow, rows)
    const destination = tabForRow(firstRow + step.index, pinned)
    if (destination !== index) onMove(index, destination)
    const element = list.current
    if (element && element.scrollHeight > element.clientHeight) {
      const speed = autoScrollStep(current.clientY - element.getBoundingClientRect().top, element.clientHeight)
      const atBoundary = (speed < 0 && step.index === 0) || (speed > 0 && step.index === rows - 1)
      setScrollStep(atBoundary ? 0 : speed)
    }
    current.originY += step.originShift
    setDragOffset({ id: current.id, y: step.offset })
  }

  const moveDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    current.clientY = event.clientY
    positionDrag()
  }

  const endDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (drag.current?.pointerId !== event.pointerId) return
    cancelDrag()
  }

  return (
    <div className="workspace-tab-column" onMouseDown={(event) => event.preventDefault()}>
      <div
        ref={list}
        className="workspace-tabs"
        role="tablist"
        aria-label="Workspace tabs"
        aria-orientation="vertical"
        onPointerMove={moveDrag}
        onScroll={(event) => {
          if (windowed) updateViewport(event.currentTarget)
          if (drag.current?.dragging) positionDrag()
        }}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
      >
        {start > 0 && <div aria-hidden="true" style={{ flex: `0 0 ${tabOffset(start) - TAB_GAP}px` }} />}
        {indices.map((index) => {
          const tab = tabs.tabs[index]!
          const selected = index === tabs.active
          const title: WorkspaceTabTitle = tab.trash
            ? { kind: 'text', text: 'Archive' }
            : workspaceTabTitle(
                document,
                selected ? active : { currentParentId: tab.place?.location.currentParentId ?? null },
              )
          const dragged = dragOffset?.id === tab.id
          const closable = canCloseWorkspaceTab(tabs, index)
          return (
            <div
              key={tab.id}
              role="tab"
              aria-posinset={index + 1}
              aria-setsize={tabs.tabs.length}
              aria-selected={selected}
              aria-label={[titleLabel(title), tab.flag].filter(Boolean).join(', ')}
              className={`workspace-tab${index === root ? ' workspace-tab-root' : ''}${selected ? ' workspace-tab-active' : ''}${dragged ? ' workspace-tab-dragging' : ''}`}
              style={dragged ? { transform: `translateY(${dragOffset.y}px)` } : undefined}
              title={titleLabel(title)}
              onPointerDown={(event) => pressTab(event, tab.id, index, closable)}
            >
              {closable ? (
                <button
                  className="workspace-tab-close"
                  aria-label="Close tab"
                  type="button"
                  tabIndex={-1}
                  onPointerDown={(event) => event.stopPropagation()}
                  onMouseDown={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    if (canChange()) onClose(index)
                  }}
                >
                  <svg aria-hidden="true" viewBox="0 0 10 10">
                    <path d="M2.5 2.5l5 5m0-5-5 5" />
                  </svg>
                </button>
              ) : null}
              {tab.flag === 'starred' && (
                <span className="node-star" aria-hidden="true">
                  ★
                </span>
              )}
              {tab.flag === 'marked' && <span className="node-mark" aria-hidden="true" />}
              <span className="workspace-tab-title">
                {tab.trash ? (
                  <span className="workspace-tab-icon">
                    <ArchiveIcon />
                  </span>
                ) : null}
                <span className="workspace-tab-text">{titleLabel(title)}</span>
              </span>
            </div>
          )
        })}
        {end < count && <div aria-hidden="true" style={{ flex: `0 0 ${tabOffset(count - end) - TAB_GAP}px` }} />}
      </div>
      <TabColumnResizer onResize={onResize} />
    </div>
  )
}

interface ColumnResize {
  readonly pointerId: number
  readonly originX: number
  /** The width shown when the drag began, which a small window may have narrowed below the saved width. */
  readonly startWidth: number
  /** The custom property's value before the drag, restored when the drag changes nothing. */
  readonly previous: string
  readonly column: HTMLElement
  readonly root: HTMLElement
}

/** Puts back the custom property a drag found, so the column shows its saved width again. */
function restoreColumnWidth({ root, previous }: ColumnResize): void {
  if (previous === '') root.style.removeProperty(TAB_COLUMN_WIDTH_PROPERTY)
  else root.style.setProperty(TAB_COLUMN_WIDTH_PROPERTY, previous)
}

/**
 * The right edge of the tab column. Dragging it changes the column width (`docs/PRODUCT.md` §27.4): the width
 * follows the pointer through the custom property on `.tree-app`, without a render per pointer move, and
 * reaches `onResize` once, when the drag ends. The width saved is the one shown, so a drag that a small window
 * kept from changing the column leaves the saved width as it was.
 */
function TabColumnResizer({ onResize }: { onResize: (width: number) => void }): React.JSX.Element {
  const resize = useRef<ColumnResize | undefined>(undefined)
  const end = (event: React.PointerEvent<HTMLDivElement>): void => {
    const current = resize.current
    if (current?.pointerId !== event.pointerId) return
    resize.current = undefined
    const shown = tabColumnWidth(current.column.getBoundingClientRect().width)
    if (shown === current.startWidth) {
      restoreColumnWidth(current)
      return
    }
    current.root.style.setProperty(TAB_COLUMN_WIDTH_PROPERTY, `${shown}px`)
    onResize(shown)
  }
  // The column can close during a drag, when a tab closes or the column is hidden; the drag then changes nothing.
  useEffect(
    () => () => {
      if (resize.current) restoreColumnWidth(resize.current)
      resize.current = undefined
    },
    [],
  )

  return (
    <div
      className="workspace-tab-column-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize tab column"
      onPointerDown={(event) => {
        const column = event.currentTarget.parentElement
        const root = event.currentTarget.closest<HTMLElement>('.tree-app')
        if (event.button !== 0 || column === null || root === null) return
        event.currentTarget.setPointerCapture(event.pointerId)
        resize.current = {
          pointerId: event.pointerId,
          originX: event.clientX,
          startWidth: tabColumnWidth(column.getBoundingClientRect().width),
          previous: root.style.getPropertyValue(TAB_COLUMN_WIDTH_PROPERTY),
          column,
          root,
        }
      }}
      onPointerMove={(event) => {
        const current = resize.current
        if (current?.pointerId !== event.pointerId) return
        const width = tabColumnWidth(current.startWidth + event.clientX - current.originX)
        current.root.style.setProperty(TAB_COLUMN_WIDTH_PROPERTY, `${width}px`)
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
    />
  )
}

function titleLabel(title: WorkspaceTabTitle): string {
  return title.kind === 'root' ? 'Top level' : title.text
}
