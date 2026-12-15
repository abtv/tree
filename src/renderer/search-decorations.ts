import { nodeSearchHighlights } from '../domain/node-search-query'
import type { TextMatch } from '../domain/text-search'
import { useEffect, useState } from 'react'

const NO_MATCHES: readonly TextMatch[] = []

/**
 * The highlight ranges of a Search result's text: each whitespace-separated term of the query is a literal. Only
 * mounted text is scanned, in slices, so an oversized row or a pasted query never blocks a keystroke.
 */
export function useSearchDecorations(text: string, query: string): readonly TextMatch[] {
  const [result, setResult] = useState<{ text: string; query: string; ranges: readonly TextMatch[] }>()
  useEffect(() => {
    if (!query) return
    const work = nodeSearchHighlights(text, query)
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = (): void => {
      for (let step = 0; step < 2048; step++) {
        const next = work.next()
        if (next.done) {
          setResult({ text, query, ranges: next.value })
          return
        }
      }
      timer = setTimeout(run, 0)
    }
    run()
    return () => {
      clearTimeout(timer)
      work.return(NO_MATCHES)
    }
  }, [text, query])

  if (!query) {
    // Release the ranges of the previous query with the query.
    if (result !== undefined) setResult(undefined)
    return NO_MATCHES
  }

  return result?.text === text && result.query === query ? result.ranges : NO_MATCHES
}
