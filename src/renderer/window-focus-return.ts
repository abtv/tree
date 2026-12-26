import { captureFocusRestoration } from './editor-dom'
import { SCROLL_VIEWPORT_CLASS } from './scroll-viewport'

/**
 * Keep keyboard focus where it was when the window was left.
 *
 * Chromium on macOS normally restores the focused element when the window becomes key again. After
 * some deactivations, such as hiding the application or `BrowserWindow.blur()`, it loses the stored
 * native focus and applies initial focus instead: the first sequentially focusable element, such as
 * the location's `Top level` button. That substitution happens before the window `focus` event, so
 * the listener recognizes it and returns focus, caret and selection to the element that was left.
 * A different element that Chromium kept, such as one the application focused while the window was
 * inactive, stays focused. A removed departure element leaves Chromium's result unchanged.
 */
export function installWindowFocusReturn(target: Window = window): () => void {
  const document = target.document
  let left: { element: Element | null; restore: () => void; initial?: Element } | undefined

  // Chromium can scroll the first mounted button into view while the window is
  // inactive. Stop that jump before the list mounts earlier rows and the button
  // ceases to be the initial focus target. Leave later, intentional scrolls alone.
  let scroll: { viewport: HTMLElement; top: number } | undefined
  const stopScrollWatch = (): void => {
    target.removeEventListener('scroll', settleScroll, true)
    target.removeEventListener('wheel', settleScroll, true)
    scroll = undefined
  }
  const settleScroll = (event?: Event): void => {
    if (!scroll || (event?.type === 'scroll' && event.target !== scroll.viewport)) return
    const { viewport, top } = scroll
    stopScrollWatch()
    const current = document.activeElement
    if (
      left?.element?.isConnected &&
      current !== null &&
      current !== left.element &&
      viewport.contains(current) &&
      isInitialFocusTarget(document, current)
    ) {
      // A wheel gesture can mount earlier rows even when Chromium did not scroll.
      left.initial = current
      if (event?.type !== 'wheel' && viewport.scrollTop < top) viewport.scrollTop = top
    }
  }

  // Element focus events do not bubble, so these non-capturing listeners see only the window's own.
  const blur = (): void => {
    const element = document.activeElement
    // Editor scope restores node-input selections only: setting a document selection inside a
    // contenteditable could move focus away from a departure control such as a dialog button.
    left = { element, restore: captureFocusRestoration(element, 'editor') }
    stopScrollWatch()
    // Focus can be in the command panel, a sibling of the list.
    const viewport = document.querySelector<HTMLElement>(`.${SCROLL_VIEWPORT_CLASS}:not([inert])`)
    if (viewport && viewport.scrollTop > 0) {
      scroll = { viewport, top: viewport.scrollTop }
      target.addEventListener('scroll', settleScroll, true)
      target.addEventListener('wheel', settleScroll, { capture: true, passive: true })
    }
  }

  const focus = (): void => {
    if (left === undefined) return
    // A quick return can precede the native scroll event.
    settleScroll()
    const { element, restore, initial } = left
    left = undefined
    const current = document.activeElement
    if (current === element || (current !== initial && !isInitialFocusTarget(document, current))) return
    if (element === null || element === document.body) {
      if (current instanceof HTMLElement) current.blur()
      return
    }
    // Restoring inside the event keeps the initial-focus element from receiving focus events.
    restore()
  }

  target.addEventListener('blur', blur)
  target.addEventListener('focus', focus)
  return () => {
    stopScrollWatch()
    target.removeEventListener('blur', blur)
    target.removeEventListener('focus', focus)
  }
}

/**
 * Whether `current` is where Chromium's initial focus lands: the first sequentially focusable
 * element in tree order, within the topmost modal dialog when one is open, or the body when there is
 * none. Tree order cannot tell which of several open dialogs is topmost, so each open dialog's first
 * element qualifies. The renderer opens every native dialog with `showModal()` and assigns no positive
 * `tabindex`, so tree order is the navigation order.
 */
export function isInitialFocusTarget(document: Document, current: Element | null): boolean {
  const dialogs = Array.from(document.querySelectorAll('dialog[open]'))
  const scopes = dialogs.length === 0 ? [document.body] : dialogs
  return scopes.some((scope) => current === (firstSequentiallyFocusable(document, scope) ?? document.body))
}

function firstSequentiallyFocusable(document: Document, scope: Element): HTMLElement | undefined {
  const walker = document.createTreeWalker(scope, NodeFilter.SHOW_ELEMENT)
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node instanceof HTMLElement && sequentiallyFocusable(node)) return node
  }
  return undefined
}

function sequentiallyFocusable(element: HTMLElement): boolean {
  if (element.tabIndex < 0 || element.closest('[inert]') !== null) return false
  if ('disabled' in element && element.disabled === true) return false
  return typeof element.checkVisibility !== 'function' || element.checkVisibility({ visibilityProperty: true })
}
