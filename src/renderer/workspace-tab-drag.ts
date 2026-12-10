/**
 * One pointer step of dragging a workspace tab (`docs/PRODUCT.md` §27.4). The dragged tab swaps with a
 * neighbor once the pointer has moved past half a tab height; a fast pointer can pass several tabs in one
 * step. Tabs in the column have equal heights.
 */
export interface WorkspaceTabDragStep {
  /** The dragged tab's position after the step. */
  readonly index: number
  /** How far the pointer origin moves, in pixels, so the offset stays relative to the tab's new slot. */
  readonly originShift: number
  /** The dragged tab's displacement from its slot, kept within the column. */
  readonly offset: number
}

export function workspaceTabDragStep(
  offset: number,
  height: number,
  index: number,
  count: number,
): WorkspaceTabDragStep {
  let position = index
  let shift = 0
  let rest = offset
  if (height > 0) {
    while (rest > height / 2 && position < count - 1) {
      position += 1
      shift += height
      rest -= height
    }
    while (rest < -height / 2 && position > 0) {
      position -= 1
      shift -= height
      rest += height
    }
  }

  if (position === 0) rest = Math.max(rest, 0)
  if (position === count - 1) rest = Math.min(rest, 0)
  return { index: position, originShift: shift, offset: rest }
}

/** The narrowest and widest tab column a drag can set (`docs/PRODUCT.md` §27.4). */
export const TAB_COLUMN_MIN_WIDTH = 120
export const TAB_COLUMN_MAX_WIDTH = 480

/**
 * The tab column width, in whole CSS pixels, for a requested width: a dragged width or one read from the
 * notes. The window may show the column narrower still, so the content keeps its room (§27.4).
 */
export function tabColumnWidth(requested: number): number {
  return Math.round(Math.min(TAB_COLUMN_MAX_WIDTH, Math.max(TAB_COLUMN_MIN_WIDTH, requested)))
}
