import { useEffect, useLayoutEffect, useRef } from 'react'
import type { WorkspaceMenuCommand, WorkspaceMenuState } from '../shared/ipc'
import type { ShortcutProfile } from './shortcut-profile'
import { isCloseShortcut, isSidebarShortcut, paneFocusStep } from './workspace-keys'

/**
 * Routes `Ctrl+Cmd+S` and the native View menu to the sidebar toggle, the pane focus shortcuts and the Window menu to
 * the focus switch, keeps `Cmd+W` inert and reports which workspace menu commands apply (`docs/PRODUCT.md` §27.4).
 * Keys are read in the capture phase so a focused editor cannot consume them first. Hosts without the sidebar (the
 * browser version) pass `available: false`.
 */
export function useWorkspaceSidebar({
  shortcuts,
  available,
  canChange,
  hasSidebar,
  sidebarHidden,
  paneFocusable,
  toggle,
  switchPane,
  registerMenuCommands,
  onMenuStateChange,
}: {
  shortcuts: Pick<ShortcutProfile, 'isPrimary' | 'hasNonPrimaryCtrl'>
  available: boolean
  /** Whether the editor can hide or show the sidebar now; the menu command is disabled otherwise. */
  canChange: boolean
  /** Whether the window has a sidebar to hide or show. */
  hasSidebar: boolean
  /** Whether the user hid the sidebar, which the View menu reports as Show Sidebar. */
  sidebarHidden: boolean
  /** Whether the shown pane lists items that focus can move to. */
  paneFocusable: boolean
  toggle: () => void
  /** Moves focus to the next or previous pane; the caller checks whether anything blocks it now. */
  switchPane: (step: 'next' | 'previous') => void
  registerMenuCommands?: ((run: (command: WorkspaceMenuCommand) => void) => () => void) | undefined
  onMenuStateChange?: ((state: WorkspaceMenuState) => void) | undefined
}): void {
  const latest = useRef({ hasSidebar, paneFocusable, toggle, switchPane })
  useLayoutEffect(() => {
    latest.current = { hasSidebar, paneFocusable, toggle, switchPane }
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
      const step = paneFocusStep(event, shortcuts)
      if (step !== undefined) {
        // The keys have no other use, so they are claimed even while there is no pane to focus.
        event.preventDefault()
        event.stopPropagation()
        // A held key switches once, as a held `Ctrl+Cmd+S` toggles the sidebar once.
        if (!event.repeat && latest.current.paneFocusable) latest.current.switchPane(step)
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
      if (command === 'toggle-sidebar') {
        if (latest.current.hasSidebar) latest.current.toggle()
      } else if (latest.current.paneFocusable)
        latest.current.switchPane(command === 'focus-next-pane' ? 'next' : 'previous')
    })
  }, [available, registerMenuCommands])

  useEffect(() => {
    if (!available) return
    onMenuStateChange?.({ available: canChange, hasSidebar, sidebarHidden, paneFocusable })
  }, [available, canChange, hasSidebar, sidebarHidden, paneFocusable, onMenuStateChange])
}
