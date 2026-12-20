import { DEFAULT_NOTE_SIZE, MAX_NOTE_SIZE, MIN_NOTE_SIZE } from '../shared/note-size'
import { blockingSurfaceOpen } from './blocking-surface'
import { ROW_HEIGHT_ESTIMATE } from './list-window'
import { refreshViewportContext } from './scroll-viewport'
import { isZoomShortcut, type ShortcutProfile } from './shortcut-profile'

export const NOTE_SIZE_COMMAND = 'tree-note-size-command'

// The desktop renderer owns one size across tabs. The stylesheet supplies first-paint defaults.
export function noteRowHeight(): number {
  const value = document.documentElement.style.getPropertyValue('--note-row-height')
  return Number.parseInt(value, 10) || ROW_HEIGHT_ESTIMATE
}

/** The text size in pixels that the desktop renderer shows now (`docs/PRODUCT.md` §20.3). */
export function currentNoteSize(): number {
  return Number.parseInt(document.documentElement.style.getPropertyValue('--note-size'), 10) || DEFAULT_NOTE_SIZE
}

export function applyNoteSize(size: number) {
  const style = document.documentElement.style
  style.setProperty('--note-size', `${size}px`)
  const lineHeight = Math.ceil((size * 4) / 3)
  const gap = Math.round(size / 3)
  style.setProperty('--workspace-row-gap', `${gap}px`)
  style.setProperty('--note-row-height', `${lineHeight + gap}px`)
  refreshViewportContext()
}

export function installNoteSize(
  shortcuts: ShortcutProfile,
  show: (size: number | undefined) => void,
  save: (size: number) => Promise<void> = (size) => window.treeApi.setNoteSize(size),
) {
  let timer: number | undefined
  let current = currentNoteSize()

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || !isZoomShortcut(shortcuts, event)) return
    // Native dialogs can cover another surface, including an image preview.
    const target = event.target instanceof HTMLElement ? event.target : null
    const native = target?.closest('dialog[open]')
    if (!native) {
      const popup = target?.closest('[role="dialog"][aria-modal="true"]')
      if (popup?.matches('.image-preview') || blockingSurfaceOpen(popup)) return
    }

    event.preventDefault()
    event.stopPropagation()
    const next = Math.max(MIN_NOTE_SIZE, Math.min(MAX_NOTE_SIZE, current + (event.key === '-' ? -1 : 1)))
    const changed = next !== current
    if (changed) {
      current = next
      applyNoteSize(current)
      if (native && target !== native) target?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
      // Keep the current size usable even if the desktop preference cannot be saved.
      void save(current).catch(() => undefined)
    }

    // A command at the limit still ends a run of vertical motions.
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
