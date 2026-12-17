import { calendarDateOf, formatCanonicalDate, weekdayOf, type DayNumber } from '../domain/calendar-date'
import type { DateTextRange } from '../domain/date-recognition'
import { emojiFragmentStart, suggestEmoji, type EmojiSuggestion } from '../domain/emoji-completion'
import { suggestDates } from '../domain/natural-date'
import { keywordKey, type KeywordCompletion } from '../domain/keywords'

export interface CompletionSuggestion {
  readonly id: string
  readonly replacement: string
  readonly label: string
  readonly description: string
  /** Replacement bounds that differ from the popup range. */
  readonly start?: number
  readonly end?: number
}

export interface CompletionMatch extends DateTextRange {
  readonly listLabel: string
  /** Retain by semantic ID first, then replacement when only its meaning changes. */
  readonly retainsSelection: boolean
  /** Preferred choice independently of the displayed suggestion order. */
  readonly preferredSuggestionId: string
  readonly suggestions: readonly CompletionSuggestion[]
}

const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/**
 * Adapts domain recognizers to popup data. An explicit emoji fragment takes precedence over dates, and
 * keywords are never offered inside one, even when no emoji matches it (§20.16.5).
 */
export function recognizeCompletion(
  text: string,
  caret: number,
  today: DayNumber,
  initialEmoji?: readonly EmojiSuggestion[],
  completedKeywords?: KeywordCompletion,
): CompletionMatch | undefined {
  const keywordMatch = emojiFragmentStart(text, caret) === undefined ? completedKeywords : undefined
  const emoji = suggestEmoji(text, caret, initialEmoji)
  if (emoji !== undefined)
    return {
      start: emoji.start,
      end: emoji.end,
      listLabel: 'Emoji suggestions',
      retainsSelection: false,
      preferredSuggestionId: `emoji:${emoji.suggestions[0]!.shortcode}`,
      suggestions: emoji.suggestions.map(({ emoji, shortcode }) => ({
        id: `emoji:${shortcode}`,
        replacement: emoji,
        label: emoji,
        description: `:${shortcode}:`,
      })),
    }
  // A keyword-only list starts where the keyword fragment starts, so its suggestions need no own start.
  const keywordSuggestions: CompletionSuggestion[] =
    keywordMatch?.suggestions.map((keyword) => ({
      id: `keyword:${keywordKey(keyword)}`,
      replacement: keyword,
      label: keyword,
      description: 'keyword',
    })) ?? []
  const keywordList = (): CompletionMatch | undefined =>
    keywordMatch === undefined
      ? undefined
      : {
          start: keywordMatch.start,
          end: keywordMatch.end,
          listLabel: 'Keyword suggestions',
          retainsSelection: false,
          preferredSuggestionId: keywordSuggestions[0]!.id,
          suggestions: keywordSuggestions,
        }
  const dates = suggestDates(text, caret, today)
  if (dates === undefined) return keywordList()
  // Dates can extend past the caret (Sep 15), while the keyword fragment ends at the caret.
  const start = Math.min(dates.start, keywordMatch?.start ?? dates.start)
  const ownStart = (from: number): { start?: number } => (from === start ? {} : { start: from })
  return {
    start,
    end: dates.end,
    listLabel: keywordMatch === undefined ? 'Date suggestions' : 'Date and keyword suggestions',
    retainsSelection: true,
    preferredSuggestionId: `date:${dates.suggestions[0]!.day}:${dates.suggestions[0]!.expression}`,
    suggestions: [
      ...dates.suggestions
        .toSorted((first, second) => first.day - second.day)
        .map(({ day, expression }) => {
          const canonical = formatCanonicalDate(calendarDateOf(day))
          return {
            id: `date:${day}:${expression}`,
            replacement: canonical,
            label: canonical,
            description: `${weekdays[weekdayOf(day)]} · ${expression}`,
            ...ownStart(dates.start),
          }
        }),
      ...keywordSuggestions.map((suggestion) => ({
        ...suggestion,
        ...ownStart(keywordMatch?.start ?? start),
        ...(keywordMatch && keywordMatch.end !== dates.end ? { end: keywordMatch.end } : {}),
      })),
    ],
  }
}
