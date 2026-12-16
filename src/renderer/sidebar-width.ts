/** The narrowest and widest sidebar a drag can set (`docs/PRODUCT.md` §27.4). */
export const SIDEBAR_MIN_WIDTH = 120
export const SIDEBAR_MAX_WIDTH = 480

/**
 * The custom property on `.tree-app` that holds the sidebar width. The stylesheet reserves the sidebar's room
 * with it and narrows the sidebar in a small window (`docs/PRODUCT.md` §27.4).
 */
export const SIDEBAR_WIDTH_PROPERTY = '--tab-column-requested-width'

/**
 * The sidebar width, in whole CSS pixels, for a requested width: a dragged width or one read from the notes.
 * The window may show the sidebar narrower still, so the content keeps its room (§27.4).
 */
export function sidebarWidth(requested: number): number {
  return Math.round(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, requested)))
}

/** The saved sidebar width as the custom property the stylesheet reads, or no style for the default width. */
export function sidebarWidthStyle(width: number | undefined): React.CSSProperties | undefined {
  if (width === undefined) return undefined
  return { [SIDEBAR_WIDTH_PROPERTY]: `${sidebarWidth(width)}px` } as React.CSSProperties
}
