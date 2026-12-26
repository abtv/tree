import { ROW_HEIGHT_ESTIMATE } from './list-window'

/** Class of the element that scrolls the tree content below the location toolbar. */
export const SCROLL_VIEWPORT_CLASS = 'scroll-viewport'

/** A frame-time scroll correction needs the windowed rows at their new offset before paint. */
export const SYNC_LIST_WINDOW = 'tree-sync-list-window'

/** The scrolling content area, or undefined when the page has none (before the editor renders). */
export function viewportScroller(): HTMLElement | undefined {
  return document.querySelector<HTMLElement>(`.${SCROLL_VIEWPORT_CLASS}`) ?? undefined
}

let contextUnit: number | undefined

/** Refresh the CSS context after a viewport resize; navigation otherwise reuses the measured unit. */
export function refreshViewportContext(): void {
  contextUnit = undefined
}

function singleLineHeight(): number {
  if (contextUnit === undefined) {
    const style = getComputedStyle(document.documentElement)
    const value = Number.parseFloat(
      style.getPropertyValue('--note-row-height') || style.getPropertyValue('--node-row-min-height'),
    )
    contextUnit = Number.isFinite(value) && value > 0 ? value : ROW_HEIGHT_ESTIMATE
  }
  return contextUnit
}

/** The visible content area in window coordinates: below the toolbar, above the window bottom. */
export function viewportBounds(element = viewportScroller()): { top: number; bottom: number } {
  if (element === undefined) return { top: 0, bottom: globalThis.innerHeight }
  const { top, bottom } = element.getBoundingClientRect()
  // An element that is not laid out has no visible area to measure against.
  if (bottom <= top) return { top: 0, bottom: globalThis.innerHeight }
  return { top, bottom }
}

export function scrollViewportBy(deltaY: number, element = viewportScroller()): void {
  if (element === undefined || typeof element.scrollBy !== 'function') globalThis.scrollBy(0, deltaY)
  else element.scrollBy(0, deltaY)
}

/**
 * Ends a scroll that Chromium still animates for a key, at the position it has reached. A smooth
 * scroll to that position replaces the animation; an instant one only shifts it, and it runs on.
 */
export function stopAnimatedScroll(element = viewportScroller()): void {
  if (element === undefined || typeof element.scrollTo !== 'function') return
  element.scrollTo({ top: element.scrollTop, behavior: 'smooth' })
}

/**
 * Clamps a distance from the top of the window so the whole row fits in the current content area; a
 * row taller than the area keeps its start at the top. A remembered distance is clamped again when it
 * is used, because the window may now be shorter (`docs/PRODUCT.md` §7.1, §16.1).
 */
export function clampRowTop(row: Element, top: number): number {
  const { height } = row.getBoundingClientRect()
  const viewport = viewportBounds()
  const lowest = Math.max(viewport.top, viewport.bottom - Math.min(height, viewport.bottom - viewport.top))
  return Math.min(Math.max(top, viewport.top), lowest)
}

/** Scrolls the content so the row sits at the clamped target distance from the top of the window. */
export function alignRowAt(row: Element, top: number): void {
  scrollViewportBy(row.getBoundingClientRect().top - clampRowTop(row, top))
}

/** A shrinking extent can clamp native scroll before the measured layout's commit effect runs. */
export function scrollViewportAfterMeasurement(deltaY: number, beforeTop: number, element = viewportScroller()): void {
  const maximum = element === undefined ? beforeTop : Math.max(0, element.scrollHeight - element.clientHeight)
  // Correct only the known clamp. Current scroll minus the snapshot can also include user input.
  scrollViewportBy(deltaY + Math.max(0, beforeTop - maximum), element)
}

/**
 * Scrolls the content area so the element is fully visible (docs/PRODUCT.md §20.8). Focusing an
 * element scrolls it into view natively, but centers it and not reliably when the focus change
 * happens while the list is re-rendering, so focus movement suppresses that scroll and calls this
 * instead. A nearby element moves by the smallest distance that leaves one row of context beyond
 * it, like Vim's `scrolloff`; an element more than half a viewport outside the content area is
 * centered. An element that is already fully visible stays put, unless `keepContext` also requires
 * the context on both sides: keyboard motion asks for it, a pointer press does not.
 */
