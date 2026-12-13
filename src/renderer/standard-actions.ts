import { createContext, useState, useEffect, type RefObject } from 'react'
import type { EditorStore } from '../application/editor-store'
import { locateNode } from '../domain/document'
import { outlineCommands, type OutlineCommand } from '../shared/ipc'
import type { VimTextCommandState } from './vim-session-finish'
import { cutRegister } from './vim-edit-session'
import { cutDeletedNodes, copyDeletedNodes } from './vim-structural-repeat'
import { yankSiblingRange } from './vim-keyboard-handler'
import { recordRepeatChange } from './vim-command-state'
import { executeEditorContextMenuCommand } from './editor-input-handlers'
import { getCaret, getSelectionRange } from './editor-dom'
import type { NodeInputBindingsResult } from './use-node-input-bindings'
import type { ReadOnlyOutlineControls } from './ReadOnlyOutline'

export const BranchActions = createContext<((id: string, anchor: HTMLElement) => void) | undefined>(undefined)

type TextTarget = 'outside' | 'caret' | 'range'

// Keep only command availability, never offsets or text. Read the live selection when executing.
// The command palette borrows focus, so its own input cannot replace the editor's selection here.
export function useStandardTextTarget(enabled: boolean, archive: boolean) {
  const [textTarget, setTextTarget] = useState<TextTarget>('outside')
  const [archiveRange, setArchiveRange] = useState(false)

  useEffect(() => {
    if (!enabled) return
    const update = () => {
      const input = document.activeElement
      if (input?.closest('.action-palette, .command-input-line, .outline-popover')) return
      if (archive && input?.matches('.read-only-node')) {
        setTextTarget(archiveRange || window.getSelection()?.isCollapsed === false ? 'range' : 'caret')
      } else if (!archive && input instanceof HTMLElement && input.matches('.node-input')) {
        const selected =
          input instanceof HTMLTextAreaElement
            ? input.selectionStart !== input.selectionEnd
            : window.getSelection()?.isCollapsed === false
        setTextTarget(selected ? 'range' : 'caret')
      } else setTextTarget('outside')
    }
    update()
    document.addEventListener('focusin', update)
    document.addEventListener('selectionchange', update)
    document.addEventListener('select', update, true)
    return () => {
      document.removeEventListener('focusin', update)
      document.removeEventListener('selectionchange', update)
      document.removeEventListener('select', update, true)
    }
  }, [enabled, archive, archiveRange])
  return { textTarget, setArchiveRange }
}

interface Target {
  textTarget: TextTarget
  store: EditorStore
  archive: EditorStore | undefined
  session: VimTextCommandState
}

export interface StandardActions
  extends Target, Pick<NodeInputBindingsResult, 'shiftFocusedNode' | 'setSelectAllNodeId'> {
  outlineControls: RefObject<ReadOnlyOutlineControls | undefined>
  showArchive(): void
  commands(): void
  search(): void
}

export function availableOutlineCommands(
  { store, archive, session, textTarget }: Target,
  targetId?: string,
): OutlineCommand[] {
  const notes = store.getSnapshot()
  if (notes.status !== 'ready') return []
  const view = archive?.getSnapshot() ?? notes
  const locked = notes.persistenceLocked
  const id = targetId ?? (view.status === 'ready' ? view.location.selectedNodeId : undefined)
  const target =
    view.status === 'ready' && id && (!archive || notes.document.trash?.length)
      ? locateNode(view.document, id)
      : undefined
  const row = target && view.status === 'ready' && id !== view.location.currentParentId
  return outlineCommands.filter((command) => {
    switch (command) {
      case 'help':
      case 'commands':
      case 'archive':
        return true
      case 'undo':
        return !locked && store.canUndo
      case 'redo':
        return !locked && store.canRedo
      case 'copy':
        return !!target && textTarget === 'range'
      case 'selectAll':
        return !!target?.node.text && textTarget !== 'outside'
      case 'copyBranch':
        return !!target
      case 'cutBranch':
        return !!row && !locked
    }
    if (!target || archive || locked) return false
    switch (command) {
      case 'star':
      case 'mark':
      case 'strike':
      case 'child':
        return true
      case 'cut':
        return textTarget === 'range'
      case 'paste':
        return textTarget !== 'outside'
      case 'pasteBranch':
        return session.register?.current?.kind === 'nodes'
      case 'indent':
        return row && target.index > 0
      case 'outdent':
        return row && !!target.parent && store.canShiftNodeVisualOutWithinCurrentParent(target.node.id, target.node.id)
      default:
        return row
    }
  })
}

