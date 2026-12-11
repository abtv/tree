// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ReturnPositions } from '../application/return-positions'
import type { WorkspaceTabs } from '../application/workspace-tabs'
import type { TabMenuCommand, TabMenuState } from '../shared/ipc'
import { APPLE_SHORTCUTS } from './shortcut-profile'
import { useWorkspaceTabs } from './use-workspace-tabs'
import type { VimCommandState } from './vim-command-state'
import type { VimMode } from './vim-editing'

function tabs(count: number, active: number): WorkspaceTabs {
  const place = {
    location: { currentParentId: null, selectedNodeId: 'n' },
    cursor: 0,
    returnPositions: new ReturnPositions(),
  }
  return { tabs: Array.from({ length: count }, (_, id) => (id === active ? { id } : { id, place })), active }
}

function setup({
  state = tabs(3, 1),
  available = true,
  canChange = true,
  vim = { enabled: false, mode: 'normal' as VimMode, readOnlyOpen: false },
}: {
  state?: WorkspaceTabs
  available?: boolean
  canChange?: boolean
  vim?: { enabled: boolean; mode: VimMode; readOnlyOpen: boolean }
} = {}) {
  const run = vi.fn()
  const onMenuStateChange = vi.fn()
  const vimCommandState: VimCommandState = {}
  let menu: ((command: TabMenuCommand) => void) | undefined
  const unregister = vi.fn()
  let current = state
  const store = { getWorkspaceTabs: () => current, subscribeWorkspaceTabs: () => () => undefined }
  const registerMenuCommands = (listener: (command: TabMenuCommand) => void) => {
    menu = listener
    return unregister
  }
  const hook = renderHook(
    (props: { state: WorkspaceTabs; sidebarHidden?: boolean }) => {
      current = props.state
      return useWorkspaceTabs({
        store,
        shortcuts: APPLE_SHORTCUTS,
        available,
        canChange,
        vimCommandState,
        vim,
        sidebarHidden: props.sidebarHidden ?? false,
        run,
        registerMenuCommands,
        onMenuStateChange,
      })
    },
    { initialProps: { state } as { state: WorkspaceTabs; sidebarHidden?: boolean } },
  )
  return {
    run,
    onMenuStateChange,
    vimCommandState,
    menu: (command: TabMenuCommand) => menu?.(command),
    unregister,
    hook,
  }
}

function press(init: KeyboardEventInit, target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(event)
  return event
}

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
})

// @requirement PRODUCT.md §27.1
// @requirement PRODUCT.md §27.2
describe('workspace tab keys', () => {
  it('runs the shortcut actions and consumes their keys before the editor', () => {
    const { run } = setup()
    const editorKeys = vi.fn()
    document.body.addEventListener('keydown', editorKeys)

    const events = [
      press({ key: 'w', code: 'KeyW', metaKey: true }),
      press({ key: '}', code: 'BracketRight', metaKey: true, shiftKey: true }),
      press({ key: 'Tab', code: 'Tab', ctrlKey: true, shiftKey: true }),
      press({ key: '9', code: 'Digit9', metaKey: true }),
    ]

    expect(run.mock.calls).toEqual([['close'], [{ select: 2 }], [{ select: 0 }], [{ select: 2 }]])
    expect(events.every((event) => event.defaultPrevented)).toBe(true)
    expect(editorKeys).not.toHaveBeenCalled()
  })

  it('passes an explicit selection of the active tab to the store and leaves missing tabs alone', () => {
    const { run } = setup()

    const active = press({ key: '2', code: 'Digit2', metaKey: true })
    const missing = press({ key: '4', code: 'Digit4', metaKey: true })

    expect(active.defaultPrevented).toBe(true)
    expect(missing.defaultPrevented).toBe(false)
    expect(run.mock.calls).toEqual([[{ select: 1 }]])
  })

  it('consumes Cmd+W on the last tab without running it', () => {
    const { run } = setup({ state: tabs(1, 0) })

    const close = press({ key: 'w', code: 'KeyW', metaKey: true })

    expect(close.defaultPrevented).toBe(true)
    expect(run).not.toHaveBeenCalled()
  })

  it('leaves keys in a dialog and on hosts without tabs alone', () => {
    const dialog = document.createElement('dialog')
    document.body.append(dialog)
    const { run } = setup()

    press({ key: 't', code: 'KeyT', metaKey: true }, dialog)
    cleanup()
    setup({ available: false })
    const browser = press({ key: 't', code: 'KeyT', metaKey: true })

    expect(run).not.toHaveBeenCalled()
    expect(browser.defaultPrevented).toBe(false)
  })

  it('runs Vim gt and gT in Normal mode and clears the pending g', () => {
    const { run, vimCommandState } = setup({ vim: { enabled: true, mode: 'normal', readOnlyOpen: false } })

    vimCommandState.pending = { prefix: 'g', count: '', motionCount: '' }
    press({ key: 't' })
    vimCommandState.pending = { prefix: 'g', count: '1', motionCount: '' }
    const counted = press({ key: 'T' })
    vimCommandState.pending = { prefix: 'g', count: '7', motionCount: '' }
    const missing = press({ key: 't' })

    expect(run.mock.calls).toEqual([[{ select: 2 }], [{ select: 0 }]])
    expect(counted.defaultPrevented).toBe(true)
    expect(missing.defaultPrevented).toBe(true)
    expect(vimCommandState.pending).toBeUndefined()
  })

  it.each([
    ['Vim is off', { enabled: false, mode: 'normal' as VimMode, readOnlyOpen: false }],
    ['Insert mode', { enabled: true, mode: 'insert' as VimMode, readOnlyOpen: false }],
    ['Trash is open', { enabled: true, mode: 'normal' as VimMode, readOnlyOpen: true }],
  ])('leaves t after g to the editor when %s', (_, vim) => {
    const { run, vimCommandState } = setup({ vim })
    vimCommandState.pending = { prefix: 'g', count: '', motionCount: '' }

    const event = press({ key: 't' })

    expect(event.defaultPrevented).toBe(false)
    expect(run).not.toHaveBeenCalled()
    expect(vimCommandState.pending).toBeDefined()
  })

  it('leaves t after g to the command line', () => {
    const input = document.createElement('input')
    input.className = 'command-input-line'
    document.body.append(input)
    const { run, vimCommandState } = setup({ vim: { enabled: true, mode: 'normal', readOnlyOpen: false } })
    vimCommandState.pending = { prefix: 'g', count: '', motionCount: '' }

    press({ key: 't' }, input)

    expect(run).not.toHaveBeenCalled()
  })
})

