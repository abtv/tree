import type { MenuItemConstructorOptions } from 'electron'
import { commandRegistry, type CommandShortcut } from '../../application/command-registry'
import type { AppearancePreference } from '../../shared/appearance'
import type { FindMenuCommand, NotesMenuCommand, NotesMenuState, TabMenuCommand, TabMenuState } from '../../shared/ipc'
import type { MenuIcons } from './menu-icons'

export interface ApplicationMenuState {
  updatesSupported?: boolean
  updateChecking?: boolean
  updateBlocked?: boolean
  updateReady?: boolean
  updateVersion?: string | undefined
  updateDownloadVersion?: string | undefined
  updateDownloading?: boolean
  updateApplying?: boolean
  modalOpen: boolean
  vimEnabled: boolean
  /** The experimental Claude answers setting. */
  agentEnabled?: boolean
  alwaysOnTop: boolean
  appearance: AppearancePreference
  notes: NotesMenuState
  tabs: TabMenuState
}

export interface ApplicationMenuActions {
  checkForUpdates?: () => void
  downloadUpdate?: (version?: string) => void
  updateApp?: (version?: string) => void
  showAbout: () => void
  setAgentEnabled?: (enabled: boolean) => void
  /** Lists the tools Claude may and may not use from Tree. */
  showAgentTools?: () => void
  requestQuit: () => void
  setVimEnabled: (vimEnabled: boolean) => void
  setAlwaysOnTop: (alwaysOnTop: boolean) => void
  setAppearance: (appearance: AppearancePreference) => void
  notesCommand: (command: NotesMenuCommand) => void
  findCommand: (command: FindMenuCommand) => void
  tabCommand: (command: TabMenuCommand) => void
}

const appearanceItems: ReadonlyArray<{ label: string; value: AppearancePreference }> = [
  { label: 'Automatic', value: 'system' },
  { label: 'Light', value: 'light' },
  { label: 'Dark', value: 'dark' },
  { label: 'Gray', value: 'gray' },
  { label: 'White', value: 'white' },
]

/** The Electron accelerator of a command registry shortcut, whose primary modifier is implied. */
export function electronAccelerator(shortcut: CommandShortcut): string {
  const modifier =
    shortcut.control === true ? 'Control' : shortcut.withControl === true ? 'Control+Command' : 'CommandOrControl'

  return `${modifier}+${shortcut.shift === true ? 'Shift+' : ''}${shortcut.key}`
}

// A menu item shows the shortcut of the command panel command that runs the same action
// (docs/PRODUCT.md §20.2.30). The command registry holds that shortcut once, and the menu derives its
// accelerator from it.
function commandAccelerator(name: string): string {
  const shortcut = commandRegistry.find((command) => command.name === name)?.shortcut
  if (shortcut === undefined) throw new Error(`The command ${name} has no shortcut.`)

  return electronAccelerator(shortcut)
}

