import { describe, expect, it, vi } from 'vitest'
import {
  availableCommands,
  actionLabel,
  type ApplicationCommand,
  commandRegistry,
  matchCommands,
  normalizeCommandHistory,
  rememberCommand,
  standardPanelCommands,
} from './command-registry'

const names = (query: string, history: readonly string[] = []): string[] =>
  matchCommands(query, history).map((command) => command.name)

describe('command registry', () => {
  // @requirement PRODUCT.md §20.2.28
  it('offers Copy without a check mark when copying is available', () => {
    const commands = standardPanelCommands({ enabled: ['copy'], run: vi.fn() })
    const copy = commands.find((command) => command.name === 'copy')!

    expect(copy.enabled).toBe(true)
    expect(copy.active({ alwaysOnTop: false, appearance: 'light', vimEnabled: false, lineNumbers: false })).toBe(false)
  })

  // @requirement PRODUCT.md §20.2.28
  it('shows the standard shortcuts beside standard commands and matches them by name only', () => {
    const commands = standardPanelCommands({ enabled: [], run: vi.fn() })
    const byName = new Map(commands.map((command) => [command.name, command]))

    expect(byName.get('undo')).toMatchObject({ shortcut: { key: 'Z' } })
    expect(byName.get('redo')).toMatchObject({ shortcut: { key: 'Z', shift: true } })
    expect(byName.get('indent')).toMatchObject({ shortcutLabel: 'Tab' })
    expect(byName.get('outdent')).toMatchObject({ shortcutLabel: '⇧Tab' })
    expect(byName.get('add-child')).not.toHaveProperty('shortcut')
    expect(byName.get('add-child')).not.toHaveProperty('shortcutLabel')
    expect(byName.get('indent')).not.toHaveProperty('shortcut')
    expect(commands.every((command) => command.aliases.length === 0)).toBe(true)
  })

  it('cannot restore unsupported image recognition from command history', () => {
    const history = ['reindex-all-images']
    const unsupported = availableCommands({ imageToText: false })
    const supported = availableCommands({ imageToText: true })

    expect(matchCommands('image', history, unsupported)).toEqual([])
    expect(matchCommands('image', history, supported).map((command) => command.name)).toEqual(['reindex-all-images'])
  })
  // @requirement PRODUCT.md §20.2.30
  // @requirement PRODUCT.md §20.2.28
  it.each(commandRegistry)('provides a nonempty description for $name in the command panel', (command) => {
    expect(command.description.trim().length).toBeGreaterThan(0)
  })

  // @requirement PRODUCT.md §2.7
  // @requirement PRODUCT.md §20.2.30
  it('describes the mark command without a day, because a mark has no date', () => {
    const mark = commandRegistry.find((command) => command.name === 'toggle-mark-node')!

    expect(mark.description).toBe('Mark or unmark the selected node')
  })

  it('prioritizes exact names and aliases over history and prefix matches', () => {
    const command = (name: string, aliases: string[] = []): ApplicationCommand => ({
      name,
      aliases,
      description: name,
      active: () => false,
      run: async () => undefined,
    })
    const prefix = command('find-more')
    const exact = command('find')
    const alias = command('lookup', ['find'])

    expect(matchCommands('find', ['find-more'], [prefix, exact, alias])).toEqual([exact, alias, prefix])
    expect(matchCommands('two words', [], [command('lookup', ['two words'])])).toEqual([])
  })

  it('matches readable labels with spaces and keeps command identifiers and aliases available', () => {
    const commands = commandRegistry.map((command) => ({ ...command, label: actionLabel(command) }))
    const find = (query: string) => matchCommands(query, [], commands).map((command) => command.name)

    expect(find('TOGGLE MARK')).toEqual(['toggle-mark-node'])
    expect(find('Toggle Star')).toEqual(['toggle-star-node'])
    expect(find('toggle vim')).toEqual(['toggle-vim-editing'])
    expect(find('toggle-mark-node')).toEqual(['toggle-mark-node'])
    expect(find('q')[0]).toBe('quit')
  })

  it('gives all desktop toggles stable, searchable labels', () => {
    const commands = [...commandRegistry, ...standardPanelCommands({ enabled: [], run: vi.fn() })]
    const toggles = commands.filter(({ name }) => name.startsWith('toggle-'))

    expect(Object.fromEntries(toggles.map((command) => [command.name, actionLabel(command)]))).toEqual({
      'toggle-mark-node': 'Toggle Mark',
      'toggle-star-node': 'Toggle Star',
      'toggle-vim-editing': 'Toggle Vim Editing',
      'toggle-line-numbers': 'Toggle Line Numbers',
      'toggle-always-on-top': 'Toggle Always on Top',
      'toggle-sidebar': 'Toggle Sidebar',
      'toggle-strikethrough': 'Toggle Strikethrough',
    })
    const quit = commands.find(({ name }) => name === 'quit')!
    expect(actionLabel(quit)).toBe(quit.description)
  })

  it('keeps quit unchecked in every context', () => {
    const quit = commandRegistry.find((command) => command.name === 'quit')!

    expect(quit.active({ alwaysOnTop: false, appearance: 'light', vimEnabled: false, lineNumbers: false })).toBe(false)
    expect(quit.active({ alwaysOnTop: true, appearance: 'dark', vimEnabled: true, lineNumbers: true })).toBe(false)
  })

  // @requirement PRODUCT.md §20.2.28
  it('filters capabilities before matching and history ordering', () => {
    const commands = availableCommands({})

    expect(commands).toHaveLength(17)

    const history = ['toggle-always-on-top', 'toggle-vim-editing', 'set-appearance-dark']
    const matches = (query: string) => matchCommands(query, history, commands).map((command) => command.name)

    expect(matches('toggle-always-on-top')).toEqual(['toggle-always-on-top'])
    expect(matches('top')).toEqual(['toggle-always-on-top'])
    expect(matches('vim')).toEqual(['toggle-vim-editing'])
    expect(matches('')).toEqual([
      'toggle-always-on-top',
      'toggle-vim-editing',
      'set-appearance-dark',
      'about-tree',
      'focus-next-pane',
      'focus-previous-pane',
      'quit',
      'search-all-nodes',
      'set-appearance-auto',
      'set-appearance-gray',
      'set-appearance-light',
      'set-appearance-white',
      'show-archive',
      'toggle-line-numbers',
      'toggle-mark-node',
      'toggle-sidebar',
      'toggle-star-node',
    ])
    expect(history).toEqual(['toggle-always-on-top', 'toggle-vim-editing', 'set-appearance-dark'])
  })

  // @requirement PRODUCT.md §20.2.28
  it('records search and quit shortcuts as data without platform labels', () => {
    const shortcuts = commandRegistry.filter((command) => command.shortcut !== undefined)

    expect(shortcuts.map((command) => [command.name, command.shortcut])).toEqual([
      ['search-all-nodes', { key: 'F' }],
      ['toggle-sidebar', { key: 'S', withControl: true }],
      ['focus-previous-pane', { key: '[', shift: true }],
      ['focus-next-pane', { key: ']', shift: true }],
      ['quit', { key: 'Q' }],
      ['toggle-line-numbers', { key: 'L', control: true }],
    ])
  })

  // @requirement PRODUCT.md §20.2.28
  // @requirement PRODUCT.md §27
  it('marks the workspace commands and delegates them to their services', async () => {
    const workspaceNames = ['show-archive', 'toggle-sidebar', 'focus-previous-pane', 'focus-next-pane']
    const desktop = availableCommands({})
    const workspaceMenu = vi.fn(async () => undefined)
    const showArchive = vi.fn(async () => undefined)

    for (const name of workspaceNames) {
      await desktop.find((command) => command.name === name)!.run({ workspaceMenu, showArchive } as never, {} as never)
    }

    expect(showArchive).toHaveBeenCalledOnce()
    expect(workspaceMenu.mock.calls).toEqual([['toggle-sidebar'], ['focus-previous-pane'], ['focus-next-pane']])
    expect(matchCommands('tab', [], desktop)).toEqual([])
    expect(matchCommands('sidebar', [], desktop).map((command) => command.name)).toEqual(['toggle-sidebar'])
    expect(matchCommands('pane', [], desktop).map((command) => command.name)).toEqual([
      'focus-next-pane',
      'focus-previous-pane',
    ])
    expect(desktop.filter((command) => command.workspace === true).map((command) => command.name)).toEqual([
      'focus-next-pane',
      'focus-previous-pane',
      'show-archive',
      'toggle-sidebar',
    ])
    expect(desktop.find((command) => command.name === 'search-all-nodes')?.description).toBe('Search')
  })

  // The tab commands are gone, so a saved history drops them as it drops any unknown name.
  // @requirement PRODUCT.md §20.2.28
  it('forgets removed tab commands in a saved history', () => {
    expect(normalizeCommandHistory(['close-tab', 'show-next-tab', 'show-previous-tab', 'toggle-sidebar'])).toEqual([
      'toggle-sidebar',
    ])
  })

  // @requirement PRODUCT.md §27.4
  it('marks toggle-sidebar active while the sidebar is hidden', () => {
    const command = commandRegistry.find(({ name }) => name === 'toggle-sidebar')!
    const context = {
      alwaysOnTop: false,
      appearance: 'system',
      vimEnabled: true,
      lineNumbers: false,
    } as const
    const hidden = { ...context, tabColumnHidden: true }

    expect(command.active(context)).toBe(false)
    expect(command.active(hidden)).toBe(true)
  })

  // @requirement PRODUCT.md §20.2.28
  it.each([
    [
      'appearance',
      [
        'set-appearance-auto',
        'set-appearance-dark',
        'set-appearance-gray',
        'set-appearance-light',
        'set-appearance-white',
      ],
    ],
    [
      'set-app',
      [
        'set-appearance-auto',
        'set-appearance-dark',
        'set-appearance-gray',
        'set-appearance-light',
        'set-appearance-white',
      ],
    ],
    ['gray', ['set-appearance-gray']],
    ['white', ['set-appearance-white']],
    ['dark', ['set-appearance-dark']],
    ['vim', ['toggle-vim-editing']],
    ['editing', ['toggle-vim-editing']],
    ['show', ['show-archive']],
    ['tree', ['about-tree']],
    ['about', ['about-tree']],
    [
      'toggle',
      [
        'toggle-always-on-top',
        'toggle-line-numbers',
        'toggle-mark-node',
        'toggle-sidebar',
        'toggle-star-node',
        'toggle-vim-editing',
      ],
    ],
    ['mark', ['toggle-mark-node']],
    ['pin', []],
    ['keyword', []],
    ['q', ['quit']],
    ['qui', ['quit']],
    ['  dark  ', ['set-appearance-dark']],
    ['Dark', []],
    ['ark', []],
    ['quit now', []],
    ['q!', []],
  ])('matches segment prefixes and exact aliases: %s', (query, expected) => {
    expect(names(query)).toEqual(expected)
  })

  it('ranks exact matches, unique history, then alphabetical remaining commands', () => {
    const history = ['set-appearance-light', 'set-appearance-dark', 'set-appearance-light', 'unknown']

    expect(names('', history)).toEqual([
      'set-appearance-light',
      'set-appearance-dark',
      'about-tree',
      'focus-next-pane',
      'focus-previous-pane',
      'quit',
      'reindex-all-images',
      'search-all-nodes',
      'set-appearance-auto',
      'set-appearance-gray',
      'set-appearance-white',
      'show-archive',
      'toggle-always-on-top',
      'toggle-line-numbers',
      'toggle-mark-node',
      'toggle-sidebar',
      'toggle-star-node',
      'toggle-vim-editing',
    ])
    expect(names('set-appearance-dark', history)).toEqual(['set-appearance-dark'])
    expect(names('appearance', history)).toEqual([
      'set-appearance-light',
      'set-appearance-dark',
      'set-appearance-auto',
      'set-appearance-gray',
      'set-appearance-white',
    ])
  })

  it('normalizes malformed history and remembers successful non-quit commands once', () => {
    expect(normalizeCommandHistory(null)).toEqual([])
    expect(normalizeCommandHistory(['unknown', 4, 'quit', 'set-appearance-dark', 'set-appearance-dark'])).toEqual([
      'set-appearance-dark',
    ])
    expect(rememberCommand(['set-appearance-light', 'set-appearance-dark'], 'set-appearance-dark')).toEqual([
      'set-appearance-dark',
      'set-appearance-light',
    ])
    expect(rememberCommand(['set-appearance-dark'], 'quit')).toEqual(['set-appearance-dark'])
  })

  it('delegates all actions to existing services and queries their current state', async () => {
    const services = {
      reindexAllImages: vi.fn(async () => undefined),
      showAbout: vi.fn(async () => undefined),
      searchAllNodes: vi.fn(async () => undefined),
      toggleStarNode: vi.fn(async () => undefined),
      toggleMarkNode: vi.fn(async () => undefined),
      quit: vi.fn(async () => undefined),
      toggleAlwaysOnTop: vi.fn(async () => undefined),
      setAppearance: vi.fn(async () => undefined),
      setVimEnabled: vi.fn(async () => undefined),
      setLineNumbers: vi.fn(async () => undefined),
    }
    for (const command of commandRegistry)
      await command.run(services, {
        alwaysOnTop: true,
        appearance: 'dark',
        vimEnabled: true,
        lineNumbers: true,
      })

    expect(services.reindexAllImages).toHaveBeenCalledExactlyOnceWith()
    expect(services.showAbout).toHaveBeenCalledExactlyOnceWith()
    expect(services.searchAllNodes).toHaveBeenCalledExactlyOnceWith()
    expect(services.toggleStarNode).toHaveBeenCalledExactlyOnceWith()
    expect(services.toggleMarkNode).toHaveBeenCalledExactlyOnceWith()
    expect(services.quit).toHaveBeenCalledExactlyOnceWith()
    expect(services.toggleAlwaysOnTop).toHaveBeenCalledExactlyOnceWith()
    expect(services.setVimEnabled).toHaveBeenCalledExactlyOnceWith(false)
    expect(services.setLineNumbers).toHaveBeenCalledExactlyOnceWith(false)

    const toggleVim = commandRegistry.find((command) => command.name === 'toggle-vim-editing')!

    await toggleVim.run(services, {
      alwaysOnTop: false,
      appearance: 'system',
      vimEnabled: false,
      lineNumbers: false,
    })

    expect(services.setVimEnabled).toHaveBeenLastCalledWith(true)
    expect(services.setAppearance.mock.calls).toEqual([['system'], ['light'], ['dark'], ['gray'], ['white']])
    expect(
      commandRegistry
        .filter((command) =>
          command.active({ alwaysOnTop: true, appearance: 'dark', vimEnabled: true, lineNumbers: true }),
        )
        .map((command) => command.name),
    ).toEqual(['toggle-always-on-top', 'toggle-vim-editing', 'toggle-line-numbers', 'set-appearance-dark'])
    expect(commandRegistry.flatMap((command) => command.aliases)).toEqual(['q'])
    expect(new Set(commandRegistry.map((command) => command.name)).size).toBe(commandRegistry.length)
  })

  it('tolerates unavailable services for optional actions', async () => {
    const services = {
      quit: vi.fn(async () => undefined),
      toggleAlwaysOnTop: vi.fn(async () => undefined),
      setAppearance: vi.fn(async () => undefined),
      setVimEnabled: vi.fn(async () => undefined),
      setLineNumbers: vi.fn(async () => undefined),
    }
    const state = {
      alwaysOnTop: false,
      appearance: 'system',
      vimEnabled: false,
      lineNumbers: false,
    } as const

    for (const name of [
      'toggle-star-node',
      'toggle-mark-node',
      'reindex-all-images',
      'about-tree',
      'search-all-nodes',
    ]) {
      const command = commandRegistry.find((candidate) => candidate.name === name)!

      expect(command.active(state)).toBe(false)
      await expect(command.run(services, state)).resolves.toBeUndefined()
    }

    const star = commandRegistry.find((command) => command.name === 'toggle-star-node')!
    expect(star.active({ ...state, starred: true })).toBe(true)

    // @requirement PRODUCT.md §2.7
    const mark = commandRegistry.find((command) => command.name === 'toggle-mark-node')!
    expect(mark.active({ ...state, marked: true })).toBe(true)
    expect(mark.active({ ...state, starred: true })).toBe(false)
  })
})
