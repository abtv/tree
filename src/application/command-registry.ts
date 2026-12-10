import type { TabMenuCommand } from '../shared/ipc'
import { dataMenuCommands } from './menu-commands'

const appearanceCommands = [
  ['auto', 'system', 'Follow the system appearance'],
  ['light', 'light', 'Use the light appearance'],
  ['dark', 'dark', 'Use the dark appearance'],
  ['gray', 'gray', 'Use the gray appearance'],
  ['white', 'white', 'Use the white appearance'],
] as const

export type CommandAppearance = (typeof appearanceCommands)[number][1]

// From lightest to darkest; `system` is not in the cycle, and the cycle starts from `white`.
const appearanceCycle: readonly CommandAppearance[] = ['white', 'light', 'gray', 'dark']

export function nextAppearance(current: CommandAppearance): CommandAppearance {
  const index = appearanceCycle.indexOf(current)
  return appearanceCycle[(index + 1) % appearanceCycle.length]!
}

export interface CommandCapabilities {
  imageToText?: boolean
  alwaysOnTop: boolean
  vim: boolean
  /** Desktop workspace tabs (`docs/PRODUCT.md` §27). */
  workspaceTabs?: boolean
}

/** The workspace tab actions of the File, View and Window menus: the native menu sends the same names. */
export type WorkspaceTabCommand = TabMenuCommand

export interface CommandServices {
  toggleStarNode?(): Promise<void>
  toggleMarkNode?(): Promise<void>
  toggleKeyword?(): Promise<void>
  reindexAllImages?(): Promise<void>
  showAbout?(): Promise<void>
  find?(): Promise<void>
  findNext?(): Promise<void>
  findPrevious?(): Promise<void>
  searchAllNodes?(): Promise<void>
  workspaceTab?(command: WorkspaceTabCommand): Promise<void>
  quit(): Promise<void>
  toggleAlwaysOnTop(): Promise<void>
  setAppearance(value: CommandAppearance): Promise<void>
  setVimEnabled(value: boolean): Promise<void>
  setLineNumbers(value: boolean): Promise<void>
}

export interface CommandContext {
  starred?: boolean
  marked?: boolean
  /** The active workspace tab is pinned (`docs/PRODUCT.md` §27.5). */
  tabPinned?: boolean
  /** The user hid the workspace tab column (`docs/PRODUCT.md` §27.4). */
  tabColumnHidden?: boolean
  alwaysOnTop: boolean
  appearance: CommandAppearance
  vimEnabled: boolean
  lineNumbers: boolean
}

/** A keyboard shortcut as data: the primary modifier is implied; the renderer formats the label per platform. */
export interface CommandShortcut {
  key: string
  shift?: boolean
  /** Control in place of the primary modifier. */
  control?: boolean
  /** Control together with the primary modifier, as in `Ctrl+Cmd+S`. */
  withControl?: boolean
}

export interface ApplicationCommand {
  label?: string
  name: string
  aliases: readonly string[]
  description: string
  shortcut?: CommandShortcut
  requires?: keyof CommandCapabilities
  enabled?: boolean
  active(context: CommandContext): boolean
  run(services: CommandServices, context: CommandContext): Promise<void>
}

export const commandRegistry: readonly ApplicationCommand[] = [
  {
    name: 'toggle-star-node',
    aliases: [],
    description: 'Star or unstar the selected node',
    active: (context) => context.starred === true,
    run: async (services) => {
      await services.toggleStarNode?.()
    },
  },
  {
    name: 'toggle-mark-node',
    aliases: [],
    description: 'Mark or unmark the selected node',
    active: (context) => context.marked === true,
    run: async (services) => {
      await services.toggleMarkNode?.()
    },
  },
  {
    name: 'toggle-keyword',
    aliases: [],
    description: 'Mark or unmark the word or selection as a keyword',
    active: () => false,
    run: async (services) => {
      await services.toggleKeyword?.()
    },
  },
  {
    name: 'reindex-all-images',
    aliases: [],
    description: 'Reindex English text from all images',
    requires: 'imageToText',
    active: () => false,
    run: async (services) => {
      await services.reindexAllImages?.()
    },
  },
  {
    name: 'about-tree',
    aliases: [],
    description: 'About Tree',
    active: () => false,
    run: async (services) => {
      await services.showAbout?.()
    },
  },
  ...(
    [
      ['find', 'Find in the current view', 'F', false, 'find'],
      ['find-next', 'Find next match', 'G', false, 'findNext'],
      ['find-previous', 'Find previous match', 'G', true, 'findPrevious'],
      ['search-all-nodes', 'Search', ';', false, 'searchAllNodes'],
    ] as const
  ).map(([name, description, key, shift, service]): ApplicationCommand => ({
    name,
    description,
    aliases: [],
    shortcut: { key, shift },
    active: () => false,
    run: async (services) => {
      await services[service]?.()
    },
  })),
  // Tab commands use the names of their menu items, as the data commands do.
  ...(
    [
      ['close-tab', 'Close Tab', { key: 'W' }, 'close-tab'],
      ['show-previous-tab', 'Show Previous Tab', { key: '[', shift: true }, 'previous-tab'],
      ['show-next-tab', 'Show Next Tab', { key: ']', shift: true }, 'next-tab'],
    ] as const
  ).map(([name, description, shortcut, command]): ApplicationCommand => ({
    name,
    description,
    aliases: [],
    shortcut,
    requires: 'workspaceTabs',
    active: () => false,
    run: async (services) => {
      await services.workspaceTab?.(command)
    },
  })),
  {
    name: 'toggle-pin-tab',
    aliases: [],
    description: 'Pin or unpin the active tab',
    requires: 'workspaceTabs',
    active: (context) => context.tabPinned === true,
    run: async (services) => {
      await services.workspaceTab?.('toggle-pin-tab')
    },
  },
  {
    name: 'toggle-sidebar',
    aliases: [],
    description: 'Hide or show the tab sidebar',
    shortcut: { key: 'S', withControl: true },
    requires: 'workspaceTabs',
    active: (context) => context.tabColumnHidden === true,
    run: async (services) => {
      await services.workspaceTab?.('toggle-sidebar')
    },
  },
  {
    name: 'quit',
    aliases: ['q'],
    description: 'Quit Tree',
    shortcut: { key: 'Q' },
    active: () => false,
    run: (services) => services.quit(),
  },
  {
    name: 'toggle-always-on-top',
    requires: 'alwaysOnTop',
    aliases: [],
    description: 'Float the window above other windows',
    active: (context) => context.alwaysOnTop,
    run: (services) => services.toggleAlwaysOnTop(),
  },
  {
    name: 'toggle-vim-editing',
    requires: 'vim',
    aliases: [],
    description: 'Use Vim editing',
    active: (context) => context.vimEnabled,
    run: (services, context) => services.setVimEnabled(!context.vimEnabled),
  },
  {
    name: 'toggle-line-numbers',
    aliases: [],
    description: 'Show line numbers',
    shortcut: { key: 'L', control: true },
    active: (context) => context.lineNumbers,
    run: (services, context) => services.setLineNumbers(!context.lineNumbers),
  },
  ...appearanceCommands.map(([name, value, description]): ApplicationCommand => ({
    name: `set-appearance-${name}`,
    aliases: [],
    description,
    active: (context) => context.appearance === value,
    run: (services) => services.setAppearance(value),
  })),
]

