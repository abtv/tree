import type { KeyboardEvent } from 'react'
import type { EditorStore } from '../application/editor-store'
import { getCaret } from './editor-dom'
import { firstNonWhitespace } from './vim-editing'
import type { ShortcutProfile } from './shortcut-profile'
import { prepareVimCommand, type VimTextCommandState } from './vim-session-finish'

interface HeadingDependencies {
  store: EditorStore
  shortcuts: ShortcutProfile
  /** Whether Vim editing is enabled and in Normal mode. */
  normal: boolean
  /** The Vim session while Vim editing is enabled; a node created from the heading enters Insert. */
  vim: VimTextCommandState | undefined
  persistenceLocked: boolean
  /** Opens local Find, as Vim `/` does on a row. */
  openFind: () => void
  /** Continues a confirmed Find, as Vim `n` and `N` do on a row. */
  navigateFind: (direction: -1 | 1) => void
}

/**
 * Keys of the read-only keyword heading (`docs/PRODUCT.md` §20.16.4): creation, moving to the first or
 * last row, Find, leaving the view, and Undo and Redo. Leader sequences reach it through the window
 * capture handler.
 */
export function handleKeywordHeadingKey(
  event: KeyboardEvent<HTMLElement>,
  { store, shortcuts, normal, vim, persistenceLocked, openFind, navigateFind }: HeadingDependencies,
): void {
  if (event.nativeEvent.isComposing || event.altKey) return
  const plain = !event.metaKey && !event.ctrlKey && !event.shiftKey
  const handled = (): void => {
    event.preventDefault()
    event.stopPropagation()
  }
  // `O` carries Shift, so only Cmd and Ctrl are excluded: `Ctrl+O` leaves the view below.
  const unmodified = !event.metaKey && !event.ctrlKey
  if (
    (normal && unmodified && (event.key === 'o' || event.key === 'O')) ||
    (!normal && plain && event.key === 'Enter')
  ) {
    handled()
    if (persistenceLocked) return
    if (store.createFromKeywordHeading() && vim !== undefined) vim.setMode('insert')
  } else if (
    (plain && event.key === 'ArrowDown') ||
    (normal && plain && event.key === 'j') ||
    (normal && event.ctrlKey && !event.metaKey && event.key === 'n')
  ) {
    handled()
    store.moveSelection('down', 0)
  } else if (normal && unmodified && event.key === 'G') {
    handled()
    const last = store.getVisibleRows().at(-1)?.node
    if (last !== undefined) store.selectNode(last.id, firstNonWhitespace(last.text))
  } else if (normal && unmodified && event.key === '/') {
    handled()
    openFind()
  } else if (normal && unmodified && (event.key === 'n' || event.key === 'N')) {
    handled()
    navigateFind(event.key === 'n' ? 1 : -1)
  } else if (
    (normal && event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'o') ||
    (shortcuts.isPrimary(event) && event.key === ',')
  ) {
    handled()
    store.leave()
  } else if (
    (normal && plain && event.key === 'u') ||
    (shortcuts.isPrimary(event) && !event.shiftKey && event.key.toLowerCase() === 'z')
  ) {
    // Undo and Redo stay in the view from its heading too (§20.16.4).
    handled()
    store.undo()
  } else if (
    (normal && event.ctrlKey && !event.metaKey && !event.shiftKey && event.key.toLowerCase() === 'r') ||
    (shortcuts.isPrimary(event) && event.shiftKey && event.key.toLowerCase() === 'z')
  ) {
    handled()
    store.redo()
  } else if (normal && (event.key.length === 1 || event.key === 'Enter') && plain) {
    // The heading is read-only: ordinary Normal keys neither edit nor reach the outline.
    event.preventDefault()
  }
}

/** `<Leader>tk`: the keyword heading, the character Visual range, or the word under the Normal caret. */
export function toggleKeywordAtCaret(store: EditorStore, vim: VimTextCommandState): void {
  const current = store.getSnapshot()
  if (current.status !== 'ready') return
  if (current.keywordView?.headingSelected === true) {
    store.toggleKeywordPhrase(current.keywordView.label)
    return
  }
  const { visualNodeId, visualAnchor, visualFocus } = vim.commandState
  if (vim.mode === 'visual' && visualNodeId !== undefined && visualAnchor !== undefined && visualFocus !== undefined) {
    const input = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    prepareVimCommand(vim, 'text-edit', input)
    store.toggleKeyword(visualNodeId, Math.min(visualAnchor, visualFocus), Math.max(visualAnchor, visualFocus) + 1)
    return
  }
  // Only a node editor has a word under the caret; an Agenda path, day or separator row has none.
  const input = document.activeElement
  if (!(input instanceof HTMLElement) || input.closest('.node-input') === null) return
  const cursor = getCaret(input)
  store.toggleKeyword(current.focus.nodeId, cursor, cursor + 1)
}
