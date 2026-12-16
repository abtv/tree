import type { ShortcutProfile } from './shortcut-profile'

export interface WorkspaceKeyEvent {
  readonly key: string
  readonly code: string
  readonly metaKey: boolean
  readonly ctrlKey: boolean
  readonly shiftKey: boolean
  readonly altKey: boolean
  readonly isComposing: boolean
}

/**
 * `Ctrl+Cmd+S`, the macOS shortcut that hides or shows a sidebar (`docs/PRODUCT.md` §27.4). A layout without
 * Latin letters, such as Russian, reports another character, so the physical S key counts there, as macOS
 * key equivalents do.
 */
export function isSidebarShortcut(event: WorkspaceKeyEvent): boolean {
  if (!event.metaKey || !event.ctrlKey || event.shiftKey || event.altKey || event.isComposing) return false
  const key = event.key.toLowerCase()
  return key === 's' || (!/^[a-z]$/.test(key) && event.code === 'KeyS')
}

/**
 * The direction of a pane focus shortcut (`docs/PRODUCT.md` §27.4): `Cmd+Shift+]` and `Ctrl+Tab` focus the next
 * pane, `Cmd+Shift+[` and `Ctrl+Shift+Tab` the previous one. The bracket keys count by their physical position, so
 * a layout that puts other characters there, such as Russian, keeps them, as macOS key equivalents do.
 */
export function paneFocusStep(
  event: WorkspaceKeyEvent,
  shortcuts: Pick<ShortcutProfile, 'isPrimary' | 'hasNonPrimaryCtrl'>,
): 'next' | 'previous' | undefined {
  if (event.isComposing || event.altKey) return undefined
  if (event.key === 'Tab' && event.ctrlKey && !event.metaKey) return event.shiftKey ? 'previous' : 'next'
  if (!shortcuts.isPrimary(event) || shortcuts.hasNonPrimaryCtrl(event) || !event.shiftKey) return undefined
  if (event.code === 'BracketLeft') return 'previous'
  if (event.code === 'BracketRight') return 'next'
  return undefined
}

/**
 * `Cmd+W`, which does nothing in Tree: closing the main window quits the application (`docs/PRODUCT.md` §9.2),
 * so a habitual close must neither close the window nor end a mode.
 */
export function isCloseShortcut(event: WorkspaceKeyEvent, shortcuts: Pick<ShortcutProfile, 'isPrimary'>): boolean {
  if (event.isComposing || event.altKey || event.shiftKey || !shortcuts.isPrimary(event)) return false
  return event.key.toLowerCase() === 'w'
}
