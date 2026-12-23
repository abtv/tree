import {
  characterBoundaries,
  characterIndexAtOffset,
  characterStart,
  moveCharacterOffset,
} from '../domain/text-characters'

export type VimMode = 'insert' | 'normal' | 'visual' | 'visual-node'

/** The start of the logical line holding `position`: the offset after the previous line break. */
export function lineStart(text: string, position: number): number {
  // `lastIndexOf` reads a negative start as 0, so the first position needs its own case.
  return position <= 0 ? 0 : text.lastIndexOf('\n', position - 1) + 1
}

/** The end of the logical line holding `position`: the offset of its line break, or the text length. */
export function lineEnd(text: string, position: number): number {
  const newline = text.indexOf('\n', Math.max(0, position))
  return newline === -1 ? text.length : newline
}

/**
 * The Normal caret for `position`: as in Vim, the caret never rests on the line break that ends a
 * nonempty line, so such a position moves to that line's last character. An empty line keeps its
 * only position.
 */
export function normalLineCursor(text: string, position: number): number {
  if (text[position] !== '\n' || position === 0 || text[position - 1] === '\n') return position
  return characterStart(text, position - 1)
}

export function moveCharacterCursor(
  cursor: number,
  direction: 'left' | 'right',
  text: string,
  hasAttachment: boolean,
  graphemes = 1,
): number {
  const lastCharacter = hasAttachment ? text.length : characterStart(text, text.length)
  return Math.min(lastCharacter, moveCharacterOffset(text, cursor, direction === 'left' ? -1 : 1, graphemes))
}

/** The final text character passed before a right motion of `graphemes` characters lands on the image. */
export function imageTextReturnCursor(cursor: number, graphemes: number, text: string): number | undefined {
  if (text.length === 0) return undefined
  return moveCharacterCursor(cursor, 'right', text, false, graphemes - 1)
}

type CharacterClass = 'space' | 'word' | 'punctuation'

/** Word rules share a grapheme index without changing the UTF-16 offsets used by the editor. */
function wordScanner(text: string, bigWord: boolean) {
  const boundaries = characterBoundaries(text)
  const last = boundaries.length - 1
  const kindAt = (index: number): CharacterClass => {
    const character = text.slice(boundaries[index]!, boundaries[index + 1]!)
    if (/^\s/u.test(character)) return 'space'
    if (bigWord || /^[\p{L}\p{N}_]/u.test(character)) return 'word'
    return 'punctuation'
  }
  const startOfRun = (index: number, first: number): number => {
    const kind = kindAt(index)
    while (index > first && kindAt(index - 1) === kind) index -= 1
    return index
  }
  const afterRun = (index: number, limit: number): number => {
    const kind = kindAt(index)
    while (index < limit && kindAt(index) === kind) index += 1
    return index
  }
  return { boundaries, last, kindAt, startOfRun, afterRun }
}

function wordObjectRange(
  text: string,
  position: number,
  modifier: 'i' | 'a',
  bigWord: boolean,
): VimTextObjectRange | undefined {
  // Use the full-node character index, but never consume another logical line as whitespace.
  const { boundaries, kindAt, startOfRun, afterRun } = wordScanner(text, bigWord)
  const first = characterIndexAtOffset(boundaries, lineStart(text, position))
  const limit = characterIndexAtOffset(boundaries, lineEnd(text, position))
  const index = characterIndexAtOffset(boundaries, position)
  if (index >= limit) return undefined

  let start = startOfRun(index, first)
  let end = afterRun(index, limit)
  // An around object that starts in whitespace takes the word after it; an inner object does not.
  if (modifier === 'a' && kindAt(index) === 'space') {
    if (end >= limit) return undefined
    end = afterRun(end, limit)
  }

  // Starting in whitespace already includes the leading separator. Otherwise prefer trailing space.
  if (modifier === 'a' && kindAt(index) !== 'space') {
    if (end < limit && kindAt(end) === 'space') end = afterRun(end, limit)
    else if (start > first && kindAt(start - 1) === 'space') start = startOfRun(start - 1, first)
  }
  return { start: boundaries[start]!, end: boundaries[end]! }
}

