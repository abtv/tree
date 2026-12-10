import { describe, expect, it } from 'vitest'
import { ReturnPositions } from '../application/return-positions'
import { canCloseWorkspaceTab, type WorkspaceTabs } from '../application/workspace-tabs'
import { APPLE_SHORTCUTS, OTHER_SHORTCUTS } from './shortcut-profile'
import type { VimPendingCommand } from './vim-keyboard-types'
import {
  workspaceTabCommandAction,
  workspaceTabShortcut,
  workspaceTabVimCommand,
  type WorkspaceTabKeyEvent,
} from './workspace-tab-keys'

function tabs(count: number, active: number): WorkspaceTabs {
  const place = {
    location: { currentParentId: null, selectedNodeId: 'n' },
    cursor: 0,
    returnPositions: new ReturnPositions(),
  }
  return { tabs: Array.from({ length: count }, (_, id) => (id === active ? { id } : { id, place })), active }
}

function key(init: Partial<WorkspaceTabKeyEvent> & Pick<WorkspaceTabKeyEvent, 'key'>): WorkspaceTabKeyEvent {
  return { code: '', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, isComposing: false, ...init }
}

const three = tabs(3, 1)

// @requirement PRODUCT.md §27.1
// @requirement PRODUCT.md §27.2
describe('workspace tab shortcuts', () => {
  it.each([
    ['Cmd+W', key({ key: 'w', code: 'KeyW', metaKey: true }), 'close'],
    ['Cmd+Shift+[', key({ key: '{', code: 'BracketLeft', metaKey: true, shiftKey: true }), { select: 0 }],
    ['Cmd+Shift+]', key({ key: '}', code: 'BracketRight', metaKey: true, shiftKey: true }), { select: 2 }],
    ['Ctrl+Tab', key({ key: 'Tab', code: 'Tab', ctrlKey: true }), { select: 2 }],
    ['Ctrl+Shift+Tab', key({ key: 'Tab', code: 'Tab', ctrlKey: true, shiftKey: true }), { select: 0 }],
    ['Cmd+1', key({ key: '1', code: 'Digit1', metaKey: true }), { select: 0 }],
    ['Cmd+3', key({ key: '3', code: 'Digit3', metaKey: true }), { select: 2 }],
    ['Cmd+9', key({ key: '9', code: 'Digit9', metaKey: true }), { select: 2 }],
    // A non-Latin layout reports another character but the same physical key.
    [
      'Cmd+Shift+[ on a Russian layout',
      key({ key: 'Х', code: 'BracketLeft', metaKey: true, shiftKey: true }),
      { select: 0 },
    ],
  ] as const)('%s on macOS', (_, event, action) => {
    expect(workspaceTabShortcut(event, APPLE_SHORTCUTS, three)).toEqual(action)
  })

  it.each([
    ['Cmd+4 past the last tab', key({ key: '4', code: 'Digit4', metaKey: true })],
    ['Cmd+0', key({ key: '0', code: 'Digit0', metaKey: true })],
    ['Cmd+T', key({ key: 't', code: 'KeyT', metaKey: true })],
    ['Cmd+Shift+T', key({ key: 'T', code: 'KeyT', metaKey: true, shiftKey: true })],
    ['Cmd+Option+T', key({ key: '†', code: 'KeyT', metaKey: true, altKey: true })],
    ['plain T', key({ key: 't', code: 'KeyT' })],
    ['Ctrl+T on macOS', key({ key: 't', code: 'KeyT', ctrlKey: true })],
    ['Cmd+Ctrl+Tab', key({ key: 'Tab', code: 'Tab', ctrlKey: true, metaKey: true })],
    ['plain Tab', key({ key: 'Tab', code: 'Tab' })],
    ['a composing Cmd+T', key({ key: 't', code: 'KeyT', metaKey: true, isComposing: true })],
  ])('%s is not a tab shortcut', (_, event) => {
    expect(workspaceTabShortcut(event, APPLE_SHORTCUTS, three)).toBeUndefined()
  })

  it('uses Ctrl as the primary modifier on other platforms', () => {
    expect(workspaceTabShortcut(key({ key: 'w', code: 'KeyW', ctrlKey: true }), OTHER_SHORTCUTS, three)).toBe('close')
    expect(workspaceTabShortcut(key({ key: 'w', code: 'KeyW', metaKey: true }), OTHER_SHORTCUTS, three)).toBeUndefined()
  })
})

