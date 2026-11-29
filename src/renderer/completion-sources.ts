import { calendarDateOf, formatCanonicalDate, weekdayOf, type DayNumber } from '../domain/calendar-date'
import type { DateTextRange } from '../domain/date-recognition'
import { suggestEmoji, type EmojiSuggestion } from '../domain/emoji-completion'
import { suggestDates } from '../domain/natural-date'
import type { TagMatch } from '../domain/tag-catalog'
import type { KeywordCompletion } from '../domain/keywords'
import { findTags, TAG_PREFIXES, tagGroupLabel, tagPrefix } from '../domain/tags'

export interface CompletionSuggestion {
  readonly id: string
  readonly replacement: string
  readonly label: string
  readonly description: string
  /** Where this suggestion's replacement starts when it differs from the popup range. */
  readonly start?: number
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

/** Adapts domain recognizers to popup data. Explicit tag/emoji fragments take precedence over dates. */
export function recognizeCompletion(
  text: string,
  caret: number,
  today: DayNumber,
  tags?: TagMatch,
  initialEmoji?: readonly EmojiSuggestion[],
  keywords?: KeywordCompletion,
): CompletionMatch | undefined {
  if (tags !== undefined) {
    const prefix = tagPrefix(text.slice(tags.start))!
    const kind = prefix === '#' ? 'tag' : prefix === '@' ? 'person' : 'event'
    return {
      start: tags.start,
      end: tags.end,
      listLabel: prefix === '#' ? 'Tag suggestions' : `${tagGroupLabel(prefix)} suggestions`,
      retainsSelection: false,
      preferredSuggestionId: `${kind}:${tags.suggestions[0]!}`,
      suggestions: tags.suggestions.map((name) => ({
        id: `${kind}:${name}`,
        replacement: `${prefix}${name}`,
        label: `${prefix}${name}`,
        description: '',
      })),
    }
  }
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
  // Keywords never complete inside a tag, person or event name.
  const keywordMatch =
    keywords !== undefined &&
    !TAG_PREFIXES.some((prefix) =>
      findTags(text, [], prefix).some((tag) => tag.start < keywords.end && tag.end > keywords.start),
    )
      ? keywords
      : undefined
  // A keyword-only list starts where the keyword fragment starts, so its suggestions need no own start.
  const keywordSuggestions: CompletionSuggestion[] =
    keywordMatch?.suggestions.map((keyword) => ({
      id: `keyword:${keyword.toLowerCase()}`,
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
  // A new literal tag such as #today must not fall through to date acceptance.
  if (
    TAG_PREFIXES.some((prefix) =>
      findTags(text, [], prefix).some((tag) => tag.start < dates.end && tag.end > dates.start),
    )
  )
    return keywordList()
  // Dates come first; keywords that the same text begins follow in one list. A suggestion carries its
  // own start only when it differs from the popup's.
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
      ...keywordSuggestions.map((suggestion) => ({ ...suggestion, ...ownStart(keywordMatch?.start ?? start) })),
    ],
  }
}
