import { beginInsertSession, type VimEditSessionState } from './vim-edit-session'
import { startStructuralInsert } from './vim-session-finish'
import type { EditorStore } from '../application/editor-store'
import { moveSelectionBoundaryTransition } from '../application/editor-command-transitions'
import { requireNode, type TreeNode } from '../domain/document'
import { caretStateFor } from './caret-projection-state'
import type { NodeVisualSelection, PendingCaret } from './node-input-types'
import type { VimCaretState } from './vim-caret-transition'
import type { VimCommandState } from './vim-command-state'
import type { VimKeyboardState } from './vim-keyboard-types'
import { firstNonWhitespace } from './vim-editing'

interface VimKeyboardStateDeps {
  store: EditorStore
  getMode: () => VimKeyboardState['mode']
  registerHandle: VimKeyboardState['register']
  commandState: VimCommandState
  session: VimEditSessionState
  readAuthority: () => { nodeId?: string; caret: VimCaretState }
  finishVimInsert: VimKeyboardState['finishInsert']
  applyCaretState: VimKeyboardState['applyCaretState']
  syncImageCaretToFocus: VimKeyboardState['syncImageCaretToFocus']
  moveVimViewport: VimKeyboardState['moveViewport']
  revealCaret: VimKeyboardState['revealCaret']
  changeVimMode: VimKeyboardState['setMode']
  onPreviewAttachment: VimKeyboardState['openAttachment']
  schedulePendingCaret: (pending: Pick<PendingCaret, 'nodeId' | 'input' | 'cursor' | 'reveal'>) => void
  getNodeVisualSelection: () => NodeVisualSelection | undefined
  setNodeVisualSelection: (selection: NodeVisualSelection | undefined) => void
  moveNodeVisual: VimKeyboardState['nodeVisual']['move']
  commandNodeVisual: VimKeyboardState['nodeVisual']['command']
  shiftNodeVisual: VimKeyboardState['nodeVisual']['shift']
  shiftCurrentNode: VimKeyboardState['shiftCurrentNode']
  verticalOperator: VimKeyboardState['verticalOperator']
  repeatStructural: VimKeyboardState['repeatStructural']
  onFoldCommand: VimKeyboardState['fold']
}

export function createVimKeyboardState(deps: VimKeyboardStateDeps, node: TreeNode): VimKeyboardState {
  const {
    store,
    getMode,
    registerHandle,
    commandState,
    session,
    readAuthority,
    finishVimInsert,
    applyCaretState,
    syncImageCaretToFocus,
    moveVimViewport,
    revealCaret,
    changeVimMode,
    onPreviewAttachment,
    schedulePendingCaret,
    getNodeVisualSelection,
    setNodeVisualSelection,
    moveNodeVisual,
    commandNodeVisual,
    shiftNodeVisual,
    shiftCurrentNode,
    verticalOperator,
    repeatStructural,
    onFoldCommand,
  } = deps
  return {
    // A single command can change mode and read it again before React commits (Select All).
    get mode() {
      return getMode()
    },
    register: registerHandle,
    get commandState(): VimCommandState {
      return commandState
    },
    beginInsert: (nodeId, baseline, position, change) => {
      beginInsertSession(session, { nodeId, baseline, position, change })
    },
    finishInsert: finishVimInsert,
    imageTextCursor: {
      get current() {
        return readAuthority().caret.imageTextReturnCursor
      },
      set current(value: number | undefined) {
        const authority = readAuthority()
        if (authority.nodeId !== undefined)
          applyCaretState(
            authority.nodeId,
            { ...authority.caret, imageTextReturnCursor: value },
            false,
            'preserve-selection',
          )
      },
    },
    getCaretState: (nodeId, cursor, imageActive) => caretStateFor(readAuthority(), nodeId, cursor, imageActive),
    applyCaretState,
    moveBoundary: (boundary) => {
      const state = store.getSnapshot()
      if (state.status !== 'ready') return
      const nodeId = moveSelectionBoundaryTransition(state.location.currentParentId, store.getVisibleRows(), boundary)
      if (nodeId === undefined) return
      const destination = requireNode(state.document, nodeId).node
      store.selectNode(nodeId, firstNonWhitespace(destination.text))
      syncImageCaretToFocus()
    },
    moveViewport: moveVimViewport,
    revealCaret,
    syncImageCaretToFocus,
    setMode: changeVimMode,
    openAttachment: onPreviewAttachment,
    setImageCaret: (nodeId, active, fromFocus) => {
      const snapshot = store.getSnapshot()
      if (snapshot.status !== 'ready') return
      const target = requireNode(snapshot.document, nodeId).node
      applyCaretState(
        nodeId,
        {
          cursor: active
            ? target.text.length
            : Math.min(readAuthority().caret.cursor, Math.max(0, target.text.length - 1)),
          imageActive: active,
          imageTextReturnCursor: active ? readAuthority().caret.imageTextReturnCursor : undefined,
        },
        fromFocus,
      )
    },
    scheduleCaret: (input, cursor) => {
      // A change command can leave its Insert caret far from the lines in view (PRODUCT §20.8).
      schedulePendingCaret({
        nodeId: node.id,
        input,
        cursor,
        reveal: true,
      })
    },
    nodeVisual: {
      enter: (nodeId) => {
        const state = store.getSnapshot()
        if (state.status !== 'ready' || state.location.currentParentId === nodeId) return false
        setNodeVisualSelection({ anchorId: nodeId, focusId: nodeId })
        return true
      },
      move: moveNodeVisual,
      swap: () => {
        const nodeVisualSelection = getNodeVisualSelection()
        if (nodeVisualSelection === undefined) return
        const { anchorId, focusId } = nodeVisualSelection
        // A one-node range has nothing to exchange, and focusing its node again would move the caret.
        if (anchorId === focusId) return
        setNodeVisualSelection({ anchorId: focusId, focusId: anchorId })
        store.selectNode(anchorId, 0)
        syncImageCaretToFocus()
      },
      command: commandNodeVisual,
      shift: shiftNodeVisual,
      selection: getNodeVisualSelection,
    },
    shiftCurrentNode,
    verticalOperator,
    beginStructuralOpen: (position) => {
      startStructuralInsert(store, session, { kind: 'open', originNodeId: node.id, position })
    },
    beginStructuralChildOpen: () => {
      startStructuralInsert(store, session, { kind: 'child-open', originNodeId: node.id })
    },
    repeatStructural,
    fold: onFoldCommand,
  }
}
