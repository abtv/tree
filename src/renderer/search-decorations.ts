import { prepareSearch, searchText } from '../domain/text-search'
import { nodeSearchHighlights } from '../domain/node-search-query'
import type { TextDecoration } from './editor-dom'
import { useEffect, useMemo, useState } from 'react'

function* localRanges(text: string, query: string): Generator<undefined, TextDecoration[]> {
  const pattern = yield* prepareSearch(query)
  const ranges: TextDecoration[] = []
  for (const match of searchText(text, pattern)) {
    if (match !== undefined) ranges.push({ ...match, className: 'search-match' })
    yield undefined
  }
  return ranges
}

/**
 * Only mounted text is scanned. Oversized rows and pasted queries yield too. `perTerm` highlights each
 * whitespace-separated term of a global Search query; otherwise the whole query is one literal.
 */
export function useSearchDecorations(text: string, query: string, perTerm = false): readonly TextDecoration[] {
  // Bound the synchronous pass across mounted rows. Long text, pasted queries and
  // global multi-term results keep their incremental path.
  const immediate = useMemo(() => {
    if (!query) return []
    if (perTerm || text.length + query.length > 1024) return undefined
    const scan = localRanges(text, query)
    let step = scan.next()
    while (!step.done) step = scan.next()
    return step.value
  }, [text, query, perTerm])
  const [result, setResult] = useState<{
    text: string
    query: string
    perTerm: boolean
    ranges: TextDecoration[]
  }>()
  useEffect(() => {
    if (immediate !== undefined) return
    function* scan(): Generator<undefined, TextDecoration[]> {
      if (perTerm) {
        const matches = yield* nodeSearchHighlights(text, query)
        const ranges: TextDecoration[] = []
        for (const match of matches) {
          ranges.push({ ...match, className: 'search-match' })
          yield undefined
        }
        return ranges
      }
      return yield* localRanges(text, query)
    }
    const work = scan()
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = (): void => {
      for (let step = 0; step < 2048; step++) {
        const next = work.next()
        if (next.done) {
          setResult({ text, query, perTerm, ranges: next.value })
          return
        }
      }
      timer = setTimeout(run, 0)
    }
    run()
    return () => {
      clearTimeout(timer)
      work.return([])
    }
  }, [text, query, perTerm, immediate])
  if (immediate !== undefined) {
    // Release the previous oversized row and its ranges when the fast path takes over.
    if (result !== undefined) setResult(undefined)
    return immediate
  }
  return result?.text === text && result.query === query && result.perTerm === perTerm ? result.ranges : []
}