const nextTab = { key: '}', code: 'BracketRight', metaKey: true, shiftKey: true }

// @requirement PRODUCT.md §27.2
describe('held next and previous tab shortcuts', () => {
  afterEach(() => vi.useRealTimers())

  it('switch once per two rendering opportunities instead of once per key repeat', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    const { run } = setup()

    press(nextTab)
    const repeats = Array.from({ length: 20 }, () => press({ ...nextTab, repeat: true }))

    expect(run.mock.calls).toEqual([[{ select: 2 }]])
    expect(repeats.every((event) => event.defaultPrevented)).toBe(true)

    vi.advanceTimersToNextFrame()
    vi.advanceTimersToNextFrame()

    expect(run.mock.calls).toEqual([[{ select: 2 }], [{ select: 2 }]])
  })

  it('runs separate presses at once and the previous tab shortcut as its own step', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    const { run } = setup()

    press(nextTab)
    press(nextTab)
    press({ key: 'Tab', code: 'Tab', ctrlKey: true, shiftKey: true, repeat: true })

    expect(run.mock.calls).toEqual([[{ select: 2 }], [{ select: 2 }], [{ select: 0 }]])
  })

  const bodyEvent = (type: string) => () => document.body.dispatchEvent(new Event(type, { bubbles: true }))
  it.each<[string, (hook: ReturnType<typeof setup>['hook']) => void]>([
    ['release', () => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Meta' }))],
    ['other key', () => press({ key: 'j', code: 'KeyJ' })],
    ['pointer press', bodyEvent('pointerdown')],
    ['wheel', bodyEvent('wheel')],
    ['composition', bodyEvent('compositionstart')],
    ['window blur', () => window.dispatchEvent(new Event('blur'))],
    ['unmount', (hook) => hook.unmount()],
  ])('discards a pending switch on %s', (_, interrupt) => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    const { run, hook } = setup()
    press(nextTab)
    press({ ...nextTab, repeat: true })

    interrupt(hook)
    vi.advanceTimersByTime(100)

    expect(run).toHaveBeenCalledOnce()
  })

  it('consumes a held step with one tab without switching', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    const { run } = setup({ state: tabs(1, 0) })

    const first = press(nextTab)
    const repeat = press({ ...nextTab, repeat: true })
    vi.advanceTimersByTime(100)

    expect([first.defaultPrevented, repeat.defaultPrevented]).toEqual([true, true])
    expect(run).not.toHaveBeenCalled()
  })
})