export function runStandardAction(
  actions: StandardActions,
  command: OutlineCommand,
  id: string,
  feedback: (text: string) => void,
  show: (kind: 'help' | 'move', cursor: number) => void,
): void {
  if (!availableOutlineCommands(actions, id).includes(command)) return
  const { store, archive, session, outlineControls } = actions
  if (command === 'archive') return actions.showArchive()
  if (command === 'commands') return actions.commands()
  if (command === 'help') return show('help', 0)
  const view = archive ?? store
  const state = view.getSnapshot()
  if (state.status !== 'ready') return
  const selected = state.location.selectedNodeId === id
  const input = document.activeElement
  const inEditor = !archive && selected && input instanceof HTMLElement && input.matches('.node-input')
  const cursor = inEditor ? getCaret(input) : selected ? state.focus.cursor : 0
  if (command === 'undo' || command === 'redo') {
    if (archive) outlineControls.current?.edit(command)
    else store[command](cursor)
    return
  }
  const node = locateNode(state.document, id)?.node
  if (!node) return
  if (command === 'cut' || command === 'copy' || command === 'paste' || command === 'selectAll') {
    if (inEditor) executeEditorContextMenuCommand(command, store, node, input, undefined, actions.setSelectAllNodeId)
    else if (archive && (command === 'copy' || command === 'selectAll')) outlineControls.current?.edit(command)
    return
  }
  if (command === 'star') {
    store.toggleStarNode(id)
    return
  }
  if (command === 'mark') {
    store.toggleMarkNode(id)
    return
  }
  if (command === 'move') return show('move', cursor)
  if (!selected) {
    view.selectNode(id, 0)
    const latest = view.getSnapshot()
    if (latest.status !== 'ready' || latest.location.selectedNodeId !== id) return
  }
  const image = !node.text && !!node.attachment
  const register = session.register
  if (command === 'copyBranch' && register) {
    yankSiblingRange(view, node, 1, register, { clipboard: store, imageCaret: image })
    feedback('Branch copied')
    return
  }
  if (command === 'cutBranch' && register) {
    if (archive) {
      if (!cutDeletedNodes(store, archive, session, 1, image)) return
    } else {
      const removed = store.deleteSiblingRange(1)
      if (!removed) return
      register.current = cutRegister(removed)
      recordRepeatChange(session.commandState, { kind: 'structural-delete', span: 1 })
      copyDeletedNodes(store, removed, image)
    }
    feedback(archive ? 'Branch cut. Paste before closing Tree' : 'Branch cut')
    return
  }
  if (archive) return
  switch (command) {
    case 'below':
    case 'child':
    case 'duplicate':
      store.addOutlineItem(command)
      break
    case 'indent':
    case 'outdent':
      actions.shiftFocusedNode(
        id,
        command === 'indent' ? 'in' : 'out',
        inEditor ? getSelectionRange(input) : { start: cursor, end: cursor },
        cursor,
      )
      break
    case 'strike':
      store.toggleStrikethrough(id, id)
      break
    case 'delete':
      if (store.deleteSelected()) feedback('Branch deleted')
      break
    case 'pasteBranch': {
      const source = register?.current
      if (source?.kind === 'nodes' && store.pasteNodeForest(id, 'after', source.value)) {
        recordRepeatChange(session.commandState, {
          kind: 'structural-forest-put',
          position: 'after',
          source: source.value,
        })
        feedback('Branch pasted')
      }
      break
    }
  }
}
