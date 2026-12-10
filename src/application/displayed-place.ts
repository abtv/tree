import { locateNode, type Document, type Location } from '../domain/document'

/**
 * Whether the Tree root list is displayed. A current parent that no longer exists counts as the root,
 * because the location then settles at the root level.
 */
export function showsTreeRoot(place: { readonly document: Document; readonly location: Location }): boolean {
  const { currentParentId } = place.location
  return currentParentId === null || locateNode(place.document, currentParentId) === undefined
}
