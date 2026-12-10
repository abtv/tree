import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Document, NodeId } from '../domain/document'
import { workspaceTabTitle, type WorkspaceTabs, type WorkspaceTabTitle } from '../application/workspace-tabs'
import { PinIcon } from './AlwaysOnTopToggle'
import { OutlineRootIcon } from './LocationBar'
import { tabColumnWidth, workspaceTabDragStep } from './workspace-tab-drag'
import { autoScrollStep } from './list-window'

export interface ActiveWorkspacePlace {
  readonly currentParentId: NodeId | null
}

/** A pointer movement shorter than this is a press, not a drag. */
const DRAG_THRESHOLD = 4

/**
 * The custom property on `.tree-app` that holds the tab column width. The stylesheet reserves the column's room
 * with it and narrows the column in a small window (`docs/PRODUCT.md` §27.4).
 */
export const TAB_COLUMN_WIDTH_PROPERTY = '--tab-column-requested-width'

/**
 * Workspace tabs in a column at the left edge of the window, shown while two or more tabs are open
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
  const [scrollStep, setScrollStep] = useState(0)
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
      if (element.scrollHeight <= element.clientHeight || drag.current?.dragging) return
      const activeTab = element.querySelector<HTMLElement>('[aria-selected="true"]')
      activeTab?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    revealActive()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(revealActive)
    observer?.observe(element)
    return () => observer?.disconnect()
  }, [tabs.active, tabs.tabs.length])

  const pressTab = (event: React.PointerEvent<HTMLDivElement>, id: number, index: number, pinned: boolean): void => {
    if (!canChange()) return
    if (event.button === 1) {
      // A pinned tab closes only after it is unpinned (`docs/PRODUCT.md` §27.5).
      if (!pinned) onClose(index)
      return
    }
    if (event.button !== 0) return
    onSelect(index)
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
    const step = workspaceTabDragStep(offset, current.height, index, live.length)
    if (step.index !== index) onMove(index, step.index)
    current.originY += step.originShift
    setDragOffset({ id: current.id, y: step.offset })
  }

  const moveDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    current.clientY = event.clientY
    positionDrag()
    const element = event.currentTarget
    if (current.dragging && element.scrollHeight > element.clientHeight) {
      setScrollStep(autoScrollStep(event.clientY - element.getBoundingClientRect().top, element.clientHeight))
    }
  }

  const endDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (drag.current?.pointerId !== event.pointerId) return
    drag.current = undefined
    setScrollStep(0)
    setDragOffset(undefined)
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
        onScroll={() => {
          if (drag.current?.dragging) positionDrag()
        }}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
      >
        {tabs.tabs.map((tab, index) => {
          const selected = index === tabs.active
          const title = workspaceTabTitle(
            document,
            selected ? active : { currentParentId: tab.place?.location.currentParentId ?? null },
          )
          const dragged = dragOffset?.id === tab.id
          const pinned = tab.pinned === true
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={selected}
              aria-label={pinned ? `${titleLabel(title)}, pinned` : titleLabel(title)}
              className={`workspace-tab${selected ? ' workspace-tab-active' : ''}${dragged ? ' workspace-tab-dragging' : ''}`}
              style={dragged ? { transform: `translateY(${dragOffset.y}px)` } : undefined}
              title={titleLabel(title)}
              onPointerDown={(event) => pressTab(event, tab.id, index, pinned)}
            >
              {pinned ? (
                <span className="workspace-tab-pin" title="Pinned tab" aria-hidden="true">
                  <PinIcon />
                </span>
              ) : (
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
              )}
              <span className="workspace-tab-title">
                {title.kind === 'root' ? (
                  <span className="workspace-tab-root">
                    <OutlineRootIcon />
                  </span>
                ) : null}
                <span className="workspace-tab-text">{titleLabel(title)}</span>
              </span>
            </div>
          )
        })}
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
  // The column can close during a drag, when a tab closes or Vim help opens; the drag then changes nothing.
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
