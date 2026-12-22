import type { EditorStore } from '../application/editor-store'
import type { VimKeyboardState } from './vim-keyboard-types'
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
 * Vim command clears; the caret, the selection and the mode stay. The exception is a whole-node
 * range below the selected node, which a drop or a click on an image-only row can leave there:
 * hiding it ends its mode, as the disclosure chevron does, so no command acts on hidden nodes.
 */
export function toggleSelectedFold(
  store: EditorStore,
  vim: (VimTextCommandState & { nodeVisual: Pick<VimKeyboardState['nodeVisual'], 'exit' | 'selection'> }) | undefined,
): void {
  prepareVimCommand(vim, 'command')
  const current = store.getSnapshot()
  if (current.status !== 'ready') return
  const { selectedNodeId, currentParentId } = current.location
  const range = vim?.mode === 'visual-node' ? vim.nodeVisual.selection() : undefined
  // The ends are siblings, so one end answers for the range. The current parent has no fold to close.
  const hidesRange =
    range !== undefined && selectedNodeId !== currentParentId && store.foldHidesRow(selectedNodeId, range.focusId)

  store.applyFold('toggle', selectedNodeId)
  if (!hidesRange) return
  vim?.nodeVisual.exit()
  vim?.setMode('normal')
}
