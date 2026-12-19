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
  it.each([
    ['Cmd+W', CLOSE],
    ['Cmd+W with Caps Lock', { ...CLOSE, key: 'W' }],
  ])('claims %s and does nothing, before a focused editor sees it', (_label, init) => {
    renderHook(() => useInertCloseShortcut(APPLE_SHORTCUTS))
    const { element, seen } = editor()

    const event = press(init, element)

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

  it.each([
    // Only Cmd+W without Shift or Option, outside a composition, is the close shortcut.
    ['Ctrl+W', { key: 'w', code: 'KeyW', ctrlKey: true }],
    ['Cmd+Shift+W', { key: 'W', code: 'KeyW', metaKey: true, shiftKey: true }],
    ['Cmd+Option+W', { key: '∑', code: 'KeyW', metaKey: true, altKey: true }],
    ['a composing Cmd+W', { key: 'w', code: 'KeyW', metaKey: true, isComposing: true }],
    ['Cmd+Q', { key: 'q', code: 'KeyQ', metaKey: true }],
    // The removed sidebar claimed these keys; they now reach the editor like any other unbound key.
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
