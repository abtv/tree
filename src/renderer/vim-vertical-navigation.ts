import type { EditorSnapshot } from '../application/editor-store-types'
import { findVisibleRowIndex } from '../application/visible-rows'
import { requireNode, type TreeNode } from '../domain/document'
import { focusCaretTransition, verticalCaretTransition, type VimCaretState } from './vim-caret-transition'

export interface VimVerticalNavigationStore {
  getSnapshot: () => EditorSnapshot
  getVisibleRows: () => readonly { node: TreeNode }[]
  moveSelection: (direction: 'up' | 'down', cursor: number, rowIndex?: number) => void
}

export interface VimVerticalNavigationOptions {
  store: VimVerticalNavigationStore
  node: TreeNode
  caret: VimCaretState
  direction: 'up' | 'down'
  count: number
  applyCaretState: (nodeId: string, state: VimCaretState, isFocus?: boolean) => void
  textLineCursor?: (node: TreeNode, cursor: number, entering: boolean, resetColumn?: boolean) => number | undefined
}

/** Apply counted vertical motion, including same-node image steps and focus transitions. */
export function navigateVertically({
  store,
  node,
  caret: initialCaret,
  direction,
  count,
  applyCaretState,
  textLineCursor,
}: VimVerticalNavigationOptions): void {
  let currentNode = node
  let caret = initialCaret
  let rowIndex = -1

  // Each iteration is one complete single motion from the current caret, so a count takes exactly
  // the steps of repeated presses; the desired column survives through `textLineCursor`.
  for (let index = 0; index < count; index += 1) {
    const before = store.getSnapshot()
    if (before.status !== 'ready') break
    if (!caret.imageActive) {
      const lineCursor = textLineCursor?.(currentNode, caret.cursor, false)
      if (lineCursor !== undefined) {
        caret = { cursor: lineCursor, imageActive: false }
        applyCaretState(currentNode.id, caret)
        continue
      }
    }
    // Counted vertical motion crosses onto the adjacent visible row, or to the current-parent
    // heading when moving up from the first visible row.
    const rows = store.getVisibleRows()
    const headingSelected = before.location.selectedNodeId === before.location.currentParentId
    rowIndex = headingSelected ? -1 : findVisibleRowIndex(rows, before.location.selectedNodeId, rowIndex)
    const canCrossNode = headingSelected
      ? direction === 'down'
        ? rows.length > 0
        : true
      : rowIndex < 0 ||
        (direction === 'down'
          ? rowIndex < rows.length - 1
          : rowIndex > 0 || before.location.currentParentId !== null || before.keywordView !== undefined)
    // Every node's image is a step, so a count consumes the same steps as repeated single motions.
    const step = verticalCaretTransition(
      caret,
      direction,
      currentNode.text.length,
      currentNode.attachment !== undefined,
      canCrossNode,
    )
    if (!step.crossNode) {
      if (step.caret === caret) {
        applyCaretState(currentNode.id, caret)
        break
      }
      caret = step.caret
      applyCaretState(currentNode.id, caret)
      continue
    }

    const focusCursor = step.focusCursor
    store.moveSelection(direction, focusCursor, rowIndex)
    // Carry the expected adjacent position. The next iteration checks it against actual focus.
    rowIndex += direction === 'down' ? 1 : -1
    const after = store.getSnapshot()
    if (after.status !== 'ready') break
    // The keyword heading is not an editor; it takes the selection and its own focus.
    if (after.keywordView?.headingSelected === true) break
    // Mutation triage: a ready snapshot always carries `focus` and `document` (see `EditorSnapshot`),
    // so the optional chains, the `focus === undefined` clause, and the `document` guard below are
    // defensive and unreachable; changing them cannot alter a result.
    if (
      (after.focus !== undefined && after.focus.token === before.focus?.token) ||
      (after.focus === undefined &&
        after.location.selectedNodeId === before.location.selectedNodeId &&
        after.location.selectedNodeId === currentNode.id &&
        count === 1)
    ) {
      applyCaretState(currentNode.id, caret)
      break
    }
    if (after.document === undefined) continue
    const crossedToDifferentNode = after.location.selectedNodeId !== currentNode.id
    const leftImage = caret.imageActive
    currentNode = requireNode(after.document, after.location.selectedNodeId).node
    caret = focusCaretTransition(
      caret,
      after.focus?.cursor ?? focusCursor,
      currentNode.text.length,
      currentNode.attachment !== undefined,
      true,
      direction === 'up' && crossedToDifferentNode,
    )
    if (crossedToDifferentNode && currentNode.text.length > 0) {
      const lineCursor = textLineCursor?.(currentNode, caret.cursor, true, direction === 'down' && leftImage)
      if (lineCursor !== undefined)
        caret =
          direction === 'up' && caret.imageActive
            ? { ...caret, imageTextReturnCursor: lineCursor }
            : { cursor: lineCursor, imageActive: false }
    }
    applyCaretState(currentNode.id, caret, true)
  }
}
