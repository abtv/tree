import type { VimMode } from './vim-editing'

/** What the guard needs to know about one native edit. */
export interface NativeEdit {
  /** The `inputType` of the `beforeinput` event. */
  readonly inputType: string
  /** Whether the browser or the application reports a text composition in the editor. */
  readonly composing: boolean
}

/**
 * Whether Tree rejects an edit the browser is about to make in a node editor.
 *
 * The application owns every edit outside Insert and Replace, so a native edit there bypasses its
 * commands and document model: Option+Backspace deletes a word, Option with a letter types a
 * character, and a menu action undoes or deletes text (PRODUCT §20.2.27). Native formatting adds
 * markup the node never stores, so it is rejected in every mode.
 *
 * Two edits stay. The browser does not let a page cancel the edits of a text composition. A native
 * cut has already written the clipboard, and the cut handler records it as an application edit.
 */
export function rejectsNativeEdit(mode: VimMode, { inputType, composing }: NativeEdit): boolean {
  if (composing || inputType.includes('Composition') || inputType === 'deleteByCut') return false
  if (inputType.startsWith('format')) return true
  return mode === 'normal' || mode === 'visual' || mode === 'visual-node'
}

/**
 * Rejects those edits in the node editors of `target` before the browser applies them. Standard
 * editing reports the `insert` mode.
 */
export function blockNativeEdits(
  target: Document,
  getMode: () => VimMode,
  isComposing: (input: HTMLElement) => boolean,
): () => void {
  const reject = (event: InputEvent): void => {
    const input = event.target instanceof Element ? event.target.closest<HTMLElement>('.node-input') : null
    if (input === null) return
    const composing = event.isComposing || isComposing(input)
    if (rejectsNativeEdit(getMode(), { inputType: event.inputType, composing })) event.preventDefault()
  }
  target.addEventListener('beforeinput', reject, true)
  return () => target.removeEventListener('beforeinput', reject, true)
}
