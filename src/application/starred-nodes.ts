import type { Document, NodeId, TreeNode } from '../domain/document'
import { completionPresentation, pathText, resultText, type NodeResult } from './node-result'

const containsFlag = new WeakMap<TreeNode, boolean>()
const results = new WeakMap<Document, readonly NodeResult[]>()
export type NodeFlag = 'starred' | 'marked'

/** The desktop sidebar includes flagged descendants even in collapsed branches. */
export function workspaceNodeFlags(document: Document): ReadonlyMap<NodeId, NodeFlag> {
  const flags = new Map<NodeId, NodeFlag>()
  const visit = (node: TreeNode): void => {
    if (!hasFlag(node)) return
    if (node.starred) flags.set(node.id, 'starred')
    else if (node.marked) flags.set(node.id, 'marked')
    node.children.forEach(visit)
  }
  document.roots.forEach(visit)
  return flags
}

function hasFlag(node: TreeNode): boolean {
  const cached = containsFlag.get(node)
  if (cached !== undefined) return cached
  const value = node.marked === true || node.starred === true || node.children.some(hasFlag)
  containsFlag.set(node, value)
  return value
}

/**
 * Marked nodes, then starred nodes; each
 * group keeps document order, as Tree shows it (`docs/PRODUCT.md` §20.14.5). Prepared only when
 * opening/clearing Search; unchanged branches reuse their summaries.
 */
export function markedAndStarredNodes(document: Document): readonly NodeResult[] {
  const cached = results.get(document)
  if (cached !== undefined) return cached
  const marked: NodeResult[] = []
  const starred: NodeResult[] = []
  const visit = (nodes: readonly TreeNode[], ancestors: readonly TreeNode[]): void => {
    for (const node of nodes) {
      if (!hasFlag(node)) continue
      if (node.marked || node.starred) {
        ;(node.marked ? marked : starred).push({
          id: node.id,
          text: resultText(node),
          path: ancestors.length === 0 ? null : pathText(ancestors),
          ...completionPresentation(node, ancestors),
        })
      }
      visit(node.children, [...ancestors, node])
    }
  }
  visit(document.roots, [])
  const value = [...marked, ...starred]
  results.set(document, value)
  return value
}
