import type { EditorStore } from '../application/editor-store'
import { requireNode } from '../domain/document'
import { contextMargin, viewportBounds, viewportScrollEdges } from './scroll-viewport'
import { firstNonWhitespace } from './vim-editing'
import type { VimViewportMotion } from './vim-keyboard-types'

type ViewportRow = { nodeId: string | undefined; top: number; bottom: number }
type Viewport = ReturnType<typeof viewportBounds>

export function readViewportRows(): { rows: ViewportRow[]; viewport: Viewport } {
  const viewport = viewportBounds()
  const rows = Array.from(document.querySelectorAll<HTMLElement>('.node-row')).map((row) => {
    const bounds = row.getBoundingClientRect()
    return { nodeId: row.dataset.nodeId, top: bounds.top, bottom: bounds.bottom }
  })
  return { rows, viewport }
}

export function viewportMotionTarget(
  rows: readonly ViewportRow[],
  viewport: Viewport,
  nodeId: string,
  motion: VimViewportMotion,
  count = 1,
): string | undefined {
  const intersectingRows = rows.filter((row) => row.top < viewport.bottom && row.bottom > viewport.top)
  // H, M, and L pick among fully visible rows, as Vim does, so the destination never needs the
  // scroll that revealing a clipped row would cause. A viewport with none falls back to the clipped ones.
  const fullyVisibleRows =
    motion === 'top' || motion === 'middle' || motion === 'bottom'
      ? intersectingRows.filter((row) => row.top >= viewport.top && row.bottom <= viewport.bottom)
      : []
  const visibleRows = fullyVisibleRows.length > 0 ? fullyVisibleRows : intersectingRows
  if (visibleRows.length === 0) return
  const currentIndex = visibleRows.findIndex((row) => row.nodeId === nodeId)
  const baseIndex = currentIndex < 0 ? (motion === 'half-up' ? visibleRows.length - 1 : 0) : currentIndex
  const targetIndex =
    motion === 'top'
      ? Math.min(visibleRows.length - 1, count - 1)
      : motion === 'middle'
        ? Math.floor((visibleRows.length - 1) / 2)
        : motion === 'bottom'
          ? Math.max(0, visibleRows.length - count)
          : Math.max(
              0,
              Math.min(
                visibleRows.length - 1,
                baseIndex + (motion === 'half-down' ? 1 : -1) * Math.max(1, Math.floor(visibleRows.length / 2)),
              ),
            )
  return visibleRows[targetIndex]?.nodeId
}

/**
 * The part of the content area that H, M, and L choose from: the viewport without the context that
 * keyboard motion keeps beyond the selected row (docs/PRODUCT.md §20.8), so the destination never
 * needs a scroll for the next motion. An edge where the content is scrolled to its very start or
 * end keeps no context, since nothing can scroll further there.
 */
export function contextViewport(viewport: Viewport, edges: { atStart: boolean; atEnd: boolean }): Viewport {
  const margin = contextMargin(0, viewport.bottom - viewport.top)
  return {
    top: viewport.top + (edges.atStart ? 0 : margin),
    bottom: viewport.bottom - (edges.atEnd ? 0 : margin),
  }
}

export function viewportSelection(
  rows: readonly ViewportRow[],
  viewport: Viewport,
  nodeId: string,
  motion: VimViewportMotion,
  count: number,
  scroller?: HTMLElement,
) {
  const preserveViewport = motion === 'top' || motion === 'middle' || motion === 'bottom'
  const inner = preserveViewport ? contextViewport(viewport, viewportScrollEdges(scroller)) : viewport
  // With no row wholly inside the context-free area, choose among the rows of the whole area.
  const choiceViewport = rows.some((row) => row.top >= inner.top && row.bottom <= inner.bottom) ? inner : viewport
  return { targetId: viewportMotionTarget(rows, choiceViewport, nodeId, motion, count), preserveViewport }
}

export function moveViewportSelection(
  deps: { store: EditorStore; syncImageCaretToFocus: () => void; beforeSelect?: (preserveViewport: boolean) => void },
  nodeId: string,
  motion: VimViewportMotion,
  cursor: number,
  count = 1,
): void {
  const { store, syncImageCaretToFocus } = deps
  const { rows, viewport } = readViewportRows()
  const { targetId, preserveViewport } = viewportSelection(rows, viewport, nodeId, motion, count)
  if (targetId !== undefined) {
    // Vim's default startofline rule applies to both line and half-page motions.
    const state = store.getSnapshot()
    let column = cursor
    if (state.status === 'ready') {
      column = firstNonWhitespace(requireNode(state.document, targetId).node.text)
    }
    deps.beforeSelect?.(preserveViewport)
    store.selectNode(targetId, column)
    syncImageCaretToFocus()
  }
}
