import { describe, expect, it } from 'vitest'
import { APPLE_SHORTCUTS, OTHER_SHORTCUTS } from './shortcut-profile'
import { isCloseShortcut, isSidebarShortcut, paneFocusStep, type WorkspaceKeyEvent } from './workspace-keys'

function key(init: Partial<WorkspaceKeyEvent> & Pick<WorkspaceKeyEvent, 'key' | 'code'>): WorkspaceKeyEvent {
  return { metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, isComposing: false, ...init }
}

// @requirement PRODUCT.md §27.4
describe('the sidebar shortcut', () => {
  it.each([
    ['Ctrl+Cmd+S', key({ key: 's', code: 'KeyS', metaKey: true, ctrlKey: true })],
    ['Ctrl+Cmd+S with Caps Lock', key({ key: 'S', code: 'KeyS', metaKey: true, ctrlKey: true })],
    ['Ctrl+Cmd+S on a Russian layout', key({ key: 'ы', code: 'KeyS', metaKey: true, ctrlKey: true })],
  ])('matches %s', (_, event) => {
    expect(isSidebarShortcut(event)).toBe(true)
  })

  it.each([
    ['Cmd+S', key({ key: 's', code: 'KeyS', metaKey: true })],
    ['Ctrl+S', key({ key: 's', code: 'KeyS', ctrlKey: true })],
    ['Ctrl+Cmd+Shift+S', key({ key: 'S', code: 'KeyS', metaKey: true, ctrlKey: true, shiftKey: true })],
    ['Ctrl+Cmd+Option+S', key({ key: 'ß', code: 'KeyS', metaKey: true, ctrlKey: true, altKey: true })],
    ['Ctrl+Cmd+O on Dvorak', key({ key: 'o', code: 'KeyS', metaKey: true, ctrlKey: true })],
    ['Ctrl+Cmd+; on a non-Latin layout', key({ key: 'ж', code: 'Semicolon', metaKey: true, ctrlKey: true })],
    ['a composing Ctrl+Cmd+S', key({ key: 's', code: 'KeyS', metaKey: true, ctrlKey: true, isComposing: true })],
  ])('ignores %s', (_, event) => {
    expect(isSidebarShortcut(event)).toBe(false)
  })
})

// @requirement PRODUCT.md §27.4
describe('the pane focus shortcuts', () => {
  it.each([
    ['Cmd+Shift+]', key({ key: '}', code: 'BracketRight', metaKey: true, shiftKey: true }), 'next'],
    ['Cmd+Shift+[', key({ key: '{', code: 'BracketLeft', metaKey: true, shiftKey: true }), 'previous'],
    ['Cmd+Shift+] on a Russian layout', key({ key: 'Ъ', code: 'BracketRight', metaKey: true, shiftKey: true }), 'next'],
    [
      'Cmd+Shift+[ on a Russian layout',
      key({ key: 'Х', code: 'BracketLeft', metaKey: true, shiftKey: true }),
      'previous',
    ],
    ['Ctrl+Tab', key({ key: 'Tab', code: 'Tab', ctrlKey: true }), 'next'],
    ['Ctrl+Shift+Tab', key({ key: 'Tab', code: 'Tab', ctrlKey: true, shiftKey: true }), 'previous'],
  ] as const)('matches %s', (_, event, step) => {
    expect(paneFocusStep(event, APPLE_SHORTCUTS)).toBe(step)
  })

  it.each([
    ['Cmd+]', key({ key: ']', code: 'BracketRight', metaKey: true })],
    ['Ctrl+Cmd+Shift+]', key({ key: '}', code: 'BracketRight', metaKey: true, ctrlKey: true, shiftKey: true })],
    ['Cmd+Option+Shift+]', key({ key: '’', code: 'BracketRight', metaKey: true, altKey: true, shiftKey: true })],
    ['Tab', key({ key: 'Tab', code: 'Tab' })],
    ['Cmd+Tab', key({ key: 'Tab', code: 'Tab', metaKey: true })],
    ['Ctrl+Option+Tab', key({ key: 'Tab', code: 'Tab', ctrlKey: true, altKey: true })],
    [
      'a composing Cmd+Shift+]',
      key({ key: '}', code: 'BracketRight', metaKey: true, shiftKey: true, isComposing: true }),
    ],
  ])('ignores %s', (_, event) => {
    expect(paneFocusStep(event, APPLE_SHORTCUTS)).toBeUndefined()
  })
})

// @requirement PRODUCT.md §27
describe('the close shortcut', () => {
  it.each([
    ['Cmd+W on macOS', APPLE_SHORTCUTS, key({ key: 'w', code: 'KeyW', metaKey: true })],
    ['Cmd+W with Caps Lock', APPLE_SHORTCUTS, key({ key: 'W', code: 'KeyW', metaKey: true })],
    ['Ctrl+W elsewhere', OTHER_SHORTCUTS, key({ key: 'w', code: 'KeyW', ctrlKey: true })],
  ])('matches %s', (_, shortcuts, event) => {
    expect(isCloseShortcut(event, shortcuts)).toBe(true)
  })

  it.each([
    ['Ctrl+W on macOS', APPLE_SHORTCUTS, key({ key: 'w', code: 'KeyW', ctrlKey: true })],
    ['Cmd+Shift+W', APPLE_SHORTCUTS, key({ key: 'W', code: 'KeyW', metaKey: true, shiftKey: true })],
    ['Cmd+Option+W', APPLE_SHORTCUTS, key({ key: '∑', code: 'KeyW', metaKey: true, altKey: true })],
    ['a composing Cmd+W', APPLE_SHORTCUTS, key({ key: 'w', code: 'KeyW', metaKey: true, isComposing: true })],
    ['Cmd+Q', APPLE_SHORTCUTS, key({ key: 'q', code: 'KeyQ', metaKey: true })],
  ])('ignores %s', (_, shortcuts, event) => {
    expect(isCloseShortcut(event, shortcuts)).toBe(false)
  })
})
