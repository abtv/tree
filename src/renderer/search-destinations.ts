import { matchesEverySearchTerm } from '../domain/node-search-query'
import type { GlobalSearchItem } from './global-search-session'

export const SEARCH_DESTINATIONS: readonly GlobalSearchItem[] = [
  { id: 'root', destination: 'root', text: 'Top level', path: null },
  { id: 'agenda', destination: 'agenda', text: 'Agenda', path: null },
]

function matches(text: string, query: string): boolean {
  const work = matchesEverySearchTerm(text, query)
  let step = work.next()
  while (!step.done) step = work.next()
  return step.value
}

/** Destinations whose names match every query term, in their fixed order (`docs/PRODUCT.md` §20.14.3). */
export function matchingSearchDestinations(query: string): readonly GlobalSearchItem[] {
  return SEARCH_DESTINATIONS.filter(({ text }) => matches(text, query)).map((item) => ({ ...item, matched: true }))
}
