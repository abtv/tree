import type { MenuItem, MenuItemConstructorOptions, NativeImage } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { commandRegistry, type CommandShortcut } from '../../application/command-registry'
import type { AppearancePreference } from '../../shared/appearance'
import { outlineCommands, type WorkspaceMenuState } from '../../shared/ipc'
import {
  applicationMenuTemplate as createTemplate,
  electronAccelerator,
  type ApplicationMenuActions,
  type ApplicationMenuState,
} from './application-menu'
import { createMenuIcons } from './menu-icons'

function applicationMenuTemplate(
  state: ApplicationMenuState,
  actions: ApplicationMenuActions,
  icons = createMenuIcons((name) => ({ name }) as unknown as NativeImage),
) {
  return createTemplate(state, actions, icons)
}

function createActions() {
  return {
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn(),
    updateApp: vi.fn(),
    showAbout: vi.fn(),
    requestQuit: vi.fn(),
    setVimEnabled: vi.fn(),
    setAlwaysOnTop: vi.fn(),
    setAppearance: vi.fn(),
    notesCommand: vi.fn(),
    search: vi.fn(),
    outlineCommand: vi.fn(),
    workspaceMenuCommand: vi.fn(),
  }
}

function agentActions() {
  return { ...createActions(), setAgentEnabled: vi.fn(), showAgentTools: vi.fn() }
}

function state(
  overrides: Partial<{
    vimEnabled: boolean
    agentEnabled: boolean
    alwaysOnTop: boolean
    appearance: AppearancePreference
    modalOpen: boolean
    workspace: WorkspaceMenuState
  }> = {},
) {
  return {
    modalOpen: false,
    vimEnabled: false,
    outline: outlineCommands,
    alwaysOnTop: false,
    appearance: 'system' as AppearancePreference,
    notes: { canExport: false, canImport: false, canInstallUpdate: false },
    workspace: { available: true, hasSidebar: true, sidebarHidden: false } as WorkspaceMenuState,
    ...overrides,
  }
}

function submenuItems(template: MenuItemConstructorOptions[], label: string): MenuItemConstructorOptions[] {
  const menu = template.find((entry) => entry.label === label)
  return Array.isArray(menu?.submenu) ? menu.submenu : []
}

function menuItem(template: MenuItemConstructorOptions[], menu: string, label: string): MenuItemConstructorOptions {
  const item = submenuItems(template, menu).find((entry) => entry.label === label)
  if (item === undefined) throw new Error(`Missing ${menu} > ${label}`)
  return item
}

const NOTES_ITEMS = new Set(['Export Notes…', 'Import Notes…'])

// Every menu item that shows a shortcut, in menu order, with the command panel command that runs the same action
// and the accelerator the item shows.
const SHORTCUT_ITEMS = [
  ['Tree', 'Quit Tree', 'quit', 'CommandOrControl+Q'],
  ['Edit', 'Search…', 'search-all-nodes', 'CommandOrControl+F'],
  ['View', 'Hide Sidebar', 'toggle-sidebar', 'Control+Command+S'],
  ['Window', 'Focus Previous Pane', 'focus-previous-pane', 'CommandOrControl+Shift+['],
  ['Window', 'Focus Next Pane', 'focus-next-pane', 'CommandOrControl+Shift+]'],
] as const

// Every item of a template, submenus included.
function allItems(items: readonly MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return items.flatMap((item) => [item, ...(Array.isArray(item.submenu) ? allItems(item.submenu) : [])])
}

function appearanceItems(template: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  const appearance = submenuItems(template, 'View').find((item) => item.label === 'Appearance')
  return Array.isArray(appearance?.submenu) ? appearance.submenu : []
}

function clickWithChecked(item: MenuItemConstructorOptions, checked: boolean): void {
  item.click?.({ checked } as MenuItem, undefined, {} as Electron.KeyboardEvent)
}