// Commands follow the macOS menu conventions (docs/PRODUCT.md §1.3): the window command lives in Window,
// the text-editing command in Edit, and the display command in View. The template is rebuilt from the
// current preferences so the check marks always match the status bar.
export function applicationMenuTemplate(
  state: ApplicationMenuState,
  actions: ApplicationMenuActions,
  icons: MenuIcons,
): MenuItemConstructorOptions[] {
  // The renderer handles the tab shortcuts itself, as it does Find's, so the keys keep working while the
  // editor holds focus; the menu shows them and runs the same commands (docs/PRODUCT.md §27).
  const canPinTab = state.tabs.available && !state.modalOpen
  const canChangeTab = canPinTab && state.tabs.multiple
  // The renderer's close rule (`canCloseWorkspaceTab`) on the reported fields.
  const canCloseTab = canChangeTab && !state.tabs.pinned
  const tabPinned = state.tabs.pinned
  return [
    {
      label: 'Tree',
      submenu: [
        { label: 'About Tree', click: actions.showAbout },
        {
          label: 'Check for Updates…',
          id: 'check-for-updates',
          enabled:
            state.updatesSupported === true &&
            !state.updateChecking &&
            !state.updateDownloading &&
            !state.updateApplying &&
            !state.modalOpen &&
            !state.updateBlocked,
          click: () => actions.checkForUpdates?.(),
        },
        {
          label: state.updateDownloadVersion
            ? `Download Update ${state.updateDownloadVersion}`
            : state.updateVersion
              ? `Restart and Install ${state.updateVersion}`
              : 'Restart and Install Update',
          id: state.updateDownloadVersion ? 'download-update' : 'update-app',
          enabled:
            (state.updateDownloadVersion !== undefined ||
              (state.updateReady === true && state.notes.canInstallUpdate)) &&
            !state.updateChecking &&
            !state.updateDownloading &&
            !state.modalOpen &&
            !state.updateApplying &&
            !state.updateBlocked,
          click: state.updateDownloadVersion
            ? () => actions.downloadUpdate?.(state.updateDownloadVersion)
            : () => actions.updateApp?.(state.updateVersion),
        },
        // The application's settings group, where macOS applications place Settings.
        ...(actions.setAgentEnabled === undefined
          ? []
          : [
              { type: 'separator' as const },
              {
                label: 'Claude Answers (Experimental)',
                type: 'checkbox' as const,
                checked: state.agentEnabled === true,
                enabled: !state.modalOpen,
                click: (item: { checked: boolean }) => actions.setAgentEnabled?.(item.checked),
              },
              ...(state.agentEnabled === true && actions.showAgentTools !== undefined
                ? [{ label: 'Claude Tool Access', enabled: !state.modalOpen, click: actions.showAgentTools }]
                : []),
            ]),
        { type: 'separator' },
        { label: 'Quit Tree', accelerator: commandAccelerator('quit'), click: actions.requestQuit },
      ],
    },
    {
      label: 'File',
      submenu: [
        {
          label: 'Close Tab',
          enabled: canCloseTab,
          accelerator: commandAccelerator('close-tab'),
          registerAccelerator: false,
          click: () => actions.tabCommand('close-tab'),
        },
        {
          label: tabPinned ? 'Unpin Tab' : 'Pin Tab',
          enabled: canPinTab,
          click: () => actions.tabCommand('toggle-pin-tab'),
        },
        { type: 'separator' },
        {
          label: 'Export Notes…',
          icon: icons.export,
          enabled: state.notes.canExport && !state.modalOpen,
          click: () => actions.notesCommand('export'),
        },
        {
          label: 'Import Notes…',
          icon: icons.import,
          enabled: state.notes.canImport && !state.modalOpen,
          click: () => actions.notesCommand('import'),
        },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        {
          label: 'Find…',
          enabled: !state.modalOpen,
          accelerator: commandAccelerator('find'),
          registerAccelerator: false,
          click: () => actions.findCommand('find'),
        },
        {
          label: 'Find Next',
          enabled: !state.modalOpen,
          accelerator: commandAccelerator('find-next'),
          registerAccelerator: false,
          click: () => actions.findCommand('next'),
        },
        {
          label: 'Find Previous',
          enabled: !state.modalOpen,
          accelerator: commandAccelerator('find-previous'),
          registerAccelerator: false,
          click: () => actions.findCommand('previous'),
        },
        {
          label: 'Search…',
          enabled: !state.modalOpen,
          accelerator: commandAccelerator('search-all-nodes'),
          registerAccelerator: false,
          click: () => actions.findCommand('all'),
        },
        { type: 'separator' },
        {
          label: 'Vim Editing',
          enabled: !state.modalOpen,
          type: 'checkbox',
          checked: state.vimEnabled,
          click: (item) => actions.setVimEnabled(item.checked),
        },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: state.tabs.sidebarHidden ? 'Show Sidebar' : 'Hide Sidebar',
          enabled: canChangeTab,
          accelerator: commandAccelerator('toggle-sidebar'),
          registerAccelerator: false,
          click: () => actions.tabCommand('toggle-sidebar'),
        },
        { type: 'separator' },
        {
          label: 'Appearance',
          submenu: appearanceItems.map(({ label, value }) => ({
            label,
            type: 'radio' as const,
            checked: state.appearance === value,
            click: () => actions.setAppearance(value),
          })),
        },
      ],
    },
    {
      label: 'Window',
      submenu: [
        {
          label: 'Show Previous Tab',
          enabled: canChangeTab,
          accelerator: commandAccelerator('show-previous-tab'),
          registerAccelerator: false,
          click: () => actions.tabCommand('previous-tab'),
        },
        {
          label: 'Show Next Tab',
          enabled: canChangeTab,
          accelerator: commandAccelerator('show-next-tab'),
          registerAccelerator: false,
          click: () => actions.tabCommand('next-tab'),
        },
        { type: 'separator' },
        {
          label: 'Float on Top',
          enabled: !state.modalOpen,
          type: 'checkbox',
          checked: state.alwaysOnTop,
          click: (item) => actions.setAlwaysOnTop(item.checked),
        },
      ],
    },
  ]
}
