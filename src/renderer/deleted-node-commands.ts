import type { EditorStore } from '../application/editor-store'
import { locateNode, type TreeNode } from '../domain/document'
import { recordRepeatChange } from './vim-command-state'
import { forestRegister } from './vim-edit-session'
import { yankSiblingRange } from './vim-keyboard-handler'
import type { VimTextCommandState } from './vim-session-finish'
import { canRepeatStructuralChange, cutDeletedNodes } from './vim-structural-repeat'

/** Only branch cuts may change the archive. The outline never runs an editable notes command. */
export function deletedNodeCommands(
  store: EditorStore,
  outline: EditorStore,
  vim: Pick<VimTextCommandState, 'register' | 'commandState'>,
) {
  const { register, commandState } = vim

  function range(command: 'd' | 'y', anchorId: string, focusId: string): boolean {
    const view = outline.getSnapshot()
    if (!register || view.status !== 'ready' || view.location.currentParentId === anchorId) return false
    const anchor = locateNode(view.document, anchorId)
    const focus = locateNode(view.document, focusId)
    if (!anchor || !focus || anchor.siblings !== focus.siblings) return false
    const start = Math.min(anchor.index, focus.index)
    const span = Math.abs(anchor.index - focus.index) + 1

    if (command === 'y') {
      const nodes = anchor.siblings.slice(start, start + span)
      register.current = forestRegister(nodes)
      void store.copyVimForest(nodes).catch((error: unknown) => store.reportError(error))
    } else {
      // Address the first sibling without moving focus before the store accepts the cut.
      const location = { ...view.location, selectedNodeId: anchor.siblings[start]!.id }
      const removed = store.deleteFromTrash({ ...view, location }, span)
      if (!removed) return false
      register.current = forestRegister(removed)
      recordRepeatChange(commandState, { kind: 'structural-visual', command, span })
    }
    return true
  }

  function repeat(count: number, imageCaret: boolean): 'read-only' | undefined {
    const change = commandState.lastChange
    if (!change) return
    const visual = change.kind === 'structural-visual' && (change.command === 'd' || change.command === 'x')
    if (change.kind !== 'structural-delete' && !visual) return 'read-only'
    if (!canRepeatStructuralChange(change, count)) return

    for (let i = 0; i < count; i++) {
      const view = outline.getSnapshot()
      if (view.status !== 'ready') return
      const selected = locateNode(view.document, view.location.selectedNodeId)
      if (!selected || view.location.selectedNodeId === view.location.currentParentId) return
      const end = selected.siblings[selected.index + change.span - 1]
      if (!end) return

      if (change.kind === 'structural-delete') {
        const image = i === 0 ? imageCaret : !selected.node.text && selected.node.attachment !== undefined
        if (!cutDeletedNodes(store, outline, vim, change.span, image)) return
      } else if (!range('d', selected.node.id, end.id)) return

      // React projects the archive after dispatch. A counted dot needs that projection between cuts.
      if (i + 1 < count) {
        const next = store.getSnapshot()
        if (next.status !== 'ready' || !next.document.trash?.length) return
        outline.showDeletedNodes(next.document.trash, true)
      }
    }
  }

  return {
    register,
    commandState,
    range,
    repeat,
    copyText(text: string) {
      void store.copyVimContent({ kind: 'text', text }).catch((error: unknown) => store.reportError(error))
    },
    cut: (count: number, image: boolean) => cutDeletedNodes(store, outline, vim, count, image),
    yank(node: TreeNode, count: number, image: boolean) {
      if (register) yankSiblingRange(outline, node, count, register, { clipboard: store, imageCaret: image })
    },
  }
}

export type DeletedNodeCommands = ReturnType<typeof deletedNodeCommands>
