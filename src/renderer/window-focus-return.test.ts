// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { getSelectionEndpoints, setSelectionRange } from './editor-dom'
import { installWindowFocusReturn, isInitialFocusTarget } from './window-focus-return'

let stop: (() => void) | undefined

afterEach(() => {
  stop?.()
  stop = undefined
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

function layout(): { topLevel: HTMLButtonElement; editor: HTMLTextAreaElement; other: HTMLTextAreaElement } {
  const topLevel = document.createElement('button')
  topLevel.textContent = 'Top level'
  const editor = document.createElement('textarea')
  editor.className = 'node-input'
  editor.value = 'alpha beta'
  const other = document.createElement('textarea')
  other.className = 'node-input'
  other.value = 'gamma'
  document.body.append(topLevel, editor, other)
  stop = installWindowFocusReturn(window)
  return { topLevel, editor, other }
}

function leaveWindow(): void {
  window.dispatchEvent(new FocusEvent('blur'))
}

function returnToWindow(initialFocus?: HTMLElement): void {
  initialFocus?.focus()
  window.dispatchEvent(new FocusEvent('focus'))
}

it.each([false, true])('returns to the left editor and its selection after initial focus (rich: %s)', (rich) => {
  const { topLevel } = layout()
  const editor = document.createElement(rich ? 'div' : 'textarea')
  editor.className = 'node-input'
  editor.tabIndex = 0
  if (editor instanceof HTMLTextAreaElement) editor.value = 'alpha beta'
  else editor.textContent = 'alpha beta'
  document.body.append(editor)
  editor.focus()
  setSelectionRange(editor, 7, 6)
  leaveWindow()

  if (rich) getSelection()?.removeAllRanges()
  returnToWindow(topLevel)

  expect(document.activeElement).toBe(editor)
  expect(getSelectionEndpoints(editor)).toEqual({ anchor: 7, focus: 6 })
})

it('does not refocus an element that kept focus', () => {
  const { editor } = layout()
  editor.focus()
  let focusEvents = 0
  editor.addEventListener('focus', () => focusEvents++)
  leaveWindow()

  returnToWindow()

  expect(document.activeElement).toBe(editor)
  expect(focusEvents).toBe(0)
})

function searchInput(): HTMLInputElement {
  const input = document.createElement('input')
  input.type = 'search'
  input.value = 'diagram'
  document.body.append(input)
  stop = installWindowFocusReturn(window)
  input.focus()
  return input
}

it.each([
  [0, 0, 'none'],
  [4, 4, 'none'],
  [7, 7, 'none'],
  [1, 5, 'forward'],
  [4, 7, 'backward'],
  [0, 7, 'backward'],
] as const)('keeps the initial field selection while inactive (%i to %i, %s)', (start, end, direction) => {
  const input = searchInput()
  input.setSelectionRange(start, end, direction)
  leaveWindow()

  input.select()
  input.dispatchEvent(new Event('select'))

  expect([input.selectionStart, input.selectionEnd, input.selectionDirection]).toEqual([start, end, direction])

  // Hiding the already inactive application applies initial focus again on show.
  input.select()
  returnToWindow()

  expect(document.activeElement).toBe(input)
  expect([input.selectionStart, input.selectionEnd, input.selectionDirection]).toEqual([start, end, direction])
})

it('does not rewrite an already restored full selection on its own select event', () => {
  const input = searchInput()
  input.setSelectionRange(0, 7, 'backward')
  leaveWindow()
  input.select()
  const write = vi.spyOn(input, 'setSelectionRange')

  input.dispatchEvent(new Event('select'))
  input.dispatchEvent(new Event('select'))
  returnToWindow()

  expect(write).toHaveBeenCalledTimes(1)
  expect(input.selectionDirection).toBe('backward')
})

it('restores a caret when the window returns before the native select event', () => {
  const input = searchInput()
  input.setSelectionRange(4, 4)
  leaveWindow()
  input.select()

  returnToWindow()

  expect([input.selectionStart, input.selectionEnd]).toEqual([4, 4])
  input.select()
  input.dispatchEvent(new Event('select'))
  expect([input.selectionStart, input.selectionEnd]).toEqual([0, 7])
})

it('keeps a new field selection or a changed value while inactive', () => {
  const input = searchInput()
  input.setSelectionRange(4, 4)
  leaveWindow()
  input.setSelectionRange(1, 3)

  returnToWindow()

  expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3])

  leaveWindow()
  input.value = 'another'
  input.select()
  returnToWindow()

  expect([input.selectionStart, input.selectionEnd]).toEqual([0, 7])
})

it('restores focus without overwriting a new selection when a different control gets initial focus', () => {
  const button = document.createElement('button')
  document.body.append(button)
  const input = searchInput()
  input.setSelectionRange(4, 4)
  leaveWindow()
  input.setSelectionRange(2, 5)

  returnToWindow(button)

  expect(document.activeElement).toBe(input)
  expect([input.selectionStart, input.selectionEnd]).toEqual([2, 5])
})

it('stops watching an input when disposed while inactive', () => {
  const input = searchInput()
  input.setSelectionRange(1, 1)
  leaveWindow()
  stop?.()

  input.select()
  input.dispatchEvent(new Event('select'))
  returnToWindow()

  expect([input.selectionStart, input.selectionEnd]).toEqual([0, 7])
})

it('keeps the visible portion of a field when Chromium resets it before window blur', () => {
  const input = searchInput()
  vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  input.scrollLeft = 180
  input.dispatchEvent(new FocusEvent('blur'))
  input.scrollLeft = 0

  leaveWindow()

  expect(input.scrollLeft).toBe(180)
  returnToWindow()
  expect(input.scrollLeft).toBe(180)
})

