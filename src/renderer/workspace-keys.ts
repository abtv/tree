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
 * `Cmd+W`, which does nothing in Tree: closing the main window quits the application (`docs/PRODUCT.md` §9.2),
 * so a habitual close must neither close the window nor end a mode.
 */
export function isCloseShortcut(event: WorkspaceKeyEvent, shortcuts: Pick<ShortcutProfile, 'isPrimary'>): boolean {
  if (event.isComposing || event.altKey || event.shiftKey || !shortcuts.isPrimary(event)) return false
  return event.key.toLowerCase() === 'w'
}
