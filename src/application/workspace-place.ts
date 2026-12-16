import type { LocatedNode, Location } from '../domain/document'
import type { ReturnPositions } from './return-positions'

/** The notes place kept while Archive is shown (`docs/PRODUCT.md` §27.6). */
export interface WorkspacePlace {
  readonly location: Location
  readonly cursor: number
  /** The selected row's distance from the top of the window when the place was left. */
  readonly rowTop?: number
  readonly returnPositions: ReturnPositions
}

/**
 * Where a Search result opens (`docs/PRODUCT.md` §20.14.7): a node with children, or the node the main
 * view already shows as its current parent, opens as the current parent; a leaf is selected in its parent.
 */
export function searchResultLocation({ node, parent }: LocatedNode, current: Location): Location {
  if (node.children.length > 0 || current.currentParentId === node.id)
    return { currentParentId: node.id, selectedNodeId: node.id }
  return { currentParentId: parent?.id ?? null, selectedNodeId: node.id }
}
