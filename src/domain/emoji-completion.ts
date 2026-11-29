import catalog from './emoji-catalog.json'
import type { DateTextRange } from './date-recognition'
import {
  compareCompletionRank as compareRank,
  CompletionRankWorkspace,
  rankCompletionName as rankShortcode,
} from './completion-ranking'

export interface EmojiSuggestion {
  readonly emoji: string
  readonly shortcode: string
}

export interface EmojiMatch extends DateTextRange {
  readonly suggestions: readonly EmojiSuggestion[]
}

const entries: readonly EmojiSuggestion[] = Object.entries(catalog)
  .map(([shortcode, emoji]) => ({ shortcode, emoji }))
  .sort((left, right) => (left.shortcode < right.shortcode ? -1 : left.shortcode > right.shortcode ? 1 : 0))
const byShortcode = new Map(entries.map((entry) => [entry.shortcode, entry]))
export const EMOJI_HISTORY_LIMIT = 100

export function normalizeEmojiHistory(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const result = new Set<string>()
  for (const name of value) {
    if (typeof name === 'string' && byShortcode.has(name)) result.add(name)
    if (result.size === EMOJI_HISTORY_LIMIT) break
  }
  return [...result]
}

/** Prepare the empty-query order only when accepted history changes. */
export function initialEmojiSuggestions(history: readonly string[]): readonly EmojiSuggestion[] {
  const names = normalizeEmojiHistory(history)
  if (names.length === 0) return entries
  const used = new Set(names)
  return [...names.map((name) => byShortcode.get(name)!), ...entries.filter(({ shortcode }) => !used.has(shortcode))]
}

/**
 * Where the explicit shortcode fragment that the caret ends starts, at its colon, whether or not any emoji
 * matches it (§20.12): a colon at the start of the text or after whitespace, followed by shortcode characters.
 */
export function emojiFragmentStart(text: string, caret: number): number | undefined {
  // caret === 0 cannot contain a colon fragment, even if the initial bound check accepts it.
  if (!Number.isInteger(caret) || caret < 0 || caret > text.length) return undefined
  if (/[a-z0-9_+-]/i.test(text[caret] ?? '')) return undefined
  const fragment = /(?:^|\s):([a-z0-9_+-]*)$/i.exec(text.slice(0, caret))
  return fragment === null ? undefined : caret - fragment[1]!.length - 1
}

/** Shortcodes are literal text until an explicit range replacement accepts a suggestion. */
export function suggestEmoji(
  text: string,
  caret: number,
  initial: readonly EmojiSuggestion[] = entries,
): EmojiMatch | undefined {
  const start = emojiFragmentStart(text, caret)
  if (start === undefined) return undefined
  const query = text.slice(start + 1, caret).toLowerCase()
  if (query === '') return { start: caret - 1, end: caret, suggestions: initial }
  const workspace = new CompletionRankWorkspace()
  const ranked = entries.flatMap((entry) => {
    const rank = rankShortcode(entry.shortcode, query, '_', workspace)
    return rank === undefined ? [] : [{ entry, rank }]
  })
  // Catalog keys are unique, so equality-only comparator mutations cannot change ordering.
  // Bundled aliases already arrive in shortcode order within each rank; treating a positive
  // tie-break result as zero also retains that order. Arbitrarily reordered catalogs are not an input.
  ranked.sort(
    (left, right) =>
      compareRank(left.rank, right.rank) ||
      (left.entry.shortcode < right.entry.shortcode ? -1 : left.entry.shortcode > right.entry.shortcode ? 1 : 0),
  )
  const suggestions = ranked.map(({ entry }) => entry)
  if (suggestions.length === 0) return undefined
  return { start, end: caret, suggestions }
}
