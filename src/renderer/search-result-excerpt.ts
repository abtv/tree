import type { TextMatch } from '../domain/text-search'

const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** Keep the first match and whole display characters at both excerpt edges. */
export function resultExcerpt(text: string, first: TextMatch | undefined): { from: number; to: number } {
  const segments = characters.segment(text)
  const from = segments.containing(Math.max(0, (first?.start ?? 0) - 56))?.index ?? 0
  const limit = Math.min(text.length, Math.max(from + 160, first?.end ?? 0))
  const last = segments.containing(limit - 1)
  return { from, to: last === undefined ? limit : last.index + last.segment.length }
}
