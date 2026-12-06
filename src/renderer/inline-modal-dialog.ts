import { captureFocusRestoration } from './editor-dom'

/**
 * The modal behavior shared by About Tree and Claude Tool Access: Escape, the button and a click
 * outside close the dialog, closing restores the previous focus and selection, and `changed`
 * reports the open state.
 */
export function inlineModalDialog(
  dialog: HTMLDialogElement,
  button: HTMLButtonElement,
  changed: (open: boolean) => void,
) {
  let restore: () => void = () => undefined
  let open = false

  const finish = () => {
    if (!open) return
    open = false
    changed(false)
    restore()
    restore = () => undefined
  }
  const close = () => {
    dialog.close()
    finish()
  }
  button.addEventListener('click', close)
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault()
    close()
  })
  dialog.addEventListener('close', () => {
    if (!dialog.open) finish()
  })
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return
    const bounds = dialog.getBoundingClientRect()
    if (
      event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top ||
      event.clientY > bounds.bottom
    ) {
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  })

  return {
    /** Opens the dialog, or focuses its button when it is open; returns false when another modal blocks it. */
    show(): boolean {
      if (document.getElementById('root')?.inert || document.querySelector('dialog[open][role="alertdialog"]')) {
        return false
      }
      if (open) {
        button.focus()
        return true
      }
      restore = captureFocusRestoration(document.activeElement, 'native-with-input')
      dialog.showModal()
      open = true
      changed(true)
      return true
    },
    close,
    dispose() {
      close()
      dialog.remove()
    },
  }
}
