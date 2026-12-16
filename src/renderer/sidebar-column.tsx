import { useEffect, useRef } from 'react'
import { SIDEBAR_WIDTH_PROPERTY, sidebarWidth } from './sidebar-width'

interface SidebarResize {
  readonly pointerId: number
  readonly originX: number
  /** The width shown when the drag began, which a small window may have narrowed below the saved width. */
  readonly startWidth: number
  /** The custom property's value before the drag, restored when the drag changes nothing. */
  readonly previous: string
  readonly column: HTMLElement
  readonly root: HTMLElement
}

/** Puts back the custom property a drag found, so the sidebar shows its saved width again. */
function restoreSidebarWidth({ root, previous }: SidebarResize): void {
  if (previous === '') root.style.removeProperty(SIDEBAR_WIDTH_PROPERTY)
  else root.style.setProperty(SIDEBAR_WIDTH_PROPERTY, previous)
}

/**
 * The right edge of the sidebar. Dragging it changes the sidebar width (`docs/PRODUCT.md` §27.4): the width
 * follows the pointer through the custom property on `.tree-app`, without a render per pointer move, and
 * reaches `onResize` once, when the drag ends. The width saved is the one shown, so a drag that a small window
 * kept from changing the sidebar leaves the saved width as it was.
 */
export function SidebarResizer({ onResize }: { onResize: (width: number) => void }): React.JSX.Element {
  const resize = useRef<SidebarResize | undefined>(undefined)
  const end = (event: React.PointerEvent<HTMLDivElement>): void => {
    const current = resize.current
    if (current?.pointerId !== event.pointerId) return
    resize.current = undefined
    const shown = sidebarWidth(current.column.getBoundingClientRect().width)
    if (shown === current.startWidth) {
      restoreSidebarWidth(current)
      return
    }
    current.root.style.setProperty(SIDEBAR_WIDTH_PROPERTY, `${shown}px`)
    onResize(shown)
  }
  // The sidebar can close during a drag; the drag then changes nothing.
  useEffect(
    () => () => {
      if (resize.current) restoreSidebarWidth(resize.current)
      resize.current = undefined
    },
    [],
  )

  return (
    <div
      className="workspace-tab-column-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      onPointerDown={(event) => {
        const column = event.currentTarget.parentElement
        const root = event.currentTarget.closest<HTMLElement>('.tree-app')
        if (event.button !== 0 || column === null || root === null) return
        event.currentTarget.setPointerCapture(event.pointerId)
        resize.current = {
          pointerId: event.pointerId,
          originX: event.clientX,
          startWidth: sidebarWidth(column.getBoundingClientRect().width),
          previous: root.style.getPropertyValue(SIDEBAR_WIDTH_PROPERTY),
          column,
          root,
        }
      }}
      onPointerMove={(event) => {
        const current = resize.current
        if (current?.pointerId !== event.pointerId) return
        const width = sidebarWidth(current.startWidth + event.clientX - current.originX)
        current.root.style.setProperty(SIDEBAR_WIDTH_PROPERTY, `${width}px`)
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
    />
  )
}
