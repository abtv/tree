import type { MenuItem, MenuItemConstructorOptions, NativeImage } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import type { AppearancePreference } from '../../shared/appearance'
import type { TabMenuState } from '../../shared/ipc'
import {
  applicationMenuTemplate as createTemplate,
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
    viewCommand: vi.fn(),
    findCommand: vi.fn(),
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
    alwaysOnTop: false,
    appearance: 'system' as AppearancePreference,
    notes: { canExport: false, canImport: false, canInstallUpdate: false },
    tabs: 'multiple' as TabMenuState,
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
  ['File', 'New Tab', 'CommandOrControl+T', 'new-tab'],
  ['File', 'Close Tab', 'CommandOrControl+W', 'close-tab'],
  ['Window', 'Show Previous Tab', 'CommandOrControl+Shift+[', 'previous-tab'],
  ['Window', 'Show Next Tab', 'CommandOrControl+Shift+]', 'next-tab'],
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
    ...submenuItems(template, 'Window'),
    ...submenuItems(template, 'View').filter((item) => item.label === 'Tree' || item.label === 'Agenda'),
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

  // @requirement PRODUCT.md §27.1
  // @requirement PRODUCT.md §27.2
  it.each([
    ['unavailable', false, [false, false, false, false]],
    ['single', false, [true, false, false, false]],
    ['multiple', false, [true, true, true, true]],
    ['multiple', true, [false, false, false, false]],
  ] as const)('enables the tab commands for %s tabs (modal %s)', (tabs, modalOpen, enabled) => {
    const template = applicationMenuTemplate(state({ tabs, modalOpen }), createActions())

    expect(TAB_ITEMS.map(([menu, label]) => menuItem(template, menu, label).enabled)).toEqual(enabled)
  })

  // @requirement PRODUCT.md §27.5
  it.each([
    ['unavailable', false, 'Pin Tab', false, false],
    ['unavailable-pinned', false, 'Unpin Tab', false, false],
    ['single', false, 'Pin Tab', true, false],
    ['single-pinned', false, 'Unpin Tab', true, false],
    ['multiple', false, 'Pin Tab', true, true],
    ['multiple-pinned', false, 'Unpin Tab', true, false],
    ['multiple', true, 'Pin Tab', false, false],
  ] as const)(
    'offers Pin Tab or Unpin Tab and disables Close Tab for pinned tabs (%s, modal %s)',
    (tabs, modalOpen, label, pinEnabled, closeEnabled) => {
      const actions = createActions()
      const template = applicationMenuTemplate(state({ tabs, modalOpen }), actions)
      const pin = menuItem(template, 'File', label)

      clickWithChecked(pin, false)

      expect([pin.enabled, pin.accelerator]).toEqual([pinEnabled, undefined])
      expect(menuItem(template, 'File', 'Close Tab').enabled).toBe(closeEnabled)
      expect(actions.tabCommand.mock.calls).toEqual([['toggle-pin-tab']])
    },
  )

  // @requirement PRODUCT.md §27.2
  it('keeps the Window tab commands enabled while the active tab is pinned', () => {
    const template = applicationMenuTemplate(state({ tabs: 'multiple-pinned' }), createActions())

    expect(['Show Previous Tab', 'Show Next Tab'].map((label) => menuItem(template, 'Window', label).enabled)).toEqual([
      true,
      true,
    ])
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

  it('supports menu consumers without update actions', () => {
    const actions: ApplicationMenuActions = {
      showAbout: vi.fn(),
      requestQuit: vi.fn(),
      setVimEnabled: vi.fn(),
      setAlwaysOnTop: vi.fn(),
      setAppearance: vi.fn(),
      notesCommand: vi.fn(),
      viewCommand: vi.fn(),
      findCommand: vi.fn(),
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
    const find = submenuItems(template, 'Edit').slice(0, 4)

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
    expect(
      submenuItems(template, 'View')
        .slice(0, 2)
        .every((item) => item.enabled === true),
    ).toBe(true)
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
    const template = applicationMenuTemplate(state(), createActions())

    expect(template.map((entry) => entry.label)).toEqual(['Tree', 'File', 'Edit', 'View', 'Window'])
    expect(submenuItems(template, 'File').map((item) => item.label ?? item.type)).toEqual([
      'New Tab',
      'Close Tab',
      'Pin Tab',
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
      'Search All Nodes…',
      undefined,
      'Vim Editing',
    ])
    expect(submenuItems(template, 'View').map((item) => item.label ?? item.type)).toEqual([
      'Tree',
      'Agenda',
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
  it('uses native symbols for views and notes actions while retaining text and command routing', () => {
    const createSymbol = vi.fn((name: string) => ({ name }) as unknown as NativeImage)
    const icons = createMenuIcons(createSymbol)

    expect(createSymbol.mock.calls).toEqual([
      ['point.3.connected.trianglepath.dotted'],
      ['calendar'],
      ['square.and.arrow.up'],
      ['square.and.arrow.down'],
    ])

    const actions = createActions()
    const template = applicationMenuTemplate(state(), actions, icons)
    const views = submenuItems(template, 'View')

    expect(views.slice(0, 2).map((item) => [item.label, item.icon, item.accelerator])).toEqual([
      ['Tree', icons.tree, undefined],
      ['Agenda', icons.agenda, undefined],
    ])
    expect(
      submenuItems(template, 'File')
        .filter((item) => NOTES_ITEMS.has(item.label ?? ''))
        .map((item) => item.icon),
    ).toEqual([icons.export, icons.import])

    clickWithChecked(views[0]!, false)
    clickWithChecked(views[1]!, false)

    expect(actions.viewCommand.mock.calls).toEqual([['tree'], ['agenda']])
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