// @requirement PRODUCT.md §27.5
describe('tab commands with a pinned tab', () => {
  const pinnedActive = (state: WorkspaceTabs): WorkspaceTabs => ({
    ...state,
    tabs: state.tabs.map((tab, index) => (index === state.active ? { ...tab, pinned: true } : tab)),
  })
  const pinnedInactive = (state: WorkspaceTabs): WorkspaceTabs => ({
    ...state,
    tabs: state.tabs.map((tab, index) => (index === 0 ? { ...tab, pinned: true } : tab)),
  })

  it.each([
    ['two unpinned tabs', tabs(2, 1), true],
    ['one tab', tabs(1, 0), false],
    ['a pinned active tab', pinnedActive(three), false],
    ['a pinned inactive tab', pinnedInactive(three), true],
  ])('closes the active tab only with two tabs and no pin: %s', (_, state, closable) => {
    expect(canCloseWorkspaceTab(state)).toBe(closable)
    expect(workspaceTabCommandAction('close-tab', state)).toBe(closable ? 'close' : undefined)
  })

  it('pins from the menu or panel with any number of tabs and still steps between tabs', () => {
    expect(workspaceTabCommandAction('toggle-pin-tab', tabs(1, 0))).toBe('pin')
    expect(workspaceTabCommandAction('toggle-pin-tab', pinnedActive(three))).toBe('pin')
    expect(workspaceTabCommandAction('next-tab', pinnedActive(three))).toEqual({ select: 2 })
  })
})

// @requirement PRODUCT.md §27.4
describe('the sidebar command', () => {
  it.each([
    ['Ctrl+Cmd+S', key({ key: 's', code: 'KeyS', metaKey: true, ctrlKey: true })],
    ['Ctrl+Cmd+S on a Russian layout', key({ key: 'ы', code: 'KeyS', metaKey: true, ctrlKey: true })],
    // A Latin layout such as Dvorak keeps its own S.
    ['Ctrl+Cmd+S on Dvorak', key({ key: 's', code: 'KeyO', metaKey: true, ctrlKey: true })],
  ])('%s hides or shows the column with two or more tabs', (_, event) => {
    expect(workspaceTabShortcut(event, APPLE_SHORTCUTS, three)).toBe('sidebar')
    expect(workspaceTabShortcut(event, APPLE_SHORTCUTS, tabs(1, 0))).toBeUndefined()
  })

  it.each([
    ['Cmd+S', key({ key: 's', code: 'KeyS', metaKey: true })],
    ['Ctrl+S', key({ key: 's', code: 'KeyS', ctrlKey: true })],
    ['Ctrl+Cmd+Shift+S', key({ key: 'S', code: 'KeyS', metaKey: true, ctrlKey: true, shiftKey: true })],
    ['Ctrl+Cmd+Option+S', key({ key: 'ß', code: 'KeyS', metaKey: true, ctrlKey: true, altKey: true })],
    ['Ctrl+Cmd+O on Dvorak', key({ key: 'o', code: 'KeyS', metaKey: true, ctrlKey: true })],
    ['a composing Ctrl+Cmd+S', key({ key: 's', code: 'KeyS', metaKey: true, ctrlKey: true, isComposing: true })],
  ])('%s is not the sidebar shortcut', (_, event) => {
    expect(workspaceTabShortcut(event, APPLE_SHORTCUTS, three)).toBeUndefined()
  })

  it('runs from the menu or panel only with two or more tabs, pinned or not', () => {
    const pinned: WorkspaceTabs = { ...three, tabs: three.tabs.map((tab) => ({ ...tab, pinned: true as const })) }

    expect(workspaceTabCommandAction('toggle-sidebar', three)).toBe('sidebar')
    expect(workspaceTabCommandAction('toggle-sidebar', pinned)).toBe('sidebar')
    expect(workspaceTabCommandAction('toggle-sidebar', tabs(1, 0))).toBeUndefined()
  })
})

// @requirement PRODUCT.md §27.2
describe('Vim tab commands', () => {
  const g = (count = ''): VimPendingCommand => ({ prefix: 'g', count, motionCount: '' })

  it.each([
    ['gt', 't', g(), 2],
    ['gT', 'T', g(), 0],
    ['3gt', 't', g('3'), 2],
    ['1gT', 'T', g('1'), 0],
    ['5gt past the last tab', 't', g('5'), null],
  ] as const)('%s selects %s', (_, typed, pending, selected) => {
    expect(workspaceTabVimCommand(key({ key: typed }), pending, three)).toBe(selected)
  })

  it.each<[string, WorkspaceTabKeyEvent, VimPendingCommand | undefined]>([
    ['t without g', key({ key: 't' }), undefined],
    ['dgt', key({ key: 't' }), { prefix: 'g', operator: 'd', count: '', motionCount: '' }],
    ['ft', key({ key: 't' }), { awaiting: 'f', count: '', motionCount: '' }],
    ['g and Cmd+T', key({ key: 't', metaKey: true }), g()],
    ['g and another key', key({ key: 'g' }), g()],
  ])('%s is not a tab command', (_, event, pending) => {
    expect(workspaceTabVimCommand(event, pending, three)).toBeUndefined()
  })
})
