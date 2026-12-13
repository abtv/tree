import { useCallback, useEffect } from 'react'
import type { EditorStore } from '../application/editor-store'
import type { ShortcutProfile } from './shortcut-profile'
import { getCaret } from './editor-dom'
import { blockingSurfaceOpen } from './blocking-surface'

/** Shared keyboard and pointer entry points; search state remains application-owned. */
export function useLocalSearch({
  store,
  shortcuts,
  blocked,
  readEditorCaret,
  restoreEditor,
  beforeOpen,
  beforeJump,
  beforeNavigate,
  vimEnabled,
  completionOpen,
}: {
  store: EditorStore
  shortcuts: ShortcutProfile
  blocked: boolean
  readEditorCaret(): number
  restoreEditor(): void
  beforeOpen(): void
  beforeJump?(): void
  beforeNavigate(): void
  vimEnabled: boolean
  /** An open completion popup takes Escape before visible Find does (§20.9). */
  completionOpen: boolean
}) {
  const origin = useCallback(() => {
    const active = document.activeElement
    const offset = active instanceof HTMLElement && active.matches('.node-input') ? getCaret(active) : readEditorCaret()
    return store.searchOrigin(offset)
  }, [store, readEditorCaret])

  const open = useCallback(
    (selectQuery = true) => {
      if (blocked || store.getSnapshot().status !== 'ready' || blockingSurfaceOpen()) return
      const input = document.querySelector<HTMLInputElement>('.search-input-line input')
      if (input && store.search.session.getSnapshot().draft !== undefined) {
        input.focus({ preventScroll: true })
        if (selectQuery) input.select()
        return
      }
      const position = origin()
      beforeOpen()
      store.search.begin(position)
      input?.focus({ preventScroll: true })
      if (selectQuery) input?.select()
    },
    [blocked, store, origin, beforeOpen],
  )

  const navigate = useCallback(
    (direction: -1 | 1, count = 1) => {
      if (blocked || store.getSnapshot().status !== 'ready' || blockingSurfaceOpen()) return
      // Even an empty Find Next or Previous interrupts the command being assembled.
      beforeNavigate()
      const snapshot = store.search.session.getSnapshot()
      if (!snapshot.draft && !snapshot.confirmed) {
        if (vimEnabled && snapshot.draft !== undefined) restoreEditor()
        return
      }
      if (snapshot.draft !== undefined) {
        beforeJump?.()
        store.search.confirm(direction)
      } else {
        const position = origin()
        beforeJump?.()
        store.search.navigate(position, direction, count)
      }
      if (vimEnabled) restoreEditor()
    },
    [blocked, store, beforeJump, beforeNavigate, origin, vimEnabled, restoreEditor],
  )

  useEffect(() => {
    const keydown = (event: KeyboardEvent): void => {
      if (event.isComposing || blocked || event.altKey || shortcuts.hasNonPrimaryCtrl(event)) return
      if (blockingSurfaceOpen()) return
      if (
        event.key === 'Escape' &&
        !vimEnabled &&
        !document.querySelector('.outline-menu') &&
        !completionOpen &&
        store.search.session.getSnapshot().draft === undefined &&
        store.search.session.getSnapshot().visible
      ) {
        event.preventDefault()
        event.stopImmediatePropagation()
        store.hideSearch()
        restoreEditor()
        return
      }
      if (!shortcuts.isPrimary(event)) return
      const key = event.key.toLowerCase()
      if ((key !== 'f' || event.shiftKey) && key !== 'g') return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (key === 'f') open()
      else navigate(event.shiftKey ? -1 : 1)
    }
    document.addEventListener('keydown', keydown, true)
    return () => {
      document.removeEventListener('keydown', keydown, true)
    }
  }, [blocked, shortcuts, open, navigate, vimEnabled, completionOpen, store, restoreEditor])

  return { open, navigate }
}
