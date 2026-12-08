import { describe, expect, it, vi } from 'vitest'
import {
  availableCommands,
  actionLabel,
  type ApplicationCommand,
  commandRegistry,
  matchCommands,
  nextAppearance,
  normalizeCommandHistory,
  rememberCommand,
} from './command-registry'

const names = (query: string, history: readonly string[] = []): string[] =>
  matchCommands(query, history).map((command) => command.name)

describe('command registry', () => {
  // @requirement PRODUCT.md §20.2.32
  it.each([
    ['system', 'white'],
    ['white', 'light'],
    ['light', 'gray'],
    ['gray', 'dark'],
    ['dark', 'white'],
  ] as const)('cycles Appearance from %s to %s', (current, next) => {
    expect(nextAppearance(current)).toBe(next)
  })

  it('cannot restore unsupported image recognition from command history', () => {
    const history = ['reindex-all-images']
    const unsupported = availableCommands({ alwaysOnTop: false, vim: true, imageToText: false })
    const supported = availableCommands({ alwaysOnTop: true, vim: true, imageToText: true })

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
    const context = {
      alwaysOnTop: false,
      appearance: 'system',
      vimEnabled: true,
      lineNumbers: false,
      view: 'tree',
      marked: true,
      starred: false,
    } as const
    const commands = commandRegistry.map((command) => ({ ...command, label: actionLabel(command, context) }))
    const find = (query: string) => matchCommands(query, [], commands).map((command) => command.name)

    expect(find('REMOVE MARK')).toEqual(['toggle-mark-node'])
    expect(find('Star node')).toEqual(['toggle-star-node'])
    expect(find('turn off vim')).toEqual(['toggle-vim-editing'])
    expect(find('toggle-mark-node')).toEqual(['toggle-mark-node'])
    expect(find('q')[0]).toBe('quit')
  })

  it('labels each toggle by what it does in the current state and other commands by their description', () => {
    const off = {
      alwaysOnTop: false,
      appearance: 'system',
      vimEnabled: false,
      lineNumbers: false,
      view: 'tree',
    } as const
    const on = {
      ...off,
      alwaysOnTop: true,
      vimEnabled: true,
      lineNumbers: true,
      marked: true,
      starred: true,
      tabPinned: true,
    }
    const names = [
      'toggle-mark-node',
      'toggle-star-node',
      'toggle-vim-editing',
      'toggle-line-numbers',
      'toggle-pin-tab',
      'toggle-always-on-top',
      'show-agenda',
      'show-tree',
      'quit',
    ]
    const commands = names.map((name) => commandRegistry.find((command) => command.name === name)!)

    expect(commands.map((command) => actionLabel(command, off))).toEqual([
      'Mark node',
      'Star node',
      'Turn on Vim editing',
      'Show line numbers',
      'Pin tab',
      'Float window on top',
      'Open Agenda',
      'Open Tree',
      commands.at(-1)!.description,
    ])
    expect(commands.map((command) => actionLabel(command, on))).toEqual([
      'Remove mark',
      'Remove star',
      'Turn off Vim editing',
      'Hide line numbers',
      'Unpin tab',
      'Stop floating window',
      'Open Agenda',
      'Open Tree',
      commands.at(-1)!.description,
    ])
  })

  it('keeps quit unchecked in every context', () => {
    const quit = commandRegistry.find((command) => command.name === 'quit')!

    expect(
      quit.active({ alwaysOnTop: false, appearance: 'light', vimEnabled: false, lineNumbers: false, view: 'agenda' }),
    ).toBe(false)
    expect(
      commandRegistry
        .find((command) => command.name === 'show-tree')!
        .active({ alwaysOnTop: false, appearance: 'light', vimEnabled: false, lineNumbers: false, view: 'agenda' }),
    ).toBe(false)
  })

  // @requirement PRODUCT.md §20.2.28
  it.each([
    [true, true, 19],
    [false, true, 18],
    [false, false, 17],
    [true, false, 18],
  ])('filters capabilities before matching and history ordering (%s, %s)', (alwaysOnTop, vim, count) => {
    const commands = availableCommands({ alwaysOnTop, vim })

    expect(commands).toHaveLength(count)

    const history = ['toggle-always-on-top', 'toggle-vim-editing', 'set-appearance-dark']
    const matches = (query: string) => matchCommands(query, history, commands).map((command) => command.name)

    expect(matches('toggle-always-on-top')).toEqual(alwaysOnTop ? ['toggle-always-on-top'] : [])
    expect(matches('top')).toEqual(alwaysOnTop ? ['toggle-always-on-top'] : [])
    expect(matches('vim')).toEqual(vim ? ['toggle-vim-editing'] : [])
    expect(matches('')).toEqual([
      ...(alwaysOnTop ? ['toggle-always-on-top'] : []),
      ...(vim ? ['toggle-vim-editing'] : []),
      'set-appearance-dark',
      'about-tree',
      'find',
      'find-next',
      'find-previous',
      'quit',
      'search-all-nodes',
      'set-appearance-auto',
      'set-appearance-gray',
      'set-appearance-light',
      'set-appearance-white',
      'show-agenda',
      'show-tree',
      'toggle-keyword',
      'toggle-line-numbers',
      'toggle-mark-node',
      'toggle-star-node',
    ])
    expect(history).toEqual(['toggle-always-on-top', 'toggle-vim-editing', 'set-appearance-dark'])
  })

  // @requirement PRODUCT.md §20.2.28
  it('records search and quit shortcuts as data without platform labels', () => {
    const shortcuts = commandRegistry.filter((command) => command.shortcut !== undefined)

    expect(shortcuts.map((command) => [command.name, command.shortcut])).toEqual([
      ['find', { key: 'F', shift: false }],
      ['find-next', { key: 'G', shift: false }],
      ['find-previous', { key: 'G', shift: true }],
      ['search-all-nodes', { key: ';', shift: false }],
      ['close-tab', { key: 'W' }],
      ['show-previous-tab', { key: '[', shift: true }],
      ['show-next-tab', { key: ']', shift: true }],
      ['quit', { key: 'Q' }],
      ['toggle-line-numbers', { key: 'L', control: true }],
    ])
  })

  // @requirement PRODUCT.md §20.2.28
  // @requirement PRODUCT.md §27
  it('lists the workspace tab commands only where tabs exist and delegates them to the tab service', async () => {
    const tabNames = ['close-tab', 'show-next-tab', 'show-previous-tab', 'toggle-pin-tab']
    const desktop = availableCommands({ alwaysOnTop: true, vim: true, workspaceTabs: true })
    const browser = availableCommands({ alwaysOnTop: false, vim: true })
    const workspaceTab = vi.fn(async () => undefined)

    for (const name of tabNames) {
      await desktop.find((command) => command.name === name)!.run({ workspaceTab } as never, {} as never)
    }

    expect(matchCommands('tab', [], desktop).map((command) => command.name)).toEqual(tabNames)
    expect(matchCommands('tab', tabNames, browser)).toEqual([])
    expect(desktop.find((command) => command.name === 'search-all-nodes')?.description).toBe('Search')
    expect(browser.find((command) => command.name === 'search-all-nodes')?.description).toBe('Search all nodes')
    expect(workspaceTab.mock.calls).toEqual([['close-tab'], ['next-tab'], ['previous-tab'], ['toggle-pin-tab']])
  })

  // @requirement PRODUCT.md §27.5
  it('marks toggle-pin-tab active while the active tab is pinned', () => {
    const command = commandRegistry.find(({ name }) => name === 'toggle-pin-tab')!
    const context = {
      alwaysOnTop: false,
      appearance: 'system',
      vimEnabled: true,
      lineNumbers: false,
      view: 'tree',
    } as const

    expect(command.active(context)).toBe(false)
    expect(command.active({ ...context, tabPinned: true })).toBe(true)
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
    ['show', ['show-agenda', 'show-next-tab', 'show-previous-tab', 'show-tree']],
    ['agenda', ['show-agenda']],
    ['tree', ['about-tree', 'show-tree']],
    ['about', ['about-tree']],
    [
      'toggle',
      [
        'toggle-always-on-top',
        'toggle-keyword',
        'toggle-line-numbers',
        'toggle-mark-node',
        'toggle-pin-tab',
        'toggle-star-node',
        'toggle-vim-editing',
      ],
    ],
    ['mark', ['toggle-mark-node']],
    ['pin', ['toggle-pin-tab']],
    ['keyword', ['toggle-keyword']],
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
      'close-tab',
      'find',
      'find-next',
      'find-previous',
      'quit',
      'reindex-all-images',
      'search-all-nodes',
      'set-appearance-auto',
      'set-appearance-gray',
      'set-appearance-white',
      'show-agenda',
      'show-next-tab',
      'show-previous-tab',
      'show-tree',
      'toggle-always-on-top',
      'toggle-keyword',
      'toggle-line-numbers',
      'toggle-mark-node',
      'toggle-pin-tab',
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
      find: vi.fn(async () => undefined),
      findNext: vi.fn(async () => undefined),
      findPrevious: vi.fn(async () => undefined),
      searchAllNodes: vi.fn(async () => undefined),
      toggleStarNode: vi.fn(async () => undefined),
      toggleMarkNode: vi.fn(async () => undefined),
      quit: vi.fn(async () => undefined),
      toggleAlwaysOnTop: vi.fn(async () => undefined),
      setAppearance: vi.fn(async () => undefined),
      setVimEnabled: vi.fn(async () => undefined),
      setLineNumbers: vi.fn(async () => undefined),
      showAgenda: vi.fn(async () => undefined),
      showTree: vi.fn(async () => undefined),
    }
    for (const command of commandRegistry)
      await command.run(services, {
        alwaysOnTop: true,
        appearance: 'dark',
        vimEnabled: true,
        lineNumbers: true,
        view: 'tree',
      })

    expect(services.reindexAllImages).toHaveBeenCalledExactlyOnceWith()
    expect(services.showAbout).toHaveBeenCalledExactlyOnceWith()
    expect(services.showAgenda).toHaveBeenCalledExactlyOnceWith()
    expect(services.find).toHaveBeenCalledExactlyOnceWith()
    expect(services.findNext).toHaveBeenCalledExactlyOnceWith()
    expect(services.findPrevious).toHaveBeenCalledExactlyOnceWith()
    expect(services.searchAllNodes).toHaveBeenCalledExactlyOnceWith()
    expect(services.toggleStarNode).toHaveBeenCalledExactlyOnceWith()
    expect(services.toggleMarkNode).toHaveBeenCalledExactlyOnceWith()
    expect(services.showTree).toHaveBeenCalledExactlyOnceWith()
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
      view: 'agenda',
    })

    expect(services.setVimEnabled).toHaveBeenLastCalledWith(true)
    expect(services.setAppearance.mock.calls).toEqual([['system'], ['light'], ['dark'], ['gray'], ['white']])
    expect(
      commandRegistry
        .filter((command) =>
          command.active({ alwaysOnTop: true, appearance: 'dark', vimEnabled: true, lineNumbers: true, view: 'tree' }),
        )
        .map((command) => command.name),
    ).toEqual(['show-tree', 'toggle-always-on-top', 'toggle-vim-editing', 'toggle-line-numbers', 'set-appearance-dark'])
    expect(
      commandRegistry
        .find((command) => command.name === 'show-agenda')!
        .active({ alwaysOnTop: false, appearance: 'system', vimEnabled: false, lineNumbers: false, view: 'agenda' }),
    ).toBe(true)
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
      showAgenda: vi.fn(async () => undefined),
      showTree: vi.fn(async () => undefined),
    }
    const state = {
      alwaysOnTop: false,
      appearance: 'system',
      vimEnabled: false,
      lineNumbers: false,
      view: 'tree',
    } as const

    for (const name of [
      'toggle-star-node',
      'toggle-mark-node',
      'reindex-all-images',
      'about-tree',
      'find',
      'find-next',
      'find-previous',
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
