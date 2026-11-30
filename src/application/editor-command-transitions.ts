import {
  createFirstChild,
  deleteNode,
  ensureRoot,
  insertSiblingAfter,
  insertSiblingBefore,
  insertSubtreeSibling,
  joinSiblingRange,
  locateNode,
  moveSubtree,
  nodePath,
  replaceSiblingRange,
  requireNode,
  splitNode,
  wouldExceedMaximumDepth,
  type Document,
  type Location,
  type NodeId,
  type TreeNode,
} from '../domain/document'
import { MAX_DOCUMENT_DEPTH, MAX_DOCUMENT_DEPTH_ERROR } from '../domain/document'
import { currentParentAfterMove } from './editor-node-visual-transitions'
import { findVisibleRowIndex, type VisibleRow } from './visible-rows'

export interface FocusTarget {
  nodeId: NodeId
  cursor: number
}

export interface LocationTransition {
  location: Location
  focus: FocusTarget
}

export interface StructuralTransition extends LocationTransition {
  document: Document
  kind?: never
}

export interface RejectedTransition {
  kind: 'rejected'
  message: string
}

export type SiblingInsertionPosition = 'before' | 'after'

export function pasteSubtreeTransition(
  document: Document,
  location: Location,
  position: SiblingInsertionPosition,
  source: TreeNode,
  createId: () => NodeId,
): StructuralTransition | RejectedTransition {
  if (wouldExceedMaximumDepth(document, location.selectedNodeId, [source])) {
    return { kind: 'rejected', message: MAX_DOCUMENT_DEPTH_ERROR }
  }
  let insertedId: NodeId | undefined
  const nextDocument = insertSubtreeSibling(document, location.selectedNodeId, position, source, () => {
    const id = createId()
    if (insertedId === undefined) insertedId = id
    return id
  })
  // insertSubtreeSibling clones a nonempty subtree and calls createId for its root.
  // This guard is defensive against a broken collaborator, not a reachable paste outcome.
  if (insertedId === undefined) throw new Error('Subtree paste did not create a sibling.')
  return {
    document: nextDocument,
    location: { ...location, selectedNodeId: insertedId },
    focus: { nodeId: insertedId, cursor: 0 },
  }
}

export function createSiblingTransition(
  document: Document,
  location: Location,
  position: SiblingInsertionPosition,
  createId: () => NodeId,
): StructuralTransition {
  const id = createId()
  const nextDocument =
    position === 'before'
      ? insertSiblingBefore(document, location.selectedNodeId, id)
      : insertSiblingAfter(document, location.selectedNodeId, id)
  return {
    document: nextDocument,
    location: { ...location, selectedNodeId: id },
    focus: { nodeId: id, cursor: 0 },
  }
}

export function createFirstChildTransition(
  document: Document,
  location: Location,
  createId: () => NodeId,
): StructuralTransition | RejectedTransition {
  const parent = requireNode(document, location.selectedNodeId)
  if (parent.ancestors.length + 1 >= MAX_DOCUMENT_DEPTH) return { kind: 'rejected', message: MAX_DOCUMENT_DEPTH_ERROR }
  const id = createId()
  return {
    document: createFirstChild(document, location.selectedNodeId, id),
    location: { currentParentId: location.selectedNodeId, selectedNodeId: id },
    focus: { nodeId: id, cursor: 0 },
  }
}

/**
 * Vim `o` on a selected node (`docs/PRODUCT.md` §20.2.10): an expanded node with children gets an empty first child
 * in place, without changing the displayed location; a collapsed node, leaf, or current-parent heading keeps the
 * plain sibling-below creation. `expandId` names the node whose fold must open to show the new child.
 * `outdentEmptyLeaf` is false where the real parent above is not displayed, such as a keyword view.
 */
export function openBelowTransition(
  document: Document,
  location: Location,
  createId: () => NodeId,
  expanded = false,
  outdentEmptyLeaf = true,
): StructuralTransition & { expandId?: NodeId } {
  const selected = requireNode(document, location.selectedNodeId)
  const outdented = outdentEmptyLeaf ? outdentEmptyLeafTransition(document, location, selected) : undefined
  if (outdented !== undefined) return outdented
  if (!expanded || selected.node.children.length === 0 || location.currentParentId === location.selectedNodeId) {
    return createSiblingTransition(document, location, 'after', createId)
  }
  // A node with children is above the depth limit, so a new child beside them always fits.
  const id = createId()
  return {
    document: createFirstChild(document, location.selectedNodeId, id),
    location: { ...location, selectedNodeId: id },
    focus: { nodeId: id, cursor: 0 },
    expandId: location.selectedNodeId,
  }
}

