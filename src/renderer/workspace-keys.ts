import type { ShortcutProfile } from './shortcut-profile'

export interface WorkspaceKeyEvent {
  readonly key: string
  readonly metaKey: boolean
  readonly ctrlKey: boolean
  readonly shiftKey: boolean
  readonly altKey: boolean
  readonly isComposing: boolean
}

/**
 * `Cmd+W`, which does nothing in Tree: closing the main window quits the application (`docs/PRODUCT.md` §9.2),
 * so a habitual close must neither close the window nor end a mode.
 */
export function isCloseShortcut(event: WorkspaceKeyEvent, shortcuts: Pick<ShortcutProfile, 'isPrimary'>): boolean {
  if (event.isComposing || event.altKey || event.shiftKey || !shortcuts.isPrimary(event)) return false
  return event.key.toLowerCase() === 'w'
}