it('keeps a different element that the application focused while the window was inactive', () => {
  const { editor, other } = layout()
  editor.focus()
  leaveWindow()

  returnToWindow(other)

  expect(document.activeElement).toBe(other)
})

function scrolledList(outside = false) {
  const { topLevel, editor, other } = layout()
  const viewport = document.createElement('div')
  viewport.className = 'scroll-viewport'
  viewport.append(topLevel, editor, other)
  document.body.append(viewport)
  if (outside) viewport.after(editor)
  viewport.scrollTop = 900
  editor.focus()
  leaveWindow()
  return { viewport, first: topLevel, editor, other }
}

it('keeps the original list window when native initial focus tries to scroll to the first mounted control', () => {
  const { viewport, first, editor } = scrolledList()
  first.focus()
  viewport.scrollTop = 500

  viewport.dispatchEvent(new Event('scroll'))

  expect(viewport.scrollTop).toBe(900)
  returnToWindow()
  expect(document.activeElement).toBe(editor)
})

it('restores a native scroll when an outside field regains focus before the scroll event', () => {
  const { viewport, first, editor } = scrolledList(true)
  viewport.scrollTop = 500

  returnToWindow(first)

  expect(viewport.scrollTop).toBe(900)
  expect(document.activeElement).toBe(editor)
})

it('does not undo subsequent scrolling while the window is inactive', () => {
  const { viewport, first, editor } = scrolledList()
  first.focus()
  viewport.scrollTop = 500
  viewport.dispatchEvent(new Event('scroll'))

  viewport.scrollTop = 300
  viewport.dispatchEvent(new Event('scroll'))
  viewport.prepend(document.createElement('button'))
  returnToWindow()

  expect(viewport.scrollTop).toBe(300)
  expect(document.activeElement).toBe(editor)
})

it('allows an inactive wheel scroll when initial focus did not move the list', () => {
  const { viewport, first, editor } = scrolledList()
  first.focus()

  viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -50 }))
  viewport.scrollTop = 850
  viewport.dispatchEvent(new Event('scroll'))
  viewport.prepend(document.createElement('button'))
  returnToWindow()

  expect(viewport.scrollTop).toBe(850)
  expect(document.activeElement).toBe(editor)
})

it('keeps a deliberate focus change and scroll while the window is inactive', () => {
  const { viewport, other } = scrolledList()
  other.focus()
  viewport.scrollTop = 500

  viewport.dispatchEvent(new Event('scroll'))
  returnToWindow()

  expect(viewport.scrollTop).toBe(500)
  expect(document.activeElement).toBe(other)
})

it('stops watching the scrolled list on disposal', () => {
  const { viewport, first } = scrolledList()
  stop?.()
  first.focus()
  viewport.scrollTop = 500

  viewport.dispatchEvent(new Event('scroll'))

  expect(viewport.scrollTop).toBe(500)
})

it('returns to the left control within an open modal dialog', () => {
  const { editor } = layout()
  editor.focus()
  const dialog = document.createElement('dialog')
  dialog.setAttribute('open', '')
  const link = document.createElement('a')
  link.href = 'https://example.com'
  const close = document.createElement('button')
  dialog.append(link, close)
  document.body.append(dialog)
  close.focus()
  leaveWindow()

  returnToWindow(link)

  expect(document.activeElement).toBe(close)
})

it('returns within a modal prompt that precedes another open dialog in tree order', () => {
  const { editor } = layout()
  const prompt = document.createElement('dialog')
  prompt.setAttribute('open', '')
  const quit = document.createElement('button')
  const cancel = document.createElement('button')
  prompt.append(quit, cancel)
  editor.after(prompt)
  const about = document.createElement('dialog')
  about.setAttribute('open', '')
  about.append(document.createElement('button'))
  document.body.append(about)
  cancel.focus()
  leaveWindow()

  returnToWindow(quit)

  expect(document.activeElement).toBe(cancel)
})

it('returns to no focus when nothing was focused', () => {
  const { topLevel } = layout()
  leaveWindow()

  returnToWindow(topLevel)

  expect(document.activeElement).toBe(document.body)
})

it('keeps the initial focus when the left element was removed', () => {
  const { topLevel, editor } = layout()
  editor.focus()
  leaveWindow()
  editor.remove()

  returnToWindow(topLevel)

  expect(document.activeElement).toBe(topLevel)
})

it('acts only on the return that follows a departure and stops when disposed', () => {
  const { topLevel, editor } = layout()
  editor.focus()
  topLevel.focus()

  returnToWindow()

  expect(document.activeElement).toBe(topLevel)

  editor.focus()
  leaveWindow()
  stop?.()
  stop = undefined
  returnToWindow(topLevel)

  expect(document.activeElement).toBe(topLevel)
})

it('recognizes only the first enabled, non-inert, sequentially focusable element', () => {
  const skipped = document.createElement('div')
  skipped.tabIndex = -1
  const disabled = document.createElement('button')
  disabled.disabled = true
  const inert = document.createElement('div')
  inert.setAttribute('inert', '')
  const inertButton = document.createElement('button')
  inert.append(inertButton)
  const plain = document.createElement('span')
  const first = document.createElement('input')
  const second = document.createElement('button')
  document.body.append(skipped, disabled, inert, plain, first, second)

  const recognized = [skipped, disabled, inertButton, first, second, document.body].filter((element) =>
    isInitialFocusTarget(document, element),
  )

  expect(recognized).toEqual([first])
})

it('recognizes the body when nothing is focusable', () => {
  document.body.append(document.createElement('span'))

  expect(isInitialFocusTarget(document, document.body)).toBe(true)
})