export interface VimTextObjectRange {
  start: number
  end: number
}

const PAIRS: Record<string, string> = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<' }

export function textObjectRange(
  text: string,
  cursor: number,
  modifier: 'i' | 'a',
  object: string,
): VimTextObjectRange | undefined {
  if (text.length === 0) return undefined
  const position = Math.max(0, Math.min(cursor, text.length - 1))
  if (object === 'w' || object === 'W') return wordObjectRange(text, position, modifier, object === 'W')
  if (object === '"' || object === "'" || object === '`') return quoteObjectRange(text, position, modifier, object)
  // Mutation triage: a stray close pops an injected or empty stack element, whose numeric
  // comparison is false; past-end reads cannot equal a bracket; and the redundant open guard is
  // covered by that numeric comparison.
  const pair = PAIRS[object]
  if (pair === undefined) return undefined
  const openCharacter = '([{<'.includes(object) ? object : pair
  const closeCharacter = '([{<'.includes(object) ? pair : object
  const stack: number[] = []
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === openCharacter) stack.push(index)
    else if (text[index] === closeCharacter) {
      const open = stack.pop()
      // The first enclosing pair to close is the innermost one.
      if (open !== undefined && open <= position && position <= index)
        return modifier === 'a' ? { start: open, end: index + 1 } : { start: open + 1, end: index }
    }
  }
  return undefined
}

/** The next unescaped `quote` from `from` within `line`, as Vim's `find_next_quote`; -1 when none. */
function nextQuote(line: string, from: number, quote: string, escape: boolean): number {
  for (let index = from; index < line.length; index += 1) {
    if (escape && line[index] === '\\') index += 1
    else if (line[index] === quote) return index
  }
  return -1
}

/** The previous unescaped `quote` before `from`, or 0 when none, as Vim's `find_prev_quote`. */
function previousQuote(line: string, from: number, quote: string): number {
  let index = from
  while (index > 0) {
    index -= 1
    let escapes = 0
    while (index - escapes > 0 && line[index - escapes - 1] === '\\') escapes += 1
    if (escapes % 2 === 1) index -= escapes
    else if (line[index] === quote) break
  }
  return index
}

const isBlank = (character: string | undefined): boolean => character === ' ' || character === '\t'

/**
 * A quote text object on the caret's line, following Vim's `current_quote`: on a quote, the pair is
 * found by counting from the line start; elsewhere the nearest quote before the caret opens the pair,
 * or the first quote after it when none precedes it. An around object adds the whitespace after the
 * closing quote, or before the opening quote when none follows.
 */
function quoteObjectRange(
  text: string,
  position: number,
  modifier: 'i' | 'a',
  quote: string,
): VimTextObjectRange | undefined {
  const start = lineStart(text, position)
  const line = text.slice(start, lineEnd(text, start))
  const cursor = position - start
  let open: number
  let close: number
  if (line[cursor] === quote) {
    open = 0
    for (;;) {
      open = nextQuote(line, open, quote, false)
      if (open < 0 || open > cursor) return undefined
      close = nextQuote(line, open + 1, quote, true)
      if (close < 0) return undefined
      if (open <= cursor && cursor <= close) break
      open = close + 1
    }
  } else {
    open = previousQuote(line, cursor, quote)
    if (line[open] !== quote) {
      open = nextQuote(line, open, quote, false)
      if (open < 0) return undefined
    }
    close = nextQuote(line, open + 1, quote, true)
    if (close < 0) return undefined
  }
  if (modifier === 'a') {
    if (isBlank(line[close + 1])) while (isBlank(line[close + 1])) close += 1
    else while (open > 0 && isBlank(line[open - 1])) open -= 1
  }
  const inner = modifier === 'i'
  return { start: start + open + (inner ? 1 : 0), end: start + close + (inner ? 0 : 1) }
}

