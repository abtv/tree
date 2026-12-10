import type { TreeNode } from '../domain/document'
import { dayNumberOf } from '../domain/calendar-date'
import { findCanonicalDates } from '../domain/date-recognition'
import { dateLikeDecorations, type TextDecoration } from './editor-dom'
import type { KeywordMatcher } from '../domain/keywords'
import { underlinedKeywords } from './keyword-decoration'

function keywordDecorations(node: TreeNode, keywords: KeywordMatcher | undefined): TextDecoration[] {
  const ranges = keywords?.nodeKeywords(node) ?? []
  const underlined = underlinedKeywords(node.text, ranges)
  return ranges.map((range) => ({
    start: range.start,
    end: range.end,
    className: underlined?.has(range) ? 'keyword-text keyword-adjacent' : 'keyword-text',
  }))
}

/** Local calendar day for presentation. */
export function localToday(): number {
  const date = new Date()
  return dayNumberOf({ year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() })
}

/** Date color expresses time relative to Today. */
function dateColor(day: number, today: number): string {
  return day < today ? 'date-past' : day > today ? 'date-future' : 'date-today'
}

/** Undecorated Tree rows keep the plain textarea. */
export function treeDecorations(
  node: TreeNode,
  today = localToday(),
  keywords?: KeywordMatcher,
): TextDecoration[] | undefined {
  const decorations = [
    ...findCanonicalDates(node.text, node.links).map((date) => ({
      start: date.start,
      end: date.end,
      className: `date-text ${dateColor(date.day, today)}`,
    })),
    ...dateLikeDecorations(node),
    ...keywordDecorations(node, keywords),
  ].sort((left, right) => left.start - right.start)
  return decorations.length === 0 ? undefined : decorations
}
