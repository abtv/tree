/**
 * One pointer step of dragging a workspace tab (`docs/PRODUCT.md` §27.4). The dragged tab swaps with a
 * neighbor once the pointer has moved past half a tab width; a fast pointer can pass several tabs in one
 * step. Tabs share the strip in equal widths.
 */
export interface WorkspaceTabDragStep {
  /** The dragged tab's position after the step. */
  readonly index: number
  /** How far the pointer origin moves, in pixels, so the offset stays relative to the tab's new slot. */
  readonly originShift: number
  /** The dragged tab's displacement from its slot, kept within the strip. */
  readonly offset: number
}

export function workspaceTabDragStep(
  offset: number,
  width: number,
  index: number,
  count: number,
): WorkspaceTabDragStep {
  let position = index
  let shift = 0
  let rest = offset
  if (width > 0) {
    while (rest > width / 2 && position < count - 1) {
      position += 1
      shift += width
      rest -= width
    }
    while (rest < -width / 2 && position > 0) {
      position -= 1
      shift -= width
      rest += width
    }
  }

  if (position === 0) rest = Math.max(rest, 0)
  if (position === count - 1) rest = Math.min(rest, 0)
  return { index: position, originShift: shift, offset: rest }
}
