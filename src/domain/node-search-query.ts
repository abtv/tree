import { prepareSearch, searchText, type SearchPattern, type TextMatch } from './text-search'

/** Prepare each term independently so an uppercase term does not change its neighbours. */
export function* prepareNodeSearch(query: string): Generator<undefined, readonly SearchPattern[]> {
  const terms: SearchPattern[] = []
  const seen = new Set<string>()
  let token = ''
  function* append(): Generator<undefined> {
    if (!token || seen.has(token)) return
    seen.add(token)
    terms.push(yield* prepareSearch(token, { nativeShortText: true }))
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

/** Whether every whitespace-separated query term matches the text literally, with per-term smart case. */
export function* matchesEverySearchTerm(text: string, query: string): Generator<undefined, boolean> {
  const terms = yield* prepareNodeSearch(query)
  if (terms.length === 0) return false
  for (const term of terms) {
    let found = false
    for (const match of searchText(text, term)) {
      if (match !== undefined) {
        found = true
        break
      }
      yield undefined
    }
    if (!found) return false
  }
  return true
}

/** Each query term highlights its own matches in the displayed text. */
export function* nodeSearchHighlights(text: string, query: string): Generator<undefined, readonly TextMatch[]> {
  const terms = yield* prepareNodeSearch(query)
  let ranges: readonly TextMatch[] = []
  for (const term of terms) {
    const matches: TextMatch[] = []
    for (const match of searchText(text, term)) {
      if (match !== undefined) matches.push(match)
      yield undefined
    }
    ranges = yield* mergeSearchMatches(ranges, matches)
  }
  return ranges
}
