import type { EditorSnapshot } from '../application/editor-store-types'
import type { EditorStore } from '../application/editor-store'
import { findVisibleRowIndex } from '../application/visible-rows'
import { requireNode, type TreeNode } from '../domain/document'
import { createTextareaMirrorBatch, unmountedNodeGeometry, visualLineCursor, visualTextGeometry } from './editor-dom'
import { focusCaretTransition, verticalCaretTransition, type VimCaretState } from './vim-caret-transition'
import { normalLineCursor } from './vim-editing'
import type { VimTextCommandState } from './vim-session-finish'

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

function destinationLineCaret(
  node: TreeNode,
  caret: VimCaretState,
  direction: 'up' | 'down',
  leftImage: boolean,
  textLineCursor: VimVerticalNavigationOptions['textLineCursor'],
): VimCaretState {
  if (node.text.length === 0) return caret
  const lineCursor = textLineCursor?.(node, caret.cursor, true, direction === 'down' && leftImage)
  if (lineCursor === undefined) return caret
  return direction === 'up' && caret.imageActive
    ? { ...caret, imageTextReturnCursor: lineCursor }
    : { cursor: lineCursor, imageActive: false }
}

/** Apply `count` vertical steps (ten for `J` and `K`), including same-node image steps and focus transitions. */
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

  // Each iteration is one complete single motion from the current caret, so `J` takes exactly the
  // steps of ten `j` presses; the desired column survives through `textLineCursor`.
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
    // Vertical motion crosses onto the adjacent visible row, or to the current-parent heading when
    // moving up from the first visible row.
    const rows = store.getVisibleRows()
    const headingSelected = before.location.selectedNodeId === before.location.currentParentId
    rowIndex = headingSelected ? -1 : findVisibleRowIndex(rows, before.location.selectedNodeId, rowIndex)
    const canCrossNode = headingSelected
      ? direction === 'down'
        ? rows.length > 0
        : true
      : rowIndex < 0 ||
        (direction === 'down' ? rowIndex < rows.length - 1 : rowIndex > 0 || before.location.currentParentId !== null)
    // Every node's image is a step of its own.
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
    if (crossedToDifferentNode) caret = destinationLineCaret(currentNode, caret, direction, leftImage, textLineCursor)
    applyCaretState(currentNode.id, caret, true)
  }
}

type MeasureRow = (node: TreeNode) => ReturnType<typeof visualTextGeometry> | undefined

/** Release intermediate rows immediately. Only the final focus destination can pass on its layout. */
export function withRowGeometry(measure: MeasureRow, navigate: (geometry: MeasureRow) => string | void): void {
  let measuredId: string | undefined
  let measuredRow: ReturnType<typeof visualTextGeometry> | undefined
  let focusId: string | void = undefined
  try {
    focusId = navigate((node) => {
      if (measuredId === node.id) return measuredRow
      measuredRow?.dispose()
      measuredRow = undefined
      measuredId = node.id
      measuredRow = measure(node)
      return measuredRow
    })
  } finally {
    measuredRow?.dispose(focusId === measuredId ? 'focus' : undefined)
  }
}

interface NormalRowMotion {
  store: Pick<EditorStore, 'getSnapshot' | 'getVisibleRows' | 'moveSelection'>
  input: HTMLElement
  node: TreeNode
  cursor: number
  direction: 'up' | 'down'
  count: number
  vim: VimTextCommandState
}

/** Vertical row motion from an editor, with its text geometry and caret authority. */
export function navigateNormalRows(options: NormalRowMotion): void {
  const batch = options.count > 1 ? createTextareaMirrorBatch(options.direction, options.count) : undefined
  try {
    navigateMeasuredRows(options, batch)
  } finally {
    batch?.dispose()
  }
  options.vim.revealCaret?.()
}

function navigateMeasuredRows(
  { store, input, node, cursor, direction, count, vim }: NormalRowMotion,
  batch: ReturnType<typeof createTextareaMirrorBatch> | undefined,
): void {
  const snapshot = store.getSnapshot()
  const goal = vim.commandState.verticalGoal
  const viewportWidth = input.ownerDocument.documentElement.clientWidth
  const initialCaret = vim.getCaretState?.(node.id, cursor, input.classList.contains('node-input-image-caret')) ?? {
    cursor,
    imageActive: false,
  }
  const measure: MeasureRow = (target) => {
    const element =
      target.id === node.id
        ? input
        : target.id === (snapshot.status === 'ready' ? snapshot.location.currentParentId : null)
          ? input.ownerDocument.querySelector<HTMLElement>('.current-parent-input')
          : input.ownerDocument.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(target.id)}"] .node-input`)
    if (element !== null) {
      if (element.getBoundingClientRect().width === 0) return undefined
      return batch === undefined || element === input ? visualTextGeometry(element) : visualTextGeometry(element, batch)
    }
    const rows = store.getVisibleRows()
    return unmountedNodeGeometry(target, rows[findVisibleRowIndex(rows, target.id)]?.depth ?? 0)
  }

  withRowGeometry(measure, (geometry) => {
    const startingGeometry = geometry(node)
    const canMeasureLines = startingGeometry !== undefined
    const goalMatches =
      goal !== undefined &&
      goal.cursor === cursor &&
      goal.viewportWidth === viewportWidth &&
      goal.focusToken === (snapshot.status === 'ready' ? snapshot.focus.token : undefined) &&
      goal.nodeId === node.id &&
      goal.text === node.text
    let preferredLeft = goalMatches ? goal.left : undefined
    if (cursor === 0) preferredLeft ??= startingGeometry?.singleLine?.firstLeft
    preferredLeft ??= startingGeometry?.position(cursor).left
    // A native selection in a rich editor takes focus. Keep the intermediate steps of J/K
    // local so they don't move focus or scroll through every editor on the way.
    let destinationId: string | undefined
    let destinationCaret = initialCaret
    let movedFocus = false
    navigateVertically({
      store,
      node,
      caret: initialCaret,
      direction,
      count,
      applyCaretState: (nodeId, caret, fromFocus) => {
        if (fromFocus) {
          movedFocus = true
          if (canMeasureLines && destinationCaret.imageActive && !caret.imageActive) {
            const state = store.getSnapshot()
            if (state.status === 'ready')
              preferredLeft =
                geometry(requireNode(state.document, nodeId).node)?.position(caret.cursor).left ?? preferredLeft
          }
        }
        destinationId = nodeId
        destinationCaret = caret
        batch?.finishStep()
      },
      textLineCursor: (target, offset, entering, resetColumn) => {
        if (!canMeasureLines) return undefined
        if (resetColumn) preferredLeft = 0
        const measured = geometry(target)
        if (measured === undefined) return undefined
        const next = visualLineCursor(target.text, measured, offset, direction, preferredLeft ?? 0, entering)
        // The caret rests before a line break, so the desired column must remember that same position.
        return next === undefined ? undefined : normalLineCursor(target.text, next)
      },
    })

    if (destinationId === undefined) return
    const state = store.getSnapshot()
    // A last step within a node still belongs to the focus request that reached it.
    if (movedFocus) vim.applyCaretState?.(destinationId, destinationCaret, true)
    else vim.applyCaretState?.(destinationId, destinationCaret)
    if (canMeasureLines && state.status === 'ready') {
      vim.commandState.verticalGoal = {
        nodeId: destinationId,
        cursor: destinationCaret.cursor,
        left: preferredLeft ?? 0,
        viewportWidth,
        focusToken: state.focus.token,
        text: requireNode(state.document, destinationId).node.text,
      }
    }
    if (movedFocus) return destinationId
  })
}