// @requirement PRODUCT.md §27.1
describe('workspace tab menu', () => {
  it('runs the menu commands and reports which apply', () => {
    const { run, menu, onMenuStateChange, hook, unregister } = setup({ state: tabs(1, 0) })

    menu('next-tab')
    menu('close-tab')

    expect(run).not.toHaveBeenCalled()
    expect(onMenuStateChange.mock.calls).toEqual([[menuState({ multiple: false, closable: false, hasColumn: false })]])

    hook.rerender({ state: tabs(3, 0) })
    menu('previous-tab')
    menu('next-tab')
    menu('close-tab')
    hook.rerender({ state: tabs(4, 1) })

    expect(run.mock.calls).toEqual([[{ select: 2 }], [{ select: 1 }], ['close']])
    // Another state with the same fields is not reported again.
    expect(onMenuStateChange.mock.calls).toEqual([
      [menuState({ multiple: false, closable: false, hasColumn: false })],
      [menuState({})],
    ])

    hook.unmount()

    expect(unregister).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §27
  it('reports the commands as unavailable while the editor cannot change tabs', () => {
    const { onMenuStateChange } = setup({ canChange: false })

    expect(onMenuStateChange.mock.calls).toEqual([[menuState({ available: false })]])
  })
})

// @requirement PRODUCT.md §27.4
describe('tab column visibility', () => {
  const sidebarKey = { key: 's', code: 'KeyS', metaKey: true, ctrlKey: true }

  it('runs Ctrl+Cmd+S and the sidebar menu command only with two or more tabs', () => {
    const { run, menu, hook } = setup({ state: tabs(1, 0) })

    const single = press(sidebarKey)
    menu('toggle-sidebar')
    hook.rerender({ state: tabs(3, 1) })
    const multiple = press(sidebarKey)
    menu('toggle-sidebar')

    expect(single.defaultPrevented).toBe(false)
    expect(multiple.defaultPrevented).toBe(true)
    expect(run.mock.calls).toEqual([['sidebar'], ['sidebar']])
  })

  it('toggles once while Ctrl+Cmd+S is held and still consumes its repeats', () => {
    const { run } = setup()

    const first = press(sidebarKey)
    const repeats = [press({ ...sidebarKey, repeat: true }), press({ ...sidebarKey, repeat: true })]

    expect([first, ...repeats].map((event) => event.defaultPrevented)).toEqual([true, true, true])
    expect(run.mock.calls).toEqual([['sidebar']])
  })

  it('leaves other modifier combinations of S alone', () => {
    const { run } = setup()

    const events = [
      press({ key: 's', code: 'KeyS', metaKey: true }),
      press({ key: 's', code: 'KeyS', ctrlKey: true }),
      press({ key: 'S', code: 'KeyS', metaKey: true, ctrlKey: true, shiftKey: true }),
      press({ key: 'ß', code: 'KeyS', metaKey: true, ctrlKey: true, altKey: true }),
    ]

    expect(events.map((event) => event.defaultPrevented)).toEqual([false, false, false, false])
    expect(run).not.toHaveBeenCalled()
  })

  it('reports the hidden column with the menu state', () => {
    const { onMenuStateChange, hook } = setup()

    hook.rerender({ state: tabs(3, 1), sidebarHidden: true })
    hook.rerender({ state: tabs(3, 1), sidebarHidden: true })
    hook.rerender({ state: tabs(3, 1), sidebarHidden: false })

    expect(onMenuStateChange.mock.calls).toEqual([
      [menuState({})],
      [menuState({ sidebarHidden: true })],
      [menuState({})],
    ])
  })
})

/** A reported tab menu state: by default two or more tabs that can change, with an ordinary active tab. */
function menuState(fields: Partial<TabMenuState>): TabMenuState {
  return { available: true, multiple: true, closable: true, hasColumn: true, sidebarHidden: false, ...fields }
}

/** The tabs with the active tab marked. */
function markedActive(state: WorkspaceTabs): WorkspaceTabs {
  return { ...state, tabs: state.tabs.map((tab, index) => (index === state.active ? { ...tab, flag: 'marked' } : tab)) }
}

// @requirement PRODUCT.md §27.5
describe('marked workspace tab', () => {
  it('consumes Cmd+W on a marked tab without closing it', () => {
    const { run, menu } = setup({ state: markedActive(tabs(3, 1)) })
    const editorKeys = vi.fn()
    document.body.addEventListener('keydown', editorKeys)

    const close = press({ key: 'w', code: 'KeyW', metaKey: true })
    menu('close-tab')

    expect(close.defaultPrevented).toBe(true)
    expect(editorKeys).not.toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()
  })

  it('reports whether the active tab is marked with the menu state', () => {
    const { onMenuStateChange, hook } = setup({ state: tabs(1, 0) })

    hook.rerender({ state: markedActive(tabs(1, 0)) })
    hook.rerender({ state: markedActive(tabs(3, 1)) })
    hook.rerender({ state: tabs(3, 1) })

    expect(onMenuStateChange.mock.calls).toEqual([
      [menuState({ multiple: false, closable: false, hasColumn: false })],
      [menuState({ multiple: false, closable: false })],
      [menuState({ closable: false })],
      [menuState({})],
    ])
  })

  it('keeps close disabled in the menu state while the editor cannot change tabs', () => {
    const { onMenuStateChange } = setup({ state: markedActive(tabs(3, 1)), canChange: false })

    expect(onMenuStateChange.mock.calls).toEqual([[menuState({ available: false, closable: false })]])
  })
})
