import { isValidLocation, locateNode, type Document, type Location } from '../domain/document'
import type { KeywordViewState } from './keyword-view'

/**
 * The displayed place (`docs/ARCHITECTURE.md` §7.9): Tree or a keyword view. A keyword view remembers the
 * Tree place it was opened from. A save and a workspace tab record a Tree place (`docs/PRODUCT.md` §16.1,
 * §20.16.4, §27.1); these rules decide which one, and so which actions change what a save records.
 */
export interface DisplayedPlace {
  readonly document: Document
  readonly location: Location
  readonly keywordView?: KeywordViewState
}

/** The Tree place a presentation was opened from, with the caret it had there. */
export type TreeOrigin = KeywordViewState['origin']

/** Whether Tree rows are displayed: no keyword view covers them. */
export function showsTreeRows(place: Pick<DisplayedPlace, 'keywordView'>): boolean {
  return place.keywordView === undefined
}

/**
 * Whether `location` shows the Tree root list. A current parent that no longer exists counts as the root,
 * because the location then settles at the root level.
 */
export function isRootLocation(document: Document, location: Location): boolean {
  return location.currentParentId === null || locateNode(document, location.currentParentId) === undefined
}

/** Whether the Tree root list is displayed. */
export function showsTreeRoot(place: DisplayedPlace): boolean {
  return showsTreeRows(place) && isRootLocation(place.document, place.location)
}

/**
 * Whether selecting another row changes the location a save records (`docs/PRODUCT.md` §16.1, §20.16.4): in
 * Tree, and in a keyword view whose origin no longer exists, where a save records the view's own location.
 * A keyword view with a valid origin saves that origin, which its selection leaves unchanged. Scrolling and
 * folds change only the measured row position, which a save records only while Tree rows are displayed
 * (`showsTreeRows`).
 */
export function selectionChangesSave(place: DisplayedPlace): boolean {
  return place.keywordView === undefined || validKeywordOrigin(place) === undefined
}

/**
 * The Tree place behind the displayed place as it was recorded, before any validity check: a keyword
 * view's origin, or the displayed location with `cursor`.
 */
export function recordedTreeOrigin(place: DisplayedPlace, cursor: number): TreeOrigin {
  return place.keywordView?.origin ?? { location: place.location, cursor }
}

/** The keyword view's origin while its location is still valid in the document. */
export function validKeywordOrigin(place: DisplayedPlace): TreeOrigin | undefined {
  const origin = place.keywordView?.origin
  return origin !== undefined && isValidLocation(place.document, origin.location) ? origin : undefined
}

/**
 * The Tree location a save records (`docs/PRODUCT.md` §16.1): a keyword view's valid origin, or the
 * displayed location. A keyword view whose origin is gone records its own location.
 */
export function savedTreeLocation(place: DisplayedPlace): Location {
  return validKeywordOrigin(place)?.location ?? place.location
}

/**
 * What the active tab shows beyond the saved location: a keyword view that Search opened and that therefore
 * stays in its tab (`docs/PRODUCT.md` §27.1). A view opened in place closes with its tab and is not kept.
 */
export function savedActiveView(place: Pick<DisplayedPlace, 'keywordView'>): { readonly keyword?: string } {
  return place.keywordView?.keepInWorkspaceTab === true ? { keyword: place.keywordView.label } : {}
}