export function revealInViewport(
  element: Element,
  keepContext = false,
  clickedLine?: () => DOMRect,
  caret?: () => DOMRect | undefined,
): void {
  const rect = element.getBoundingClientRect()
  revealRectInViewport(rect, keepContext, element, clickedLine, caret)
}

/**
 * Apply the same context policy to a measured text line instead of a whole row. `caret` is the line
 * or image of the caret in a row: the start of a row that cannot fit gives way to it.
 */
export function revealRectInViewport(
  rect: DOMRect,
  keepContext = false,
  element?: Element,
  clickedLine?: () => DOMRect,
  caret?: () => DOMRect | undefined,
): void {
  // The notes viewport stays mounted behind Archive. Reveal in the destination's own list.
  const scroller = element?.closest<HTMLElement>('.read-only-outline') ?? viewportScroller()
  const { top: viewportTop, bottom } = viewportBounds(scroller)
  const list = element?.closest<HTMLElement>('[data-window-start]')
  let pendingScroll = 0
  if (list !== undefined && list !== null) {
    // A sticky window can still paint its previous position before native scroll is delivered.
    // Reveal the destination's document position, not that deliberately retained paint.
    const currentStart = Math.max(0, viewportTop - list.getBoundingClientRect().top)
    pendingScroll = currentStart - Number(list.dataset.windowStart)
    if (pendingScroll !== 0) rect = new DOMRect(rect.left, rect.top - pendingScroll, rect.width, rect.height)
  }
  // An element that is not laid out has no position to reveal.
  if (rect.width === 0 && rect.height === 0) return
  const top = viewportTop
  const height = bottom - top
  if (height <= 0) return
  const margin = contextMargin(rect.height, height)
  // With keepContext the element must also stay clear of both edges, not only be fully visible.
  const inset = keepContext ? margin : 0
  if (rect.top >= top + inset && rect.bottom <= bottom - inset) return
  const oversized = rect.height > height - 2 * margin
  if (oversized) {
    // Preserve leading document padding when an oversized first row already shows its start.
    // Elsewhere its start takes priority over centering or reaching the document end.
    const atStart = (scroller?.scrollTop ?? 0) === 0
    const stays = atStart && rect.top >= top + inset && rect.top < bottom - inset
    const delta = rect.top - (top + margin)
    const line = stays || delta === 0 ? undefined : clickedLine?.()
    // Aligning an oversized row can hide its caret. Keep an already visible text line in view,
    // even when document-edge snapping would have moved farther.
    const limit =
      line !== undefined && line.top < bottom && line.bottom > top
        ? { min: Math.min(0, Math.ceil(line.bottom - bottom)), max: Math.max(0, Math.floor(line.top - top)) }
        : undefined
    const distance = stays ? 0 : revealDistance(scroller, delta, margin, false, limit)
    // The start never stays in view at the expense of the caret: a caret that the aligned start
    // would leave outside is revealed by the line rule instead (docs/PRODUCT.md §20.8).
    const kept = caret?.()
    if (kept !== undefined && kept.height > 0) {
      const keptTop = kept.top - pendingScroll - distance
      if (keptTop < top + inset || keptTop + kept.height > bottom - inset)
        return revealRectInViewport(kept, keepContext, element)
    }
    if (!stays && (distance !== 0 || limit === undefined)) scrollViewportBy(distance, scroller)
    return
  }
  if (rect.bottom < top - height / 2 || rect.top > bottom + height / 2) {
    scrollRevealBy(scroller, rect.top - (top + (height - rect.height) / 2), margin)
    return
  }
  if (rect.top < top + inset) scrollRevealBy(scroller, rect.top - (top + margin), margin)
  // An element taller than the content area keeps its start in view instead of its end.
  else scrollRevealBy(scroller, Math.min(rect.bottom - (bottom - margin), rect.top - top), margin)
}

