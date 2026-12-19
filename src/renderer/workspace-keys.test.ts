import { describe, expect, it } from 'vitest'
import { APPLE_SHORTCUTS } from './shortcut-profile'
import { isCloseShortcut, type WorkspaceKeyEvent } from './workspace-keys'

function key(init: Partial<WorkspaceKeyEvent> & Pick<WorkspaceKeyEvent, 'key'>): WorkspaceKeyEvent {
  return { metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, isComposing: false, ...init }
}

// @requirement PRODUCT.md §27
describe('the close shortcut', () => {
  it.each([
    ['Cmd+W on macOS', APPLE_SHORTCUTS, key({ key: 'w', metaKey: true })],
    ['Cmd+W with Caps Lock', APPLE_SHORTCUTS, key({ key: 'W', metaKey: true })],
  ])('matches %s', (_, shortcuts, event) => {
    expect(isCloseShortcut(event, shortcuts)).toBe(true)
  })

  it.each([
    ['Ctrl+W on macOS', APPLE_SHORTCUTS, key({ key: 'w', ctrlKey: true })],
    ['Cmd+Shift+W', APPLE_SHORTCUTS, key({ key: 'W', metaKey: true, shiftKey: true })],
    ['Cmd+Option+W', APPLE_SHORTCUTS, key({ key: '∑', metaKey: true, altKey: true })],
    ['a composing Cmd+W', APPLE_SHORTCUTS, key({ key: 'w', metaKey: true, isComposing: true })],
    ['Cmd+Q', APPLE_SHORTCUTS, key({ key: 'q', metaKey: true })],
  ])('ignores %s', (_, shortcuts, event) => {
    expect(isCloseShortcut(event, shortcuts)).toBe(false)
  })
})