/** Whether `position` is the only position of an empty logical line, which Vim treats as a word. */
function isEmptyLine(text: string, position: number): boolean {
  return text[position] === '\n' && (position === 0 || text[position - 1] === '\n')
}

type WordMotion = 'w' | 'W' | 'b' | 'B' | 'e' | 'E' | 'ge'

export function isWordMotion(key: string): key is WordMotion {
  return key === 'ge' || (key.length === 1 && 'wWbBeE'.includes(key))
}

/** Resolve the motion in character indexes, then convert the result back to an editor offset. */
export function wordMotionTarget(text: string, cursor: number, motion: WordMotion, changeToEnd = false): number {
  if (text.length === 0) return 0
  const { boundaries, last, kindAt, startOfRun, afterRun } = wordScanner(text, 'WBE'.includes(motion))
  const wordStart = motion === 'w' || motion === 'W'
  const backward = motion === 'b' || motion === 'B'
  const emptyLine = (index: number): boolean => isEmptyLine(text, boundaries[index]!)
  const before = characterIndexAtOffset(boundaries, cursor)
  let target = before
  if (wordStart && !changeToEnd) {
    if (target < last && kindAt(target) !== 'space') target = afterRun(target, last)
    while (target < last && kindAt(target) === 'space') {
      if (target > before && emptyLine(target)) break
      target += 1
    }
  } else if (backward) {
    target = Math.max(target - 1, 0)
    while (target > 0 && kindAt(target) === 'space' && !emptyLine(target)) target -= 1
    if (!emptyLine(target)) target = startOfRun(target, 0)
  } else if (motion === 'ge') {
    if (target === 0) return 0
    const current = Math.min(target, last - 1)
    target -= 1
    if (kindAt(current) !== 'space' && kindAt(target) === kindAt(current)) target = startOfRun(target, 0) - 1
    while (target > 0 && kindAt(target) === 'space' && !emptyLine(target)) target -= 1
    target = Math.max(0, target)
  } else {
    target = Math.min(target, last - 1)
    // `cw` and `cW` stay on the current word, so they do not step off its last character first.
    if (!wordStart && kindAt(target) !== 'space') target += 1
    while (target < last && kindAt(target) === 'space') target += 1
    if (target < last) target = afterRun(target, last)
    target -= 1
  }
  return boundaries[target]!
}

export function findCharacter(
  text: string,
  cursor: number,
  character: string,
  direction: 'forward' | 'backward',
): number | undefined {
  // Finds stay on the caret's logical line, as in Vim.
  const first = lineStart(text, cursor)
  if (direction === 'backward' && cursor <= first) return undefined
  const position =
    direction === 'forward' ? text.indexOf(character, cursor + 1) : text.lastIndexOf(character, cursor - 1)
  return position < first || position >= lineEnd(text, cursor) ? undefined : position
}

export function firstNonWhitespace(text: string): number {
  return text.search(/\S/u) === -1 ? 0 : text.search(/\S/u)
}

/** The first non-blank character of the logical line holding `position`, or its start when blank. */
export function lineFirstNonBlank(text: string, position: number): number {
  const start = lineStart(text, position)
  const offset = text.slice(start, lineEnd(text, start)).search(/[^ \t]/u)
  return offset === -1 ? start : start + offset
}

/** The last character of the logical line holding `position`, or its only position when empty. */
export function lineLastCharacter(text: string, position: number): number {
  const start = lineStart(text, position)
  const end = lineEnd(text, start)
  return end === start ? start : characterStart(text, end - 1)
}

/** Where `p` (after) or `P` (before) inserts: after puts past the whole character under the cursor. */
export function vimPastePosition(text: string, cursor: number, after: boolean): number {
  const boundedCursor = Math.max(0, Math.min(cursor, text.length))
  // On an empty line the only position is its line break, so `p` puts the text on that line.
  if (!after || boundedCursor >= text.length || text[boundedCursor] === '\n') return boundedCursor
  return moveCharacterOffset(text, boundedCursor, 1)
}
