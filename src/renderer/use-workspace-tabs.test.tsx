// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ReturnPositions } from '../application/return-positions'
import type { WorkspaceTabs } from '../application/workspace-tabs'
import type { TabMenuCommand } from '../shared/ipc'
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
  vim = { enabled: false, mode: 'normal' as VimMode, helpOpen: false },
}: {
  state?: WorkspaceTabs
  available?: boolean
  canChange?: boolean
  vim?: { enabled: boolean; mode: VimMode; helpOpen: boolean }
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
    (props: { state: WorkspaceTabs }) => {
      current = props.state
      return useWorkspaceTabs({
        store,
        shortcuts: APPLE_SHORTCUTS,
        available,
        canChange,
        vimCommandState,
        vim,
        run,
        registerMenuCommands,
        onMenuStateChange,
      })
    },
    { initialProps: { state } },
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
      press({ key: 't', code: 'KeyT', metaKey: true }),
      press({ key: 'w', code: 'KeyW', metaKey: true }),
      press({ key: '}', code: 'BracketRight', metaKey: true, shiftKey: true }),
      press({ key: 'Tab', code: 'Tab', ctrlKey: true, shiftKey: true }),
      press({ key: '9', code: 'Digit9', metaKey: true }),
    ]

    expect(run.mock.calls).toEqual([['open'], ['close'], [{ select: 2 }], [{ select: 0 }], [{ select: 2 }]])
    expect(events.every((event) => event.defaultPrevented)).toBe(true)
    expect(editorKeys).not.toHaveBeenCalled()
  })

  it('consumes a shortcut for the active tab without running it, and leaves other keys alone', () => {
    const { run } = setup()

    const active = press({ key: '2', code: 'Digit2', metaKey: true })
    const missing = press({ key: '4', code: 'Digit4', metaKey: true })

    expect(active.defaultPrevented).toBe(true)
    expect(missing.defaultPrevented).toBe(false)
    expect(run).not.toHaveBeenCalled()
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
    const { run, vimCommandState } = setup({ vim: { enabled: true, mode: 'normal', helpOpen: false } })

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
    ['Vim is off', { enabled: false, mode: 'normal' as VimMode, helpOpen: false }],
    ['Insert mode', { enabled: true, mode: 'insert' as VimMode, helpOpen: false }],
    ['Vim help is open', { enabled: true, mode: 'normal' as VimMode, helpOpen: true }],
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
    const { run, vimCommandState } = setup({ vim: { enabled: true, mode: 'normal', helpOpen: false } })
    vimCommandState.pending = { prefix: 'g', count: '', motionCount: '' }

    press({ key: 't' }, input)

    expect(run).not.toHaveBeenCalled()
  })
})

// @requirement PRODUCT.md §27.1
describe('workspace tab menu', () => {
  it('runs the menu commands and reports which apply', () => {
    const { run, menu, onMenuStateChange, hook, unregister } = setup({ state: tabs(1, 0) })

    menu('new-tab')
    menu('next-tab')
    menu('close-tab')

    expect(run.mock.calls).toEqual([['open']])
    expect(onMenuStateChange.mock.calls).toEqual([['single']])

    hook.rerender({ state: tabs(3, 0) })
    menu('previous-tab')
    menu('next-tab')
    menu('close-tab')

    expect(run.mock.calls.slice(1)).toEqual([[{ select: 2 }], [{ select: 1 }], ['close']])
    expect(onMenuStateChange.mock.calls).toEqual([['single'], ['multiple']])

    hook.unmount()

    expect(unregister).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §27
  it('reports the commands as unavailable while the editor cannot change tabs', () => {
    const { onMenuStateChange } = setup({ canChange: false })

    expect(onMenuStateChange.mock.calls).toEqual([['unavailable']])
  })
})
