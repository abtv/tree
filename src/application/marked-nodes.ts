import type { Document, NodeId, TreeNode } from '../domain/document'

/** One row of the marks pane (`docs/PRODUCT.md` §27.4). */
export interface MarkedNodeItem {
  readonly id: NodeId
  /** The node's text without surrounding whitespace, or `Untitled` for a node without text. */
  readonly title: string
  /** Whether the node is struck through, which the pane draws as in Search (`docs/PRODUCT.md` §2.5). */
  readonly struck: boolean
}

const NONE: readonly MarkedNodeItem[] = []

// Edits share every unchanged subtree (ARCHITECTURE.md §11), so an edit recomputes only the path to the changed node.
const subtreeItems = new WeakMap<TreeNode, readonly MarkedNodeItem[]>()
const forestItems = new WeakMap<readonly TreeNode[], readonly MarkedNodeItem[]>()

function itemsOfForest(nodes: readonly TreeNode[]): readonly MarkedNodeItem[] {
  const cached = forestItems.get(nodes)
  if (cached !== undefined) return cached
  const parts = nodes.map(itemsOfSubtree).filter((part) => part.length > 0)
  // A single non-empty subtree keeps its array, so unchanged lists keep their identity up the tree.
  const items = parts.length === 0 ? NONE : parts.length === 1 ? parts[0]! : parts.flat()
  forestItems.set(nodes, items)
  return items
}

function itemsOfSubtree(node: TreeNode): readonly MarkedNodeItem[] {
  const cached = subtreeItems.get(node)
  if (cached !== undefined) return cached
  const children = itemsOfForest(node.children)
  const items = node.marked === true ? [markedNodeItem(node), ...children] : children
  subtreeItems.set(node, items)
  return items
}

function markedNodeItem(node: TreeNode): MarkedNodeItem {
  const title = node.text.trim()
  return { id: node.id, title: title === '' ? 'Untitled' : title, struck: node.struckThrough === true }
}

/**
 * The marked live nodes in document order (`docs/PRODUCT.md` §27.4). Deleted branches in Archive are not listed.
 * The same document always yields the same array, so a view can compare results by identity.
 */
export function markedNodeItems(document: Document): readonly MarkedNodeItem[] {
  return itemsOfForest(document.roots)
}

/**
 * Whether two results list the same nodes with the same titles and strike state. An edit below a marked node rebuilds
 * that node's item without changing it, so typing anywhere but in a marked node's own text yields an equal list that
 * a view need not draw again.
 */
export function sameMarkedNodeItems(a: readonly MarkedNodeItem[], b: readonly MarkedNodeItem[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  return a.every((item, index) => {
    const other = b[index]!
    return item === other || (item.id === other.id && item.title === other.title && item.struck === other.struck)
  })
}

/** The user's sidebar choices (`docs/PRODUCT.md` §27.4). */
export interface SidebarView {
  /** The saved choice to hide the sidebar. */
  readonly hidden: boolean
  /** The session's choice to show the sidebar while nothing is marked. */
  readonly showsEmpty: boolean
}

/** Whether the sidebar shows the marks pane (`docs/PRODUCT.md` §27.4). */
export function marksPaneShown(view: SidebarView & { readonly markedCount: number }): boolean {
  return !view.hidden && (view.markedCount > 0 || view.showsEmpty)
}
