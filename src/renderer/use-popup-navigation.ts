import { useEffect } from 'react'
import { blockingSurfaceOpen } from './blocking-surface'

function availableButtons(popup: HTMLElement): HTMLButtonElement[] {
  return Array.from(popup.querySelectorAll<HTMLButtonElement>('button')).filter(
    (button) => !button.disabled && button.getClientRects().length > 0,
  )
}

/**
 * Popup input belongs to the focused surface, independently of the editor's Vim mode. Only the
 * letters need Vim editing; Escape dismisses a focused activity message in both editing modes.
 */
export function usePopupNavigation(vimEnabled: boolean): void {
  useEffect(() => {
    const keys = vimEnabled ? ['h', 'l', 'Escape'] : ['Escape']
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        !keys.includes(event.key)
      )
        return
      const target = event.target
      if (!(target instanceof HTMLElement) || target.closest('input, textarea, select, [contenteditable]')) return
      const popup = target.closest<HTMLElement>('[data-popup-navigation]')
      if (popup === null) return
      const buttons = availableButtons(popup)
      if (event.key === 'Escape') {
        const dismiss = buttons.find((button) => button.hasAttribute('data-popup-dismiss'))
        if (dismiss === undefined) return // Dialogs own their cancellation and busy-state rules.
        // A branch menu opens above the message without taking its focus. The open surface closes first.
        if (blockingSurfaceOpen() || document.querySelector('[role="menu"]') !== null) return
        event.preventDefault()
        event.stopPropagation()
        dismiss.click()
        return
      }
      const index = buttons.findIndex((button) => button === document.activeElement)
      if (index < 0) return
      event.preventDefault()
      event.stopPropagation()
      buttons[Math.max(0, Math.min(buttons.length - 1, index + (event.key === 'h' ? -1 : 1)))]!.focus()
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [vimEnabled])
}
