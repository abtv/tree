import { nodeLinks } from '../domain/document'

export const SAVE_WORD_THRESHOLD = 10
export const SAVE_IDLE_MILLISECONDS = 10_000

export interface SaveTiming {
  readonly idleMilliseconds: number
  readonly cleanupRetryMilliseconds: number
}

export const DEFAULT_SAVE_TIMING: SaveTiming = {
  idleMilliseconds: SAVE_IDLE_MILLISECONDS,
  cleanupRetryMilliseconds: SAVE_IDLE_MILLISECONDS,
}

export const SAVE_MAX_CONSECUTIVE_FAILURES = 3
export const CLEANUP_MAX_CONSECUTIVE_FAILURES = 3

function isWhitespace(character: string | undefined): boolean {
  return character === undefined || /\s/.test(character)
}

function countWordStarts(text: string, preceding: string | undefined): number {
  let count = 0
  // Reading one index past the end yields undefined, which counts as whitespace, so `<=` is equivalent.
  for (let index = 0; index < text.length; index += 1) {
    const current = text[index]!
    if (isWhitespace(current)) continue
    const before = index === 0 ? preceding : text[index - 1]
    if (isWhitespace(before)) count += 1
  }
  return count
}

// Mutation triage: the guards here and in `insertedSpan` that survive are equivalent. The equality guard
// only skips work (identical strings leave the span empty), the prefix loop stops at the first missing or
// differing character whichever length bounds it, `next[-1]` is undefined like the explicit `start === 0`
// case, and the suffix bound on `next` only matters once the span is already empty.
export function countInsertedWords(previous: string, next: string): number {
  if (previous === next) return 0
  const { start, end } = insertedSpan(previous, next)
  return countWordStarts(next.slice(start, end), start === 0 ? undefined : next[start - 1])
}

/** A span of a text, from `start` up to `end`. */
export interface TextSpan {
  readonly start: number
  readonly end: number
}

/** The span of `next` that one contiguous edit of `previous` wrote: what lies between their shared ends. */
function insertedSpan(previous: string, next: string): TextSpan {
  // Appending and backspacing at the end can compare the entire shared prefix at once.
  if (next.startsWith(previous)) return { start: previous.length, end: next.length }
  if (previous.startsWith(next)) return { start: next.length, end: next.length }

  let prefix = 0
  const shared = Math.min(previous.length, next.length)
  while (prefix < shared && previous.charCodeAt(prefix) === next.charCodeAt(prefix)) prefix += 1
  let suffix = 0
  while (
    suffix < previous.length - prefix &&
    suffix < next.length - prefix &&
    previous.charCodeAt(previous.length - 1 - suffix) === next.charCodeAt(next.length - 1 - suffix)
  ) {
    suffix += 1
  }
  return { start: prefix, end: next.length - suffix }
}

/**
 * Whether an edit inserts a hyperlink, which saves at once (`docs/PRODUCT.md` §16.1.1). It does when a
 * hyperlink of the new text lies wholly inside the text that the edit wrote, or when the new text holds
 * more hyperlinks than the previous one. The words that an edit does not touch are the same in both
 * texts, so only the touched words can add a hyperlink. Editing one address into another, and deleting
 * text beside a hyperlink, add none.
 *
 * `written` names the spans of the new text that the edit wrote. Without it, the span is what differs
 * between the two texts. The hyperlinks of a node are kept with it, so passing the nodes themselves
 * costs one scan of the new text, which drawing the row needs anyway.
 */
export function insertsHyperlink(
  previous: { readonly text: string },
  next: { readonly text: string },
  written?: readonly TextSpan[],
): boolean {
  const links = nodeLinks(next)
  if (links.length === 0) return false
  if (links.length > nodeLinks(previous).length) return true
  const spans = written ?? [insertedSpan(previous.text, next.text)]
  return links.some((link) => spans.some((span) => span.start <= link.start && link.end <= span.end))
}

export function countPastedWords(pasted: string, preceding: string | undefined): number {
  // A lone CR is whitespace like a line break, so normalizing only CRLF would count the same words.
  const lines = pasted.replace(/\r\n?/g, '\n').split('\n')
  let count = 0
  for (let index = 0; index < lines.length; index += 1) {
    count += countWordStarts(lines[index]!, index === 0 ? preceding : undefined)
  }
  return count
}
