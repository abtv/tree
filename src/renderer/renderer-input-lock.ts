export const RENDERER_INPUT_LOCKED = 'tree-renderer-input-locked'

/**
 * Desktop quit and update can overlap. Restore the editor only after the last lock releases.
 *
 * The blocking listeners are installed when the lock is created, before the App renders, so they are the first
 * window-capture listeners and stop every input event before any App listener sees it, including the window-capture
 * tab shortcuts (`docs/architecture/interaction.md` §8.12). They block only while a holder keeps the lock.
 */
export function createRendererInputLock(root: HTMLElement): () => () => void {
  const events = ['keydown', 'beforeinput', 'paste', 'cut', 'drop', 'pointerdown', 'click']
  let holders = 0
  let previous: HTMLElement | null
  const block = (event: Event): void => {
    if (holders === 0) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  for (const event of events) window.addEventListener(event, block, true)
  return () => {
    if (holders++ === 0) {
      previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
      root.inert = true
      window.dispatchEvent(new Event(RENDERER_INPUT_LOCKED))
    }
    let released = false
    return () => {
      if (released) return
      released = true
      if (--holders !== 0) return
      root.inert = false
      if (previous?.isConnected) previous.focus({ preventScroll: true })
      previous = null
    }
  }
}