export function normalizeCommandHistory(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const names = new Set(commandRegistry.filter((command) => command.name !== 'quit').map((command) => command.name))
  for (const name of Object.keys(dataMenuCommands)) names.add(name)
  return [...new Set(value.filter((name): name is string => typeof name === 'string' && names.has(name)))].slice(0, 100)
}

export function rememberCommand(history: readonly string[], name: string): string[] {
  return normalizeCommandHistory([name, ...history])
}

// Sort the registry once; each keystroke then scans commands/history without sorting or document work.
const alphabeticalCommands = [...commandRegistry].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))

export function availableCommands(capabilities: CommandCapabilities): readonly ApplicationCommand[] {
  return alphabeticalCommands
    .filter((command) => command.requires === undefined || capabilities[command.requires])
    .map((command) =>
      command.name === 'search-all-nodes' && !capabilities.workspaceTabs
        ? { ...command, description: 'Search all nodes' }
        : command,
    )
}

export function matchCommands(
  input: string,
  history: readonly string[],
  commands: readonly ApplicationCommand[] = alphabeticalCommands,
): readonly ApplicationCommand[] {
  const query = input.trim()
  const words = /\s/.test(query)
  const lowerQuery = query.toLowerCase()
  const exact = (command: ApplicationCommand): boolean =>
    !words && (command.name === query || command.aliases.includes(query))
  const matches = commands.filter(
    (command) =>
      exact(command) ||
      (command.label !== undefined && command.label.toLowerCase().includes(lowerQuery)) ||
      command.name.split('-').some((_segment, index, segments) => segments.slice(index).join('-').startsWith(query)),
  )
  const remaining = new Map(matches.map((command) => [command.name, command]))
  const ordered: ApplicationCommand[] = []
  const take = (command: ApplicationCommand | undefined): void => {
    if (command === undefined || !remaining.delete(command.name)) return
    ordered.push(command)
  }
  for (const command of matches) if (exact(command)) take(command)
  for (const name of history) take(remaining.get(name))
  if (query === '') {
    for (const command of remaining.values()) if (command.label && isNodeAction(command.name)) take(command)
  }
  return [...ordered, ...remaining.values()]
}

export function isNodeAction(name: string | undefined): boolean {
  return name === 'toggle-mark-node' || name === 'toggle-star-node'
}

export function actionLabel(command: ApplicationCommand, context: CommandContext): string {
  switch (command.name) {
    case 'toggle-mark-node':
      return context.marked ? 'Remove mark' : 'Mark node'
    case 'toggle-star-node':
      return context.starred ? 'Remove star' : 'Star node'
    case 'toggle-vim-editing':
      return context.vimEnabled ? 'Turn off Vim editing' : 'Turn on Vim editing'
    case 'toggle-line-numbers':
      return context.lineNumbers ? 'Hide line numbers' : 'Show line numbers'
    case 'toggle-pin-tab':
      return context.tabPinned ? 'Unpin tab' : 'Pin tab'
    case 'toggle-sidebar':
      return context.tabColumnHidden ? 'Show sidebar' : 'Hide sidebar'
    case 'toggle-always-on-top':
      return context.alwaysOnTop ? 'Stop floating window' : 'Float window on top'
    default:
      return command.description
  }
}
