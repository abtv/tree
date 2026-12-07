import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Document, NodeId } from '../domain/document'
import {
  workspaceTabShortcutDigit,
  workspaceTabTitle,
  type WorkspaceTabs,
  type WorkspaceTabTitle,
} from '../application/workspace-tabs'
import { PinIcon } from './AlwaysOnTopToggle'
import { OutlineRootIcon } from './LocationBar'
import { workspaceTabDragStep } from './workspace-tab-drag'
import { autoScrollStep } from './list-window'
import type { ShortcutProfile } from './shortcut-profile'

export interface ActiveWorkspacePlace {
  readonly currentParentId: NodeId | null
  readonly agenda: boolean
  readonly keywordLabel?: string | undefined
}

/** A pointer movement shorter than this is a press, not a drag. */
const DRAG_THRESHOLD = 4

/**
 * Workspace tabs in the title strip, shown while two or more tabs are open (`docs/PRODUCT.md` §27.4).
 * Pressing the strip never takes focus from the editor.
 */
export function WorkspaceTabBar({
  document,
  tabs,
  active,
  shortcuts,
  onSelect,
  onClose,
  onMove,
  getTabs,
  canChange,
}: {
  document: Document
  tabs: WorkspaceTabs
  active: ActiveWorkspacePlace
  shortcuts: Pick<ShortcutProfile, 'format'>
  onSelect: (index: number) => void
  onClose: (index: number) => void
  onMove: (from: number, to: number) => void
  /** The live tab order: several pointer moves can arrive before the next render. */
  getTabs: () => WorkspaceTabs
  /** Whether tabs can change now; a press while they cannot selects, closes and drags nothing. */
  canChange: () => boolean
}): React.JSX.Element {
  // The strip, not the tab, captures the pointer: reordering moves the tab's DOM node, which would
  // release a capture held by the tab itself.
  const drag = useRef<
    { id: number; pointerId: number; originX: number; clientX: number; width: number; dragging: boolean } | undefined
  >(undefined)
  const [dragOffset, setDragOffset] = useState<{ id: number; x: number }>()
  const strip = useRef<HTMLDivElement>(null)
  const [scrollStep, setScrollStep] = useState(0)
  useEffect(() => {
    const list = strip.current
    if (!list || scrollStep === 0) return
    const timer = window.setInterval(() => {
      if (drag.current?.dragging) list.scrollLeft += scrollStep
    }, 16)
    return () => window.clearInterval(timer)
  }, [scrollStep])
  useLayoutEffect(() => {
    const list = strip.current
    if (!list) return
    const revealActive = (): void => {
      if (list.scrollWidth <= list.clientWidth || drag.current?.dragging) return
      const activeTab = list.querySelector<HTMLElement>('[aria-selected="true"]')
      activeTab?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    revealActive()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(revealActive)
    observer?.observe(list)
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
    strip.current?.setPointerCapture(event.pointerId)
    const width = event.currentTarget.getBoundingClientRect().width
    drag.current = {
      id,
      pointerId: event.pointerId,
      originX: event.clientX + (strip.current?.scrollLeft ?? 0),
      clientX: event.clientX,
      width,
      dragging: false,
    }
  }

  const positionDrag = (): void => {
    const current = drag.current
    if (!current) return
    const offset = current.clientX + (strip.current?.scrollLeft ?? 0) - current.originX
    if (!current.dragging && Math.abs(offset) < DRAG_THRESHOLD) return
    current.dragging = true
    const live = getTabs().tabs
    const index = live.findIndex(({ id }) => id === current.id)
    if (index < 0) return
    const step = workspaceTabDragStep(offset, current.width, index, live.length)
    if (step.index !== index) onMove(index, step.index)
    current.originX += step.originShift
    setDragOffset({ id: current.id, x: step.offset })
  }

  const moveDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    current.clientX = event.clientX
    positionDrag()
    const list = event.currentTarget
    if (current.dragging && list.scrollWidth > list.clientWidth) {
      setScrollStep(autoScrollStep(event.clientX - list.getBoundingClientRect().left, list.clientWidth))
    }
  }

  const endDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (drag.current?.pointerId !== event.pointerId) return
    drag.current = undefined
    setScrollStep(0)
    setDragOffset(undefined)
  }

  return (
    <div
      ref={strip}
      className="workspace-tabs"
      role="tablist"
      aria-label="Workspace tabs"
      onPointerMove={moveDrag}
      onScroll={() => {
        if (drag.current?.dragging) positionDrag()
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onMouseDown={(event) => event.preventDefault()}
    >
      {tabs.tabs.map((tab, index) => {
        const selected = index === tabs.active
        const title = workspaceTabTitle(
          document,
          selected
            ? active
            : {
                currentParentId: tab.place?.location.currentParentId ?? null,
                agenda: tab.place?.agendaNotebook !== undefined,
                keywordLabel: tab.place?.keyword?.view.label,
              },
        )
        const digit = workspaceTabShortcutDigit(index, tabs.tabs.length)
        const dragged = dragOffset?.id === tab.id
        const pinned = tab.pinned === true
        return (
          <div
            key={tab.id}
            role="tab"
            aria-selected={selected}
            aria-label={pinned ? `${titleLabel(title)}, pinned` : titleLabel(title)}
            className={`workspace-tab${selected ? ' workspace-tab-active' : ''}${dragged ? ' workspace-tab-dragging' : ''}`}
            style={dragged ? { transform: `translateX(${dragOffset.x}px)` } : undefined}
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
            <span className="workspace-tab-caption">
              <span className="workspace-tab-title">
                {title.kind === 'root' ? (
                  <span className="workspace-tab-root">
                    <OutlineRootIcon />
                  </span>
                ) : (
                  titleLabel(title)
                )}
              </span>
              <span className="workspace-tab-shortcut" aria-hidden="true">
                {digit === undefined ? '' : shortcuts.format({ key: String(digit) })}
              </span>
            </span>
          </div>
        )
      })}
    </div>
  )
}

function titleLabel(title: WorkspaceTabTitle): string {
  return title.kind === 'root' ? 'Top level' : title.kind === 'agenda' ? 'Agenda' : title.text
}
