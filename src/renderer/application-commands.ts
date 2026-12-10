import type { EditorStore, KeywordToggleResult } from '../application/editor-store'
import { locateNode } from '../domain/document'
import { getSelectionRange } from './editor-dom'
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
 * `toggle-keyword` and `<Leader>tk` (`docs/PRODUCT.md` §20.16.1): the character Visual range, or the editor's
 * caret or selection. `vim` is the session while Vim editing is enabled. Both paths act on the selection the
 * editor shows, including in Normal mode: the block caret, a selection kept from standard editing (§20.2.3), or a
 * collapsed caret. Returns the status bar message for the change, or undefined when nothing changed.
 */
export function toggleKeywordAtCaret(store: EditorStore, vim: VimTextCommandState | undefined): string | undefined {
  const current = store.getSnapshot()
  if (current.status !== 'ready') return undefined

  const visualNodeId = vim?.commandState.visualNodeId
  if (vim?.mode === 'visual' && visualNodeId !== undefined) {
    const node = locateNode(current.document, visualNodeId)?.node
    const range = node === undefined ? undefined : visualTextRange(vim.commandState, node.text)
    if (range === undefined) return undefined
    const input = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    prepareVimCommand(vim, 'text-edit', input)
    return keywordToggleMessage(store.toggleKeyword(visualNodeId, range.start, range.end))
  }

  // Only a node editor has a word under the caret.
  const input = document.activeElement
  if (!(input instanceof HTMLElement) || input.closest('.node-input') === null) return undefined
  const { start, end } = getSelectionRange(input)
  return keywordToggleMessage(store.toggleKeyword(current.focus.nodeId, start, end))
}

function keywordToggleMessage(result: KeywordToggleResult | undefined): string | undefined {
  if (result === undefined) return undefined
  return `${result.added ? 'Added' : 'Removed'} keyword “${result.keyword}”.`
}

/**
 * `Cmd+E` in an editor and `<Leader>e` (`docs/PRODUCT.md` §2.4): the selected node's fold. Only an unfinished
 * Vim command clears; the caret, the selection and the mode stay.
 */
export function toggleSelectedFold(store: EditorStore, vim: VimTextCommandState | undefined): void {
  prepareVimCommand(vim, 'command')
  const current = store.getSnapshot()
  if (current.status !== 'ready') return
  store.applyFold('toggle', current.location.selectedNodeId)
}
