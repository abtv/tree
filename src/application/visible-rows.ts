import type { LocatedNode, TreeNode } from '../domain/document'

export interface VisibleRow {
  readonly node: TreeNode
  readonly depth: number
  readonly parentId: string | null
  readonly siblingIndex: number
  readonly siblingCount: number
}

type NodeRows = readonly Pick<VisibleRow, 'node'>[]

interface RowOrder {
  lastPosition?: number
  visualAnchor?: number
}

const orders = new WeakMap<readonly object[], RowOrder>()

function orderFor(rows: readonly object[]): RowOrder {
  let order = orders.get(rows)
  if (order === undefined) {
    order = {}
    orders.set(rows, order)
  }
  return order
}

/** Only text edits can carry this key forward. It never retains a row or an earlier document. */
export function visibleRowOrderKey(rows: readonly object[]): object {
  return orderFor(rows)
}

/** Verify every tentative position against the current rows, including hints from a counted motion. */
export function findVisibleRowIndex(rows: NodeRows, id: string, hint = -1): number {
  const order = orderFor(rows)
  const last = order.lastPosition
  if (last !== undefined && rows[last]?.node.id === id) return last

  let index = hint
  if (hint < 0 || rows[hint]?.node.id !== id) {
    if (last !== undefined && rows[last + 1]?.node.id === id) index = last + 1
    else if (last !== undefined && rows[last - 1]?.node.id === id) index = last - 1
    else index = rows.findIndex((row) => row.node.id === id)
  }
  if (index >= 0) order.lastPosition = index
  return index
}

/** A text edit copies the edited node and its ancestors. Keep every other row in the same slot. */
export function rowsAfterTextEdit(rows: readonly VisibleRow[], edited: LocatedNode): readonly VisibleRow[] | undefined {
  // Editing the heading leaves its displayed children untouched.
  if (rows[0]?.parentId === edited.node.id) return rows

  const index = findVisibleRowIndex(rows, edited.node.id, edited.index)
  // A hidden edit can still change a visible ancestor. Rebuild from the current document.
  if (index < 0) return undefined

  const next = rows.slice()
  next[index] = { ...rows[index]!, node: edited.node }

  // In preorder the nearest preceding row one level shallower is the parent.
  let depth = rows[index]!.depth
  let ancestor = edited.ancestors.length
  for (let i = index - 1; depth > 0 && i >= 0; i -= 1) {
    const row = rows[i]!
    if (row.depth >= depth) continue
    ancestor -= 1
    next[i] = { ...row, node: edited.ancestors[ancestor]! }
    depth = row.depth
  }

  orders.set(next, orderFor(rows))
  return next
}

/** Inclusive visible range of selected sibling subtrees, including the final root's descendants. */
export function selectedSubtreeRowRange(
  rows: readonly VisibleRow[],
  selection: { anchorId: string; focusId: string } | undefined,
): { start: number; end: number } | undefined {
  if (selection === undefined) return undefined
  // The list and the focus guard both resolve this range on every Visual move.
  // The anchor usually stays put, but swapping ends or starting over changes its ID.
  const order = orderFor(rows)
  const focus = findVisibleRowIndex(rows, selection.focusId)
  let anchor = order.visualAnchor
  if (anchor === undefined || rows[anchor]!.node.id !== selection.anchorId)
    anchor =
      selection.anchorId === selection.focusId ? focus : rows.findIndex((row) => row.node.id === selection.anchorId)
  if (anchor < 0 || focus < 0 || rows[anchor]!.parentId !== rows[focus]!.parentId) return undefined
  order.visualAnchor = anchor

  const start = Math.min(anchor, focus)
  let end = Math.max(anchor, focus)
  const depth = rows[end]!.depth
  while (end + 1 < rows.length && rows[end + 1]!.depth > depth) end += 1
  return { start, end }
}

export function buildVisibleRows(
  nodes: readonly TreeNode[],
  isExpanded: (nodeId: string) => boolean,
  parentId: string | null = null,
  depth = 0,
): VisibleRow[] {
  const rows: VisibleRow[] = []
  function append(siblings: readonly TreeNode[], parent: string | null, level: number): void {
    for (let index = 0; index < siblings.length; index += 1) {
      const node = siblings[index]!
      rows.push({ node, depth: level, parentId: parent, siblingIndex: index, siblingCount: siblings.length })
      if (node.children.length > 0 && isExpanded(node.id)) append(node.children, node.id, level + 1)
    }
  }

  append(nodes, parentId, depth)
  return rows
}
