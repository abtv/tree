import {
  alignRowAt,
  contextMargin,
  onViewportLayout,
  onViewportScroll,
  refreshViewportContext,
  revealInViewport,
  revealRectInViewport,
  stopAnimatedScroll,
  SYNC_LIST_WINDOW,
  centerRectInViewport,
  viewportBounds,
  viewportContent,
  viewportScroller,
} from './scroll-viewport'
import { caretFocusMark, caretLineIsBetween, caretLineOffset, caretLineRect, getSelectionEndpoints } from './editor-dom'
import { isNativeCtrlCaretKey } from './shortcut-profile'

/** Chromium on macOS scrolls for these keys in a text field, with an animation, and leaves the caret. */
const SCROLL_KEYS = ['PageUp', 'PageDown', 'Home', 'End']

/** The frames without movement that show the compositor has ended a scroll animation. */
const STILL_FRAMES = 2

/** An animation that has not moved the content for this long has ended; it moves it every frame. */
const KEY_SCROLL_IDLE_MS = 200

function fitsWithContext(rect: DOMRect): boolean {
  const { top, bottom } = viewportBounds()
  const height = bottom - top
  return rect.height <= height - 2 * contextMargin(rect.height, height)
}

function attachmentRevealRect(row: Element, line: DOMRect): DOMRect {
  const image = row.querySelector('.attachment-button, .attachment-placeholder')?.getBoundingClientRect()
  if (image === undefined || image.height === 0) return line
  // At the terminal image, include its preceding text line when both fit.
  const lineAndImage = new DOMRect(line.left, line.top, line.width, image.bottom - line.top)
  return fitsWithContext(lineAndImage) ? lineAndImage : image
}

/** Where the caret of a node is: a text offset in its editor, or its image. */
export interface RevealedCaret {
  input: HTMLElement
  cursor: number
  attachment: boolean
}

interface RevealIntent {
  scroller?: HTMLElement
  element: () => Element | undefined
  keepContext: boolean
  isCurrent: () => boolean
  cursor?: number
  rowIfFits?: string
  attachment?: boolean
  region?: () => DOMRect | undefined
  clickedInput?: HTMLElement
  /** The caret of a revealed node, read at every correction so that it is never a position the caret has left. */
  caret?: () => RevealedCaret | undefined
  /** Reveal a single time and leave the content alone when geometry changes later. */
  once?: boolean
  /** A native caret reveal runs after scroll delivery, even when it waits for a page scroll. */
  syncWindow?: boolean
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
  /**
   * When a native scrolling key after the last reveal was pressed or last moved the content. Idle time
   * ends it and not `scrollend`, because Chromium can also send one while the animation goes on.
   */
  let keyScrollAt: number | undefined
  /** While set, that animation is being stopped and a reveal waits for it. */
  let stopFrame: number | undefined
  /**
   * While set, a key has just moved a caret without a command: typed text, an arrow or a Control caret
   * key that the browser handles. The frame that shows it checks the context of its line. No reveal
   * covers that caret: the browser scrolls it into view only when it leaves the content area, and then
   * right to the edge.
   */
  let typedFrame: number | undefined
  /** For caret keys, where the focus was before the first key of that frame. Unset for typed text. */
  let typedFrom: ReturnType<typeof caretFocusMark> | undefined

  const keyScrollRuns = (): boolean =>
    stopFrame !== undefined || (keyScrollAt !== undefined && performance.now() - keyScrollAt < KEY_SCROLL_IDLE_MS)
  const deferringForTextPress = (): boolean => pressedText !== undefined || releaseFrame !== undefined
  const clearTextPress = (): void => {
    pressedText = undefined
    if (releaseFrame !== undefined) globalThis.cancelAnimationFrame(releaseFrame)
    releaseFrame = undefined
  }

