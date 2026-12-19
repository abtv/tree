import { useEffect } from 'react'
import type { ShortcutProfile } from './shortcut-profile'

/** `Cmd+W` without Shift or Option, outside an input-method composition. */
function isCloseShortcut(event: KeyboardEvent, shortcuts: Pick<ShortcutProfile, 'isPrimary'>): boolean {
  if (event.isComposing || event.altKey || event.shiftKey || !shortcuts.isPrimary(event)) return false
  return event.key.toLowerCase() === 'w'
}

/**
 * Keeps `Cmd+W` inert outside dialogs: closing the main window quits Tree (`docs/PRODUCT.md` §9.2), so a habitual
 * close must neither close the window nor end a mode. The key is read in the capture phase so a focused editor cannot
 * consume it first.
 */
export function useInertCloseShortcut(shortcuts: Pick<ShortcutProfile, 'isPrimary'>): void {
  useEffect(() => {
    const keydown = (event: KeyboardEvent): void => {
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('dialog, [role="dialog"]')) return
      if (!isCloseShortcut(event, shortcuts)) return
      event.preventDefault()
      event.stopPropagation()
    }
    window.addEventListener('keydown', keydown, true)
    return () => window.removeEventListener('keydown', keydown, true)
  }, [shortcuts])
}