/** Opening a grouped view centers its complete destination, or shows the start of an oversized block. */
export function centerRectInViewport(rect: DOMRect): void {
  if (rect.width === 0 && rect.height === 0) return
  const { top, bottom } = viewportBounds()
  const height = bottom - top
  const margin = contextMargin(rect.height, height)
  const target = rect.height > height - margin * 2 ? top + margin : top + (height - rect.height) / 2
  const delta = rect.top - target
  if (Math.abs(delta) >= 1) scrollViewportBy(delta)
}

/**
 * Scrolls by the distance, except that a scroll position closer to the start or end of the content
 * than two margins goes all the way there, so every way of reaching the document edge — walking,
 * `gg`, `G` — ends at the same offset instead of leaving a sliver of the margin unscrolled.
 */
function scrollRevealBy(
  element: HTMLElement | undefined,
  deltaY: number,
  margin: number,
  snapEnd = true,
  limit?: { min: number; max: number },
): void {
  const distance = revealDistance(element, deltaY, margin, snapEnd, limit)
  if (distance !== 0 || limit === undefined) scrollViewportBy(distance, element)
}

function revealDistance(
  element: HTMLElement | undefined,
  deltaY: number,
  margin: number,
  snapEnd: boolean,
  limit: { min: number; max: number } | undefined,
): number {
  let distance = deltaY
  if (element !== undefined && typeof element.scrollBy === 'function') {
    const max = element.scrollHeight - element.clientHeight
    const target = element.scrollTop + deltaY
    // The document has its own padding beyond the first and last row, so the sliver is measured in
    // two margins. The snap only follows the direction of travel: scrolling down never returns to
    // the start.
    if (deltaY < 0 && target < margin * 2) distance = -element.scrollTop
    else if (snapEnd && deltaY > 0 && target > max - margin * 2) distance = max - element.scrollTop
  }
  return limit === undefined ? distance : Math.max(limit.min, Math.min(limit.max, distance))
}

/** The context kept beyond an element: one one-line row, capped at a quarter of the content area. */
export function contextMargin(_elementHeight: number, contentHeight: number): number {
  return Math.max(0, Math.min(singleLineHeight(), contentHeight / 4))
}

/** Whether the content area is scrolled to its very start or very end. */
export function viewportScrollEdges(element = viewportScroller()): { atStart: boolean; atEnd: boolean } {
  if (element === undefined) return { atStart: true, atEnd: true }
  return {
    atStart: element.scrollTop <= 0,
    atEnd: element.scrollTop + element.clientHeight >= element.scrollHeight - 1,
  }
}

/** The element whose size changes when the scrolled content grows or shrinks. */
export function viewportContent(): Element {
  return viewportScroller()?.firstElementChild ?? document.documentElement
}

const layoutListeners = new Set<() => void>()

/** Windowed spacers can move a row without changing its own height. Project after that layout commits. */
export function notifyViewportLayout(): void {
  for (const listener of layoutListeners) listener()
}

export function onViewportLayout(listener: () => void): () => void {
  layoutListeners.add(listener)
  return () => {
    layoutListeners.delete(listener)
  }
}

/** Subscribes to scrolling of the content area only; returns the unsubscribe function. */
export function onViewportScroll(listener: () => void, scroller = viewportScroller): () => void {
  const onElementScroll = (event: Event): void => {
    if (event.target === scroller()) listener()
  }
  // Element scroll events do not bubble, so a capturing listener on the document sees the content
  // area; the window listener covers the page-level fallback when there is no content area.
  document.addEventListener('scroll', onElementScroll, { capture: true, passive: true })
  globalThis.addEventListener('scroll', listener, { passive: true })
  return () => {
    document.removeEventListener('scroll', onElementScroll, { capture: true })
    globalThis.removeEventListener('scroll', listener)
  }
}
