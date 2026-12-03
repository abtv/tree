import type { EditorSnapshot } from '../application/editor-store-types'
import type { EditorStore } from '../application/editor-store'
import { adjacentAgendaDay } from '../application/agenda-state'
import { findVisibleRowIndex } from '../application/visible-rows'
import { requireNode, type TreeNode } from '../domain/document'
import { agendaDateLabel } from './agenda-labels'
import { unmountedNodeGeometry, visualLineCursor, visualTextGeometry } from './editor-dom'
import { focusCaretTransition, verticalCaretTransition, type VimCaretState } from './vim-caret-transition'
import type { VimTextCommandState } from './vim-session-finish'

export interface VimVerticalNavigationStore {
  getSnapshot: () => EditorSnapshot
  getVisibleRows: () => readonly { node: TreeNode }[]
  moveSelection: (direction: 'up' | 'down', cursor: number, rowIndex?: number, calendarCursor?: number) => void
  skipNotebookHeadings?: (direction: 'up' | 'down', count: number, cursor: number) => number
}

export interface VimVerticalNavigationOptions {
  store: VimVerticalNavigationStore
  node?: TreeNode | undefined
  caret: VimCaretState
  direction: 'up' | 'down'
  count: number
  applyCaretState: (nodeId: string, state: VimCaretState, isFocus?: boolean) => void
  calendarCursor?: (() => number) | undefined
  onCalendarHeading?: () => void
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

/** Apply counted vertical motion, including same-node image steps and focus transitions. */
export function navigateVertically({
  store,
  node,
  caret: initialCaret,
  direction,
  count,
  applyCaretState,
  calendarCursor,
  onCalendarHeading,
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
    if (before.agendaNotebook?.headingSelected === true) {
      const column = calendarCursor?.() ?? before.focus.cursor
      const skipped = store.skipNotebookHeadings?.(direction, count - index, column) ?? 0
      if (skipped > 0) {
        index += skipped - 1
        rowIndex = -1
        onCalendarHeading?.()
        continue
      }
      store.moveSelection(direction, column)
      const after = store.getSnapshot()
      if (after.status !== 'ready' || after.focus.token === before.focus.token) break
      rowIndex = -1
      if (after.agendaNotebook?.headingSelected === true) {
        onCalendarHeading?.()
        continue
      }
      currentNode = requireNode(after.document, after.location.selectedNodeId).node
      caret = focusCaretTransition(
        caret,
        after.focus.cursor,
        currentNode.text.length,
        currentNode.attachment !== undefined,
        true,
        direction === 'up',
      )
      caret = destinationLineCaret(currentNode, caret, direction, false, textLineCursor)
      applyCaretState(currentNode.id, caret, true)
      continue
    }
    if (currentNode === undefined) break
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
    const notebook = before.agendaNotebook
    const hasNextDay = notebook?.mode === 'week' && adjacentAgendaDay(notebook.day, 1) !== undefined
    const canCrossNode = headingSelected
      ? direction === 'down'
        ? rows.length > 0
        : true
      : rowIndex < 0 ||
        (direction === 'down'
          ? rowIndex < rows.length - 1 || hasNextDay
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
    if (calendarCursor === undefined) store.moveSelection(direction, focusCursor, rowIndex)
    else
      store.moveSelection(
        direction,
        focusCursor,
        rowIndex,
        direction === 'down' && caret.imageActive ? 0 : calendarCursor(),
      )
    // Carry the expected adjacent position. The next iteration checks it against actual focus.
    rowIndex += direction === 'down' ? 1 : -1
    const after = store.getSnapshot()
    if (after.status !== 'ready') break
    if (after.keywordView?.headingSelected === true) break
    if (after.agendaNotebook?.headingSelected === true) {
      if (direction === 'down' && caret.imageActive) caret = { cursor: 0, imageActive: false }
      onCalendarHeading?.()
      continue
    }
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

interface NormalRowMotion {
  store: Pick<EditorStore, 'getSnapshot' | 'getVisibleRows' | 'moveSelection' | 'skipNotebookHeadings'>
  input: HTMLElement
  node?: TreeNode
  cursor: number
  direction: 'up' | 'down'
  count: number
  vim: VimTextCommandState
}

/** Use the same text geometry and caret authority from an editor or a calendar heading. */
export function navigateNormalRows({ store, input, node, cursor, direction, count, vim }: NormalRowMotion): void {
  const snapshot = store.getSnapshot()
  const notebook = snapshot.status === 'ready' ? snapshot.agendaNotebook : undefined
  const goal = vim.commandState.verticalGoal
  const viewportWidth = input.ownerDocument.documentElement.clientWidth
  const dateInput =
    notebook === undefined ? null : input.ownerDocument.querySelector<HTMLInputElement>('.agenda-notebook-heading')
  const dateStyle = dateInput === null ? undefined : getComputedStyle(dateInput)
  const dateLeft = Number.parseFloat(dateStyle?.paddingLeft ?? '') || 0
  const dateRight = Number.parseFloat(dateStyle?.paddingRight ?? '') || 0
  const dateCellWidth =
    dateInput === null ? 0 : (dateInput.getBoundingClientRect().width - dateLeft - dateRight) / dateInput.value.length
  const initialCaret =
    node === undefined
      ? { cursor, imageActive: false }
      : (vim.getCaretState?.(node.id, cursor, input.classList.contains('node-input-image-caret')) ?? {
          cursor,
          imageActive: false,
        })
  let previousCaret = initialCaret
  let measuredId: string | undefined
  let measuredRow: ReturnType<typeof visualTextGeometry> | undefined
  const geometry = (target: TreeNode): ReturnType<typeof visualTextGeometry> | undefined => {
    if (measuredId === target.id) return measuredRow
    measuredRow?.dispose()
    measuredRow = undefined
    measuredId = target.id
    const element =
      target.id === node?.id
        ? input
        : target.id === (snapshot.status === 'ready' ? snapshot.location.currentParentId : null)
          ? input.ownerDocument.querySelector<HTMLElement>('.current-parent-input')
          : input.ownerDocument.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(target.id)}"] .node-input`)
    if (element !== null && element.getBoundingClientRect().width === 0) return undefined
    measuredRow =
      element === null
        ? unmountedNodeGeometry(target, store.getVisibleRows().find((row) => row.node.id === target.id)?.depth ?? 0)
        : visualTextGeometry(element)
    return measuredRow
  }

  try {
    const startingGeometry = node === undefined ? undefined : geometry(node)
    const canMeasureLines = node === undefined ? viewportWidth > 0 : startingGeometry !== undefined
    const goalMatches =
      goal !== undefined &&
      goal.cursor === cursor &&
      goal.viewportWidth === viewportWidth &&
      goal.focusToken === (snapshot.status === 'ready' ? snapshot.focus.token : undefined) &&
      (node === undefined
        ? notebook !== undefined && goal.agendaKey === String(notebook.day)
        : goal.agendaKey === undefined && goal.nodeId === node.id && goal.text === node.text)
    let preferredLeft = goalMatches
      ? goal.left
      : node === undefined && dateCellWidth > 0
        ? dateLeft + cursor * dateCellWidth
        : startingGeometry?.position(cursor).left
    const calendarColumn = (): number =>
      preferredLeft === undefined || !(dateCellWidth > 0)
        ? cursor
        : Math.max(0, Math.round((preferredLeft - dateLeft) / dateCellWidth))
    navigateVertically({
      store,
      node,
      caret: initialCaret,
      direction,
      count,
      calendarCursor: dateInput === null ? undefined : calendarColumn,
      onCalendarHeading: () => {
        const state = store.getSnapshot()
        if (state.status !== 'ready' || state.agendaNotebook === undefined) return
        const { day, today } = state.agendaNotebook
        const text = agendaDateLabel(day, today, true)
        // Leaving an image downward starts the next text line in its first column.
        if (previousCaret.imageActive && direction === 'down') preferredLeft = dateLeft
        previousCaret = { cursor: 0, imageActive: false }
        vim.commandState.verticalGoal = {
          agendaKey: String(day),
          nodeId: state.location.selectedNodeId,
          cursor: Math.min(state.focus.cursor, text.length - 1),
          left: preferredLeft ?? dateLeft,
          viewportWidth,
          focusToken: state.focus.token,
          text,
        }
      },
      applyCaretState: (nodeId, caret, fromFocus) => {
        const state = store.getSnapshot()
        if (
          canMeasureLines &&
          state.status === 'ready' &&
          fromFocus &&
          (preferredLeft === undefined || (previousCaret.imageActive && !caret.imageActive))
        )
          preferredLeft =
            geometry(requireNode(state.document, nodeId).node)?.position(caret.cursor).left ?? preferredLeft
        previousCaret = caret
        if (fromFocus === undefined) vim.applyCaretState?.(nodeId, caret)
        else vim.applyCaretState?.(nodeId, caret, fromFocus)
        if (state.status === 'ready' && canMeasureLines) {
          vim.commandState.verticalGoal = {
            nodeId,
            cursor: caret.cursor,
            left: preferredLeft ?? 0,
            viewportWidth,
            focusToken: state.focus.token,
            text: requireNode(state.document, nodeId).node.text,
          }
        }
      },
      textLineCursor: (target, offset, entering, resetColumn) => {
        if (!canMeasureLines) return undefined
        if (resetColumn) preferredLeft = 0
        const measured = geometry(target)
        return measured === undefined
          ? undefined
          : visualLineCursor(target.text, measured.position, offset, direction, preferredLeft ?? 0, entering)
      },
    })
  } finally {
    measuredRow?.dispose()
  }
  vim.revealVerticalCaret?.()
}
