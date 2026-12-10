import type { Document, NodeId, TreeNode } from './document'
import type { SearchWork } from './text-search'

export interface SearchOccurrence {
  readonly nodeId: NodeId
}

export interface SearchText extends SearchOccurrence {
  readonly text: string
}

/** The current parent's subtree, or the whole document at the root level (`parentId` null). */
export interface SearchScope {
  readonly parentId: NodeId | null
}

/** Stack memory scales with depth, not sibling count. No cold whole-document index. */
function* forest(roots: readonly TreeNode[]): Generator<TreeNode, void> {
  const stack = [{ nodes: roots, index: 0 }]
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!
    const node = frame.nodes[frame.index++]
    if (node === undefined) {
      stack.pop()
    } else {
      yield node
      if (node.children.length > 0) stack.push({ nodes: node.children, index: 0 })
    }
  }
}

export function* searchScope(document: Document, scope: SearchScope): SearchWork<SearchText> {
  if (scope.parentId === null) {
    for (const node of forest(document.roots)) yield { nodeId: node.id, text: node.text }
    return
  }
  for (const node of forest(document.roots)) {
    if (node.id === scope.parentId) {
      for (const descendant of forest([node])) yield { nodeId: descendant.id, text: descendant.text }
      return
    }
    yield undefined
  }
}

export function sameOccurrence(left: SearchOccurrence, right: SearchOccurrence): boolean {
  return left.nodeId === right.nodeId
}
