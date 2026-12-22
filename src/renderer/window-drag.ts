const DRAG_THRESHOLD_PIXELS = 4

export type WindowDragHandlers = Required<
  Pick<
    React.DOMAttributes<HTMLElement>,
    'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel' | 'onMouseDown' | 'onClickCapture'
  >
>

/**
 * Moves the window when the pointer drags a control that must stay clickable. A native drag region cannot do this,
 * because macOS takes every press in it. A press that moves less than the threshold remains an ordinary click.
 */
export function createWindowDrag(): WindowDragHandlers {
  let press: { id: number; x: number; y: number } | undefined
  let dragged = false
  // A refused move leaves the window in place, which the user already sees.
  const send = (phase: 'start' | 'move'): void => void window.treeApi.dragWindow(phase).catch(() => undefined)
  const finish = (): void => {
    if (press && dragged) send('move')
    press = undefined
  }

  return {
    onPointerDown: (event) => {
      dragged = false
      press =
        event.button === 0 && event.isPrimary ? { id: event.pointerId, x: event.screenX, y: event.screenY } : undefined
    },
    // The press may become a drag, which must not end the editor's mode or pending input, so focus stays there.
    onMouseDown: (event) => event.preventDefault(),
    onPointerMove: (event) => {
      if (press?.id !== event.pointerId) return
      if (dragged) {
        send('move')
        return
      }
      if (Math.hypot(event.screenX - press.x, event.screenY - press.y) < DRAG_THRESHOLD_PIXELS) return

      dragged = true
      // Keep receiving moves when the pointer runs ahead of the window.
      event.currentTarget.setPointerCapture(event.pointerId)
      send('start')
    },
    onPointerUp: finish,
    onPointerCancel: () => {
      finish()
      // No click follows a canceled press, so the next one must not be swallowed.
      dragged = false
    },
    onClickCapture: (event) => {
      if (!dragged) {
        // A click takes the focus the press left alone, so the editor finishes its input before the control acts.
        if (event.target instanceof Element) event.target.closest('button')?.focus({ preventScroll: true })
        return
      }
      dragged = false
      event.preventDefault()
      event.stopPropagation()
    },
  }
}