it('disables main-window commands while About is modal but keeps About, Quit and Appearance available', () => {
  const template = applicationMenuTemplate(state({ modalOpen: true }), createActions())
  const blocked = [
    ...submenuItems(template, 'File'),
    ...submenuItems(template, 'Edit'),
    ...submenuItems(template, 'Outline'),
    ...submenuItems(template, 'Help'),
    ...submenuItems(template, 'Window'),
  ].filter((item) => item.type !== 'separator')

  expect(blocked.length).toBeGreaterThan(0)
  expect(blocked.every((item) => item.enabled === false)).toBe(true)
  expect(
    submenuItems(template, 'Tree')
      .filter((item) => item.label === 'About Tree' || item.label === 'Quit Tree')
      .every((item) => item.enabled !== false),
  ).toBe(true)
  expect(appearanceItems(template).every((item) => item.enabled !== false)).toBe(true)
})

describe('application menu template', () => {
  it('offers standard editing actions without stealing editor shortcuts', () => {
    const actions = createActions()
    const template = applicationMenuTemplate(state(), actions)

    expect(template.map((entry) => entry.label)).toEqual(['Tree', 'File', 'Edit', 'Outline', 'View', 'Window', 'Help'])
    for (const [menu, label, command, shortcut] of [
      ['Edit', 'Undo', 'undo', 'Cmd+Z'],
      ['Edit', 'Redo', 'redo', 'Shift+Cmd+Z'],
      ['Edit', 'Select All', 'selectAll', 'Cmd+A'],
      ['Edit', 'Cut', 'cut', 'Cmd+X'],
      ['Edit', 'Copy', 'copy', 'Cmd+C'],
      ['Edit', 'Paste', 'paste', 'Cmd+V'],
      ['Outline', 'Add Child', 'child'],
      ['Outline', 'Add Item Below', 'below'],
      ['Outline', 'Indent', 'indent', 'Tab'],
      ['Outline', 'Outdent', 'outdent', 'Shift+Tab'],
      ['Outline', 'Strikethrough', 'strike', 'Cmd+Enter'],
      ['Outline', 'Move to…', 'move'],
      ['Outline', 'Toggle Star', 'star'],
      ['Outline', 'Toggle Mark', 'mark'],
      ['Outline', 'Show Archive', 'archive'],
      ['Outline', 'Copy Branch', 'copyBranch'],
      ['Outline', 'Cut Branch', 'cutBranch'],
      ['Outline', 'Paste Branch', 'pasteBranch'],
      ['Outline', 'Duplicate Branch', 'duplicate'],
      ['Outline', 'Delete Branch', 'delete'],
      ['View', 'Command Panel…', 'commands', 'Cmd+Shift+P'],
      ['Help', 'Tree Shortcuts', 'help'],
      ['Help', 'Command Panel…', 'commands', 'Cmd+Shift+P'],
    ] as const) {
      const entry = menuItem(template, menu, label)
      expect(entry.enabled).toBe(true)
      expect(entry.accelerator).toBe(shortcut)
      if (shortcut) expect(entry.registerAccelerator).toBe(false)
      clickWithChecked(entry, false)
      expect(actions.outlineCommand).toHaveBeenLastCalledWith(command)
    }
    const limited = applicationMenuTemplate({ ...state(), outline: ['copyBranch'] }, actions)
    expect(menuItem(limited, 'Outline', 'Copy Branch').enabled).toBe(true)
    expect(menuItem(limited, 'Outline', 'Paste Branch').enabled).toBe(false)
  })

  it.each([
    [false, false, false],
    [true, true, false],
    [true, true, true],
  ])('gates available notes actions during modal display (%s, %s, %s)', (canExport, canImport, modalOpen) => {
    const template = applicationMenuTemplate(
      { ...state({ modalOpen }), notes: { canExport, canImport, canInstallUpdate: false } },
      createActions(),
    )

    expect(
      submenuItems(template, 'File')
        .filter((item) => NOTES_ITEMS.has(item.label ?? ''))
        .map((item) => item.enabled),
    ).toEqual([canExport && !modalOpen, canImport && !modalOpen])
  })

  // Every reported state with and without a modal.
  const WORKSPACE_MENU_CASES = [false, true].flatMap((available) =>
    [false, true].flatMap((hasSidebar) => [false, true].map((modalOpen) => ({ available, hasSidebar, modalOpen }))),
  )

  // @requirement PRODUCT.md §27.4
  it.each(WORKSPACE_MENU_CASES)(
    'enables Hide Sidebar for available $available, sidebar $hasSidebar, modal $modalOpen',
    ({ available, hasSidebar, modalOpen }) => {
      const template = applicationMenuTemplate(
        state({ workspace: { available, hasSidebar, sidebarHidden: false, paneFocusable: false }, modalOpen }),
        createActions(),
      )

      expect(menuItem(template, 'View', 'Hide Sidebar').enabled).toBe(available && hasSidebar && !modalOpen)
    },
  )

  // @requirement PRODUCT.md §27.4
  it('offers Show Sidebar while the sidebar is hidden and routes it to the same command', () => {
    const actions = createActions()
    const template = applicationMenuTemplate(
      state({ workspace: { available: true, hasSidebar: true, sidebarHidden: true, paneFocusable: false } }),
      actions,
    )
    const show = menuItem(template, 'View', 'Show Sidebar')

    clickWithChecked(show, false)

    expect([show.enabled, show.accelerator, show.registerAccelerator]).toEqual([true, 'Control+Command+S', false])
    expect(submenuItems(template, 'View').some((item) => item.label === 'Hide Sidebar')).toBe(false)
    expect(actions.workspaceMenuCommand.mock.calls).toEqual([['toggle-sidebar']])
  })

  // @requirement PRODUCT.md §27.4
  it.each(
    [false, true].flatMap((available) =>
      [false, true].flatMap((paneFocusable) =>
        [false, true].map((modalOpen) => ({ available, paneFocusable, modalOpen })),
      ),
    ),
  )(
    'enables the pane focus items for available $available, focusable pane $paneFocusable, modal $modalOpen',
    ({ available, paneFocusable, modalOpen }) => {
      const template = applicationMenuTemplate(
        state({ workspace: { available, hasSidebar: true, sidebarHidden: false, paneFocusable }, modalOpen }),
        createActions(),
      )

      for (const label of ['Focus Previous Pane', 'Focus Next Pane'])
        expect(menuItem(template, 'Window', label).enabled).toBe(available && paneFocusable && !modalOpen)
    },
  )

  // @requirement PRODUCT.md §27.4
  it('routes the pane focus items to their commands and leaves their keys to the renderer', () => {
    const actions = createActions()
    const template = applicationMenuTemplate(
      state({ workspace: { available: true, hasSidebar: true, sidebarHidden: false, paneFocusable: true } }),
      actions,
    )
    const previous = menuItem(template, 'Window', 'Focus Previous Pane')
    const next = menuItem(template, 'Window', 'Focus Next Pane')

    clickWithChecked(previous, false)
    clickWithChecked(next, false)

    expect([previous.registerAccelerator, next.registerAccelerator]).toEqual([false, false])
    expect(actions.workspaceMenuCommand.mock.calls).toEqual([['focus-previous-pane'], ['focus-next-pane']])
  })

  // Closing the main window quits Tree, so no item may take Cmd+W, as a close item or the close roles would.
  // @requirement PRODUCT.md §9.3
  it.each([false, true])('leaves Cmd+W without a menu item (Vim %s)', (vimEnabled) => {
    const items = allItems(applicationMenuTemplate(state({ vimEnabled }), createActions()))

    expect(items.filter((item) => /\+W$/i.test(String(item.accelerator ?? '')))).toEqual([])
    expect(items.filter((item) => ['close', 'windowMenu', 'fileMenu'].includes(String(item.role)))).toEqual([])
  })

  // @requirement PRODUCT.md §20.2.30
  it('shows the shortcut of each command panel command as the accelerator of its menu item', () => {
    const template = applicationMenuTemplate(state({ vimEnabled: true }), createActions())
    const registryShortcut = (name: string): CommandShortcut => {
      const shortcut = commandRegistry.find((command) => command.name === name)?.shortcut
      if (shortcut === undefined) throw new Error(`Missing shortcut for ${name}`)
      return shortcut
    }

    const shown = template.flatMap((menu) =>
      submenuItems(template, menu.label ?? '')
        .filter((item) => item.accelerator !== undefined)
        .map((item) => [menu.label, item.label, item.accelerator]),
    )

    expect(shown).toEqual(SHORTCUT_ITEMS.map(([menu, label, , accelerator]) => [menu, label, accelerator]))
    expect(SHORTCUT_ITEMS.map(([, , name]) => electronAccelerator(registryShortcut(name)))).toEqual(
      SHORTCUT_ITEMS.map(([, , , accelerator]) => accelerator),
    )
    // Line numbers have no menu item, so their shortcut appears in the command panel alone.
    expect(
      commandRegistry
        .filter((command) => command.shortcut !== undefined)
        .map((command) => command.name)
        .filter((name) => !SHORTCUT_ITEMS.some(([, , item]) => item === name)),
    ).toEqual(['toggle-line-numbers'])
  })

  it.each([
    [{ key: 'Q' }, 'CommandOrControl+Q'],
    [{ key: 'G', shift: true }, 'CommandOrControl+Shift+G'],
    [{ key: 'L', control: true }, 'Control+L'],
    [{ key: 'L', control: true, shift: true }, 'Control+Shift+L'],
    [{ key: 'S', withControl: true }, 'Control+Command+S'],
    [{ key: 'S', withControl: true, shift: true }, 'Control+Command+Shift+S'],
  ] as const)('writes the registry shortcut %j as the accelerator %s', (shortcut, accelerator) => {
    expect(electronAccelerator(shortcut)).toBe(accelerator)
  })

  it('supports menu consumers without update actions', () => {
    const actions: ApplicationMenuActions = {
      showAbout: vi.fn(),
      requestQuit: vi.fn(),
      setVimEnabled: vi.fn(),
      setAlwaysOnTop: vi.fn(),
      setAppearance: vi.fn(),
      notesCommand: vi.fn(),
      search: vi.fn(),
      outlineCommand: vi.fn(),
      workspaceMenuCommand: vi.fn(),
    }
    const items = submenuItems(applicationMenuTemplate(state(), actions), 'Tree')
    const download = submenuItems(
      applicationMenuTemplate({ ...state(), updateDownloadVersion: '1.2.4' }, actions),
      'Tree',
    ).find((item) => item.id === 'download-update')!

    expect(() => {
      clickWithChecked(
        items.find((item) => item.id === 'check-for-updates')!,
        false,
      )
      clickWithChecked(
        items.find((item) => item.id === 'update-app')!,
        false,
      )
      clickWithChecked(download, false)
    }).not.toThrow()
  })

  it.each([
    [{}, true, true],
    [{ updatesSupported: false }, false, true],
    [{ updateReady: false }, true, false],
    [{ updateChecking: true }, false, false],
    [{ updateApplying: true }, false, false],
    [{ updateBlocked: true }, false, false],
    [{ modalOpen: true }, false, false],
    [{ notes: { canExport: false, canImport: true, canInstallUpdate: true } }, true, true],
    [{ notes: { canExport: false, canImport: false, canInstallUpdate: true } }, true, true],
    [{ notes: { canExport: true, canImport: false, canInstallUpdate: false } }, true, false],
  ] as const)('applies independent update availability guards for %j', (overrides, canCheck, canUpdate) => {
    const actions = createActions()
    const template = applicationMenuTemplate(
      {
        ...state(),
        updatesSupported: true,
        updateReady: true,
        notes: { canExport: true, canImport: true, canInstallUpdate: true },
        ...overrides,
      },
      actions,
    )
    const items = submenuItems(template, 'Tree')

    expect(items.find((item) => item.id === 'check-for-updates')?.enabled).toBe(canCheck)
    expect(items.find((item) => item.id === 'update-app')?.enabled).toBe(canUpdate)
  })

  it.each([
    [{}, true],
    [{ updateDownloading: true }, false],
    [{ updateChecking: true }, false],
    [{ updateApplying: true }, false],
    [{ updateBlocked: true }, false],
    [{ modalOpen: true }, false],
  ] as const)('offers manual download independently of install readiness for %j', (overrides, enabled) => {
    const actions = createActions()
    const items = submenuItems(
      applicationMenuTemplate(
        { ...state(), updatesSupported: true, updateDownloadVersion: '1.2.4', ...overrides },
        actions,
      ),
      'Tree',
    )

    const download = items.find((item) => item.id === 'download-update')!

    expect(download).toMatchObject({ label: 'Download Update 1.2.4', enabled })
    expect(items.find((item) => item.id === 'update-app')).toBeUndefined()
    expect(items.find((item) => item.id === 'check-for-updates')?.enabled).toBe(enabled)
    if (enabled) {
      clickWithChecked(download, false)
      expect(actions.downloadUpdate).toHaveBeenCalledExactlyOnceWith('1.2.4')
      expect(actions.updateApp).not.toHaveBeenCalled()
    }
  })

  // @requirement PRODUCT.md §20.14
  it('routes Update App and Search through their own actions', () => {
    const actions = createActions()
    const template = applicationMenuTemplate(state(), actions)
    const search = menuItem(template, 'Edit', 'Search…')

    clickWithChecked(search, false)
    clickWithChecked(
      submenuItems(template, 'Tree').find((item) => item.id === 'update-app')!,
      false,
    )

    expect(actions.search).toHaveBeenCalledExactlyOnceWith()
    expect(actions.updateApp).toHaveBeenCalledOnce()
    expect([search.enabled, search.registerAccelerator, search.accelerator]).toEqual([
      true,
      false,
      'CommandOrControl+F',
    ])
    expect(menuItem(template, 'Window', 'Float on Top').enabled).toBe(true)
    expect(submenuItems(template, 'Edit').find((item) => item.label === 'Vim Editing')?.enabled).toBe(true)
  })

  it('keeps both update commands visible and enables only available actions', () => {
    const actions = createActions()
    const initial = submenuItems(applicationMenuTemplate(state(), actions), 'Tree')
    expect(initial.find((item) => item.label === 'Check for Updates…')?.enabled).toBe(false)
    expect(initial.find((item) => item.label === 'Restart and Install Update')?.enabled).toBe(false)
    const available = submenuItems(
      applicationMenuTemplate(
        {
          ...state(),
          updatesSupported: true,
          updateReady: true,
          updateVersion: '1.2.4',
          notes: { canExport: true, canImport: true, canInstallUpdate: true },
        },
        actions,
      ),
      'Tree',
    )
    clickWithChecked(
      available.find((item) => item.label === 'Check for Updates…')!,
      false,
    )
    expect(actions.checkForUpdates).toHaveBeenCalledOnce()
    expect(available.find((item) => item.id === 'update-app')?.label).toBe('Restart and Install 1.2.4')
    expect(actions.updateApp).not.toHaveBeenCalled()
    const busy = submenuItems(
      applicationMenuTemplate({ ...state(), updatesSupported: true, updateReady: true, updateChecking: true }, actions),
      'Tree',
    )
    expect(
      busy
        .filter((item) => item.id === 'check-for-updates' || item.id === 'update-app')
        .every((item) => item.enabled === false),
    ).toBe(true)
  })
  // @requirement PRODUCT.md §25.1
  it('orders notes commands, applies availability and dispatches without shortcuts', () => {
    const actions = createActions()
    const template = applicationMenuTemplate(
      { ...state(), notes: { canExport: true, canImport: false, canInstallUpdate: false } },
      actions,
    )
    const items = submenuItems(template, 'File').filter((item) => NOTES_ITEMS.has(item.label ?? ''))

    expect(items.map((item) => [item.label, item.enabled, item.accelerator])).toEqual([
      ['Export Notes…', true, undefined],
      ['Import Notes…', false, undefined],
    ])

    clickWithChecked(items[0]!, false)
    clickWithChecked(items[1]!, false)

    expect(actions.notesCommand.mock.calls).toEqual([['export'], ['import']])
  })
  // @requirement PRODUCT.md §9.3
  it('follows the macOS layout: Quit in the app menu, Vim in Edit, Appearance in View, Float on Top in Window', () => {
    const template = applicationMenuTemplate(state({ vimEnabled: true }), createActions())

    expect(template.map((entry) => entry.label)).toEqual(['Tree', 'File', 'Edit', 'View', 'Window'])
    expect(submenuItems(template, 'File').map((item) => item.label ?? item.type)).toEqual([
      'Export Notes…',
      'Import Notes…',
    ])
    expect(submenuItems(template, 'Tree').map((item) => item.label)).toEqual([
      'About Tree',
      'Check for Updates…',
      'Restart and Install Update',
      undefined,
      'Quit Tree',
    ])
    expect(submenuItems(template, 'Tree')[3]?.type).toBe('separator')
    expect(submenuItems(template, 'Edit').map((item) => item.label)).toEqual(['Search…', undefined, 'Vim Editing'])
    expect(submenuItems(template, 'View').map((item) => item.label ?? item.type)).toEqual([
      'Hide Sidebar',
      'separator',
      'Appearance',
    ])
    expect(appearanceItems(template).map((item) => item.label)).toEqual(['Automatic', 'Light', 'Dark', 'Gray', 'White'])
    expect(submenuItems(template, 'Window').map((item) => item.label ?? item.type)).toEqual([
      'Focus Previous Pane',
      'Focus Next Pane',
      'separator',
      'Float on Top',
    ])
  })

  // @requirement PRODUCT.md §9.3
  // @requirement PRODUCT.md §25.1
  it('uses native symbols for notes actions while retaining text and command routing', () => {
    const createSymbol = vi.fn((name: string) => ({ name }) as unknown as NativeImage)
    const icons = createMenuIcons(createSymbol)

    expect(createSymbol.mock.calls).toEqual([['square.and.arrow.up'], ['square.and.arrow.down']])

    const template = applicationMenuTemplate(state(), createActions(), icons)

    expect(
      submenuItems(template, 'File')
        .filter((item) => NOTES_ITEMS.has(item.label ?? ''))
        .map((item) => item.icon),
    ).toEqual([icons.export, icons.import])
  })

  // @requirement PRODUCT.md §9.3
  it.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])('shows the current preferences as check marks (vim %s, always on top %s)', (vimEnabled, alwaysOnTop) => {
    const template = applicationMenuTemplate(state({ vimEnabled, alwaysOnTop }), createActions())

    const vim = submenuItems(template, 'Edit').find((item) => item.label === 'Vim Editing')
    const pin = menuItem(template, 'Window', 'Float on Top')

    expect([vim?.type, vim?.checked]).toEqual(['checkbox', vimEnabled])
    expect([pin?.type, pin?.checked]).toEqual(['checkbox', alwaysOnTop])
  })

  // @requirement PRODUCT.md §9.3
  // @requirement PRODUCT.md §20.5
  it.each([
    ['system', [true, false, false, false, false]],
    ['light', [false, true, false, false, false]],
    ['dark', [false, false, true, false, false]],
    ['gray', [false, false, false, true, false]],
    ['white', [false, false, false, false, true]],
  ] as const)('checks exactly the %s appearance radio item', (appearance, checked) => {
    const items = appearanceItems(applicationMenuTemplate(state({ appearance }), createActions()))

    expect(items.map((item) => item.type)).toEqual(['radio', 'radio', 'radio', 'radio', 'radio'])
    expect(items.map((item) => item.checked)).toEqual(checked)
  })

  // @requirement PRODUCT.md §20.5
  it('passes the chosen appearance to its action', () => {
    const actions = createActions()
    const items = appearanceItems(applicationMenuTemplate(state(), actions))

    clickWithChecked(items[1]!, true)
    clickWithChecked(items[2]!, true)
    clickWithChecked(items[3]!, true)
    clickWithChecked(items[4]!, true)
    clickWithChecked(items[0]!, true)

    expect(actions.setAppearance.mock.calls).toEqual([['light'], ['dark'], ['gray'], ['white'], ['system']])
  })

  // @requirement PRODUCT.md §9.3
  it('passes the new check state of each item to its action', () => {
    const actions = createActions()
    const template = applicationMenuTemplate(state({ alwaysOnTop: true }), actions)

    clickWithChecked(
      submenuItems(template, 'Edit').find((item) => item.label === 'Vim Editing')!,
      true,
    )
    clickWithChecked(menuItem(template, 'Window', 'Float on Top'), false)

    expect(actions.setVimEnabled).toHaveBeenCalledExactlyOnceWith(true)
    expect(actions.setAlwaysOnTop).toHaveBeenCalledExactlyOnceWith(false)
    expect(actions.requestQuit).not.toHaveBeenCalled()
    expect(actions.setAppearance).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §9.1
  it('keeps Cmd+Q on the quit item', () => {
    const actions = createActions()
    const items = submenuItems(applicationMenuTemplate(state(), actions), 'Tree')
    expect(items[0]).toMatchObject({ label: 'About Tree' })
    clickWithChecked(items[0]!, false)
    expect(actions.showAbout).toHaveBeenCalledOnce()

    const quit = items.find((item) => item.label === 'Quit Tree')!

    expect(quit.accelerator).toBe('CommandOrControl+Q')

    clickWithChecked(quit, false)

    expect(actions.requestQuit).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §28
  it.each([false, true])(
    'shows the Claude answers setting (on: %s) and its tool access item only while it is on',
    (agentEnabled) => {
      const template = applicationMenuTemplate(state({ agentEnabled }), agentActions())

      const setting = menuItem(template, 'Tree', 'Claude Answers (Experimental)')
      const labels = submenuItems(template, 'Tree').map((item) => item.label ?? item.type)

      expect([setting.type, setting.checked, setting.enabled]).toEqual(['checkbox', agentEnabled, true])
      // The updates follow About Tree (§1.3); the setting forms its own group before Quit Tree.
      expect(labels).toEqual([
        'About Tree',
        'Check for Updates…',
        'Restart and Install Update',
        'separator',
        'Claude Answers (Experimental)',
        ...(agentEnabled ? ['Claude Tool Access'] : []),
        'separator',
        'Quit Tree',
      ])
    },
  )

  // @requirement PRODUCT.md §28
  // @requirement PRODUCT.md §28.4
  it('passes the new Claude answers state and opens tool access through their actions', () => {
    const actions = agentActions()
    const template = applicationMenuTemplate(state({ agentEnabled: true }), actions)

    clickWithChecked(menuItem(template, 'Tree', 'Claude Answers (Experimental)'), false)
    clickWithChecked(menuItem(template, 'Tree', 'Claude Tool Access'), false)

    expect(actions.setAgentEnabled).toHaveBeenCalledExactlyOnceWith(false)
    expect(actions.showAgentTools).toHaveBeenCalledOnce()
  })

  // @requirement PRODUCT.md §9.4
  it('disables the Claude items while a modal is open', () => {
    const template = applicationMenuTemplate(state({ agentEnabled: true, modalOpen: true }), agentActions())

    expect(menuItem(template, 'Tree', 'Claude Answers (Experimental)').enabled).toBe(false)
    expect(menuItem(template, 'Tree', 'Claude Tool Access').enabled).toBe(false)
  })
})
