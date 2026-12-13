import type { TreeNode } from '../domain/document'

export interface VisibleRow {
  readonly node: TreeNode
  readonly depth: number
  readonly parentId: string | null
  readonly siblingIndex: number
  readonly siblingCount: number
}

/** Reuse a tentative position only while it still names the selected node. */
export function findVisibleRowIndex(rows: readonly Pick<VisibleRow, 'node'>[], id: string, hint = -1): number {
  return rows[hint]?.node.id === id ? hint : rows.findIndex((row) => row.node.id === id)
}

/** Inclusive visible range of selected sibling subtrees, including the final root's descendants. */
export function selectedSubtreeRowRange(
  rows: readonly VisibleRow[],
  selection: { anchorId: string; focusId: string } | undefined,
): { start: number; end: number } | undefined {
  if (selection === undefined) return undefined
  const anchor = rows.findIndex((row) => row.node.id === selection.anchorId)
  const focus = rows.findIndex((row) => row.node.id === selection.focusId)
  if (anchor < 0 || focus < 0 || rows[anchor]!.parentId !== rows[focus]!.parentId) return undefined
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
