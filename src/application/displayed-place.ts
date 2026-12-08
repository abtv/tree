import { isValidLocation, locateNode, type Document, type Location, type NodeId } from '../domain/document'
import { agendaDayOfNode } from '../domain/document-agenda'
import type { AgendaNotebook } from './agenda-notebook'
import type { KeywordViewState } from './keyword-view'

/**
 * The displayed place (`docs/ARCHITECTURE.md` §7.9): Tree, Agenda, or a keyword view. Agenda and a keyword
 * view each remember the Tree place they were opened from. A save and a workspace tab record a Tree place
 * (`docs/PRODUCT.md` §16.1, §20.16.4, §27.1); these rules decide which one, and so which actions change
 * what a save records.
 */
export interface DisplayedPlace {
  readonly document: Document
  readonly location: Location
  readonly agendaNotebook?: AgendaNotebook
  readonly keywordView?: KeywordViewState
}

/** The Tree place a presentation was opened from, with the caret it had there. */
export type TreeOrigin = KeywordViewState['origin']

/** Whether Tree rows are displayed: neither Agenda nor a keyword view covers them. */
export function showsTreeRows(place: Pick<DisplayedPlace, 'agendaNotebook' | 'keywordView'>): boolean {
  return place.agendaNotebook === undefined && place.keywordView === undefined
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
 * Agenda and a keyword view with a valid origin save that origin, which their selection leaves unchanged.
 * Scrolling and folds change only the measured row position, which a save records only while Tree rows are
 * displayed (`showsTreeRows`).
 */
export function selectionChangesSave(place: DisplayedPlace): boolean {
  if (place.agendaNotebook !== undefined) return false
  return place.keywordView === undefined || validKeywordOrigin(place) === undefined
}

/**
 * The Tree place behind the displayed place as it was recorded, before any validity check: Agenda's
 * origin, a keyword view's origin, or the displayed location with `cursor`. A new Agenda opened from this
 * place takes it as its origin; `agendaReturnLocation` checks it when Agenda closes.
 */
export function recordedTreeOrigin(place: DisplayedPlace, cursor: number): TreeOrigin {
  return place.agendaNotebook?.origin ?? place.keywordView?.origin ?? { location: place.location, cursor }
}

/** The keyword view's origin while its location is still valid in the document. */
export function validKeywordOrigin(place: DisplayedPlace): TreeOrigin | undefined {
  const origin = place.keywordView?.origin
  return origin !== undefined && isValidLocation(place.document, origin.location) ? origin : undefined
}

/**
 * The Tree location that Agenda returns to (`docs/PRODUCT.md` §23.1): its origin, or the first root once the
 * origin is gone or lies inside Agenda.
 */
export function agendaReturnLocation(document: Document, notebook: AgendaNotebook): Location {
  const origin = notebook.origin.location
  return isValidLocation(document, origin) && agendaDayOfNode(document, origin.selectedNodeId) === undefined
    ? origin
    : { currentParentId: null, selectedNodeId: document.roots[0]!.id }
}

/**
 * The Tree location a save records (`docs/PRODUCT.md` §16.1): a keyword view's valid origin, the location
 * Agenda returns to, or the displayed location. A keyword view whose origin is gone records its own location.
 */
export function savedTreeLocation(place: DisplayedPlace): Location {
  const keywordOrigin = validKeywordOrigin(place)
  if (keywordOrigin !== undefined) return keywordOrigin.location
  if (place.agendaNotebook !== undefined) return agendaReturnLocation(place.document, place.agendaNotebook)
  return place.location
}

/**
 * What the active tab shows beyond the saved location: Agenda, or a keyword view that Search opened and that
 * therefore stays in its tab (`docs/PRODUCT.md` §27.1). A view opened in place closes with its tab and is not kept.
 */
export function savedActiveView(place: Pick<DisplayedPlace, 'agendaNotebook' | 'keywordView'>): {
  readonly agenda?: true
  readonly keyword?: string
} {
  if (place.agendaNotebook !== undefined) return { agenda: true }
  return place.keywordView?.keepInWorkspaceTab === true ? { keyword: place.keywordView.label } : {}
}

/**
 * The current parent whose path keeps Back positions (`docs/PRODUCT.md` §7.1): Agenda's origin as recorded,
 * or the displayed one. `ReturnPositions.retainPath` receives a keyword view's origin separately and checks
 * it there.
 */
export function backPathParentId(place: Pick<DisplayedPlace, 'location' | 'agendaNotebook'>): NodeId | null {
  return (place.agendaNotebook?.origin.location ?? place.location).currentParentId
}
