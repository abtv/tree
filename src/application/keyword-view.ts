import {
  buildNodeIndex,
  locateNode,
  type Document,
  type Location,
  type NodeId,
  type TreeNode,
} from '../domain/document'
import { nodesWithKeyword } from '../domain/keywords'
import { COLLAPSED_EXPANSION_STATE, isNodeExpanded, type ExpansionState } from './expansion-state'
import { pathText } from './node-result'
import type { VisibleRow } from './visible-rows'

/**
 * A keyword opened as the current parent (`docs/PRODUCT.md` §20.16.4). Runtime state: only the keyword of a view
 * kept in its workspace tab is saved, with that tab (§27.1).
 */
export interface KeywordViewState {
  readonly key: string
  readonly label: string
  readonly keepInWorkspaceTab?: true
  readonly origin: { readonly location: Location; readonly cursor: number }
  /** Nodes listed since opening stay listed, so an edit never removes a row under the caret. */
  readonly members: ReadonlySet<NodeId>
  /** The view's own folds; they never change or save Tree's expansion. */
  readonly expansion: ExpansionState
  /** The read-only keyword heading holds the selection instead of a row. */
  readonly headingSelected: boolean
}

export function openKeywordView(
  document: Document,
  key: string,
  keywordLabel: string,
  origin: KeywordViewState['origin'],
  members: readonly TreeNode[],
  keepInWorkspaceTab = false,
): KeywordViewState {
  const view: KeywordViewState = {
    key,
    label: keywordLabel,
    ...(keepInWorkspaceTab ? { keepInWorkspaceTab: true } : {}),
    origin,
    members: new Set(members.map((node) => node.id)),
    expansion: COLLAPSED_EXPANSION_STATE,
    headingSelected: members.length === 0,
  }
  // The opening traversal already found every match in document order.
  listedNodes.set(view, { document, nodes: members })
  return view
}

// The listed nodes of the last document each view was derived for. Keeping the rows of a document change
// listed asks again for the nodes the rows were built from, so a keystroke walks the document once.
const listedNodes = new WeakMap<KeywordViewState, { document: Document; nodes: readonly TreeNode[] }>()

/** Listed nodes in document order: every current occurrence and every node listed before. */
export function keywordViewNodes(document: Document, view: KeywordViewState): readonly TreeNode[] {
  const cached = listedNodes.get(view)
  if (cached?.document === document) return cached.nodes
  const nodes = nodesWithKeyword(document, view.key, view.members)
  listedNodes.set(view, { document, nodes })
  return nodes
}

/**
 * Flat rows of the listed nodes; an expanded row shows its children, and no node appears twice. A
 * listed row whose real parent differs from the previous listed row's carries that parent's path,
 * which the list draws as a passive heading above it, as Agenda groups its matches.
 */
export function keywordViewRows(document: Document, view: KeywordViewState): readonly VisibleRow[] {
  const nodes = keywordViewNodes(document, view)
  const rows: VisibleRow[] = []
  const emitted = new Set<NodeId>()
  let previousParent: NodeId | null | undefined
  const visit = (node: TreeNode, depth: number, parentId: NodeId | null, index: number, count: number): void => {
    if (emitted.has(node.id)) return
    emitted.add(node.id)
    rows.push({ node, depth, parentId, siblingIndex: index, siblingCount: count })
    if (node.children.length === 0 || !isNodeExpanded(view.expansion, node.id)) return
    node.children.forEach((child, childIndex) => visit(child, depth + 1, node.id, childIndex, node.children.length))
  }
  nodes.forEach((node, index) => {
    if (emitted.has(node.id)) return
    const ancestors = locateNode(document, node.id)?.ancestors ?? []
    const realParent = ancestors.at(-1)?.id ?? null
    const start = rows.length
    visit(node, 0, null, index, nodes.length)
    if (realParent !== null && realParent !== previousParent)
      rows[start] = { ...rows[start]!, pathLabel: pathText(ancestors) }
    previousParent = realParent
  })
  return rows
}

/**
 * Nodes a command created: in `next` but not in `previous`, and not inside another created node, such as
 * the lines of a multi-line paste or the roots of a put forest.
 */
export function createdRoots(previous: Document, next: Document): readonly NodeId[] {
  // Membership needs no path: the index answers it without rebuilding each node's ancestors.
  const existing = buildNodeIndex(previous)
  const created: NodeId[] = []
  const stack = [...next.roots]
  while (stack.length > 0) {
    const node = stack.pop()!
    if (!existing.has(node.id)) created.push(node.id)
    else stack.push(...node.children)
  }
  return created
}

const NO_NODES: readonly NodeId[] = []

/**
 * The listed nodes of `view` that `recorded` contains and `replacement` lacks. `EditorHistory` records them
 * with the snapshot they leave, so the view can drop them once no undo or redo state can restore them
 * (`releaseKeywordMembers`). Documents that share one node index hold the same nodes, so a text edit looks
 * up nothing.
 */
export function departedKeywordMembers(
  view: KeywordViewState,
  recorded: Document,
  replacement: Document,
): readonly NodeId[] {
  const after = buildNodeIndex(replacement)
  if (buildNodeIndex(recorded) === after) return NO_NODES
  const departed = keywordViewNodes(recorded, view)
    .filter(({ id }) => !after.has(id))
    .map(({ id }) => id)
  return departed.length === 0 ? NO_NODES : departed
}

/**
 * Drops the members that `released` names and `document` lacks: no history state can restore them any
 * longer, so they could never show as rows again (`docs/PRODUCT.md` §22.1). Returns `view` itself when it
 * drops nothing.
 */
export function releaseKeywordMembers(
  view: KeywordViewState,
  document: Document,
  released: readonly NodeId[],
): KeywordViewState {
  if (released.length === 0) return view
  const index = buildNodeIndex(document)
  const dropped = released.filter((id) => view.members.has(id) && !index.has(id))
  if (dropped.length === 0) return view
  const members = new Set(view.members)
  for (const id of dropped) members.delete(id)
  return { ...view, members }
}

/** The nodes that show as rows of the view, rather than only existing in the document. */
export function keywordRowIds(rows: readonly VisibleRow[]): ReadonlySet<NodeId> {
  return new Set(rows.map((row) => row.node.id))
}
