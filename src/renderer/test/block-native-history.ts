import { beforeAll } from 'vitest'

// Exercise Tree's Undo and Redo with trusted keys. Prevent a successful native edit
// from masking a missing application command in either kind of editor (ADR 0003).
beforeAll(() => {
  const blockKey = (event: KeyboardEvent) => {
    if (event.metaKey && event.key.toLowerCase() === 'z') event.preventDefault()
  }
  const blockEdit = (event: Event) => {
    if (event instanceof InputEvent && ['historyUndo', 'historyRedo'].includes(event.inputType)) event.preventDefault()
  }

  document.addEventListener('keydown', blockKey)
  document.addEventListener('beforeinput', blockEdit, true)
  return () => {
    document.removeEventListener('keydown', blockKey)
    document.removeEventListener('beforeinput', blockEdit, true)
  }
})
