import {
  alignRowAt,
  contextMargin,
  onViewportLayout,
  onViewportScroll,
  refreshViewportContext,
  revealInViewport,
  revealRectInViewport,
  centerRectInViewport,
  viewportBounds,
  viewportContent,
  viewportScroller,
} from './scroll-viewport'
import { caretLineRect, getSelectionEndpoints } from './editor-dom'

function fitsWithContext(rect: DOMRect): boolean {
  const { top, bottom } = viewportBounds()
  const height = bottom - top
  return rect.height <= height - 2 * contextMargin(rect.height, height)
}

function findPanelInset(element: Element): number {
  const panel = element.ownerDocument.querySelector('.local-search-panel')?.getBoundingClientRect()
  return panel === undefined || panel.height === 0 ? 0 : Math.max(0, panel.bottom - viewportBounds().top)
}

function lineRevealRect(element: HTMLElement, cursor: number): DOMRect {
  const agendaRow = element.closest<HTMLElement>('.agenda-row')
  if (agendaRow !== null) {
    const bounds = agendaRow.getBoundingClientRect()
    const minimum = Number.parseFloat(getComputedStyle(agendaRow).minHeight)
    // Single-line entries share the same scroll boundary as Agenda's headings and separators.
    // Wrapped text and attachments still reveal only the current text line.
    if (bounds.height > 0 && bounds.height <= minimum + 1) return bounds
  }
  return caretLineRect(element, cursor)
}

function attachmentRevealRect(row: Element, line: DOMRect): DOMRect {
  const image = row.querySelector('.attachment-button, .attachment-placeholder')?.getBoundingClientRect()
  if (image === undefined || image.height === 0) return line
  // At the terminal image, include its preceding text line when both fit.
  const lineAndImage = new DOMRect(line.left, line.top, line.width, image.bottom - line.top)
  return fitsWithContext(lineAndImage) ? lineAndImage : image
}

interface RevealIntent {
  element: () => Element | undefined
  keepContext: boolean
  isCurrent: () => boolean
  cursor?: number
  rowIfFits?: string
  attachment?: boolean
  region?: () => DOMRect | undefined
  clickedInput?: HTMLElement
  /** A remembered distance of the row from the top of the window (`docs/PRODUCT.md` §7.1). */
  top?: number
}

