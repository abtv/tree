import type { EditorStore } from '../application/editor-store'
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
  span: number,
  imageCaret: boolean,
): boolean {
  if (!register) return false
  const removed = store.deleteFromTrash(outline.getSnapshot(), span)
  if (!removed) return false

  // Undo can restore these entries. A later put must leave the restored archive intact.
  register.current = forestRegister(removed)
  recordRepeatChange(commandState, { kind: 'structural-delete', span: removed.length })
  copyDeletedNodes(store, removed, imageCaret)
  return true
}

/**
 * Replay one structural change on the selected node. `imageCaret` is whether a repeated `dd` starts
 * with the caret on that node's image.
 */
export function repeatStructural(
  deps: StructuralRepeatDeps,
  change: VimStructuralChange,
  cursor: number,
  imageCaret: boolean,
): void {
  const { store, session } = deps
  const state = store.getSnapshot()
  if (state.status !== 'ready' || state.persistenceLocked === true) return
  if (change.kind === 'structural-delete') {
    // The register changes only when the deletion happened (a heading or locked store changes nothing).
    const span = change.span
    const located = locateNode(state.document, state.location.selectedNodeId)
    if (located === undefined || located.siblings.length - located.index < span) return
    const removed = store.deleteSiblingRange(span)
    if (removed === undefined) return
    session.register = cutRegister(removed)
    copyDeletedNodes(store, removed, imageCaret)
  } else if (change.kind === 'structural-open') store.createSiblingWithText(change.position, change.text)
  else if (change.kind === 'structural-child-open') store.createChildWithText(change.text)
  else if (change.kind === 'structural-forest-put')
    store.pasteNodeForest(state.location.selectedNodeId, change.position, change.source, change.past === true)
  else {
    // A repeated whole-node Visual mutation applies to the current node's own actual siblings.
    const located = locateNode(state.document, state.location.selectedNodeId)
    if (located === undefined || state.location.selectedNodeId === state.location.currentParentId) return
    const end = located.siblings[located.index + change.span - 1]
    if (end === undefined) return
    if (change.kind === 'structural-shift') store.shiftNodeVisual(change.direction, located.node.id, end.id, cursor)
    else if (change.kind === 'structural-join') store.joinNodes({ anchorId: located.node.id, focusId: end.id })
    else {
      const result = store.applyNodeVisual(change.command, located.node.id, end.id, change.source, change.text)
      const nextRegister = result === undefined ? undefined : visualCommandRegister(change.command, result)
      if (nextRegister !== undefined) session.register = nextRegister
    }
  }
}
