import { describe, expect, it, vi } from 'vitest'
import { ipcEvents } from '../../shared/ipc'
import { RendererState, type RendererWindow } from './renderer-state'

function window({ destroyed = false, loading = false } = {}) {
  return {
    isDestroyed: vi.fn(() => destroyed),
    webContents: { send: vi.fn(), isLoadingMainFrame: vi.fn(() => loading) },
  } satisfies RendererWindow
}

describe('renderer-reported state', () => {
  it('starts with nothing reported and returns to it on reset', () => {
    const state = new RendererState(() => null)
    const initial = {
      notesMenu: state.notesMenu,
      workspaceMenu: state.workspaceMenu,
      modalOpen: state.modalOpen,
      appUpdateBlocked: state.appUpdateBlocked,
    }
    state.setNotesMenu({ canExport: true, canImport: true, canInstallUpdate: true })
    state.setWorkspaceMenu({ available: true, hasSidebar: true, sidebarHidden: true, paneFocusable: true })
    state.setModalOpen(true)
    state.setAppUpdateBlocked(true)

    state.reset()

    expect(initial).toEqual({
      notesMenu: { canExport: false, canImport: false, canInstallUpdate: false },
      workspaceMenu: { available: false, hasSidebar: false, sidebarHidden: false, paneFocusable: false },
      modalOpen: false,
      appUpdateBlocked: false,
    })
    expect({
      notesMenu: state.notesMenu,
      workspaceMenu: state.workspaceMenu,
      modalOpen: state.modalOpen,
      appUpdateBlocked: state.appUpdateBlocked,
    }).toEqual(initial)
  })

  it('updates the available outline commands when a command changes or the list shrinks', () => {
    const state = new RendererState(() => null)
    state.setOutlineMenu(['undo', 'indent'])

    expect(state.setOutlineMenu(['undo', 'outdent'])).toBe(true)
    expect(state.outlineMenu).toEqual(['undo', 'outdent'])
    expect(state.setOutlineMenu(['undo', 'outdent'])).toBe(false)

    expect(state.setOutlineMenu(['undo'])).toBe(true)
    expect(state.outlineMenu).toEqual(['undo'])
  })

  it('reports a changed menu state only when a field differs from the stored one', () => {
    const state = new RendererState(() => null)

    const notes = [
      state.setNotesMenu({ canExport: true, canImport: false, canInstallUpdate: false }),
      state.setNotesMenu({ canExport: true, canImport: false, canInstallUpdate: false }),
      state.setNotesMenu({ canExport: true, canImport: false, canInstallUpdate: true }),
    ]
    const workspace = [
      state.setWorkspaceMenu({ available: true, hasSidebar: false, sidebarHidden: false, paneFocusable: false }),
      state.setWorkspaceMenu({ available: true, hasSidebar: false, sidebarHidden: false, paneFocusable: false }),
      state.setWorkspaceMenu({ available: true, hasSidebar: true, sidebarHidden: false, paneFocusable: false }),
      state.setWorkspaceMenu({ available: true, hasSidebar: true, sidebarHidden: false, paneFocusable: true }),
      state.setWorkspaceMenu({ available: true, hasSidebar: true, sidebarHidden: true, paneFocusable: false }),
      state.setWorkspaceMenu({ available: false, hasSidebar: true, sidebarHidden: true, paneFocusable: false }),
    ]

    expect(notes).toEqual([true, false, true])
    expect(workspace).toEqual([true, false, true, true, true, true])
    expect(state.notesMenu.canInstallUpdate).toBe(true)
    expect(state.workspaceMenu).toEqual({
      available: false,
      hasSidebar: true,
      sidebarHidden: true,
      paneFocusable: false,
    })
  })
})

describe('sending to the main window', () => {
  it.each([
    ['a loaded window', { destroyed: false, loading: false }, [true, true]],
    ['a loading window', { destroyed: false, loading: true }, [true, false]],
    ['a destroyed window', { destroyed: true, loading: false }, [false, false]],
    ['a destroyed window that reports loading', { destroyed: true, loading: true }, [false, false]],
  ] as const)('sends to %s only when its preconditions hold', (_, options, [sent, sentToLoaded]) => {
    const target = window(options)
    const state = new RendererState(() => target)

    const results = [state.send(ipcEvents.vimEnabledChanged, true), state.sendToLoaded(ipcEvents.searchMenuCommand)]

    expect(results).toEqual([sent, sentToLoaded])
    // Electron throws when the web contents of a destroyed window are read, so that check comes first.
    if (options.destroyed) expect(target.webContents.isLoadingMainFrame).not.toHaveBeenCalled()
    expect(target.webContents.send.mock.calls).toEqual([
      ...(sent ? [[ipcEvents.vimEnabledChanged, true]] : []),
      ...(sentToLoaded ? [[ipcEvents.searchMenuCommand]] : []),
    ])
  })

  it('sends nothing without a main window and reads the current window at each send', () => {
    let current: RendererWindow | null = null
    const state = new RendererState(() => current)

    const before = [state.send(ipcEvents.aboutRequested), state.sendToLoaded(ipcEvents.aboutRequested)]
    const target = window()
    current = target
    const after = state.sendToLoaded(ipcEvents.aboutRequested)

    expect(before).toEqual([false, false])
    expect(after).toBe(true)
    expect(target.webContents.send).toHaveBeenCalledExactlyOnceWith(ipcEvents.aboutRequested)
  })
})
