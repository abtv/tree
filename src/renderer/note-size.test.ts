// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { applyNoteSize, currentNoteSize, installNoteSize, NOTE_SIZE_COMMAND, noteRowHeight } from './note-size'
import { APPLE_SHORTCUTS } from './shortcut-profile'
import { contextMargin, refreshViewportContext } from './scroll-viewport'

const show = vi.fn()
const save = vi.fn<(size: number) => Promise<void>>().mockResolvedValue(undefined)
let stop: () => void

beforeEach(() => {
  vi.useFakeTimers()
  stop = installNoteSize(APPLE_SHORTCUTS, show, save)
})

afterEach(() => {
  stop()
  vi.useRealTimers()
  show.mockClear()
  save.mockClear()
  document.documentElement.style.removeProperty('--note-size')
  document.documentElement.style.removeProperty('--note-row-height')
  document.documentElement.style.removeProperty('--workspace-row-gap')
  refreshViewportContext()
})

function press(key: string, modifiers: KeyboardEventInit = {}, target: EventTarget = document) {
  const event = new KeyboardEvent('keydown', { key, metaKey: true, cancelable: true, ...modifiers })
  target.dispatchEvent(event)
  return event.defaultPrevented
}

// @requirement PRODUCT.md §20.3
it('bounds repeated shortcuts and restarts feedback at the limit', () => {
  expect(press('+', { shiftKey: true })).toBe(true)
  expect(show).toHaveBeenLastCalledWith(16)

  for (let i = 0; i < 20; i++) press('=', { repeat: true })
  expect(show).toHaveBeenLastCalledWith(24)
  expect(noteRowHeight()).toBe(40)
  expect(contextMargin(40, 600)).toBe(40)

  vi.advanceTimersByTime(4000)
  press('=')
  vi.advanceTimersByTime(4999)
  expect(show).toHaveBeenLastCalledWith(24)

  vi.advanceTimersByTime(1)
  expect(show).toHaveBeenLastCalledWith(undefined)

  for (let i = 0; i < 24; i++) press('-')
  expect(show).toHaveBeenLastCalledWith(10)
  expect(noteRowHeight()).toBe(17)
  expect(contextMargin(17, 600)).toBe(17)
  expect(save).toHaveBeenCalledTimes(9 + 14)
  expect(save).toHaveBeenLastCalledWith(10)
})

it('restores size silently and keeps resizing after a failed preference write', () => {
  stop()
  applyNoteSize(21)
  stop = installNoteSize(APPLE_SHORTCUTS, show, save)

  expect(noteRowHeight()).toBe(35)
  expect(show).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()

  save.mockRejectedValueOnce(new Error('Unavailable'))
  press('-')
  press('-')

  expect(save.mock.calls).toEqual([[20], [19]])
  expect(show).toHaveBeenLastCalledWith(19)
})

// @requirement PRODUCT.md §20.3
it('announces each command, also at the limit, and keeps it from other handlers', () => {
  stop()
  applyNoteSize(23)
  stop = installNoteSize(APPLE_SHORTCUTS, show, save)
  const announced: unknown[] = []
  const announce = (event: Event) => announced.push((event as CustomEvent<boolean>).detail)
  const other = vi.fn()
  window.addEventListener(NOTE_SIZE_COMMAND, announce)
  document.body.addEventListener('keydown', other)

  try {
    press('=', {}, document.body)
    press('=', {}, document.body)
  } finally {
    window.removeEventListener(NOTE_SIZE_COMMAND, announce)
    document.body.removeEventListener('keydown', other)
  }

  expect(announced).toEqual([true, false])
  expect(other).not.toHaveBeenCalled()
  expect(currentNoteSize()).toBe(24)
  expect(document.documentElement.style.getPropertyValue('--workspace-row-gap')).toBe('8px')
})

it('stops its shortcut and its feedback together', () => {
  press('=')
  stop()

  vi.advanceTimersByTime(5_000)

  expect(show.mock.calls).toEqual([[16]])
  expect(press('=')).toBe(false)
})

it('leaves a handled key and the zoom of an image preview alone', () => {
  const claim = (event: Event) => event.preventDefault()
  window.addEventListener('keydown', claim, true)
  press('=')
  window.removeEventListener('keydown', claim, true)

  const preview = document.body.appendChild(document.createElement('div'))
  preview.className = 'image-preview'
  preview.setAttribute('role', 'dialog')
  preview.setAttribute('aria-modal', 'true')
  const button = preview.appendChild(document.createElement('button'))
  expect(press('=', {}, button)).toBe(false)
  preview.remove()

  expect(save).not.toHaveBeenCalled()
})

it('leaves typing, other modifiers, composition and keys outside an open dialog alone', () => {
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
  expect(save).not.toHaveBeenCalled()
})

// @requirement PRODUCT.md §20.3
it('routes size commands to a modal over Search and leaves the background alone', () => {
  const search = document.createElement('div')
  search.className = 'global-search-popup'
  search.setAttribute('role', 'dialog')
  search.setAttribute('aria-modal', 'true')
  const input = search.appendChild(document.createElement('input'))
  const dialog = document.createElement('dialog')
  document.body.append(search, dialog)

  try {
    expect(press('=')).toBe(false)
    expect(press('=', {}, input)).toBe(true)
    expect(save).toHaveBeenCalledWith(16)

    dialog.open = true
    expect(press('=', {}, input)).toBe(false)
    expect(save).toHaveBeenCalledTimes(1)

    const button = dialog.appendChild(document.createElement('button'))
    const reveal = (button.scrollIntoView = vi.fn())
    const revealDialog = (dialog.scrollIntoView = vi.fn())
    expect(press('-', {}, button)).toBe(true)
    expect(save).toHaveBeenLastCalledWith(15)
    // The new size can move the focused control out of view.
    expect(reveal).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' })
    expect(press('-', {}, dialog)).toBe(true)
    expect(revealDialog).not.toHaveBeenCalled()
  } finally {
    dialog.remove()
    search.remove()
  }
})
