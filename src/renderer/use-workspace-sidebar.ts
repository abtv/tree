import { useEffect, useLayoutEffect, useRef } from 'react'
import type { WorkspaceMenuCommand, WorkspaceMenuState } from '../shared/ipc'
import type { ShortcutProfile } from './shortcut-profile'
import { isCloseShortcut, isSidebarShortcut } from './workspace-keys'

/**
 * Routes `Ctrl+Cmd+S` and the native View menu to the sidebar toggle, keeps `Cmd+W` inert and reports which
 * workspace menu commands apply (`docs/PRODUCT.md` §27.4). Keys are read in the capture phase so a focused
 * editor cannot consume them first. Hosts without the sidebar (the browser version) pass `available: false`.
 */
export function useWorkspaceSidebar({
  shortcuts,
  available,
  canChange,
  hasSidebar,
  sidebarHidden,
  toggle,
  registerMenuCommands,
  onMenuStateChange,
}: {
  shortcuts: Pick<ShortcutProfile, 'isPrimary'>
  available: boolean
  /** Whether the editor can hide or show the sidebar now; the menu command is disabled otherwise. */
  canChange: boolean
  /** Whether the window has a sidebar to hide or show. */
  hasSidebar: boolean
  /** Whether the user hid the sidebar, which the View menu reports as Show Sidebar. */
  sidebarHidden: boolean
  toggle: () => void
  registerMenuCommands?: ((run: (command: WorkspaceMenuCommand) => void) => () => void) | undefined
  onMenuStateChange?: ((state: WorkspaceMenuState) => void) | undefined
}): void {
  const latest = useRef({ hasSidebar, toggle })
  useLayoutEffect(() => {
    latest.current = { hasSidebar, toggle }
  })

  useEffect(() => {
    if (!available) return
    const keydown = (event: KeyboardEvent): void => {
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('dialog, [role="dialog"]')) return
      if (isCloseShortcut(event, shortcuts)) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (!isSidebarShortcut(event) || !latest.current.hasSidebar) return
      event.preventDefault()
      event.stopPropagation()
      // A held `Ctrl+Cmd+S` hides or shows the sidebar once, as a held `Ctrl+L` toggles line numbers once.
      if (!event.repeat) latest.current.toggle()
    }
    window.addEventListener('keydown', keydown, true)
    return () => window.removeEventListener('keydown', keydown, true)
  }, [available, shortcuts])

  useEffect(() => {
    if (!available || registerMenuCommands === undefined) return
    return registerMenuCommands((command) => {
      if (command === 'toggle-sidebar' && latest.current.hasSidebar) latest.current.toggle()
    })
  }, [available, registerMenuCommands])

  useEffect(() => {
    if (!available) return
    onMenuStateChange?.({ available: canChange, hasSidebar, sidebarHidden })
  }, [available, canChange, hasSidebar, sidebarHidden, onMenuStateChange])
}
