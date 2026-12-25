// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createViewportReveal } from './viewport-reveal'
import {
  alignRowAt,
  centerRectInViewport,
  notifyViewportLayout,
  revealInViewport,
  revealRectInViewport,
} from './scroll-viewport'
import { caretFocusMark, caretLineIsBetween, caretLineRect } from './editor-dom'

vi.mock('./editor-dom', () => ({
  // Without a mark, a caret key counts as one that moved the focus.
  caretFocusMark: vi.fn(),
  caretLineIsBetween: vi.fn(),
  // The character before a caret that ends its line tells the line.
  caretLineOffset: vi.fn((_input: HTMLElement, atLineEnd: boolean) => (atLineEnd ? 7 : 8)),
  caretLineRect: vi.fn(() => new DOMRect(0, 700, 400, 20)),
  getSelectionEndpoints: vi.fn(() => ({ anchor: 7, focus: 8 })),
}))

vi.mock('./scroll-viewport', async (original) => ({
  ...(await original<typeof import('./scroll-viewport')>()),
  revealInViewport: vi.fn(),
  revealRectInViewport: vi.fn(),
  centerRectInViewport: vi.fn(),
  alignRowAt: vi.fn(),
}))

let notify: () => void
let observed: Set<Element>
let dispose: () => void

beforeEach(() => {
  observed = new Set()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        notify = callback
      }
      observe(element: Element) {
        observed.add(element)
      }
      disconnect() {
        observed.clear()
      }
    },
  )
})

afterEach(() => {
  dispose?.()
  vi.useRealTimers()
  document.body.replaceChildren()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

function fixture() {
  const viewport = document.createElement('div')
  viewport.className = 'scroll-viewport'
  Object.defineProperties(viewport, {
    scrollTop: { value: 1000, writable: true },
    scrollHeight: { value: 10000, writable: true },
    clientHeight: { value: 600 },
  })
  const content = document.createElement('section')
  const row = document.createElement('div')
  content.append(row)
  viewport.append(content)
  document.body.append(viewport)
  const reveal = createViewportReveal()
  dispose = reveal.mount()
  return { viewport, content, row, reveal }
}

/** A native End scroll whose animation has just started. */
function keyScroll() {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] })
  const mounted = fixture()
  const { viewport } = mounted
  const scrollTo = vi.fn()
  viewport.scrollTo = scrollTo
  const move = (top: number) => {
    viewport.scrollTop = top
    viewport.dispatchEvent(new Event('scroll'))
  }
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
  return { ...mounted, move, scrollTo }
}

