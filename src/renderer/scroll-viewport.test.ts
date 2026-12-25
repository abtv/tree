// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  contextMargin,
  refreshViewportContext,
  onViewportScroll,
  revealInViewport,
  centerRectInViewport,
  viewportScrollEdges,
  scrollViewportBy,
  scrollViewportAfterMeasurement,
  SCROLL_VIEWPORT_CLASS,
  viewportBounds,
  viewportContent,
} from './scroll-viewport'

function mountScroller(rect: { top: number; bottom: number }): HTMLElement {
  const element = document.createElement('div')
  element.className = SCROLL_VIEWPORT_CLASS
  element.append(document.createElement('section'))
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({ ...rect, height: rect.bottom - rect.top } as DOMRect)
  document.body.append(element)
  return element
}

afterEach(() => {
  document.body.replaceChildren()
  document.documentElement.style.removeProperty('--node-row-min-height')
  refreshViewportContext()
  vi.restoreAllMocks()
})

describe('scroll viewport', () => {
  // @requirement PRODUCT.md §20.1
  it.each([
    { before: 9900, maximum: 9600, delta: -400, correction: -100 },
    { before: 9500, maximum: 9600, delta: -400, correction: -400 },
    { before: 9600, maximum: 9600, delta: 50, correction: 50 },
    { before: 100, maximum: 0, delta: -150, correction: -50 },
  ])(
    'accounts for native clamping after a measured extent shrinks ($before, $maximum)',
    ({ before, maximum, delta, correction }) => {
      const viewport = mountScroller({ top: 30, bottom: 630 })
      viewport.scrollBy = vi.fn()
      Object.defineProperties(viewport, {
        clientHeight: { value: 600 },
        scrollHeight: { value: maximum + 600 },
        // A later input can change this value; it must not be treated as a layout correction.
        scrollTop: {
          get: () => {
            throw new Error('Do not consume pending user scroll')
          },
        },
      })

      scrollViewportAfterMeasurement(delta, before)

      expect(viewport.scrollBy).toHaveBeenCalledExactlyOnceWith(0, correction)
    },
  )

  it.each([
    { top: 700, height: 200, delta: 470 },
    { top: 100, height: 200, delta: -130 },
    { top: 700, height: 800, delta: 645 },
  ])('centers a complete region or reveals its oversized beginning ($top, $height)', ({ top, height, delta }) => {
    const viewport = mountScroller({ top: 30, bottom: 630 })
    viewport.scrollBy = vi.fn()

    centerRectInViewport(new DOMRect(0, top, 400, height))

    expect(viewport.scrollBy).toHaveBeenCalledWith(0, delta)
  })

  it('measures the content area below the toolbar, and falls back to the window without one', () => {
    expect(viewportBounds()).toEqual({ top: 0, bottom: globalThis.innerHeight })

    mountScroller({ top: 30, bottom: 700 })

    expect(viewportBounds()).toEqual({ top: 30, bottom: 700 })
  })

  it('falls back to the window when the content area has no laid-out height', () => {
    mountScroller({ top: 0, bottom: 0 })

    expect(viewportBounds()).toEqual({ top: 0, bottom: globalThis.innerHeight })
  })

  it('scrolls the content area, or the window when there is none', () => {
    const windowScroll = vi.spyOn(globalThis, 'scrollBy').mockImplementation(() => undefined)

    scrollViewportBy(7)

    expect(windowScroll).toHaveBeenCalledWith(0, 7)

    const element = mountScroller({ top: 30, bottom: 700 })
    const elementScroll = vi.fn()
    element.scrollBy = elementScroll

    scrollViewportBy(-9)

    expect(elementScroll).toHaveBeenCalledWith(0, -9)
    expect(windowScroll).toHaveBeenCalledOnce()
  })

  describe('revealInViewport', () => {
    // @requirement PRODUCT.md §20.1
    it.each([
      { committed: 1000, current: 1200, paintedTop: 700, correction: undefined },
      { committed: 1200, current: 1000, paintedTop: -100, correction: undefined },
      { committed: 1000, current: 1200, paintedTop: 900, correction: 115 },
    ])(
      'uses the document position while anchored paint waits for scroll delivery ($committed -> $current)',
      ({ committed, current, paintedTop, correction }) => {
        const viewport = mountScroller({ top: 30, bottom: 630 })
        viewport.scrollBy = vi.fn()
        Object.defineProperties(viewport, {
          scrollTop: { value: 5000 },
          scrollHeight: { value: 10000 },
          clientHeight: { value: 600 },
        })
        const list = document.createElement('section')
        list.dataset.windowStart = String(committed)
        vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 30 - current, 600, 10000))
        const row = document.createElement('div')
        vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, paintedTop, 400, 20))
        list.append(row)
        viewport.append(list)

        revealInViewport(row, true)

        if (correction === undefined) expect(viewport.scrollBy).not.toHaveBeenCalled()
        else expect(viewport.scrollBy).toHaveBeenCalledExactlyOnceWith(0, correction)
      },
    )

    // The content area spans 30 to 630, so it is 600 high and half of it is 300. The context is one
    // 25px row. By default it is scrolled far from both ends of the content, so no edge snap applies.
    function mountRow(
      options: {
        height?: number
        area?: { top: number; bottom: number }
        scrollTop?: number
        scrollHeight?: number
      } = {},
    ): {
      scrollBy: ReturnType<typeof vi.fn>
      place: (
        top: number,
        keepContext?: boolean,
        clickedLine?: () => DOMRect,
        caret?: () => DOMRect | undefined,
      ) => void
    } {
      const { height = 20, area = { top: 30, bottom: 630 }, scrollTop = 5_000, scrollHeight = 10_000 } = options
      const element = mountScroller(area)
      const scrollBy = vi.fn()
      element.scrollBy = scrollBy
      Object.defineProperties(element, {
        scrollTop: { value: scrollTop },
        scrollHeight: { value: scrollHeight },
        clientHeight: { value: area.bottom - area.top },
      })
      const row = document.createElement('div')
      return {
        scrollBy,
        place: (top, keepContext, clickedLine, caret) => {
          vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({
            top,
            bottom: top + height,
            height,
            width: height === 0 ? 0 : 100,
          } as DOMRect)
          revealInViewport(row, keepContext, clickedLine, caret)
        },
      }
    }

    // @requirement PRODUCT.md §20.8
    it.each([
      { name: 'a visible caret line stays where it is', rowTop: -400, caretTop: 450, scroll: undefined },
      { name: 'a caret line just below comes to the bottom context', rowTop: 300, caretTop: 900, scroll: 315 },
      { name: 'a distant caret line is centered', rowTop: 700, caretTop: 1560, scroll: 1240 },
      { name: 'a caret line above comes to the top context', rowTop: -800, caretTop: -10, scroll: -65 },
    ])('gives up the start of a row that cannot fit for its caret: $name', ({ rowTop, caretTop, scroll }) => {
      const { scrollBy, place } = mountRow({ height: 900 })

      place(rowTop, true, undefined, () => new DOMRect(0, caretTop, 400, 20))

      if (scroll === undefined) expect(scrollBy).not.toHaveBeenCalled()
      else expect(scrollBy).toHaveBeenCalledExactlyOnceWith(0, scroll)
    })

    // @requirement PRODUCT.md §20.8
    it.each([
      { name: 'in the part the start shows', caret: () => new DOMRect(0, 320, 400, 20), keepContext: true },
      { name: 'on the last line the start shows', caret: () => new DOMRect(0, 830, 400, 20), keepContext: true },
      { name: 'inside the bottom context without one', caret: () => new DOMRect(0, 855, 400, 20), keepContext: false },
      { name: 'that is unknown', caret: () => undefined, keepContext: true },
      { name: 'that is not laid out', caret: () => new DOMRect(0, 1100, 0, 0), keepContext: true },
    ])('keeps the start of a row that cannot fit with a caret $name', ({ caret, keepContext }) => {
      const { scrollBy, place } = mountRow({ height: 900 })

      place(300, keepContext, undefined, caret)

      expect(scrollBy).toHaveBeenCalledExactlyOnceWith(0, 245)
    })

    // @requirement PRODUCT.md §20.8
    it('reveals a caret that the start would leave one pixel inside the context or outside the area', () => {
      const withContext = mountRow({ height: 900 })

      withContext.place(300, true, undefined, () => new DOMRect(0, 831, 400, 20))

      expect(withContext.scrollBy).toHaveBeenCalledExactlyOnceWith(0, 246)

      document.body.replaceChildren()
      const withoutContext = mountRow({ height: 900 })

      withoutContext.place(300, false, undefined, () => new DOMRect(0, 856, 400, 20))

      expect(withoutContext.scrollBy).toHaveBeenCalledExactlyOnceWith(0, 271)
    })

    // @requirement PRODUCT.md §20.8
    it('reveals the caret of an oversized first row that already shows its start', () => {
      const { scrollBy, place } = mountRow({ height: 900, scrollTop: 0 })

      place(60, true, undefined, () => new DOMRect(0, 700, 400, 20))

      expect(scrollBy).toHaveBeenCalledExactlyOnceWith(0, 115)

      place(60, true, undefined, () => new DOMRect(0, 300, 400, 20))

      expect(scrollBy).toHaveBeenCalledOnce()
    })

    it.each([
      { lineTop: 100, scroll: -70 },
      { lineTop: 595.5, scroll: -14 },
      { lineTop: 610, scroll: undefined },
      { lineTop: 650, scroll: -70 },
    ])('limits oversized row snapping to protect an already visible line at $lineTop', ({ lineTop, scroll }) => {
      const { scrollBy, place } = mountRow({ height: 900, scrollTop: 70 })

      place(5, false, () => new DOMRect(0, lineTop, 400, 20))

      if (scroll === undefined) expect(scrollBy).not.toHaveBeenCalled()
      else expect(scrollBy).toHaveBeenCalledExactlyOnceWith(0, scroll)
    })

    it('leaves a fully visible element alone, even one inside the margin', () => {
      const { scrollBy, place } = mountRow()

      place(100)
      place(30)
      place(610)

      expect(scrollBy).not.toHaveBeenCalled()
    })

    it('moves a nearby element by the smallest distance that leaves one row of context', () => {
      const { scrollBy, place } = mountRow()

      // Partly hidden under the toolbar: its top must end at 30 + 25.
      place(20)

      expect(scrollBy).toHaveBeenLastCalledWith(0, -35)

      // Just below the content area: its bottom must end at 630 - 25.
      place(630)

      expect(scrollBy).toHaveBeenLastCalledWith(0, 45)

      // Partly hidden at the bottom edge.
      place(620)

      expect(scrollBy).toHaveBeenLastCalledWith(0, 35)

      // Almost half a viewport away is still nearby.
      place(900)

      expect(scrollBy).toHaveBeenLastCalledWith(0, 315)

      place(-270)

      expect(scrollBy).toHaveBeenLastCalledWith(0, -325)
    })

    it('keeps one row of context around a fully visible element when asked to', () => {
      const { scrollBy, place } = mountRow()

      place(100, true)
      place(55, true)
      place(585, true)

      expect(scrollBy).not.toHaveBeenCalled()

      // Inside the top and bottom context zones: scroll just far enough to restore it.
      place(40, true)

      expect(scrollBy).toHaveBeenLastCalledWith(0, -15)

      place(600, true)

      expect(scrollBy).toHaveBeenLastCalledWith(0, 15)
    })

    it('does nothing for an element that is not laid out', () => {
      const { scrollBy, place } = mountRow({ height: 0 })

      place(-500, true)

      expect(scrollBy).not.toHaveBeenCalled()
    })

    it('centers an element more than half the content area away', () => {
      const { scrollBy, place } = mountRow()

      // 30 + (600 - 20) / 2 = 320 is the centered top.
      place(-1_160)

      expect(scrollBy).toHaveBeenLastCalledWith(0, -1_480)

      place(1_000)

      expect(scrollBy).toHaveBeenLastCalledWith(0, 680)
    })

    it('shrinks the context in a short content area and keeps the start of an element taller than it', () => {
      // A 60 high area keeps a quarter of it, 15: the bottom must end at 90 - 15.
      const short = mountRow({ area: { top: 30, bottom: 90 } })

      short.place(100)

      expect(short.scrollBy).toHaveBeenLastCalledWith(0, 45)

      document.body.replaceChildren()
      const taller = mountRow({ height: 700 })

      taller.place(100)

      expect(taller.scrollBy).toHaveBeenLastCalledWith(0, 45)
    })

    it('keeps the readable start of a near-fit or distant oversized row below the context', () => {
      const near = mountRow({ height: 570 })

      near.place(100, true)

      expect(near.scrollBy).toHaveBeenLastCalledWith(0, 45)

      near.place(55, true)

      expect(near.scrollBy).toHaveBeenLastCalledWith(0, 0)

      near.place(1500, true)

      expect(near.scrollBy).toHaveBeenLastCalledWith(0, 1445)
    })

    it('reaches the document start for an oversized first row and preserves its padding on retry', () => {
      const first = mountRow({ height: 700, scrollTop: 5000 })

      first.place(30 + 48 - 5000, true)

      expect(first.scrollBy).toHaveBeenLastCalledWith(0, -5000)

      document.body.replaceChildren()
      const retry = mountRow({ height: 700, scrollTop: 0 })

      retry.place(78, true)

      expect(retry.scrollBy).not.toHaveBeenCalled()
    })

    it('does not snap an oversized final row past its visible start', () => {
      const last = mountRow({ height: 570, scrollTop: 9000, scrollHeight: 10000 })

      last.place(480, true)

      // The desired target9435 is close to max9400, but start priority forbids the end snap.
      expect(last.scrollBy).toHaveBeenLastCalledWith(0, 425)
    })

    it('goes all the way to the document edge when the move ends within two rows of it', () => {
      // Moving up: 80 px scrolled, the move would stop at 80 - 35 = 45 < 50, so it reaches 0.
      const top = mountRow({ scrollTop: 80 })

      top.place(20)

      expect(top.scrollBy).toHaveBeenLastCalledWith(0, -80)

      top.place(-1_160)

      expect(top.scrollBy).toHaveBeenLastCalledWith(0, -80)

      document.body.replaceChildren()
      // Moving down: the end is at 9 400 and the move would stop at 9 385, within two rows of it.
      const bottom = mountRow({ scrollTop: 9_340, scrollHeight: 10_000 })

      bottom.place(630)

      expect(bottom.scrollBy).toHaveBeenLastCalledWith(0, 60)

      document.body.replaceChildren()
      // Farther from the edge than that, the move is exact.
      const far = mountRow({ scrollTop: 200 })

      far.place(20)

      expect(far.scrollBy).toHaveBeenLastCalledWith(0, -35)
    })

    it('never snaps against the direction of travel', () => {
      // Scrolled to the very start and moving down by 45: the target 45 is within two rows of the
      // start, but the move must go down, not back to 0.
      const top = mountRow({ scrollTop: 0 })

      top.place(630)

      expect(top.scrollBy).toHaveBeenLastCalledWith(0, 45)

      document.body.replaceChildren()
      // Scrolled to the very end and moving up by 35.
      const bottom = mountRow({ scrollTop: 9_400 })

      bottom.place(20)

      expect(bottom.scrollBy).toHaveBeenLastCalledWith(0, -35)
    })
  })

  it('keeps one one-line row of context, capped for a short content area', () => {
    expect(contextMargin(20, 600)).toBe(25)
    expect(contextMargin(80, 600)).toBe(25)
    expect(contextMargin(20, 60)).toBe(15)
    expect(contextMargin(700, 600)).toBe(25)
  })

  it('reads the single-line height from CSS and refreshes it after a layout change', () => {
    document.documentElement.style.setProperty('--node-row-min-height', '30px')

    refreshViewportContext()

    expect(contextMargin(20, 600)).toBe(30)

    document.documentElement.style.setProperty('--node-row-min-height', '35px')

    expect(contextMargin(20, 600)).toBe(30)

    refreshViewportContext()

    expect(contextMargin(20, 600)).toBe(35)
  })

  it('reports whether the content area is scrolled to its start or end', () => {
    expect(viewportScrollEdges()).toEqual({ atStart: true, atEnd: true })

    const element = mountScroller({ top: 30, bottom: 630 })
    const metrics = (scrollTop: number): void => {
      Object.defineProperties(element, {
        scrollTop: { value: scrollTop, configurable: true },
        scrollHeight: { value: 1_000, configurable: true },
        clientHeight: { value: 600, configurable: true },
      })
    }

    metrics(0)

    expect(viewportScrollEdges()).toEqual({ atStart: true, atEnd: false })

    metrics(200)

    expect(viewportScrollEdges()).toEqual({ atStart: false, atEnd: false })

    metrics(400)

    expect(viewportScrollEdges()).toEqual({ atStart: false, atEnd: true })
  })

  it('observes the scrolled content rather than the fixed-size container', () => {
    const element = mountScroller({ top: 30, bottom: 700 })

    expect(viewportContent()).toBe(element.firstElementChild)
  })

  it('reports scrolling of the content area and the window, but not of other elements', () => {
    const element = mountScroller({ top: 30, bottom: 700 })
    const other = document.createElement('textarea')
    document.body.append(other)
    const listener = vi.fn()
    const unsubscribe = onViewportScroll(listener)

    element.dispatchEvent(new Event('scroll'))

    expect(listener).toHaveBeenCalledTimes(1)

    globalThis.dispatchEvent(new Event('scroll'))

    expect(listener).toHaveBeenCalledTimes(2)

    other.dispatchEvent(new Event('scroll'))

    expect(listener).toHaveBeenCalledTimes(2)

    unsubscribe()
    element.dispatchEvent(new Event('scroll'))

    expect(listener).toHaveBeenCalledTimes(2)
  })
})
