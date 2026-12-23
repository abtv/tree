import type { EditorStore } from '../application/editor-store'
import { prepareVimCommand, type VimTextCommandState } from './vim-session-finish'

// Application commands that several input paths reach: the command panel, shortcuts and the native menu. Each function holds the command's body and its preparation, so every path gives one result
// (`docs/PRODUCT.md` §20.7).

/**
 * Quit Tree (`docs/PRODUCT.md` §9.1): `Cmd+Q` in an editor and the `quit` command. A rejected
 * request is reported as an operation error (§20.15), so the returned promise never rejects.
 */
export function quitTree(store: Pick<EditorStore, 'reportError'>): Promise<void> {
  return window.treeApi.quit().catch((error: unknown) => store.reportError(error))
}

/**
 * `Cmd+E` in an editor (`docs/PRODUCT.md` §2.4): the selected node's fold. Only an unfinished
 * Vim command clears; the caret, the selection and the mode stay. The fold hides only nodes below
 * the selected one, which is an end of a whole-node range, so it never hides that range.
 */
export function toggleSelectedFold(store: EditorStore, vim: VimTextCommandState | undefined): void {
  prepareVimCommand(vim, 'command')
  const current = store.getSnapshot()
  if (current.status === 'ready') store.applyFold('toggle', current.location.selectedNodeId)
}