describe('viewport reveal lifecycle', () => {
  it('reveals new text focus after the matching mouse release settles', () => {
    vi.useFakeTimers()
    const { row, reveal } = fixture()
    const input = document.createElement('div')
    input.className = 'node-input'
    input.tabIndex = 0
    row.append(input)

    input.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', pointerId: 1 }))
    input.focus()
    reveal.begin(row, false, () => true)
    notifyViewportLayout()
    row.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 2 }))
    vi.advanceTimersToNextFrame()

    expect(revealInViewport).not.toHaveBeenCalled()

    row.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }))
    notifyViewportLayout()

    expect(revealInViewport).not.toHaveBeenCalled()

    vi.advanceTimersToNextFrame()

    expect(revealInViewport).toHaveBeenCalledExactlyOnceWith(row, false, expect.any(Function))
    vi.mocked(revealInViewport).mock.calls[0]![2]!()
    expect(caretLineRect).toHaveBeenCalledExactlyOnceWith(input, 7)

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true }))
    notifyViewportLayout()

    expect(revealInViewport).toHaveBeenCalledOnce()
  })

  it.each([
    'pointercancel',
    'blur',
    'focusout',
    'contextmenu',
    'keyboard',
    'wheel',
    'manual scroll',
    'stale focus',
    'unmount',
  ])('discards a deferred text reveal after %s', (interruption) => {
    vi.useFakeTimers()
    const { row, reveal, viewport } = fixture()
    const input = document.createElement('div')
    input.className = 'node-input'
    input.tabIndex = 0
    row.append(input)
    let current = true
    input.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', pointerId: 1 }))
    input.focus()
    reveal.begin(row, false, () => current)

    if (interruption === 'pointercancel')
      input.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 1 }))
    else if (interruption === 'blur') window.dispatchEvent(new Event('blur'))
    else if (interruption === 'focusout') input.blur()
    else if (interruption === 'contextmenu') input.dispatchEvent(new Event('contextmenu', { bubbles: true }))
    else if (interruption === 'keyboard') input.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }))
    else if (interruption === 'wheel') input.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
    else if (interruption === 'manual scroll') viewport.scrollTop += 25
    else if (interruption === 'stale focus') current = false
    input.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }))
    if (interruption === 'unmount') dispose()
    vi.advanceTimersToNextFrame()

    expect(revealInViewport).not.toHaveBeenCalled()
    if (interruption !== 'unmount') {
      const next = document.createElement('div')
      viewport.append(next)
      reveal.begin(next, true, () => true)

      expect(revealInViewport).toHaveBeenCalledExactlyOnceWith(next, true)
    }
  })

  it.each(['wheel', 'ArrowLeft'])('keeps a Search match reveal through layout until %s takes over', (action) => {
    const { viewport, row, reveal } = fixture()
    viewport.getBoundingClientRect = () => new DOMRect(0, 0, 400, 600)
    row.className = 'node-row'
    let height = 60
    row.getBoundingClientRect = () => new DOMRect(0, 700, 400, height)
    const input = document.createElement('textarea')
    input.className = 'node-input'
    row.append(input)

    reveal.beginLine(
      () => input,
      80,
      () => true,
      { rowIfFits: '.node-row', keepContext: false },
    )

    expect(revealRectInViewport).toHaveBeenLastCalledWith(new DOMRect(0, 700, 400, 60), false, row)
    expect(caretLineRect).not.toHaveBeenCalled()
    expect(observed.has(row)).toBe(true)

    height = 590
    notify()

    expect(caretLineRect).toHaveBeenCalledOnce()
    expect(caretLineRect).toHaveBeenCalledWith(input, 80)
    expect(revealRectInViewport).toHaveBeenLastCalledWith(new DOMRect(0, 700, 400, 20), false, input)

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', metaKey: true, bubbles: true }))
    notifyViewportLayout()

    expect(revealRectInViewport).toHaveBeenCalledTimes(3)

    if (action === 'wheel') viewport.dispatchEvent(new Event('wheel', { bubbles: true }))
    else input.dispatchEvent(new KeyboardEvent('keydown', { key: action, bubbles: true }))
    notifyViewportLayout()

    expect(revealRectInViewport).toHaveBeenCalledTimes(3)
    expect(observed.size).toBe(0)
  })

  it.each([
    { height: 600, expected: new DOMRect(0, 700, 400, 220) },
    { height: 260, expected: new DOMRect(14, 740, 180, 180) },
  ])('reveals the terminal image in a tall row with $height pixels available', ({ height, expected }) => {
    const { viewport, row, reveal } = fixture()
    viewport.getBoundingClientRect = () => new DOMRect(0, 0, 400, height)
    row.className = 'node-row'
    row.getBoundingClientRect = () => new DOMRect(0, 100, 400, 820)
    const input = document.createElement('textarea')
    const attachment = document.createElement('button')
    attachment.className = 'attachment-button'
    attachment.getBoundingClientRect = () => new DOMRect(14, 740, 180, 180)
    row.append(input, attachment)

    reveal.beginLine(
      () => input,
      80,
      () => true,
      { rowIfFits: '.node-row', keepContext: true, attachment: true },
    )

    expect(caretLineRect).toHaveBeenCalledExactlyOnceWith(input, 80)
    expect(revealRectInViewport).toHaveBeenCalledExactlyOnceWith(expected, true, input)
  })

  it.each(['layout', 'resize', 'observer', 'scroll'])(
    'relinquishes an end jump before a %s correction even when content has grown',
    (signal) => {
      const { viewport, row, reveal } = fixture()
      reveal.beginRegion(
        row,
        () => new DOMRect(0, 700, 400, 200),
        () => true,
      )
      Object.defineProperty(viewport, 'scrollHeight', { value: 10100 })
      viewport.scrollTop = 9500

      if (signal === 'layout') notifyViewportLayout()
      else if (signal === 'resize') window.dispatchEvent(new Event('resize'))
      else if (signal === 'observer') notify()
      else viewport.dispatchEvent(new Event('scroll'))
      notifyViewportLayout()

      expect(centerRectInViewport).toHaveBeenCalledOnce()
      expect(observed.size).toBe(0)
    },
  )

  it.each([
    { extent: 10100, top: 1040 },
    { extent: 9900, top: 960 },
  ])('retains native anchoring within the content change: %j', ({ extent, top }) => {
    const { viewport, row, reveal } = fixture()
    reveal.begin(row, true, () => true)
    Object.defineProperty(viewport, 'scrollHeight', { value: extent })
    viewport.scrollTop = top

    notifyViewportLayout()

    expect(revealInViewport).toHaveBeenCalledTimes(2)
    expect(observed.size).toBe(3)
  })

  it('remeasures an opening region while layout settles and releases it on the next command', () => {
    const { row, reveal } = fixture()
    let region: DOMRect | undefined
    reveal.beginRegion(
      row,
      () => region,
      () => true,
    )

    expect(centerRectInViewport).not.toHaveBeenCalled()

    region = new DOMRect(0, 700, 400, 200)
    notifyViewportLayout()

    expect(centerRectInViewport).toHaveBeenLastCalledWith(region)
    expect(observed.size).toBe(3)

    region = new DOMRect(0, 700, 400, 300)
    notify()

    expect(centerRectInViewport).toHaveBeenLastCalledWith(region)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }))
    notifyViewportLayout()

    expect(centerRectInViewport).toHaveBeenCalledTimes(2)
    expect(observed.size).toBe(0)
    expect(revealInViewport).not.toHaveBeenCalled()
  })

  it('retains a line destination until its input mounts, then remeasures it on layout', () => {
    const { row, reveal } = fixture()
    const input: { current?: HTMLElement } = {}
    let current = true

    reveal.beginLine(
      () => input.current,
      80,
      () => current,
    )

    expect(reveal.hasLine()).toBe(true)
    expect(revealRectInViewport).not.toHaveBeenCalled()

    input.current = row

    reveal.correct()
    notifyViewportLayout()

    expect(caretLineRect).toHaveBeenLastCalledWith(row, 80)
    expect(revealRectInViewport).toHaveBeenCalledTimes(2)
    expect(revealRectInViewport).toHaveBeenLastCalledWith(new DOMRect(0, 700, 400, 20), true, row)
    expect(revealInViewport).not.toHaveBeenCalled()

    current = false

    expect(reveal.hasLine()).toBe(false)

    notify()

    expect(observed.size).toBe(0)
    expect(revealRectInViewport).toHaveBeenCalledTimes(2)
  })

  // @requirement PRODUCT.md §20.8
  it('reveals a line once on request and leaves later layout alone', () => {
    const { row, reveal } = fixture()

    reveal.beginLine(
      () => row,
      12,
      () => true,
      { once: true },
    )

    expect(caretLineRect).toHaveBeenLastCalledWith(row, 12)
    expect(revealRectInViewport).toHaveBeenCalledExactlyOnceWith(new DOMRect(0, 700, 400, 20), true, row)
    expect(reveal.hasLine()).toBe(false)

    notifyViewportLayout()

    expect(revealRectInViewport).toHaveBeenCalledOnce()
    expect(observed.size).toBe(0)
  })

  // @requirement PRODUCT.md §20.8
  it('offers the node rule the caret of the node, measured where the caret is at each correction', () => {
    const { row, reveal } = fixture()
    const input = row.appendChild(document.createElement('textarea'))
    const image = row.appendChild(document.createElement('button'))
    image.className = 'attachment-button'
    vi.spyOn(image, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 720, 300, 9000))
    let caret: { input: HTMLElement; cursor: number; attachment: boolean } | undefined = {
      input,
      cursor: 12,
      attachment: false,
    }
    const offered = (): DOMRect | undefined => vi.mocked(revealInViewport).mock.lastCall![3]!()

    reveal.begin(
      row,
      true,
      () => true,
      () => caret,
    )

    expect(revealInViewport).toHaveBeenCalledExactlyOnceWith(row, true, undefined, expect.any(Function))
    // The policy measures the caret only for a node that cannot fit.
    expect(caretLineRect).not.toHaveBeenCalled()
    expect(offered()).toEqual(new DOMRect(0, 700, 400, 20))
    expect(caretLineRect).toHaveBeenLastCalledWith(input, 12)

    caret = { input, cursor: 30, attachment: true }
    notifyViewportLayout()

    // An image that cannot fit with its last text line is the caret on its own.
    expect(revealInViewport).toHaveBeenCalledTimes(2)
    expect(offered()).toEqual(new DOMRect(0, 720, 300, 9000))
    expect(caretLineRect).toHaveBeenLastCalledWith(input, 30)

    caret = undefined

    expect(offered()).toBeUndefined()
  })

  // @requirement PRODUCT.md §7.1
  it('keeps a returning row at its remembered top while layout settles until deliberate scrolling', () => {
    const { row, reveal } = fixture()

    reveal.beginAt(row, 420, () => true)

    expect(alignRowAt).toHaveBeenLastCalledWith(row, 420)
    expect(observed.size).toBe(3)

    notifyViewportLayout()
    notify()

    expect(alignRowAt).toHaveBeenCalledTimes(3)
    expect(revealInViewport).not.toHaveBeenCalled()

    document.dispatchEvent(new Event('wheel'))
    notifyViewportLayout()

    expect(alignRowAt).toHaveBeenCalledTimes(3)
    expect(observed.size).toBe(0)
  })

  it('replaces a line destination and relinquishes it on deliberate scrolling', () => {
    const { row, reveal } = fixture()

    reveal.beginLine(
      () => row,
      0,
      () => true,
    )
    reveal.beginLine(
      () => row,
      40,
      () => true,
    )

    expect(caretLineRect).toHaveBeenLastCalledWith(row, 40)

    document.dispatchEvent(new Event('wheel'))

    expect(reveal.hasLine()).toBe(false)

    notifyViewportLayout()

    expect(revealRectInViewport).toHaveBeenCalledTimes(2)

    reveal.begin(row, true, () => true)

    expect(reveal.hasLine()).toBe(false)
    expect(revealInViewport).toHaveBeenCalledOnce()
  })

  it('observes only destination, content and viewport and reapplies policy without moving focus', () => {
    const { row, content, viewport, reveal } = fixture()
    const active = document.activeElement

    reveal.begin(row, true, () => true)

    expect(observed).toEqual(new Set([row, content, viewport]))

    notify()
    notifyViewportLayout()

    expect(revealInViewport).toHaveBeenCalledTimes(3)
    expect(revealInViewport).toHaveBeenLastCalledWith(row, true)
    expect(document.activeElement).toBe(active)
  })

  it('preserves pointer visibility policy on later image growth', () => {
    const { row, reveal } = fixture()

    reveal.begin(row, false, () => true)
    notify()

    expect(revealInViewport).toHaveBeenLastCalledWith(row, false)
  })

  it.each(['wheel', 'touchstart', 'pointerdown'])('relinquishes correction after %s', (type) => {
    const { row, reveal } = fixture()

    reveal.begin(row, true, () => true)
    document.dispatchEvent(new Event(type))

    notify()
    notifyViewportLayout()

    expect(revealInViewport).toHaveBeenCalledOnce()
    expect(observed.size).toBe(0)
  })

  it.each(['PageDown', 'PageUp', 'Home', 'End'])('relinquishes correction for native %s scrolling', (key) => {
    const { row, reveal } = fixture()

    reveal.begin(row, true, () => true)
    document.dispatchEvent(new KeyboardEvent('keydown', { key }))

    notify()

    expect(revealInViewport).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §20.8
  it('stops a native key scroll and reveals the latest destination once the content rests', () => {
    const { move, row, content, reveal, scrollTo } = keyScroll()
    const next = document.createElement('div')
    content.append(next)

    reveal.begin(row, true, () => true)

    expect(scrollTo).toHaveBeenLastCalledWith({ top: 1000, behavior: 'smooth' })

    move(1400)
    vi.advanceTimersToNextFrame()

    expect(scrollTo).toHaveBeenLastCalledWith({ top: 1400, behavior: 'smooth' })

    vi.advanceTimersToNextFrame()
    // A focus change drops the old destination before it sets its own.
    reveal.cancel()
    reveal.begin(next, true, () => true)

    expect(revealInViewport).not.toHaveBeenCalled()

    vi.advanceTimersToNextFrame()

    expect(revealInViewport).toHaveBeenCalledExactlyOnceWith(next, true)

    // The scroll belongs to the user again.
    move(2000)

    expect(revealInViewport).toHaveBeenCalledOnce()
    expect(observed.size).toBe(0)

    reveal.begin(row, true, () => true)

    expect(revealInViewport).toHaveBeenCalledTimes(2)
    expect(scrollTo).toHaveBeenCalledTimes(2)
  })

  // @requirement PRODUCT.md §20.8
  it('reveals at once when a key scroll has already ended', () => {
    const { move, row, reveal, scrollTo } = keyScroll()
    vi.advanceTimersByTime(150)
    move(1400)
    vi.advanceTimersByTime(150)
    reveal.begin(row, true, () => true)

    // The content moved recently enough for the animation to go on.
    expect(scrollTo).toHaveBeenCalledOnce()
    expect(revealInViewport).not.toHaveBeenCalled()

    for (let frame = 0; frame < 3; frame += 1) vi.advanceTimersToNextFrame()
    vi.clearAllMocks()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
    vi.advanceTimersByTime(250)
    reveal.begin(row, true, () => true)

    expect(scrollTo).not.toHaveBeenCalled()
    expect(revealInViewport).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §20.8
  it('holds a visible node only while a key scrolls the content', () => {
    const { row, reveal } = keyScroll()
    reveal.holdDuringKeyScroll(row, () => true)
    for (let frame = 0; frame < 3; frame += 1) vi.advanceTimersToNextFrame()

    expect(revealInViewport).toHaveBeenCalledExactlyOnceWith(row, false)

    // Later geometry changes and an idle viewport leave the content in place.
    notifyViewportLayout()
    reveal.holdDuringKeyScroll(row, () => true)

    expect(observed.size).toBe(0)
    expect(revealInViewport).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §20.8
  it('ends a key scroll and shows the focused node when a press lands on its text', () => {
    const { row, scrollTo } = keyScroll()
    row.className = 'node-row'
    const input = document.createElement('div')
    input.className = 'node-input'
    input.tabIndex = 0
    row.append(input)
    input.focus()

    input.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', pointerId: 1 }))

    expect(scrollTo).toHaveBeenLastCalledWith({ top: 1000, behavior: 'smooth' })

    for (let frame = 0; frame < 3; frame += 1) vi.advanceTimersToNextFrame()

    // The node is shown after the release, as after any press on text.
    expect(revealInViewport).not.toHaveBeenCalled()

    input.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }))
    vi.advanceTimersToNextFrame()

    expect(revealInViewport).toHaveBeenCalledOnce()
    expect(vi.mocked(revealInViewport).mock.calls[0]!.slice(0, 2)).toEqual([row, false])

    // The scroll belongs to the user again.
    notifyViewportLayout()

    expect(revealInViewport).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §20.8
  it.each(['focused', 'other'])('leaves the content alone for a press on the %s node without a key scroll', (node) => {
    vi.useFakeTimers()
    const { viewport, row } = fixture()
    const scrollTo = vi.fn()
    viewport.scrollTo = scrollTo
    const input = document.createElement('div')
    input.className = 'node-input'
    input.tabIndex = 0
    row.append(input)
    if (node === 'focused') input.focus()

    input.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', pointerId: 1 }))
    input.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }))
    for (let frame = 0; frame < 3; frame += 1) vi.advanceTimersToNextFrame()

    expect(scrollTo).not.toHaveBeenCalled()
    expect(revealInViewport).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §20.8
  it('leaves a press on another node during a key scroll to the focus that follows it', () => {
    const { row, scrollTo } = keyScroll()
    const input = document.createElement('div')
    input.className = 'node-input'
    input.tabIndex = 0
    row.append(input)

    input.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', pointerId: 1 }))
    for (let frame = 0; frame < 3; frame += 1) vi.advanceTimersToNextFrame()

    expect(scrollTo).not.toHaveBeenCalled()
    expect(revealInViewport).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §20.8
  it.each(['wheel', 'touchstart', 'PageDown'])('drops a reveal that waits for a key scroll after %s', (input) => {
    const { row, reveal } = keyScroll()
    reveal.begin(row, true, () => true)

    document.dispatchEvent(
      input === 'PageDown' ? new KeyboardEvent('keydown', { key: input, bubbles: true }) : new Event(input),
    )
    for (let frame = 0; frame < 5; frame += 1) vi.advanceTimersToNextFrame()

    expect(revealInViewport).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §20.8
  it('leaves the scroll alone after a scrolling key that Tree handled', () => {
    const { viewport, row, reveal } = fixture()
    const scrollTo = vi.fn()
    viewport.scrollTo = scrollTo
    row.addEventListener('keydown', (event) => event.preventDefault())
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }))

    reveal.begin(row, true, () => true)

    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('does not cancel geometry settlement for a text key', () => {
    const { row, reveal } = fixture()

    reveal.begin(row, true, () => true)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'h' }))

    notify()

    expect(revealInViewport).toHaveBeenCalledTimes(2)
  })

  it('stops stale or disconnected destination corrections', () => {
    const { row, reveal } = fixture()
    let current = true

    reveal.begin(row, true, () => current)
    current = false

    notify()

    expect(revealInViewport).toHaveBeenCalledOnce()
    expect(observed.size).toBe(0)

    reveal.begin(row, true, () => true)
    row.remove()
    notify()

    expect(revealInViewport).toHaveBeenCalledTimes(2)
  })

  it('replaces the previous destination and stops explicitly preserved viewport motions', () => {
    const { content, row, reveal } = fixture()
    const other = document.createElement('div')

    content.append(other)
    reveal.begin(row, true, () => true)
    reveal.begin(other, false, () => true)

    expect(observed.has(row)).toBe(false)

    notify()

    expect(revealInViewport).toHaveBeenLastCalledWith(other, false)

    reveal.cancel()
    notify()
    notifyViewportLayout()

    expect(revealInViewport).toHaveBeenCalledTimes(3)
  })

  it('distinguishes own scrolling, native anchoring and deliberate offset changes', () => {
    const { viewport, row, reveal } = fixture()

    reveal.begin(row, true, () => true)
    viewport.dispatchEvent(new Event('scroll'))

    expect(revealInViewport).toHaveBeenCalledOnce()

    Object.defineProperty(viewport, 'scrollHeight', { value: 10100 })
    viewport.scrollTop = 1100

    viewport.dispatchEvent(new Event('scroll'))

    expect(revealInViewport).toHaveBeenCalledTimes(2)

    viewport.scrollTop = 1300

    viewport.dispatchEvent(new Event('scroll'))
    notify()

    expect(revealInViewport).toHaveBeenCalledTimes(2)
    expect(observed.size).toBe(0)
  })

  it('handles viewport resize and removes every subscription on cleanup', () => {
    const { viewport, row, reveal } = fixture()

    reveal.begin(row, true, () => true)
    window.dispatchEvent(new Event('resize'))

    expect(revealInViewport).toHaveBeenCalledTimes(2)

    dispose()
    notify()
    notifyViewportLayout()
    window.dispatchEvent(new Event('resize'))
    viewport.dispatchEvent(new Event('scroll'))

    expect(revealInViewport).toHaveBeenCalledTimes(2)
  })

  it('still reveals immediately without ResizeObserver support', () => {
    vi.stubGlobal('ResizeObserver', undefined)
    const { row, reveal } = fixture()

    reveal.begin(row, true, () => true)

    expect(revealInViewport).toHaveBeenCalledOnce()
  })
})

// @requirement PRODUCT.md §20.8
describe('caret that a key moves without a reveal', () => {
  afterEach(() => {
    vi.mocked(caretFocusMark).mockReset()
    vi.mocked(caretLineIsBetween).mockReset()
    vi.mocked(caretLineRect).mockReset()
    vi.mocked(caretLineRect).mockImplementation(() => new DOMRect(0, 700, 400, 20))
  })

  function editing() {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    // By default the hit tests find the caret line inside a context.
    vi.mocked(caretLineIsBetween).mockReturnValue(false)
    const mounted = fixture()
    const input = document.createElement('div')
    input.className = 'node-input'
    input.tabIndex = 0
    mounted.row.append(input)
    input.focus()
    // The content area spans 0 to 600 px. The editor reaches into the context of its bottom edge.
    mounted.viewport.getBoundingClientRect = () => new DOMRect(0, 0, 400, 600)
    let bounds = new DOMRect(0, 300, 400, 290)
    input.getBoundingClientRect = () => bounds
    const place = (top: number, height: number) => {
      bounds = new DOMRect(0, top, 400, height)
    }
    const type = () => input.dispatchEvent(new Event('input', { bubbles: true }))
    return { ...mounted, input, type, place }
  }

  it.each(['typed text', 'an arrow that the editor handles', 'a Control caret key'])(
    'gives the caret line its context in the frame that follows %s',
    (cause) => {
      const { input, type } = editing()

      if (cause === 'typed text') type()
      else if (cause === 'a Control caret key')
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true, bubbles: true }))
      else input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))

      expect(revealRectInViewport).not.toHaveBeenCalled()

      vi.advanceTimersToNextFrame()

      // The line is clear only between one row below the top edge and one row above the bottom edge.
      expect(caretLineIsBetween).toHaveBeenCalledExactlyOnceWith(input, 25, 575, false)
      expect(caretLineRect).toHaveBeenCalledExactlyOnceWith(input, 8)
      const line = vi.mocked(caretLineRect).mock.results[0]!.value
      expect(revealRectInViewport).toHaveBeenCalledExactlyOnceWith(line, true, input)

      // The reveal is over: a later frame or layout change leaves the content alone.
      vi.advanceTimersToNextFrame()
      notifyViewportLayout()

      expect(revealRectInViewport).toHaveBeenCalledOnce()
    },
  )

  it.each([
    { keys: 'Cmd+Right', key: 'ArrowRight', metaKey: true, shiftKey: false, atLineEnd: true },
    { keys: 'Shift+Cmd+Right', key: 'ArrowRight', metaKey: true, shiftKey: true, atLineEnd: true },
    { keys: 'Right', key: 'ArrowRight', metaKey: false, shiftKey: false, atLineEnd: false },
    { keys: 'Cmd+Left', key: 'ArrowLeft', metaKey: true, shiftKey: false, atLineEnd: false },
  ])('tells the line check whether $keys moved the caret to the end of its line', ({ atLineEnd, ...key }) => {
    const { input } = editing()

    input.dispatchEvent(new KeyboardEvent('keydown', { ...key, bubbles: true }))
    vi.advanceTimersToNextFrame()

    expect(caretLineIsBetween).toHaveBeenCalledExactlyOnceWith(input, 25, 575, atLineEnd)
    // The reveal measures the same line as the check: the one that the caret ends, not the next one.
    expect(caretLineRect).toHaveBeenCalledExactlyOnceWith(input, atLineEnd ? 7 : 8)
  })

  it('measures the line that the caret ends when a native scrolling key still runs', () => {
    const { input } = editing()

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', metaKey: true, bubbles: true }))
    vi.advanceTimersToNextFrame()

    expect(caretLineRect).not.toHaveBeenCalled()

    // The reveal follows once the content has stood still for two frames.
    vi.advanceTimersToNextFrame()
    vi.advanceTimersToNextFrame()

    expect(caretLineIsBetween).not.toHaveBeenCalled()
    expect(caretLineRect).toHaveBeenCalledExactlyOnceWith(input, 7)
  })

  /** The focus of a selection that ends at offset 8. */
  const focusAt = (input: HTMLElement, change: Partial<ReturnType<typeof caretFocusMark>> = {}) => ({
    node: input,
    offset: 8,
    collapsed: false,
    ...change,
  })

  it('leaves the content alone after a caret key that left the focus where it was', () => {
    const { input } = editing()
    // Shift+Cmd+Left grows a forward selection at its start: the focus stays.
    vi.mocked(caretFocusMark).mockReturnValue(focusAt(input))

    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', metaKey: true, shiftKey: true, bubbles: true }),
    )
    vi.advanceTimersToNextFrame()

    expect(caretFocusMark).toHaveBeenCalledTimes(2)
    expect(caretLineIsBetween).not.toHaveBeenCalled()
    expect(revealRectInViewport).not.toHaveBeenCalled()
  })

  it.each([
    { moved: 'to another offset', now: { offset: 9 } },
    { moved: 'to another node', now: { node: document.createTextNode('') } },
    // Right Arrow collapses a forward selection onto its focus and places a caret there.
    { moved: 'by collapsing the selection onto it', now: { collapsed: true } },
  ])('checks the line after a caret key that moved the focus $moved', ({ now }) => {
    const { input } = editing()
    vi.mocked(caretFocusMark).mockReturnValueOnce(focusAt(input)).mockReturnValueOnce(focusAt(input, now))

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    vi.advanceTimersToNextFrame()

    expect(revealRectInViewport).toHaveBeenCalledOnce()
  })

  it('compares the focus with where it was before the first of several caret keys of one frame', () => {
    const { input } = editing()
    // The first key moves the focus from 8 to 9, and the second leaves it there.
    vi.mocked(caretFocusMark)
      .mockReturnValueOnce(focusAt(input))
      .mockReturnValue(focusAt(input, { offset: 9 }))

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    vi.advanceTimersToNextFrame()

    expect(revealRectInViewport).toHaveBeenCalledOnce()
  })

  it.each(['after', 'before'])(
    'checks the line of text typed %s a caret key of the same frame that left the focus in place',
    (order) => {
      const { input, type } = editing()
      vi.mocked(caretFocusMark).mockReturnValue(focusAt(input))

      if (order === 'before') type()
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
      if (order === 'after') type()
      vi.advanceTimersToNextFrame()

      expect(revealRectInViewport).toHaveBeenCalledOnce()
    },
  )

  it('forgets the end of the line when typed text follows in the same frame', () => {
    const { input, type } = editing()

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', metaKey: true, bubbles: true }))
    type()
    vi.advanceTimersToNextFrame()

    expect(caretLineIsBetween).toHaveBeenCalledExactlyOnceWith(input, 25, 575, false)
  })

  it('checks once for several keys of one frame', () => {
    const { type } = editing()

    type()
    type()
    type()
    vi.advanceTimersToNextFrame()

    expect(revealRectInViewport).toHaveBeenCalledOnce()
  })

  it.each([
    { edge: 'the top context', top: 10, height: 100, measured: true },
    { edge: 'both contexts', top: -400, height: 1400, measured: true },
    { edge: 'neither context', top: 100, height: 400, measured: false },
    { edge: 'neither context, by exactly one row', top: 25, height: 550, measured: false },
  ])('looks for the caret line only in an editor that reaches into a context: $edge', ({ top, height, measured }) => {
    const { type, place } = editing()
    place(top, height)

    type()
    vi.advanceTimersToNextFrame()

    expect(vi.mocked(caretLineIsBetween).mock.calls).toHaveLength(measured ? 1 : 0)
    expect(vi.mocked(caretLineRect).mock.calls).toHaveLength(measured ? 1 : 0)
    expect(vi.mocked(revealRectInViewport).mock.calls).toHaveLength(measured ? 1 : 0)
  })

  it('leaves a caret line that lies between the contexts alone without measuring it', () => {
    const { type } = editing()
    vi.mocked(caretLineIsBetween).mockReturnValue(true)

    type()
    vi.advanceTimersToNextFrame()

    expect(caretLineIsBetween).toHaveBeenCalledOnce()
    expect(caretLineRect).not.toHaveBeenCalled()
    expect(revealRectInViewport).not.toHaveBeenCalled()
  })

  it.each([
    { line: 'between the contexts', top: 300, revealed: false },
    { line: 'resting on both contexts', top: 25, height: 550, revealed: false },
    { line: 'inside the bottom context', top: 560, revealed: true },
    { line: 'inside the top context', top: 20, revealed: true },
  ])('measures the line when the hit tests cannot tell: $line', ({ top, height = 20, revealed }) => {
    const { row, reveal, input, type } = editing()
    vi.mocked(caretLineIsBetween).mockReturnValue(undefined)
    vi.mocked(caretLineRect).mockImplementation(() => new DOMRect(0, top, 400, height))
    reveal.begin(row, true, () => true)

    type()
    vi.advanceTimersToNextFrame()

    expect(caretLineRect).toHaveBeenCalledWith(input, 8)
    expect(vi.mocked(revealRectInViewport).mock.calls).toHaveLength(revealed ? 1 : 0)

    // A reveal that is still current stays in charge unless the line needed its own.
    notifyViewportLayout()

    expect(revealInViewport).toHaveBeenCalledTimes(revealed ? 1 : 2)
  })

  it('reveals the caret of the editor that replaced the one that was typed in', () => {
    const { row, input, type } = editing()
    const replacement = document.createElement('div')
    replacement.className = 'node-input'
    replacement.tabIndex = 0
    replacement.getBoundingClientRect = () => new DOMRect(0, 300, 400, 290)

    type()
    input.replaceWith(replacement)
    replacement.focus()
    vi.advanceTimersToNextFrame()

    expect(row.contains(replacement)).toBe(true)
    expect(caretLineRect).toHaveBeenCalledExactlyOnceWith(replacement, 8)
  })

  it.each([
    'no key',
    'a wheel scroll',
    'a pointer press',
    'a native scrolling key',
    'an arrow that a command took',
    'a Command shortcut',
    'a key that neither types nor moves the caret',
    'a key outside a node editor',
    'lost focus',
    'another viewport',
    'a reveal of a command',
    'unmount',
  ])('leaves the content alone after %s', (interruption) => {
    const { viewport, row, reveal, input, type } = editing()
    const prevented = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })
    prevented.preventDefault()

    if (interruption === 'an arrow that a command took') input.dispatchEvent(prevented)
    else if (interruption === 'a Command shortcut')
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, metaKey: true, bubbles: true }))
    else if (interruption === 'a key that neither types nor moves the caret')
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true }))
    else if (interruption === 'a key outside a node editor')
      viewport.dispatchEvent(new Event('input', { bubbles: true }))
    else if (interruption !== 'no key') type()
    if (interruption === 'a wheel scroll') document.dispatchEvent(new Event('wheel'))
    if (interruption === 'a pointer press') viewport.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    if (interruption === 'a native scrolling key')
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }))
    if (interruption === 'lost focus') input.blur()
    if (interruption === 'another viewport') {
      document.body.append(input)
      input.focus()
      expect(document.activeElement).toBe(input)
    }
    if (interruption === 'a reveal of a command') reveal.begin(row, true, () => true)
    if (interruption === 'unmount') dispose()
    vi.advanceTimersToNextFrame()

    expect(caretLineIsBetween).not.toHaveBeenCalled()
    expect(caretLineRect).not.toHaveBeenCalled()
    expect(revealRectInViewport).not.toHaveBeenCalled()
  })

  it('leaves a reveal that is still current in charge while the caret line is clear', () => {
    const { row, reveal, type } = editing()
    vi.mocked(caretLineIsBetween).mockReturnValue(true)
    reveal.begin(row, true, () => true)

    type()
    vi.advanceTimersToNextFrame()
    notifyViewportLayout()

    expect(revealInViewport).toHaveBeenCalledTimes(2)
    expect(revealRectInViewport).not.toHaveBeenCalled()
  })

  it.each(['still current', 'no longer current'])(
    'replaces a reveal that is %s when the caret line is not clear',
    (state) => {
      vi.mocked(caretLineIsBetween).mockReturnValue(false)
      const { row, reveal, input, type } = editing()
      let current = true
      reveal.begin(row, true, () => current)
      current = state === 'still current'

      type()
      vi.advanceTimersToNextFrame()

      expect(revealRectInViewport).toHaveBeenCalledExactlyOnceWith(expect.any(DOMRect), true, input)

      notifyViewportLayout()

      expect(revealInViewport).toHaveBeenCalledOnce()
    },
  )

  it('ends the animation of a native scrolling key that would carry the typed line away', () => {
    const { viewport, input, type, place } = editing()
    const scrollTo = vi.fn()
    viewport.scrollTo = scrollTo
    place(100, 400)

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
    type()
    vi.advanceTimersToNextFrame()

    expect(scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'smooth' })
    expect(caretLineIsBetween).not.toHaveBeenCalled()
  })
})