/** A last empty inline leaf whose parent is a displayed row inside the current location. */
function isLastEmptyInlineLeaf(location: Location, selected: ReturnType<typeof requireNode>): boolean {
  return (
    selected.node.text === '' &&
    selected.node.attachment === undefined &&
    selected.node.children.length === 0 &&
    selected.index === selected.siblings.length - 1 &&
    selected.parent !== null &&
    selected.parent.id !== location.currentParentId &&
    selected.node.id !== location.currentParentId
  )
}

/** Enter and Vim `o` on a last empty inline leaf move that leaf one level left, directly after its parent. */
function outdentEmptyLeafTransition(
  document: Document,
  location: Location,
  selected: ReturnType<typeof requireNode>,
): StructuralTransition | undefined {
  if (!isLastEmptyInlineLeaf(location, selected)) return undefined
  const parent = requireNode(document, selected.parent!.id)
  const moved = moveNodeToParentTransition(
    document,
    location,
    selected.node.id,
    parent.parent?.id ?? null,
    parent.index + 1,
  )
  return moved.kind === 'moved' ? moved.transition : undefined
}

export function createSiblingOrFirstChildTransition(
  document: Document,
  location: Location,
  cursor: number,
  createId: () => NodeId,
  expanded = false,
  outdentEmptyLeaf = true,
): StructuralTransition | RejectedTransition {
  const current = requireNode(document, location.selectedNodeId)
  if (location.currentParentId === location.selectedNodeId) {
    const parent = current
    if (parent.ancestors.length + 1 >= MAX_DOCUMENT_DEPTH) {
      return { kind: 'rejected', message: MAX_DOCUMENT_DEPTH_ERROR }
    }
    const id = createId()
    return {
      document: createFirstChild(document, location.selectedNodeId, id),
      location: { ...location, selectedNodeId: id },
      focus: { nodeId: id, cursor: 0 },
    }
  }

  if (cursor === current.node.text.length)
    return openBelowTransition(document, location, createId, expanded, outdentEmptyLeaf)

  const id = createId()
  if (cursor === 0) {
    return {
      document: insertSiblingBefore(document, location.selectedNodeId, id),
      location,
      focus: { nodeId: location.selectedNodeId, cursor: 0 },
    }
  }

  return {
    document: splitNode(document, location.selectedNodeId, cursor, id),
    location: { ...location, selectedNodeId: id },
    focus: { nodeId: id, cursor: 0 },
  }
}

export type NodeMoveTransition =
  | { kind: 'none' }
  | RejectedTransition
  | { kind: 'moved'; transition: StructuralTransition; expandIds: readonly NodeId[] }

/**
 * Moves `nodeId` with its subtree under `parentId` (`null` for the document root) at `index`, counted
 * among the new parent's children after the node is removed from its old place, so the same parent
 * and the same position is a no-op. The node ends up selected with the caret at `cursor`. The
 * displayed location follows only when the node leaves it (`currentParentAfterMove`). `expandIds` are
 * the folds the node's new ancestors need to be open below the location, which includes the receiving
 * parent. A destination inside the moved subtree changes nothing; a subtree that would pass the
 * maximum depth is rejected with the product's operation error.
 */
export function moveNodeToParentTransition(
  document: Document,
  location: Location,
  nodeId: NodeId,
  parentId: NodeId | null,
  index: number,
  cursor = 0,
): NodeMoveTransition {
  const located = locateNode(document, nodeId)
  // The current-parent heading is not a row and never moves.
  if (located === undefined || nodeId === location.currentParentId) return { kind: 'none' }
  const sameParent = (located.parent?.id ?? null) === parentId
  // Clamped like `moveSibling`, so an index past either end is only a real move when it lands somewhere new.
  if (sameParent && Math.max(0, Math.min(index, located.siblings.length - 1)) === located.index) {
    return { kind: 'none' }
  }
  const result = moveSubtree(document, nodeId, parentId, index)
  if (result.kind === 'impossible') return { kind: 'none' }
  if (result.kind === 'too-deep') return { kind: 'rejected', message: MAX_DOCUMENT_DEPTH_ERROR }
  const moved = requireNode(result.document, nodeId)
  const currentParentId = currentParentAfterMove(result.document, location, nodeId, nodeId)
  // The ancestors strictly below the displayed parent, the receiving parent last, have to be open.
  // At the document root no ancestor matches, which gives the index of the first one.
  const firstBelow = moved.ancestors.findIndex((node) => node.id === currentParentId) + 1
  return {
    kind: 'moved',
    transition: {
      document: result.document,
      location: { currentParentId, selectedNodeId: nodeId },
      focus: { nodeId, cursor },
    },
    expandIds: moved.ancestors.slice(firstBelow).map((node) => node.id),
  }
}

