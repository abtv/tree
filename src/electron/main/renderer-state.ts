import {
  sameWorkspaceMenuState,
  type ipcEvents,
  type NotesMenuState,
  type OutlineCommand,
  type WorkspaceMenuState,
} from '../../shared/ipc'

type RendererEvent = (typeof ipcEvents)[keyof typeof ipcEvents]

/** The part of the main window that `RendererState` reads and sends through. */
export interface RendererWindow {
  isDestroyed(): boolean
  readonly webContents: {
    send(channel: string, ...args: unknown[]): void
    isLoadingMainFrame(): boolean
  }
}

const NO_NOTES_MENU: NotesMenuState = { canExport: false, canImport: false, canInstallUpdate: false }
const UNAVAILABLE_WORKSPACE_MENU: WorkspaceMenuState = {
  available: false,
  hasSidebar: false,
  sidebarHidden: false,
  paneFocusable: false,
}

/**
 * The main process's copy of what the current renderer reports (`docs/architecture/electron.md` §16.4): the notes
 * and workspace menu states, whether a modal surface such as About is open, and whether the renderer blocks an app
 * update. `reset` forgets all of it when the renderer navigates or is lost. `send` and `sendToLoaded` are the one
 * path for events to the main window.
 */
export class RendererState {
  private notes = NO_NOTES_MENU
  private workspace = UNAVAILABLE_WORKSPACE_MENU
  private outline: readonly OutlineCommand[] = []
  private modal = false
  private updateBlocked = false

  public constructor(private readonly window: () => RendererWindow | null) {}

  public get notesMenu(): NotesMenuState {
    return this.notes
  }

  public get workspaceMenu(): WorkspaceMenuState {
    return this.workspace
  }

  public get outlineMenu(): readonly OutlineCommand[] {
    return this.outline
  }

  public setOutlineMenu(value: readonly OutlineCommand[]): boolean {
    if (this.outline.length === value.length && value.every((action, index) => action === this.outline[index]))
      return false
    this.outline = value
    return true
  }

  public get modalOpen(): boolean {
    return this.modal
  }

  public get appUpdateBlocked(): boolean {
    return this.updateBlocked
  }

  public setModalOpen(open: boolean): void {
    this.modal = open
  }

  public setAppUpdateBlocked(blocked: boolean): void {
    this.updateBlocked = blocked
  }

  /** Stores a reported notes menu state; false when it equals the stored one, so the menu needs no rebuild. */
  public setNotesMenu(value: NotesMenuState): boolean {
    const current = this.notes
    if (
      current.canExport === value.canExport &&
      current.canImport === value.canImport &&
      current.canInstallUpdate === value.canInstallUpdate
    )
      return false
    this.notes = value
    return true
  }

  /** Stores a reported workspace menu state; false when it equals the stored one, so the menu needs no rebuild. */
  public setWorkspaceMenu(value: WorkspaceMenuState): boolean {
    if (sameWorkspaceMenuState(this.workspace, value)) return false
    this.workspace = value
    return true
  }

  /** Forgets everything the renderer reported, as a new or lost renderer has reported nothing yet. */
  public reset(): void {
    this.notes = NO_NOTES_MENU
    this.workspace = UNAVAILABLE_WORKSPACE_MENU
    this.outline = []
    this.modal = false
    this.updateBlocked = false
  }

  /**
   * Sends an event to the main window if it exists and is not destroyed, and returns whether it did. A renderer
   * that is still loading receives it: preference changes and progress need no running listener, because a
   * loading renderer reads the current values when it starts, and the notes command and the update save request
   * are gated by state that only a running renderer reports.
   */
  public send(channel: RendererEvent, ...args: unknown[]): boolean {
    const window = this.window()
    if (window === null || window.isDestroyed()) return false
    window.webContents.send(channel, ...args)
    return true
  }

  /**
   * Sends a command only to a loaded main window. A command sent while the main frame loads would reach no
   * listener, so Search, sidebar, About and Claude tool access commands are dropped instead.
   */
  public sendToLoaded(channel: RendererEvent, ...args: unknown[]): boolean {
    const window = this.window()
    if (window === null || window.isDestroyed() || window.webContents.isLoadingMainFrame()) return false
    window.webContents.send(channel, ...args)
    return true
  }
}
