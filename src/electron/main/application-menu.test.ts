import type { MenuItem, MenuItemConstructorOptions, NativeImage } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { commandRegistry, type CommandShortcut } from '../../application/command-registry'
import type { AppearancePreference } from '../../shared/appearance'
import { outlineCommands, type TabMenuState } from '../../shared/ipc'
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
    findCommand: vi.fn(),
    outlineCommand: vi.fn(),
    tabCommand: vi.fn(),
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
    tabs: TabMenuState
  }> = {},
) {
  return {
    modalOpen: false,
    vimEnabled: false,
    outline: outlineCommands,
    alwaysOnTop: false,
    appearance: 'system' as AppearancePreference,
    notes: { canExport: false, canImport: false, canInstallUpdate: false },
    tabs: { available: true, multiple: true, closable: true, hasColumn: true, sidebarHidden: false } as TabMenuState,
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
const TAB_ITEMS = [
  ['File', 'Close Tab', 'CommandOrControl+W', 'close-tab'],
  ['Window', 'Show Previous Tab', 'CommandOrControl+Shift+[', 'previous-tab'],
  ['Window', 'Show Next Tab', 'CommandOrControl+Shift+]', 'next-tab'],
  ['View', 'Hide Sidebar', 'Control+Command+S', 'toggle-sidebar'],
] as const

// Every menu item that shows a shortcut, in menu order, with the command panel command that runs the same action
// and the accelerator the item shows.
const SHORTCUT_ITEMS = [
  ['Tree', 'Quit Tree', 'quit', 'CommandOrControl+Q'],
  ['File', 'Close Tab', 'close-tab', 'CommandOrControl+W'],
  ['Edit', 'Find…', 'find', 'CommandOrControl+F'],
  ['Edit', 'Find Next', 'find-next', 'CommandOrControl+G'],
  ['Edit', 'Find Previous', 'find-previous', 'CommandOrControl+Shift+G'],
  ['Edit', 'Search…', 'search-all-nodes', 'CommandOrControl+;'],
  ['View', 'Hide Sidebar', 'toggle-sidebar', 'Control+Command+S'],
  ['Window', 'Show Previous Tab', 'show-previous-tab', 'CommandOrControl+Shift+['],
  ['Window', 'Show Next Tab', 'show-next-tab', 'CommandOrControl+Shift+]'],
] as const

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

  // Every reported state with and without a modal. The expected values are the menu of the former six
  // string states: an unavailable state disables every tab command whatever its tab count.
  const TAB_MENU_CASES = [false, true].flatMap((available) =>
    [false, true].flatMap((multiple) =>
      [false, true].flatMap((protectedTab) =>
        [false, true].map((modalOpen) => ({ available, multiple, protectedTab, modalOpen })),
      ),
    ),
  )

  // @requirement PRODUCT.md §27.1
  // @requirement PRODUCT.md §27.2
  // @requirement PRODUCT.md §27.5
  it.each(TAB_MENU_CASES)(
    'enables the tab commands for available $available, multiple $multiple, protected $protectedTab, modal $modalOpen',
    ({ available, multiple, protectedTab, modalOpen }) => {
      const actions = createActions()
      const template = applicationMenuTemplate(
        state({
          tabs: {
            available,
            multiple,
            closable: multiple && !protectedTab,
            hasColumn: multiple || protectedTab,
            sidebarHidden: false,
          },
          modalOpen,
        }),
        actions,
      )
      const usable = available && !modalOpen

      expect(TAB_ITEMS.map(([menu, label]) => menuItem(template, menu, label).enabled)).toEqual([
        usable && multiple && !protectedTab,
        usable && multiple,
        usable && multiple,
        usable && (multiple || protectedTab),
      ])
    },
  )

  // @requirement PRODUCT.md §27.2
  it('keeps the Window tab commands enabled while the active tab is marked', () => {
    const template = applicationMenuTemplate(
      state({ tabs: { available: true, multiple: true, closable: false, hasColumn: true, sidebarHidden: false } }),
      createActions(),
    )

    expect(['Show Previous Tab', 'Show Next Tab'].map((label) => menuItem(template, 'Window', label).enabled)).toEqual([
      true,
      true,
    ])
  })

  // @requirement PRODUCT.md §27.4
  it('offers Show Sidebar while the tab column is hidden and routes it to the same command', () => {
    const actions = createActions()
    const template = applicationMenuTemplate(
      state({ tabs: { available: true, multiple: true, closable: true, hasColumn: true, sidebarHidden: true } }),
      actions,
    )
    const show = menuItem(template, 'View', 'Show Sidebar')

    clickWithChecked(show, false)

    expect([show.enabled, show.accelerator, show.registerAccelerator]).toEqual([true, 'Control+Command+S', false])
    expect(submenuItems(template, 'View').some((item) => item.label === 'Hide Sidebar')).toBe(false)
    expect(actions.tabCommand.mock.calls).toEqual([['toggle-sidebar']])
  })

  // @requirement PRODUCT.md §27.1
  // @requirement PRODUCT.md §27.2
  it('shows the tab shortcuts without registering them and routes each tab command', () => {
    const actions = createActions()
    const template = applicationMenuTemplate(state(), actions)

    for (const [menu, label, accelerator] of TAB_ITEMS) {
      const item = menuItem(template, menu, label)
      expect([item.accelerator, item.registerAccelerator]).toEqual([accelerator, false])
      clickWithChecked(item, false)
    }

    expect(actions.tabCommand.mock.calls).toEqual(TAB_ITEMS.map(([, , , command]) => [command]))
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
      findCommand: vi.fn(),
      outlineCommand: vi.fn(),
      tabCommand: vi.fn(),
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

  it('routes Update App and all find commands through their own actions', () => {
    const actions = createActions()
    const template = applicationMenuTemplate(state(), actions)
    const find = submenuItems(template, 'Edit').filter(
      (item) => item.label?.startsWith('Find') || item.label === 'Search All Notes…',
    )

    for (const item of find) clickWithChecked(item, false)
    clickWithChecked(
      submenuItems(template, 'Tree').find((item) => item.id === 'update-app')!,
      false,
    )

    expect(actions.findCommand.mock.calls).toEqual([['find'], ['next'], ['previous'], ['all']])
    expect(actions.updateApp).toHaveBeenCalledOnce()
    expect(find.map((item) => [item.enabled, item.registerAccelerator, item.accelerator])).toEqual([
      [true, false, 'CommandOrControl+F'],
      [true, false, 'CommandOrControl+G'],
      [true, false, 'CommandOrControl+Shift+G'],
      [true, false, 'CommandOrControl+;'],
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
      'Close Tab',
      'separator',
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
    expect(submenuItems(template, 'Edit').map((item) => item.label)).toEqual([
      'Find…',
      'Find Next',
      'Find Previous',
      'Search…',
      undefined,
      'Vim Editing',
    ])
    expect(submenuItems(template, 'View').map((item) => item.label ?? item.type)).toEqual([
      'Hide Sidebar',
      'separator',
      'Appearance',
    ])
    expect(appearanceItems(template).map((item) => item.label)).toEqual(['Automatic', 'Light', 'Dark', 'Gray', 'White'])
    expect(submenuItems(template, 'Window').map((item) => item.label ?? item.type)).toEqual([
      'Show Previous Tab',
      'Show Next Tab',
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
