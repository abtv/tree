import type { ReadySnapshot } from '../application/editor-runtime-state'
import type { EditorStore } from '../application/editor-store'
import { locateNode } from '../domain/document'
import { getCaret, getSelectionRange } from './editor-dom'
import { visualTextRange } from './vim-command-state'
import { prepareVimCommand, type VimTextCommandState } from './vim-session-finish'

// Application commands that several input paths reach: the command panel, Leader, shortcuts and the browser
// menu. Each function holds the command's body and its preparation, so every path gives one result
// (`docs/PRODUCT.md` §20.7).

/**
 * Quit Tree (`docs/PRODUCT.md` §9.1): `Cmd+Q` in an editor, the `quit` command and `<Leader>q`. A rejected
 * request is reported as an operation error (§20.15), so the returned promise never rejects.
 */
export function quitTree(store: Pick<EditorStore, 'reportError'>): Promise<void> {
  return window.treeApi.quit().catch((error: unknown) => store.reportError(error))
}

/**
 * `toggle-keyword` and `<Leader>tk` (`docs/PRODUCT.md` §20.16.1, §20.16.4): the selected keyword heading, the
 * character Visual range, or the editor's caret or selection. `vim` is the session while Vim editing is enabled.
 *
 * In Vim Normal mode `<Leader>tk` passes `normalTarget: 'caret'` and acts on the word at the caret; the command
 * passes `'selection'` and acts on the editor's selection. They agree on the one-character block caret. They differ
 * on a multi-character selection kept from standard editing (§20.2.3) and on a collapsed caret just after an
 * occurrence, where the requirements do not yet choose one result.
 */
export function toggleKeywordAtCaret(
  store: EditorStore,
  vim: VimTextCommandState | undefined,
  normalTarget: 'caret' | 'selection',
): void {
  const current = store.getSnapshot()
  if (current.status !== 'ready') return
  if (current.keywordView?.headingSelected === true) {
    store.toggleKeywordPhrase(current.keywordView.label)
    return
  }

  const visualNodeId = vim?.commandState.visualNodeId
  if (vim?.mode === 'visual' && visualNodeId !== undefined) {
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
  if (vim?.mode === 'normal' && normalTarget === 'caret') {
    const cursor = getCaret(input)
    store.toggleKeyword(current.focus.nodeId, cursor, cursor + 1)
    return
  }
  const { start, end } = getSelectionRange(input)
  store.toggleKeyword(current.focus.nodeId, start, end)
}

/**
 * `Cmd+E` in an editor and `<Leader>e` (`docs/PRODUCT.md` §2.4, §23.5): the selected Tree node's fold, or the
 * selected Agenda day's fold. A selected keyword heading has no fold (§20.16.4). Only an unfinished Vim command
 * clears; the caret, the selection and the mode stay.
 */
export function toggleSelectedFold(store: EditorStore, vim: VimTextCommandState | undefined): void {
  prepareVimCommand(vim, 'command')
  const current = store.getSnapshot()
  if (current.status !== 'ready' || current.keywordView?.headingSelected === true) return
  if (current.agendaNotebook?.headingSelected) store.toggleNotebookDay(current.agendaNotebook.day)
  else store.applyFold('toggle', current.location.selectedNodeId)
}

/** What a view change needs from the application shell. */
export interface ViewChange {
  store: EditorStore
  /** An image preview or the quit prompt is open, so neither view command runs. */
  blocked: boolean
  /** Leaves the Vim shortcut reference first, so Agenda captures the Tree caret that leaving restores. */
  leaveHelp: () => void
  /**
   * On desktop, where Agenda has its own workspace tab, prepares the tab change and returns the caret of the tab
   * being left. The browser has none and switches its one view in place.
   */
  prepareTabChange: ((current: ReadySnapshot) => number) | undefined
  /** Prepares the editor for the browser's in-place view change. */
  beforeViewChange: () => void
}

/**
 * Show Agenda and Show Tree (`docs/PRODUCT.md` §23.1): the `show-agenda` and `show-tree` commands, the browser
 * menu items and the Agenda destination of Search. Leaving the shortcut reference comes first, so a menu item
 * for the view already shown still leaves it (§20.2.32).
 */
export function showView(view: 'tree' | 'agenda', change: ViewChange): void {
  const { store } = change
  if (change.blocked || store.getSnapshot().status !== 'ready') return
  change.leaveHelp()
  const current = store.getSnapshot()
  if (current.status !== 'ready' || (current.agendaNotebook !== undefined) === (view === 'agenda')) return

  if (change.prepareTabChange !== undefined) {
    const cursor = change.prepareTabChange(current)
    if (view === 'agenda') store.showAgendaTab(cursor)
    else store.showTreeTab(cursor)
    return
  }

  change.beforeViewChange()
  store.search.interruptNavigation()
  if (view === 'tree') store.closeAgenda()
  else {
    const active = document.activeElement
    store.openAgenda(active instanceof HTMLElement && active.matches('.node-input') ? getCaret(active) : undefined)
  }
}

/** `<Leader>p` (`docs/PRODUCT.md` §20.2.32): Show Agenda from Tree and Show Tree from Agenda. */
export function toggleView(change: ViewChange): void {
  const current = change.store.getSnapshot()
  if (current.status !== 'ready') return
  showView(current.agendaNotebook === undefined ? 'agenda' : 'tree', change)
}
