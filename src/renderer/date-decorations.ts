import type { TreeNode } from '../domain/document'
import { dayNumberOf } from '../domain/calendar-date'
import { findCanonicalDates } from '../domain/date-recognition'
import { dateLikeDecorations, type TextDecoration } from './editor-dom'
import { nodeTags, TAG_PREFIXES } from '../domain/tags'
import type { KeywordMatcher } from '../domain/keywords'

function keywordDecorations(node: TreeNode, keywords: KeywordMatcher | undefined): TextDecoration[] {
  return (keywords?.nodeKeywords(node) ?? []).map(({ start, end }) => ({ start, end, className: 'keyword-text' }))
}

function tagDecorations(node: TreeNode): TextDecoration[] {
  return TAG_PREFIXES.flatMap((prefix) =>
    nodeTags(node, prefix).map(({ start, end }) => ({
      start,
      end,
      className: prefix === '#' ? 'tag-text' : prefix === '@' ? 'tag-text person-text' : 'tag-text event-text',
    })),
  )
}

/** Local calendar day for presentation; Agenda supplies its captured Today instead. */
export function localToday(): number {
  const date = new Date()
  return dayNumberOf({ year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() })
}

function dateColor(day: number, today: number): string {
  return day < today ? 'date-past' : day > today ? 'date-future' : 'date-today'
}

/** Date color expresses time relative to the captured Today. */
export function agendaDecorations(
  node: TreeNode,
  day: number,
  today = localToday(),
  keywords?: KeywordMatcher,
): TextDecoration[] {
  return [
    ...findCanonicalDates(node.text, node.links).map((date) => ({
      start: date.start,
      end: date.end,
      className: `${date.day === day ? 'agenda-date-active' : 'agenda-date-secondary'} ${dateColor(date.day, today)}`,
    })),
    ...dateLikeDecorations(node),
    ...tagDecorations(node),
    ...keywordDecorations(node, keywords),
  ].sort((left, right) => left.start - right.start)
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
      className: `agenda-date-active ${dateColor(date.day, today)}`,
    })),
    ...dateLikeDecorations(node),
    ...tagDecorations(node),
    ...keywordDecorations(node, keywords),
  ].sort((left, right) => left.start - right.start)
  return decorations.length === 0 ? undefined : decorations
}
