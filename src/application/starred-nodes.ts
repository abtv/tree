import type { Document, TreeNode } from '../domain/document'
import { completionPresentation, pathText, resultText, type NodeResult } from './node-result'

const containsStar = new WeakMap<TreeNode, boolean>()
const results = new WeakMap<Document, readonly NodeResult[]>()

function hasStar(node: TreeNode): boolean {
  const cached = containsStar.get(node)
  if (cached !== undefined) return cached
  const value = node.starred === true || node.children.some(hasStar)
  containsStar.set(node, value)
  return value
}

/**
 * Starred nodes in document order, as Tree shows them (`docs/PRODUCT.md` §20.14.5). A mark alone does not
 * list a node: the marks pane holds marked nodes. Prepared only when opening/clearing Search; unchanged
 * branches reuse their summaries.
 */
export function starredNodes(document: Document): readonly NodeResult[] {
  const cached = results.get(document)
  if (cached !== undefined) return cached
  const starred: NodeResult[] = []
  const visit = (nodes: readonly TreeNode[], ancestors: readonly TreeNode[]): void => {
    for (const node of nodes) {
      if (!hasStar(node)) continue
      if (node.starred) {
        starred.push({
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
  results.set(document, starred)
  return starred
}