/** One navigation's geometry projection; it never writes focus, caret, selection or document state. */
export function createViewportReveal() {
  let intent: RevealIntent | undefined
  let observer: ResizeObserver | undefined
  let expectedScroll = 0
  let expectedMax = 0
  let observedElement: Element | undefined
  let pressedText: { pointerId: number; input: HTMLElement } | undefined
  let releaseFrame: number | undefined

  const deferringForTextPress = (): boolean => pressedText !== undefined || releaseFrame !== undefined
  const clearTextPress = (): void => {
    pressedText = undefined
    if (releaseFrame !== undefined) globalThis.cancelAnimationFrame(releaseFrame)
    releaseFrame = undefined
  }

  const metrics = () => {
    const viewport = viewportScroller()
    return {
      top: viewport?.scrollTop ?? 0,
      max: viewport === undefined ? 0 : viewport.scrollHeight - viewport.clientHeight,
    }
  }
  const cancel = (): void => {
    intent = undefined
    observer?.disconnect()
    observedElement = undefined
  }
  const rememberScroll = (): void => {
    const { top, max } = metrics()
    expectedScroll = top
    expectedMax = max
  }
  const scrollIsCurrent = (): boolean => {
    const { top, max } = metrics()
    if (top === expectedScroll) return true
    const delta = top - expectedScroll
    const growth = max - expectedMax
    // Native anchoring can move within the changed extent. A larger or opposite jump takes over.
    return growth !== 0 && delta >= Math.min(0, growth) - 1 && delta <= Math.max(0, growth) + 1
  }
  const correct = (): void => {
    if (intent === undefined) return
    // Resize/layout can arrive before the scroll event that relinquishes an older reveal.
    if (!intent.isCurrent() || !scrollIsCurrent()) return cancel()
    // New focus can request a reveal during the press that gave it focus. Scrolling now moves
    // another character under a stationary pointer and turns a click into a selection.
    if (deferringForTextPress()) return
    const element = intent.element()
    // A counted motion can end outside the mounted window. Retain its intent until React mounts it.
    if (element === undefined) return
    if (!element.isConnected) return cancel()
    const row = intent.rowIfFits === undefined ? undefined : (element.closest(intent.rowIfFits) ?? element)
    if (intent.region !== undefined) {
      const rect = intent.region()
      if (rect === undefined) return
      centerRectInViewport(rect)
    } else if (intent.top !== undefined) alignRowAt(element, intent.top)
    else if (intent.cursor === undefined) {
      const input = intent.clickedInput
      if (input !== undefined && input === document.activeElement && element.contains(input)) {
        revealInViewport(element, intent.keepContext, () => {
          const { anchor, focus } = getSelectionEndpoints(input)
          // A forward selection ends just after its last character, possibly at the next wrapped line.
          return caretLineRect(input, focus > anchor ? focus - 1 : focus)
        })
      } else revealInViewport(element, intent.keepContext)
    } else {
      const wholeRow = row?.getBoundingClientRect()
      if (wholeRow !== undefined && fitsWithContext(wholeRow)) {
        revealRectInViewport(wholeRow, intent.keepContext, row)
      } else {
        const line = lineRevealRect(element as HTMLElement, intent.cursor)
        const rect = row !== undefined && intent.attachment ? attachmentRevealRect(row, line) : line
        if (row !== undefined) revealRectInViewport(rect, intent.keepContext, element, findPanelInset(element))
        else revealRectInViewport(rect, intent.keepContext, element)
      }
    }
    rememberScroll()
    if (typeof ResizeObserver === 'undefined' || observedElement === element) return
    observer ??= new ResizeObserver(correct)
    observer.disconnect()
    observedElement = element
    // Three targets regardless of document size: destination, content and the fixed viewport.
    for (const target of new Set([row ?? element, viewportContent(), viewportScroller()])) {
      if (target !== undefined) observer.observe(target)
    }
  }
  const begin = (element: Element, keepContext: boolean, isCurrent: () => boolean): void => {
    cancel()
    intent = { element: () => element, keepContext, isCurrent }
    rememberScroll()
    correct()
  }
  const beginLine = (
    element: () => HTMLElement | undefined,
    cursor: number,
    isCurrent: () => boolean,
    options?: { rowIfFits: string; keepContext: boolean; attachment?: boolean },
  ): void => {
    cancel()
    intent = { element, cursor, keepContext: true, isCurrent, ...options }
    rememberScroll()
    correct()
  }
  const beginAt = (element: Element, top: number, isCurrent: () => boolean): void => {
    cancel()
    intent = { element: () => element, top, keepContext: false, isCurrent }
    rememberScroll()
    correct()
  }
  const beginRegion = (element: Element, region: () => DOMRect | undefined, isCurrent: () => boolean): void => {
    cancel()
    intent = { element: () => element, region, keepContext: false, isCurrent }
    rememberScroll()
    correct()
  }
  const hasLine = (): boolean => intent?.cursor !== undefined && intent.isCurrent()
  const mount = (): (() => void) => {
    refreshViewportContext()
    const onScroll = (): void => {
      if (intent === undefined) return
      if (metrics().top !== expectedScroll) correct()
    }
    const interruptTextPress = (): void => {
      if (!deferringForTextPress()) return
      clearTextPress()
      cancel()
    }
    const onPointerDown = (event: PointerEvent): void => {
      cancel()
      if (event.pointerType !== 'mouse' || event.button !== 0) return
      clearTextPress()
      if (event.metaKey || event.ctrlKey || event.altKey || !(event.target instanceof Element)) return
      const input = event.target.closest<HTMLElement>('.node-input')
      if (input !== null) pressedText = { pointerId: event.pointerId, input }
    }
    const onPointerUp = (event: PointerEvent): void => {
      if (pressedText === undefined || event.pointerId !== pressedText.pointerId) return
      const { input } = pressedText
      if (input !== document.activeElement) return interruptTextPress()
      pressedText = undefined
      // Let native selection and the click handlers finish before changing what is under the pointer.
      releaseFrame = globalThis.requestAnimationFrame(() => {
        releaseFrame = undefined
        if (intent !== undefined) intent.clickedInput = input
        correct()
      })
    }
    const onPointerCancel = (event: PointerEvent): void => {
      if (pressedText !== undefined && event.pointerId === pressedText.pointerId) interruptTextPress()
    }
    const onFocusOut = (event: FocusEvent): void => {
      // A node drag blurs its source. Its drop can focus that same editor again, but it is not a text click.
      if (event.target === pressedText?.input) interruptTextPress()
    }
    const onKey = (event: KeyboardEvent): void => {
      if (
        (deferringForTextPress() || intent?.clickedInput !== undefined) &&
        !['Shift', 'Control', 'Meta', 'Alt'].includes(event.key)
      ) {
        clearTextPress()
        cancel()
      }
      if (intent === undefined) return
      if (
        intent.region !== undefined ||
        ['PageUp', 'PageDown', 'Home', 'End'].includes(event.key) ||
        (intent.rowIfFits !== undefined &&
          event.key.startsWith('Arrow') &&
          event.target instanceof Element &&
          event.target.closest('.node-input'))
      ) {
        cancel()
      }
    }
    const onResize = (): void => {
      refreshViewportContext()
      correct()
    }
    const unsubscribeLayout = onViewportLayout(correct)
    const unsubscribeScroll = onViewportScroll(onScroll)
    for (const type of ['wheel', 'touchstart'])
      document.addEventListener(type, cancel, { capture: true, passive: true })
    document.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true })
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('focusout', onFocusOut, true)
    document.addEventListener('contextmenu', interruptTextPress, true)
    globalThis.addEventListener('pointerup', onPointerUp, true)
    globalThis.addEventListener('pointercancel', onPointerCancel, true)
    globalThis.addEventListener('blur', interruptTextPress)
    globalThis.addEventListener('resize', onResize)
    return () => {
      clearTextPress()
      cancel()
      unsubscribeLayout()
      unsubscribeScroll()
      for (const type of ['wheel', 'touchstart']) document.removeEventListener(type, cancel, true)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('focusout', onFocusOut, true)
      document.removeEventListener('contextmenu', interruptTextPress, true)
      globalThis.removeEventListener('pointerup', onPointerUp, true)
      globalThis.removeEventListener('pointercancel', onPointerCancel, true)
      globalThis.removeEventListener('blur', interruptTextPress)
      globalThis.removeEventListener('resize', onResize)
    }
  }
  return { begin, beginAt, beginLine, beginRegion, hasLine, correct, cancel, mount }
}