export function moveNodeTransition(
  document: Document,
  location: Location,
  nodeId: NodeId,
  insertionIndex: number,
  cursor = 0,
): StructuralTransition | undefined {
  // Drag reordering is scoped to the dragged node's own actual siblings, whatever depth it is
  // displayed at through inline expansion, so `insertionIndex` is always resolved against them.
  const located = locateNode(document, nodeId)
  if (located === undefined) return undefined
  const sourceIndex = located.index
  const rawDestination = insertionIndex > sourceIndex ? insertionIndex - 1 : insertionIndex
  const result = moveNodeToParentTransition(
    document,
    location,
    nodeId,
    located.parent?.id ?? null,
    rawDestination,
    cursor,
  )
  return result.kind === 'moved' ? result.transition : undefined
}

export function moveSelectionTransition(
  document: Document,
  location: Location,
  visibleRows: readonly VisibleRow[],
  direction: 'up' | 'down',
  cursor: number,
  rowIndex?: number,
): FocusTarget | undefined {
  if (location.currentParentId === location.selectedNodeId) {
    const parent = requireNode(document, location.currentParentId).node
    if (direction === 'up') return cursor === 0 ? undefined : { nodeId: parent.id, cursor: 0 }
    const child = visibleRows[0]?.node
    return child === undefined
      ? cursor === parent.text.length
        ? undefined
        : { nodeId: parent.id, cursor: parent.text.length }
      : { nodeId: child.id, cursor: Math.min(cursor, child.text.length) }
  }

  const index = findVisibleRowIndex(visibleRows, location.selectedNodeId, rowIndex)
  if (index < 0) return undefined
  if (direction === 'up' && index === 0) {
    if (location.currentParentId === null)
      return cursor === 0 ? undefined : { nodeId: visibleRows[0]!.node.id, cursor: 0 }
    const parent = requireNode(document, location.currentParentId).node
    return { nodeId: parent.id, cursor: Math.min(cursor, parent.text.length) }
  }
  if (direction === 'down' && index === visibleRows.length - 1) {
    const node = visibleRows[index]!.node
    return cursor === node.text.length ? undefined : { nodeId: node.id, cursor: node.text.length }
  }
  const target = visibleRows[index + (direction === 'up' ? -1 : 1)]?.node
  // Dense visible rows and the first/last-row branches above guarantee this slot exists.
  return target === undefined ? undefined : { nodeId: target.id, cursor: Math.min(cursor, target.text.length) }
}

export function moveSelectionBoundaryTransition(
  document: Document,
  location: Location,
  visibleRows: readonly VisibleRow[],
  boundary: 'first' | 'last' | 'parent',
  cursor: number,
  count?: number,
): FocusTarget | undefined {
  if (boundary === 'parent' && location.currentParentId !== null) {
    const parent = requireNode(document, location.currentParentId).node
    return { nodeId: parent.id, cursor: Math.min(cursor, parent.text.length) }
  }
  // `gg` always targets the current-parent heading (handled above) or the first top-level root
  // (below); it is intentionally not generalized to the focused node's own real parent.
  if (boundary === 'last') {
    if (visibleRows.length === 0) return undefined
    const target = visibleRows[Math.min(visibleRows.length - 1, Math.max(0, (count ?? visibleRows.length) - 1))]!.node
    const targetCursor = target.attachment !== undefined ? target.text.length : cursor
    return { nodeId: target.id, cursor: Math.min(targetCursor, target.text.length) }
  }
  const target = visibleRows[0]?.node
  if (target === undefined) return undefined
  return { nodeId: target.id, cursor: Math.min(cursor, target.text.length) }
}

