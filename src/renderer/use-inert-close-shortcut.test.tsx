// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { APPLE_SHORTCUTS } from './shortcut-profile'
import { useInertCloseShortcut } from './use-inert-close-shortcut'

function press(init: KeyboardEventInit, target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(event)
  return event
}

function editor(): { element: HTMLTextAreaElement; seen: ReturnType<typeof vi.fn> } {
  const element = document.createElement('textarea')
  document.body.append(element)
  const seen = vi.fn()
  element.addEventListener('keydown', seen)
  return { element, seen }
}

const CLOSE = { key: 'w', code: 'KeyW', metaKey: true }

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
})

// @requirement PRODUCT.md §27
describe('Cmd+W', () => {
  it('is claimed and does nothing, before a focused editor sees it', () => {
    renderHook(() => useInertCloseShortcut(APPLE_SHORTCUTS))
    const { element, seen } = editor()

    const event = press(CLOSE, element)

    expect(event.defaultPrevented).toBe(true)
    expect(seen).not.toHaveBeenCalled()
  })

  it('leaves a key inside a dialog to the dialog', () => {
    renderHook(() => useInertCloseShortcut(APPLE_SHORTCUTS))
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    const button = document.createElement('button')
    dialog.append(button)
    document.body.append(dialog)

    const event = press(CLOSE, button)

    expect(event.defaultPrevented).toBe(false)
  })

  it('stops being claimed after unmount', () => {
    const hook = renderHook(() => useInertCloseShortcut(APPLE_SHORTCUTS))
    hook.unmount()

    const event = press(CLOSE)

    expect(event.defaultPrevented).toBe(false)
  })

  // The removed sidebar claimed these keys; they now reach the editor like any other unbound key.
  it.each([
    ['Ctrl+Cmd+S', { key: 's', code: 'KeyS', metaKey: true, ctrlKey: true }],
    ['Cmd+Shift+]', { key: '}', code: 'BracketRight', metaKey: true, shiftKey: true }],
    ['Cmd+Shift+[', { key: '{', code: 'BracketLeft', metaKey: true, shiftKey: true }],
    ['Ctrl+Tab', { key: 'Tab', code: 'Tab', ctrlKey: true }],
    ['Ctrl+Shift+Tab', { key: 'Tab', code: 'Tab', ctrlKey: true, shiftKey: true }],
  ])('leaves %s to the focused editor', (_label, init) => {
    renderHook(() => useInertCloseShortcut(APPLE_SHORTCUTS))
    const { element, seen } = editor()

    const event = press(init, element)

    expect(event.defaultPrevented).toBe(false)
    expect(seen).toHaveBeenCalledOnce()
  })
})
