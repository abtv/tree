// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WorkspaceMenuCommand } from '../shared/ipc'
import { APPLE_SHORTCUTS } from './shortcut-profile'
import { useWorkspaceSidebar } from './use-workspace-sidebar'

interface Props {
  available?: boolean
  canChange?: boolean
  hasSidebar?: boolean
  sidebarHidden?: boolean
}

function setup(initial: Props = {}) {
  const toggle = vi.fn()
  const onMenuStateChange = vi.fn()
  const unregister = vi.fn()
  let menu: ((command: WorkspaceMenuCommand) => void) | undefined
  const registerMenuCommands = vi.fn((listener: (command: WorkspaceMenuCommand) => void) => {
    menu = listener
    return unregister
  })
  const hook = renderHook(
    ({ available = true, canChange = true, hasSidebar = true, sidebarHidden = false }: Props) =>
      useWorkspaceSidebar({
        shortcuts: APPLE_SHORTCUTS,
        available,
        canChange,
        hasSidebar,
        sidebarHidden,
        toggle,
        registerMenuCommands,
        onMenuStateChange,
      }),
    { initialProps: initial },
  )
  return {
    toggle,
    onMenuStateChange,
    registerMenuCommands,
    unregister,
    hook,
    menu: (command: WorkspaceMenuCommand) => menu?.(command),
  }
}

function press(init: KeyboardEventInit, target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(event)
  return event
}

const SIDEBAR = { key: 's', code: 'KeyS', metaKey: true, ctrlKey: true }
const CLOSE = { key: 'w', code: 'KeyW', metaKey: true }

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
})

// @requirement PRODUCT.md §27.4
describe('the sidebar menu state', () => {
  it('reports whether the sidebar can change, exists and is hidden, and each change of them', () => {
    const f = setup({ canChange: true, hasSidebar: true, sidebarHidden: false })

    expect(f.onMenuStateChange).toHaveBeenLastCalledWith({ available: true, hasSidebar: true, sidebarHidden: false })

    f.hook.rerender({ canChange: false, hasSidebar: true, sidebarHidden: true })

    expect(f.onMenuStateChange).toHaveBeenLastCalledWith({ available: false, hasSidebar: true, sidebarHidden: true })

    f.hook.rerender({ canChange: true, hasSidebar: false, sidebarHidden: true })

    expect(f.onMenuStateChange).toHaveBeenLastCalledWith({ available: true, hasSidebar: false, sidebarHidden: true })
    expect(f.onMenuStateChange).toHaveBeenCalledTimes(3)
  })

  it('reports nothing and registers no menu commands on a host without the desktop workspace', () => {
    const f = setup({ available: false })

    expect(f.onMenuStateChange).not.toHaveBeenCalled()
    expect(f.registerMenuCommands).not.toHaveBeenCalled()
  })
})

// @requirement PRODUCT.md §27.4
describe('the sidebar menu command', () => {
  it('toggles the sidebar and unregisters on unmount', () => {
    const f = setup()

    f.menu('toggle-sidebar')

    expect(f.toggle).toHaveBeenCalledOnce()

    f.hook.unmount()

    expect(f.unregister).toHaveBeenCalledOnce()
  })

  it('does nothing while the window has no sidebar, and follows a sidebar that appears later', () => {
    const f = setup({ hasSidebar: false })

    f.menu('toggle-sidebar')

    expect(f.toggle).not.toHaveBeenCalled()

    f.hook.rerender({ hasSidebar: true })
    f.menu('toggle-sidebar')

    expect(f.toggle).toHaveBeenCalledOnce()
    expect(f.registerMenuCommands).toHaveBeenCalledOnce()
  })
})

// @requirement PRODUCT.md §27.4
describe('Ctrl+Cmd+S', () => {
  it('toggles the sidebar once for a held key and claims the key', () => {
    const f = setup()

    const first = press(SIDEBAR)
    const repeated = press({ ...SIDEBAR, repeat: true })

    expect(f.toggle).toHaveBeenCalledOnce()
    expect(first.defaultPrevented).toBe(true)
    expect(repeated.defaultPrevented).toBe(true)
  })

  it('does nothing and leaves the key alone while the window has no sidebar', () => {
    const f = setup({ hasSidebar: false })

    const event = press(SIDEBAR)

    expect(f.toggle).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it('leaves a key inside a dialog to the dialog', () => {
    const f = setup()
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    const button = document.createElement('button')
    dialog.append(button)
    document.body.append(dialog)

    const event = press(SIDEBAR, button)

    expect(f.toggle).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it('runs before a focused editor sees the key', () => {
    setup()
    const editor = document.createElement('textarea')
    document.body.append(editor)
    const seen = vi.fn()
    editor.addEventListener('keydown', seen)

    press(SIDEBAR, editor)

    expect(seen).not.toHaveBeenCalled()
  })
})

// @requirement PRODUCT.md §27
describe('Cmd+W', () => {
  it('is claimed and does nothing, before a focused editor sees it', () => {
    const f = setup({ hasSidebar: false })
    const editor = document.createElement('textarea')
    document.body.append(editor)
    const seen = vi.fn()
    editor.addEventListener('keydown', seen)

    const event = press(CLOSE, editor)

    expect(event.defaultPrevented).toBe(true)
    expect(seen).not.toHaveBeenCalled()
    expect(f.toggle).not.toHaveBeenCalled()
  })

  it('is left alone on a host without the desktop workspace', () => {
    setup({ available: false })

    const event = press(CLOSE)

    expect(event.defaultPrevented).toBe(false)
  })

  it('stops being claimed after unmount', () => {
    const f = setup()
    f.hook.unmount()

    const event = press(CLOSE)

    expect(event.defaultPrevented).toBe(false)
  })
})