export function moveHorizontalTransition(
  document: Document,
  location: Location,
  visibleRows: readonly VisibleRow[],
  direction: 'left' | 'right',
  cursor: number,
): FocusTarget | undefined {
  if (location.currentParentId === location.selectedNodeId) {
    const parent = requireNode(document, location.currentParentId).node
    const child = visibleRows[0]?.node
    return direction === 'right' && cursor === parent.text.length && child !== undefined
      ? { nodeId: child.id, cursor: 0 }
      : undefined
  }

  const selected = requireNode(document, location.selectedNodeId)
  const atBoundary = direction === 'left' ? cursor === 0 : cursor === selected.node.text.length
  if (!atBoundary) return undefined
  const index = visibleRows.findIndex((row) => row.node.id === location.selectedNodeId)
  if (index < 0) return undefined
  const target = visibleRows[index + (direction === 'left' ? -1 : 1)]?.node
  if (target !== undefined) return { nodeId: target.id, cursor: direction === 'left' ? target.text.length : 0 }
  // A heading is a boundary only when it is the location's visible, editable parent.
  if (direction === 'left' && selected.parent?.id === location.currentParentId) {
    return { nodeId: selected.parent.id, cursor: selected.parent.text.length }
  }
  return undefined
}

export function enteredNodeLocation(node: TreeNode): Location {
  return { currentParentId: node.id, selectedNodeId: node.children[0]?.id ?? node.id }
}

export function enterTransition(document: Document, location: Location): LocationTransition | undefined {
  if (location.currentParentId === location.selectedNodeId) return undefined
  const destination = enteredNodeLocation(requireNode(document, location.selectedNodeId).node)
  return {
    location: destination,
    focus: { nodeId: destination.selectedNodeId, cursor: 0 },
  }
}

export function leaveTransition(document: Document, location: Location): LocationTransition | undefined {
  if (location.currentParentId === null) return undefined
  const parent = requireNode(document, location.currentParentId)
  return {
    location: { currentParentId: parent.parent?.id ?? null, selectedNodeId: parent.node.id },
    focus: { nodeId: parent.node.id, cursor: 0 },
  }
}

export function ancestorNavigationTransition(
  document: Document,
  location: Location,
  parentId: NodeId | null,
): LocationTransition | undefined {
  if (parentId === location.currentParentId || location.currentParentId === null) return undefined
  const path = nodePath(document, location.currentParentId)
  // Searching for null gives the same -1 as the container fast path: node IDs are strings.
  const parentIndex = parentId === null ? -1 : path.findIndex((node) => node.id === parentId)
  const selected = path[parentIndex + 1]
  // A same-parent request resolves to the last path entry, so its successor is absent.
  // For a real ancestor or the container, the successor always exists in this dense path.
  if ((parentIndex === -1 && parentId !== null) || selected === undefined) return undefined
  return {
    location: { currentParentId: parentId, selectedNodeId: selected.id },
    focus: { nodeId: selected.id, cursor: 0 },
  }
}

export function deleteSelectedTransition(
  document: Document,
  location: Location,
  createId: () => string,
): StructuralTransition | undefined {
  const selected = requireNode(document, location.selectedNodeId)
  const parentIsSelected = location.currentParentId === selected.node.id
  if (parentIsSelected) return undefined
  const nextSibling = selected.siblings[selected.index + 1]
  const previousSibling = selected.siblings[selected.index - 1]
  let nextDocument = deleteNode(document, selected.node.id)
  let nextLocation: Location

  if (nextSibling !== undefined || previousSibling !== undefined) {
    const destination = nextSibling ?? previousSibling
    // The enclosing branch guarantees at least one sibling; ?? therefore finds a destination.
    if (destination === undefined) throw new Error('A sibling destination was not found.')
    nextLocation = { ...location, selectedNodeId: destination.id }
  } else if (selected.parent !== null) {
    // The real parent is the current parent or a visible ancestor shown by inline expansion (§2.4);
    // either way the location stays where it is.
    nextLocation = { ...location, selectedNodeId: selected.parent.id }
  } else {
    nextDocument = ensureRoot(nextDocument, createId())
    nextLocation = { currentParentId: null, selectedNodeId: nextDocument.roots[0]!.id }
  }

  return { document: nextDocument, location: nextLocation, focus: { nodeId: nextLocation.selectedNodeId, cursor: 0 } }
}

/**
 * Counted `dd` (`docs/PRODUCT.md` §20.2.16): deletes the selected node and the following real
 * siblings, up to `count` and clamped at the last one, as one document change. Returns the removed
 * subtrees so the caller can publish them to the register only after the change succeeded. The
 * selection moves to the sibling after the range, else the one before it, else the parent.
 */
