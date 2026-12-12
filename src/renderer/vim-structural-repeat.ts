import type { EditorStore } from '../application/editor-store'
import { canRepeatVimForest, canRepeatVimText, MAX_VIM_STRUCTURAL_REPEATS } from '../domain/vim-repeat-limits'
import { vimNormalClipboardContent } from '../application/vim-clipboard-content'
import { locateNode, type TreeNode } from '../domain/document'
import { cutRegister, forestRegister, visualCommandRegister, type VimEditSessionState } from './vim-edit-session'
import { recordRepeatChange } from './vim-command-state'
import type { VimStructuralChange } from './vim-keyboard-types'
import type { VimTextCommandState } from './vim-session-finish'

interface StructuralRepeatDeps {
  store: EditorStore
  session: VimEditSessionState
}

/**
 * The system clipboard after `dd` or its dot repeat (`docs/PRODUCT.md` §20.2.22). A failure is
 * reported; it does not undo the deletion or change the register.
 */
export function copyDeletedNodes(
  store: Pick<EditorStore, 'copyVimContent' | 'reportError'>,
  removed: readonly TreeNode[],
  imageCaret: boolean,
): void {
  void store
    .copyVimContent(vimNormalClipboardContent(removed, imageCaret))
    .catch((error: unknown) => store.reportError(error))
}

export function cutDeletedNodes(
  store: EditorStore,
  outline: EditorStore,
  { register, commandState }: Pick<VimTextCommandState, 'register' | 'commandState'>,
  count: number,
): boolean {
  if (!register) return false
  const removed = store.deleteFromTrash(outline.getSnapshot(), count)
  if (!removed) return false

  // Undo can restore these entries. A later put must leave the restored archive intact.
  register.current = forestRegister(removed)
  recordRepeatChange(commandState, { kind: 'structural-delete', span: removed.length })
  copyDeletedNodes(store, removed, removed[0]!.text === '' && removed[0]!.attachment !== undefined)
  return true
}

/** Check the full counted dot before its first undoable operation. */
export function canRepeatStructuralChange(change: VimStructuralChange, count: number): boolean {
  if (count > MAX_VIM_STRUCTURAL_REPEATS) return false
  if (
    change.kind === 'structural-forest-put' ||
    (change.kind === 'structural-visual' && (change.command === 'p' || change.command === 'P'))
  )
    return change.source !== undefined && canRepeatVimForest(change.source.nodes, count * (change.repeat ?? 1))
  return !('text' in change) || canRepeatVimText(change.text, count)
}

/**
 * Replay one structural change on the selected node. `imageCaret` is the caret a repeated `dd`
 * starts from; when absent, the deletion starts where the previous one left the caret: at offset 0
 * of the selected row, which is its image only when the row has no text.
 */
export function repeatStructural(
  deps: StructuralRepeatDeps,
  change: VimStructuralChange,
  cursor: number,
  imageCaret?: boolean,
): boolean {
  const { store, session } = deps
  const state = store.getSnapshot()
  if (state.status !== 'ready' || state.persistenceLocked === true) return false
  if (change.kind === 'structural-delete') {
    // The register changes only when the deletion happened (a heading or locked store changes nothing).
    const span = change.span
    const located = locateNode(state.document, state.location.selectedNodeId)
    if (located === undefined || located.siblings.length - located.index < span) return false
    const removed = store.deleteSiblingRange(span)
    if (removed === undefined) return false
    session.register = cutRegister(removed)
    copyDeletedNodes(store, removed, imageCaret ?? (located.node.text === '' && located.node.attachment !== undefined))
    return true
  } else if (change.kind === 'structural-open' || change.kind === 'structural-child-open') {
    if (change.kind === 'structural-open') store.createSiblingWithText(change.position, change.text)
    else store.createChildWithText(change.text)
    const next = store.getSnapshot()
    return next.status === 'ready' && next.document !== state.document
  } else if (change.kind === 'structural-forest-put')
    return store.pasteNodeForest(
      state.location.selectedNodeId,
      change.position,
      change.source,
      change.repeat ?? 1,
      change.past === true,
    )
  else {
    // A repeated whole-node Visual mutation applies to the current node's own actual siblings.
    const located = locateNode(state.document, state.location.selectedNodeId)
    if (located === undefined || state.location.selectedNodeId === state.location.currentParentId) return false
    const end = located.siblings[located.index + change.span - 1]
    if (end === undefined) return false
    if (change.kind === 'structural-shift')
      return store.shiftNodeVisual(change.direction, located.node.id, end.id, change.count, cursor) > 0
    if (change.kind === 'structural-join') return store.joinNodes({ anchorId: located.node.id, focusId: end.id }) > 0
    const result = store.applyNodeVisual(
      change.command,
      located.node.id,
      end.id,
      change.source,
      change.text,
      change.repeat,
    )
    if (result !== undefined) {
      const nextRegister = visualCommandRegister(change.command, result)
      if (nextRegister !== undefined) session.register = nextRegister
    }
    return result !== undefined
  }
}
