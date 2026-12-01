import type { KeyboardEvent } from 'react'
import type { EditorStore } from '../application/editor-store'
import { locateNode } from '../domain/document'
import { getCaret } from './editor-dom'
import { appendVimCount, clearPending, removeVimCountDigit, visualTextRange } from './vim-command-state'
import { isNeutralKeydown } from './vim-key-aliases'
import { firstNonWhitespace } from './vim-editing'
import { parseCount } from './vim-text-commands'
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
  /** Continues a confirmed Find by `count` matches, as Vim `n` and `N` do on a row. */
  navigateFind: (direction: -1 | 1, count: number) => void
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
  if (event.nativeEvent.isComposing || event.altKey || (normal && isNeutralKeydown(event.key))) return
  const plain = !event.metaKey && !event.ctrlKey && !event.shiftKey
  const handled = (): void => {
    event.preventDefault()
    event.stopPropagation()
  }
  // `O` carries Shift, so only Cmd and Ctrl are excluded: `Ctrl+O` leaves the view below.
  const unmodified = !event.metaKey && !event.ctrlKey
  // `{count}G` and `{count}gg` select the counted row, as on a row (§20.2.9); `gg` keeps the heading.
  const selectRow = (count: number | undefined): void => {
    const rows = store.getVisibleRows()
    const row = count === undefined ? rows.at(-1) : rows[Math.min(count, rows.length) - 1]
    if (row !== undefined) store.selectNode(row.node.id, firstNonWhitespace(row.node.text))
  }
  const command = vim?.commandState
  if (normal && command !== undefined && plain) {
    if (command.pending?.prefix === 'g' && event.key === 'v') {
      handled()
      clearPending(command)
      vim?.restoreVisual?.()
      return
    }
    if (event.key === 'Delete' && removeVimCountDigit(command)) {
      handled()
      return
    }
    if (command.pending?.prefix === undefined && appendVimCount(command, event.key, 'agenda-row')) {
      handled()
      return
    }
    if (event.key === 'g') {
      handled()
      const pending = command.pending
      if (pending?.prefix === 'g') {
        clearPending(command)
        if (pending.count !== '') selectRow(parseCount(pending.count))
      } else command.pending = { count: pending?.count ?? '', motionCount: '', prefix: 'g' }
      return
    }
  }
  const count = command?.pending?.count ?? ''
  if (command !== undefined) clearPending(command)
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
    selectRow(count === '' ? undefined : parseCount(count))
  } else if (normal && unmodified && event.key === '/') {
    handled()
    openFind()
  } else if (normal && unmodified && (event.key === 'n' || event.key === 'N')) {
    handled()
    navigateFind(event.key === 'n' ? 1 : -1, count === '' ? 1 : parseCount(count))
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
  const { visualNodeId } = vim.commandState
  if (vim.mode === 'visual' && visualNodeId !== undefined) {
    const node = locateNode(current.document, visualNodeId)?.node
    const range = node === undefined ? undefined : visualTextRange(vim.commandState, node.text)
    if (range === undefined) return
    const input = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    prepareVimCommand(vim, 'text-edit', input)
    store.toggleKeyword(visualNodeId, range.start, range.end)
    return
  }
  // Only a node editor has a word under the caret; an Agenda path, day or separator row has none.
  const input = document.activeElement
  if (!(input instanceof HTMLElement) || input.closest('.node-input') === null) return
  const cursor = getCaret(input)
  store.toggleKeyword(current.focus.nodeId, cursor, cursor + 1)
}
