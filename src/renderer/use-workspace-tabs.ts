import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import type { EditorStore } from '../application/editor-store'
import {
  canCloseWorkspaceTab,
  hasWorkspaceTabColumn,
  steppedWorkspaceTab,
  type WorkspaceTabs,
} from '../application/workspace-tabs'
import type { TabMenuCommand, TabMenuState } from '../shared/ipc'
import { createRepeatPacer } from './repeat-pacer'
import { RENDERER_INPUT_LOCKED } from './renderer-input-lock'
import { clearPending, type VimCommandState } from './vim-command-state'
import type { VimMode } from './vim-editing'
import type { ShortcutProfile } from './shortcut-profile'
import {
  workspaceTabCommandAction,
  workspaceTabShortcut,
  workspaceTabStep,
  workspaceTabVimCommand,
  type WorkspaceTabAction,
} from './workspace-tab-keys'

/** Text fields where `t` is typed text even after a pending Vim `g`. */
const TEXT_ENTRY_SURFACES = '.command-input-line, .search-controls, .search-input-line'

/**
 * Routes workspace tab shortcuts, Vim `gt`/`gT` and the native tab menu to `run`, and reports whether the
 * menu's per-tab commands apply and whether the tab column is hidden (`docs/PRODUCT.md` §27). Keys are read in
 * the capture phase so a focused editor cannot consume them first. A held next or previous tab shortcut is paced with rendering
 * (`repeat-pacer.ts`); releasing a key, another press, a pointer press, a wheel, composition or leaving the
 * window discards its pending switch. Hosts without tabs (the browser version) pass `available: false`.
 */
export function useWorkspaceTabs({
  store,
  shortcuts,
  available,
  canChange,
  vimCommandState,
  vim,
  sidebarHidden,
  run,
  registerMenuCommands,
  onMenuStateChange,
}: {
  store: Pick<EditorStore, 'getWorkspaceTabs' | 'subscribeWorkspaceTabs'>
  shortcuts: Pick<ShortcutProfile, 'isPrimary'>
  available: boolean
  /** Whether the editor can change tabs now; the menu commands are disabled otherwise. */
  canChange: boolean
  /** Whether the user hid the tab column (§27.4), which the View menu reports as Show Sidebar. */
  sidebarHidden: boolean
  vimCommandState: VimCommandState
  /** `readOnlyOpen`: Trash handles its own Vim tab keys (`gt`, `gT`). */
  vim: { readonly enabled: boolean; readonly mode: VimMode; readonly readOnlyOpen: boolean }
  run: (action: WorkspaceTabAction) => void
  registerMenuCommands?: ((run: (command: TabMenuCommand) => void) => () => void) | undefined
  onMenuStateChange?: ((state: TabMenuState) => void) | undefined
}): WorkspaceTabs {
  const tabs = useSyncExternalStore(store.subscribeWorkspaceTabs, store.getWorkspaceTabs)
  const latest = useRef({ vim, run })
  useLayoutEffect(() => {
    latest.current = { vim, run }
  })

  useEffect(() => {
    if (!available) return
    const steps = createRepeatPacer<'next' | 'previous'>(
      (direction) => {
        const current = store.getWorkspaceTabs()
        if (current.tabs.length < 2 || document.activeElement?.closest('dialog, [role="dialog"]')) return
        latest.current.run({ select: steppedWorkspaceTab(current, direction) })
      },
      { request: (callback) => requestAnimationFrame(callback), cancel: (id) => cancelAnimationFrame(id) },
    )
    const stop = (): void => steps.stop()
    const keydown = (event: KeyboardEvent): void => {
      const target = event.target instanceof Element ? event.target : null
      const step = workspaceTabStep(event, shortcuts)
      if (step === undefined) steps.stop()
      if (target?.closest('dialog, [role="dialog"]')) {
        steps.stop()
        return
      }
      const current = store.getWorkspaceTabs()
      if (step !== undefined) {
        event.preventDefault()
        event.stopPropagation()
        if (current.tabs.length > 1) steps.press(step, event.repeat)
        return
      }
      const { vim: vimState, run: perform } = latest.current
      if (
        vimState.enabled &&
        vimState.mode === 'normal' &&
        !vimState.readOnlyOpen &&
        !target?.closest(TEXT_ENTRY_SURFACES)
      ) {
        const selected = workspaceTabVimCommand(event, vimCommandState.pending, current)
        if (selected !== undefined) {
          clearPending(vimCommandState)
          event.preventDefault()
          event.stopPropagation()
          if (selected !== null) perform({ select: selected })
          return
        }
      }

      const action = workspaceTabShortcut(event, shortcuts, current)
      if (action === undefined) return
      event.preventDefault()
      event.stopPropagation()
      // `Cmd+W` on the last tab or a tab for a flagged node does nothing at all: it neither closes the window nor ends Find
      // or Visual.
      if (action === 'close' && !canCloseWorkspaceTab(current)) return
      // A held `Ctrl+Cmd+S` hides or shows the column once, as a held `Ctrl+L` toggles line numbers once.
      if (action === 'sidebar' && event.repeat) return
      perform(action)
    }
    window.addEventListener('keydown', keydown, true)
    window.addEventListener('keyup', stop, true)
    window.addEventListener('pointerdown', stop, true)
    window.addEventListener('wheel', stop, { capture: true, passive: true })
    window.addEventListener('compositionstart', stop, true)
    window.addEventListener('blur', stop)
    window.addEventListener(RENDERER_INPUT_LOCKED, stop)
    document.addEventListener('visibilitychange', stop)
    return () => {
      steps.stop()
      window.removeEventListener('keydown', keydown, true)
      window.removeEventListener('keyup', stop, true)
      window.removeEventListener('pointerdown', stop, true)
      window.removeEventListener('wheel', stop, true)
      window.removeEventListener('compositionstart', stop, true)
      window.removeEventListener('blur', stop)
      window.removeEventListener(RENDERER_INPUT_LOCKED, stop)
      document.removeEventListener('visibilitychange', stop)
    }
  }, [available, shortcuts, store, vimCommandState])

  useEffect(() => {
    if (!available || registerMenuCommands === undefined) return
    return registerMenuCommands((command) => {
      // A command for more than one tab can arrive from a menu built before the last close.
      const action = workspaceTabCommandAction(command, store.getWorkspaceTabs())
      if (action !== undefined) latest.current.run(action)
    })
  }, [available, registerMenuCommands, store])

  const multiple = tabs.tabs.length > 1
  const closable = canCloseWorkspaceTab(tabs)
  const hasColumn = hasWorkspaceTabColumn(tabs)
  useEffect(() => {
    if (!available) return
    const menuState: TabMenuState = { available: canChange, multiple, closable, hasColumn, sidebarHidden }
    onMenuStateChange?.(menuState)
  }, [available, canChange, multiple, closable, hasColumn, sidebarHidden, onMenuStateChange])

  return tabs
}