  const currentViewport = () => intent?.scroller ?? viewportScroller()
  const metrics = () => {
    const viewport = currentViewport()
    return {
      top: viewport?.scrollTop ?? 0,
      max: viewport === undefined ? 0 : viewport.scrollHeight - viewport.clientHeight,
    }
  }
  /** Drops the destination. The wait for a stopping animation goes on for the next one. */
  const relinquish = (): void => {
    intent = undefined
    observer?.disconnect()
    observedElement = undefined
  }
  /** The user took over the scroll, so nothing may stop or correct it until the next reveal. */
  const cancel = (): void => {
    if (stopFrame !== undefined) {
      globalThis.cancelAnimationFrame(stopFrame)
      stopFrame = undefined
      // The animation may not have ended yet.
      keyScrollAt = performance.now()
    }
    relinquish()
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
    if (intent === undefined || stopFrame !== undefined) return
    // Resize/layout can arrive before the scroll event that relinquishes an older reveal.
    if (!intent.isCurrent() || !scrollIsCurrent()) return cancel()
    // New focus can request a reveal during the press that gave it focus. Scrolling now moves
    // another character under a stationary pointer and turns a click into a selection.
    if (deferringForTextPress()) return
    const element = intent.element()
    // A long motion such as `J` or `G` can end outside the mounted window. Retain its intent until React mounts it.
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
      } else if (intent.caret === undefined) revealInViewport(element, intent.keepContext)
      else {
        const caret = intent.caret
        // Measured only for a node that cannot fit: its start gives way to the caret (PRODUCT §20.8).
        revealInViewport(element, intent.keepContext, undefined, () => {
          const position = caret()
          if (position === undefined) return undefined
          const line = caretLineRect(position.input, position.cursor)
          return position.attachment ? attachmentRevealRect(element, line) : line
        })
      }
    } else {
      const wholeRow = row?.getBoundingClientRect()
      if (wholeRow !== undefined && fitsWithContext(wholeRow)) {
        revealRectInViewport(wholeRow, intent.keepContext, row)
      } else {
        const line = caretLineRect(element as HTMLElement, intent.cursor)
        const rect = row !== undefined && intent.attachment ? attachmentRevealRect(row, line) : line
        revealRectInViewport(rect, intent.keepContext, element)
      }
    }
    if (intent.once) {
      // Finish the intent before a synchronous update can publish new row measurements.
      const moved = intent.syncWindow && currentViewport()?.scrollTop !== expectedScroll
      relinquish()
      if (moved) element.closest('[data-window-start]')?.dispatchEvent(new Event(SYNC_LIST_WINDOW))
      return
    }
    rememberScroll()
    if (typeof ResizeObserver === 'undefined' || observedElement === element) return
    observer ??= new ResizeObserver(correct)
    observer.disconnect()
    observedElement = element
    // Three targets regardless of document size: destination, content and the fixed viewport.
    const viewport = currentViewport()
    for (const target of new Set([row ?? element, viewport?.firstElementChild ?? viewportContent(), viewport])) {
      if (target !== undefined) observer.observe(target)
    }
  }
  /**
   * Stops the animation of a native scrolling key, whose rest would carry the destination away, and
   * then reveals. The reveal waits, because its instant scroll would withdraw the requested stop. A
   * layout correction in between can do that too, so the stop is requested again after any movement.
   */
  const revealAfterKeyScroll = (): void => {
    let { top } = metrics()
    let still = 0
    const next = (): void => {
      const now = metrics().top
      still = now === top ? still + 1 : 0
      top = now
      if (still === 0) stopAnimatedScroll(currentViewport())
      stopFrame = still < STILL_FRAMES ? globalThis.requestAnimationFrame(next) : undefined
      if (stopFrame !== undefined) return
      rememberScroll()
      correct()
    }
    stopAnimatedScroll(currentViewport())
    stopFrame = globalThis.requestAnimationFrame(next)
  }
  const forgetTyping = (): void => {
    if (typedFrame !== undefined) globalThis.cancelAnimationFrame(typedFrame)
    typedFrame = undefined
    typedFrom = undefined
  }
  const start = (next: RevealIntent): void => {
    relinquish()
    forgetTyping()
    intent = next
    // A repeated arrow replaces the destination of a reveal that still waits for the animation.
    if (stopFrame !== undefined) return
    const runs = keyScrollRuns()
    keyScrollAt = undefined
    if (runs) return revealAfterKeyScroll()
    rememberScroll()
    correct()
  }
  const begin = (
    element: Element,
    keepContext: boolean,
    isCurrent: () => boolean,
    caret?: () => RevealedCaret | undefined,
  ): void => start({ element: () => element, keepContext, isCurrent, ...(caret === undefined ? {} : { caret }) })
  const beginLine = (
    element: () => HTMLElement | undefined,
    cursor: number,
    isCurrent: () => boolean,
    options?:
      { rowIfFits: string; keepContext: boolean; attachment?: boolean } | { scroller: HTMLElement } | { once: true },
  ): void => start({ element, cursor, keepContext: true, isCurrent, ...options })
  const beginAt = (element: Element, top: number, isCurrent: () => boolean): void =>
    start({ element: () => element, top, keepContext: false, isCurrent })
  const beginRegion = (element: Element, region: () => DOMRect | undefined, isCurrent: () => boolean): void =>
    start({ element: () => element, region, keepContext: false, isCurrent })
  /** For a command that selects a visible node and leaves the content in place, unless a key still scrolls it. */
  const holdDuringKeyScroll = (element: Element, isCurrent: () => boolean): void => {
    if (keyScrollRuns()) start({ element: () => element, keepContext: false, isCurrent, once: true })
  }
  const hasLine = (): boolean => intent?.cursor !== undefined && intent.isCurrent()
  const mount = (): (() => void) => {
    refreshViewportContext()
    const onScroll = (): void => {
      if (keyScrollAt !== undefined) keyScrollAt = keyScrollRuns() ? performance.now() : undefined
      if (intent === undefined) return
      if (metrics().top !== expectedScroll) correct()
    }
    /**
     * Gives the line of a caret that a key has just moved its context (docs/PRODUCT.md §20.8).
     * `atLineEnd` says the key moved the caret to the end of its line. `from` is the focus before a
     * caret key.
     */
    const revealTypedCaret = (atLineEnd: boolean, from: typeof typedFrom): void => {
      // The key can have replaced the editor, as when typing completes a link.
      const input = document.activeElement
      if (!(input instanceof HTMLElement) || !input.matches('.node-input')) return
      const viewport = viewportScroller()
      if (viewport === undefined || !viewport.contains(input)) return
      if (from !== undefined) {
        // A caret key that left the focus in place moved no caret, so the content stays as well. One
        // that collapsed a selection onto its focus did place a caret there.
        const now = caretFocusMark(input)
        if (now.node === from.node && now.offset === from.offset && now.collapsed === from.collapsed) return
      }
      const cursor = (): number => caretLineOffset(input, atLineEnd)
      // The animation of a native scrolling key would carry the line away, so the reveal ends it.
      if (!keyScrollRuns()) {
        // An editor that lies between the contexts has its caret line there too. For one that reaches
        // into a context, hit tests place the line without reading the whole text.
        const { top, bottom } = viewportBounds(viewport)
        const margin = contextMargin(0, bottom - top)
        const bounds = input.getBoundingClientRect()
        if (bounds.top >= top + margin && bounds.bottom <= bottom - margin) return
        const clear = caretLineIsBetween(input, top + margin, bottom - margin, atLineEnd)
        if (clear === true) return
        if (clear === undefined) {
          // The hit tests could not tell, so the line is measured before any reveal gives way to it.
          const line = caretLineRect(input, cursor())
          if (line.top >= top + margin && line.bottom <= bottom - margin) return
        }
      }
      // The line is not clear. This replaces a reveal that still shows the row or an earlier line.
      const isCurrent = (): boolean => input === document.activeElement
      start({ element: () => input, cursor: cursor(), keepContext: true, isCurrent, once: true, syncWindow: true })
    }
    const expectCaretMove = (target: EventTarget | null, key?: { atLineEnd: boolean }): void => {
      const input = target instanceof HTMLElement && target.matches('.node-input') ? target : undefined
      // Caret keys of one frame compare with the focus before the first of them. Typed text always checks.
      const pending = typedFrame !== undefined
      const from = key === undefined || input === undefined ? undefined : pending ? typedFrom : caretFocusMark(input)
      forgetTyping()
      if (input === undefined) return
      typedFrom = from
      // The next frame is the first to show the caret where the key and the browser left it.
      typedFrame = globalThis.requestAnimationFrame(() => {
        typedFrame = undefined
        typedFrom = undefined
        revealTypedCaret(key?.atLineEnd ?? false, from)
      })
    }
    const onInput = (event: Event): void => expectCaretMove(event.target)
    const onUserScroll = (): void => {
      forgetTyping()
      cancel()
    }
    const interruptTextPress = (): void => {
      if (!deferringForTextPress()) return
      clearTextPress()
      cancel()
    }
    const onPointerDown = (event: PointerEvent): void => {
      onUserScroll()
      if (event.pointerType !== 'mouse' || event.button !== 0) return
      clearTextPress()
      if (event.metaKey || event.ctrlKey || event.altKey || !(event.target instanceof Element)) return
      const input = event.target.closest<HTMLElement>('.node-input')
      if (input === null) return
      pressedText = { pointerId: event.pointerId, input }
      // A press on another node moves the focus, whose reveal ends a key scroll. The focused node gets
      // no new focus, so its press ends the scroll here (docs/PRODUCT.md §20.8).
      if (input !== document.activeElement) return
      const row = input.closest('.node-row, .current-parent') ?? input
      holdDuringKeyScroll(row, () => input === document.activeElement)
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
      if (SCROLL_KEYS.includes(event.key)) return onUserScroll()
      if (intent === undefined) return
      if (
        intent.region !== undefined ||
        (intent.rowIfFits !== undefined &&
          event.key.startsWith('Arrow') &&
          event.target instanceof Element &&
          event.target.closest('.node-input'))
      ) {
        // The key can select the next destination, which still waits for a stopping animation.
        relinquish()
      }
    }
    // After every handler: a key that Tree took for a command does not scroll natively.
    const onHandledKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return
      if (SCROLL_KEYS.includes(event.key)) keyScrollAt = performance.now()
      // Cmd+Right ends the visual line. The caret then stays on it, at the offset where the next line starts.
      else if (event.key.startsWith('Arrow') || isNativeCtrlCaretKey(event))
        expectCaretMove(event.target, { atLineEnd: event.key === 'ArrowRight' && event.metaKey })
    }
    const onResize = (): void => {
      refreshViewportContext()
      correct()
    }
    const unsubscribeLayout = onViewportLayout(correct)
    const unsubscribeScroll = onViewportScroll(onScroll, currentViewport)
    for (const type of ['wheel', 'touchstart'])
      document.addEventListener(type, onUserScroll, { capture: true, passive: true })
    document.addEventListener('input', onInput, true)
    document.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true })
    document.addEventListener('keydown', onKey, true)
    globalThis.addEventListener('keydown', onHandledKey)
    document.addEventListener('focusout', onFocusOut, true)
    document.addEventListener('contextmenu', interruptTextPress, true)
    globalThis.addEventListener('pointerup', onPointerUp, true)
    globalThis.addEventListener('pointercancel', onPointerCancel, true)
    globalThis.addEventListener('blur', interruptTextPress)
    globalThis.addEventListener('resize', onResize)
    return () => {
      clearTextPress()
      onUserScroll()
      unsubscribeLayout()
      unsubscribeScroll()
      for (const type of ['wheel', 'touchstart']) document.removeEventListener(type, onUserScroll, true)
      document.removeEventListener('input', onInput, true)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKey, true)
      globalThis.removeEventListener('keydown', onHandledKey)
      keyScrollAt = undefined
      document.removeEventListener('focusout', onFocusOut, true)
      document.removeEventListener('contextmenu', interruptTextPress, true)
      globalThis.removeEventListener('pointerup', onPointerUp, true)
      globalThis.removeEventListener('pointercancel', onPointerCancel, true)
      globalThis.removeEventListener('blur', interruptTextPress)
      globalThis.removeEventListener('resize', onResize)
    }
  }
  return {
    begin,
    beginAt,
    beginLine,
    beginRegion,
    holdDuringKeyScroll,
    hasLine,
    correct,
    cancel: relinquish,
    mount,
  }
}