export function deleteSiblingRangeTransition(
  document: Document,
  location: Location,
  count: number,
  createId: () => string,
): { transition: StructuralTransition; removed: readonly TreeNode[] } | undefined {
  const selected = requireNode(document, location.selectedNodeId)
  if (location.currentParentId === selected.node.id) return undefined
  const removed = selected.siblings.slice(selected.index, selected.index + Math.max(1, count))
  const following = selected.siblings[selected.index + removed.length]
  const preceding = selected.siblings[selected.index - 1]
  let nextDocument = replaceSiblingRange(document, selected.node.id, removed.length, [])
  let nextLocation: Location
  const destination = following ?? preceding
  if (destination !== undefined) nextLocation = { ...location, selectedNodeId: destination.id }
  else if (selected.parent !== null) nextLocation = { ...location, selectedNodeId: selected.parent.id }
  else {
    nextDocument = ensureRoot(nextDocument, createId())
    nextLocation = { currentParentId: null, selectedNodeId: nextDocument.roots[0]!.id }
  }
  return {
    transition: {
      document: nextDocument,
      location: nextLocation,
      focus: { nodeId: nextLocation.selectedNodeId, cursor: 0 },
    },
    removed,
  }
}

function lastVisibleDescendant(node: TreeNode, isExpanded: (id: NodeId) => boolean): TreeNode {
  while (isExpanded(node.id) && node.children.length > 0) node = node.children[node.children.length - 1]!
  return node
}

export function joinPreviousTextTransition(
  document: Document,
  location: Location,
  cursor: number,
): StructuralTransition | undefined {
  const selected = requireNode(document, location.selectedNodeId)
  if (cursor !== 0 || selected.node.text === '' || selected.node.id === location.currentParentId) return undefined
  const previous = selected.siblings[selected.index - 1]
  if (
    previous === undefined ||
    previous.text === '' ||
    previous.children.length > 0 ||
    selected.node.children.length > 0 ||
    previous.attachment !== undefined ||
    selected.node.attachment !== undefined
  )
    return undefined

  const result = joinSiblingRange(document, previous.id, 2, false)
  if (result.kind !== 'joined') return undefined
  return {
    document: result.document,
    location: { ...location, selectedNodeId: previous.id },
    focus: { nodeId: previous.id, cursor: result.cursor },
  }
}

export function deletePreviousEmptyTransition(
  document: Document,
  location: Location,
  cursor: number,
  isExpanded: (id: NodeId) => boolean = () => false,
): StructuralTransition | undefined {
  const selected = requireNode(document, location.selectedNodeId)
  if (cursor !== 0 || selected.node.text === '' || selected.node.id === location.currentParentId) return undefined
  const sibling = selected.siblings[selected.index - 1]
  if (sibling === undefined) return undefined
  const previous = lastVisibleDescendant(sibling, isExpanded)
  if (previous.text !== '' || previous.attachment !== undefined || previous.children.length > 0) return undefined
  return {
    document: deleteNode(document, previous.id),
    location,
    focus: { nodeId: selected.node.id, cursor: 0 },
  }
}

export function deleteEmptySelectedTransition(
  document: Document,
  location: Location,
  isExpanded: (id: NodeId) => boolean = () => false,
): StructuralTransition | undefined {
  const selected = requireNode(document, location.selectedNodeId)
  if (selected.node.id === location.currentParentId || selected.node.text !== '') return undefined
  const sibling = selected.siblings[selected.index - 1]
  const previous = sibling === undefined ? undefined : lastVisibleDescendant(sibling, isExpanded)
  const next = selected.siblings[selected.index + 1]
  const nextDocument = deleteNode(document, selected.node.id)
  if (previous !== undefined) {
    return {
      document: nextDocument,
      location: { ...location, selectedNodeId: previous.id },
      focus: { nodeId: previous.id, cursor: previous.text.length },
    }
  }
  if (selected.parent !== null) {
    // Only the current parent is entered as a location; a visible ancestor keeps the location unchanged.
    return {
      document: nextDocument,
      location: { ...location, selectedNodeId: selected.parent.id },
      focus: { nodeId: selected.parent.id, cursor: selected.parent.text.length },
    }
  }
  if (next !== undefined) {
    return {
      document: nextDocument,
      location: { ...location, selectedNodeId: next.id },
      focus: { nodeId: next.id, cursor: 0 },
    }
  }
  return undefined
}
