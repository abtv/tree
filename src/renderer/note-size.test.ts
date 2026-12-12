// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installNoteSize, noteRowHeight } from './note-size'
import { APPLE_SHORTCUTS } from './shortcut-profile'
import { contextMargin, refreshViewportContext } from './scroll-viewport'

const show = vi.fn()
let stop: () => void

beforeEach(() => {
  vi.useFakeTimers()
  stop = installNoteSize(APPLE_SHORTCUTS, show)
})

afterEach(() => {
  stop()
  vi.useRealTimers()
  show.mockClear()
  document.documentElement.style.removeProperty('--note-size')
  document.documentElement.style.removeProperty('--note-row-height')
  refreshViewportContext()
})

function press(key: string, modifiers: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, metaKey: true, cancelable: true, ...modifiers })
  document.dispatchEvent(event)
  return event.defaultPrevented
}

// @requirement PRODUCT.md §20.3
it('bounds repeated shortcuts and restarts feedback at the limit', () => {
  expect(press('+', { shiftKey: true })).toBe(true)
  expect(show).toHaveBeenLastCalledWith(16)

  for (let i = 0; i < 20; i++) press('=', { repeat: true })
  expect(show).toHaveBeenLastCalledWith(32)
  expect(noteRowHeight()).toBe(48)
  expect(contextMargin(48, 600)).toBe(48)

  vi.advanceTimersByTime(4000)
  press('=')
  vi.advanceTimersByTime(4999)
  expect(show).toHaveBeenLastCalledWith(32)

  vi.advanceTimersByTime(1)
  expect(show).toHaveBeenLastCalledWith(undefined)

  for (let i = 0; i < 24; i++) press('-')
  expect(show).toHaveBeenLastCalledWith(10)
  expect(noteRowHeight()).toBe(25)
  expect(contextMargin(25, 600)).toBe(25)
})

it('leaves typing, other modifiers, composition and dialogs alone', () => {
  expect(press('=', { metaKey: false })).toBe(false)
  expect(press('+', { altKey: true })).toBe(false)
  expect(press('-', { ctrlKey: true })).toBe(false)
  expect(press('-', { isComposing: true })).toBe(false)
  expect(press('0')).toBe(false)

  const dialog = document.body.appendChild(document.createElement('dialog'))
  dialog.open = true
  expect(press('=')).toBe(false)
  dialog.remove()

  expect(show).not.toHaveBeenCalled()
})
