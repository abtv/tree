import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import type { EditorStore } from '../application/editor-store'
import type { WorkspaceTabs } from '../application/workspace-tabs'
import type { TabMenuCommand, TabMenuState } from '../shared/ipc'
import { clearPending, type VimCommandState } from './vim-command-state'
import type { VimMode } from './vim-editing'
import type { ShortcutProfile } from './shortcut-profile'
import {
  workspaceTabCommandAction,
  workspaceTabShortcut,
  workspaceTabVimCommand,
  type WorkspaceTabAction,
} from './workspace-tab-keys'

/** Text fields where `t` is typed text even after a pending Vim `g`. */
const TEXT_ENTRY_SURFACES = '.command-input-line, .search-controls, .search-input-line'

/**
 * Routes workspace tab shortcuts, Vim `gt`/`gT` and the native tab menu to `run`, and reports whether the
 * menu's per-tab commands apply (`docs/PRODUCT.md` §27). Keys are read in the capture phase so a focused
 * editor cannot consume them first. Hosts without tabs (the browser version) pass `available: false`.
 */
export function useWorkspaceTabs({
  store,
  shortcuts,
  available,
  canChange,
  vimCommandState,
  vim,
  run,
  registerMenuCommands,
  onMenuStateChange,
}: {
  store: Pick<EditorStore, 'getWorkspaceTabs' | 'subscribeWorkspaceTabs'>
  shortcuts: Pick<ShortcutProfile, 'isPrimary'>
  available: boolean
  /** Whether the editor can change tabs now; the menu commands are disabled otherwise. */
  canChange: boolean
  vimCommandState: VimCommandState
  vim: { readonly enabled: boolean; readonly mode: VimMode; readonly helpOpen: boolean }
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
    const keydown = (event: KeyboardEvent): void => {
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('dialog, [role="dialog"]')) return
      const current = store.getWorkspaceTabs()
      const { vim: vimState, run: perform } = latest.current
      if (
        vimState.enabled &&
        vimState.mode === 'normal' &&
        !vimState.helpOpen &&
        !target?.closest(TEXT_ENTRY_SURFACES)
      ) {
        const selected = workspaceTabVimCommand(event, vimCommandState.pending, current)
        if (selected !== undefined) {
          clearPending(vimCommandState)
          event.preventDefault()
          event.stopPropagation()
          if (selected !== null && selected !== current.active) perform({ select: selected })
          return
        }
      }

      const action = workspaceTabShortcut(event, shortcuts, current)
      if (action === undefined) return
      event.preventDefault()
      event.stopPropagation()
      // `Cmd+W` on the last tab does nothing at all: it neither closes the window nor ends Find or Visual.
      if (action === 'close' && current.tabs.length < 2) return
      if (typeof action === 'object' && action.select === current.active) return
      perform(action)
    }
    window.addEventListener('keydown', keydown, true)
    return () => window.removeEventListener('keydown', keydown, true)
  }, [available, shortcuts, store, vimCommandState])

  useEffect(() => {
    if (!available || registerMenuCommands === undefined) return
    return registerMenuCommands((command) => {
      // A command for more than one tab can arrive from a menu built before the last close.
      const action = workspaceTabCommandAction(command, store.getWorkspaceTabs())
      if (action !== undefined) latest.current.run(action)
    })
  }, [available, registerMenuCommands, store])

  const menuState: TabMenuState = !canChange ? 'unavailable' : tabs.tabs.length > 1 ? 'multiple' : 'single'
  useEffect(() => {
    if (available) onMenuStateChange?.(menuState)
  }, [available, menuState, onMenuStateChange])

  return tabs
}
