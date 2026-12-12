import { blockingSurfaceOpen } from './blocking-surface'
import { ROW_HEIGHT_ESTIMATE } from './list-window'
import { refreshViewportContext } from './scroll-viewport'
import type { ShortcutProfile } from './shortcut-profile'

export const NOTE_SIZE_COMMAND = 'tree-note-size-command'

// The desktop renderer owns one size across tabs. The stylesheet supplies first-paint defaults.
export function noteRowHeight(): number {
  const value = document.documentElement.style.getPropertyValue('--note-row-height')
  return Number.parseInt(value, 10) || ROW_HEIGHT_ESTIMATE
}

export function installNoteSize(shortcuts: ShortcutProfile, show: (size: number | undefined) => void) {
  let timer: number | undefined
  const style = document.documentElement.style
  let current = Number.parseInt(style.getPropertyValue('--note-size'), 10) || 15

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.altKey) return
    if (!shortcuts.isPrimary(event) || shortcuts.hasNonPrimaryCtrl(event)) return
    if (!['+', '=', '-'].includes(event.key) || blockingSurfaceOpen()) return

    event.preventDefault()
    event.stopPropagation()
    const next = Math.max(10, Math.min(32, current + (event.key === '-' ? -1 : 1)))
    const changed = next !== current
    if (changed) {
      current = next
      style.setProperty('--note-size', `${current}px`)
      const lineHeight = Math.max(20, Math.ceil((current * 4) / 3))
      style.setProperty('--note-row-height', `${lineHeight + 5}px`)
      refreshViewportContext()
    }

    // A command at the limit still dismisses suggestions and ends a run of vertical motions.
    window.dispatchEvent(new CustomEvent(NOTE_SIZE_COMMAND, { detail: changed }))
    show(current)
    window.clearTimeout(timer)
    timer = window.setTimeout(() => show(undefined), 5_000)
  }

  document.addEventListener('keydown', onKeyDown, true)
  return () => {
    document.removeEventListener('keydown', onKeyDown, true)
    window.clearTimeout(timer)
  }
}
