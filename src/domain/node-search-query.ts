import { prepareSearch, searchText, type SearchPattern, type TextMatch } from './text-search'

export interface NodeSearchTerm {
  readonly pattern: SearchPattern
}

/** Prepare each term independently so an uppercase term does not change its neighbours. */
export function* prepareNodeSearch(query: string): Generator<undefined, readonly NodeSearchTerm[]> {
  const terms: NodeSearchTerm[] = []
  const seen = new Set<string>()
  let token = ''
  function* append(): Generator<undefined> {
    if (!token || seen.has(token)) return
    seen.add(token)
    const pattern = yield* prepareSearch(token, { nativeShortText: true })
    terms.push({ pattern })
  }

  for (const character of query) {
    if (/\s/u.test(character)) {
      yield* append()
      token = ''
    } else token += character
    yield undefined
  }
  yield* append()
  return terms
}

/** Merge sorted highlight ranges without duplicating text or blocking cancellation. */
export function* mergeSearchMatches(
  left: readonly TextMatch[],
  right: readonly TextMatch[],
): Generator<undefined, TextMatch[]> {
  const merged: TextMatch[] = []
  let a = 0
  let b = 0
  while (a < left.length || b < right.length) {
    const match = b >= right.length || (a < left.length && left[a]!.start <= right[b]!.start) ? left[a++]! : right[b++]!
    const previous = merged.at(-1)
    if (previous !== undefined && match.start < previous.end) {
      merged[merged.length - 1] = { start: previous.start, end: Math.max(previous.end, match.end) }
    } else merged.push(match)
    yield undefined
  }
  return merged
}

/** Each query term highlights its own matches in the displayed text. */
export function* nodeSearchHighlights(text: string, query: string): Generator<undefined, readonly TextMatch[]> {
  const terms = yield* prepareNodeSearch(query)
  let ranges: readonly TextMatch[] = []
  for (const term of terms) {
    const matches: TextMatch[] = []
    for (const match of searchText(text, term.pattern)) {
      if (match !== undefined) matches.push(match)
      yield undefined
    }
    ranges = yield* mergeSearchMatches(ranges, matches)
  }
  return ranges
}
