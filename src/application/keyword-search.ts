import { foldKeywordText, keywordKey, sortedKeywords } from '../domain/keywords'
import type { NodeResult } from './node-result'

export interface SearchResult extends NodeResult {
  readonly keyword?: true
}

const keywordResults = new WeakMap<readonly string[], readonly SearchResult[]>()

export function allKeywordResults(keywords: readonly string[] | undefined): readonly SearchResult[] {
  if (keywords === undefined) return []
  const cached = keywordResults.get(keywords)
  if (cached !== undefined) return cached
  const results = sortedKeywords(keywords).map((text) => ({
    id: keywordKey(text),
    text,
    path: null,
    keyword: true as const,
  }))
  keywordResults.set(keywords, results)
  return results
}

/** Keyword rows use the same case folding as completion and recognition, not node smart case. */
export function* searchKeywords(
  keywords: readonly string[] | undefined,
  query: string,
): Generator<undefined, readonly SearchResult[]> {
  const terms = [...new Set(foldKeywordText(query).match(/\S+/gu))]
  if (terms.length === 0) return []
  const matches: SearchResult[] = []
  for (const row of allKeywordResults(keywords)) {
    yield undefined
    if (terms.every((term) => row.id.includes(term))) matches.push(row)
  }
  return matches
}

/** Insert keywords between flagged and ordinary nodes without changing either group's order. */
export function withKeywordResults(
  nodes: readonly NodeResult[],
  keywords: readonly SearchResult[],
): readonly SearchResult[] {
  if (keywords.length === 0) return nodes
  if (nodes.length === 0) return keywords
  const firstOrdinary = nodes.findIndex((node) => !node.marked && !node.starred)
  if (firstOrdinary < 0) return nodes.concat(keywords)
  return nodes.slice(0, firstOrdinary).concat(keywords, nodes.slice(firstOrdinary))
}
