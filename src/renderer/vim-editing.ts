import { characterStart, moveCharacterOffset } from '../domain/text-characters'

export type VimMode = 'insert' | 'normal' | 'replace' | 'visual' | 'visual-node'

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
  count = 1,
): number {
  const lastCharacter = hasAttachment ? text.length : characterStart(text, text.length)
  return Math.min(lastCharacter, moveCharacterOffset(text, cursor, direction === 'left' ? -1 : 1, count))
}

/** The final text character reached before a counted right motion clamps on the image. */
export function imageTextReturnCursor(cursor: number, count: number, text: string): number | undefined {
  if (text.length === 0) return undefined
  return moveCharacterCursor(cursor, 'right', text, false, count - 1)
}

type CharacterClass = 'space' | 'word' | 'punctuation'

// Mutation triage: only the `'space'` label is compared outside this function; `'word'` and
// `'punctuation'` only have to differ from it and from each other, so replacing a label with the
// empty string cannot change a motion or text-object result.
function characterClass(character: string): CharacterClass {
  if (/\s/u.test(character)) return 'space'
  if (/[\p{L}\p{N}_]/u.test(character)) return 'word'
  return 'punctuation'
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
  count = 1,
): VimTextObjectRange | undefined {
  if (text.length === 0 || count < 1) return undefined
  const position = Math.max(0, Math.min(cursor, text.length - 1))
  if ((object === 'w' || object === 'W') && text.includes('\n')) {
    // Word objects stay on the caret's logical line, so `aw` never takes a line break as its space.
    const start = lineStart(text, position)
    const range = textObjectRange(text.slice(start, lineEnd(text, start)), position - start, modifier, object, count)
    return range === undefined ? undefined : { start: start + range.start, end: start + range.end }
  }
  if (object === 'w' || object === 'W') {
    const classify = (character: string): string =>
      object === 'W' ? (/\s/u.test(character) ? 'space' : 'WORD') : characterClass(character)
    const initialKind = classify(text[position]!)
    let start = position
    while (start > 0 && classify(text[start - 1]!) === initialKind) start -= 1

    let end = position
    for (let index = 0; index < count; index += 1) {
      // Inner objects count whitespace runs; around objects count only non-whitespace runs.
      if (modifier === 'a') while (end < text.length && /\s/u.test(text[end]!)) end += 1
      if (end === text.length) return undefined

      const kind = classify(text[end]!)
      while (end < text.length && classify(text[end]!) === kind) end += 1
    }

    // Starting in whitespace already includes the leading separator. Otherwise prefer trailing space.
    if (modifier === 'a' && initialKind !== 'space') {
      if (end < text.length && /\s/u.test(text[end]!)) {
        while (end < text.length && /\s/u.test(text[end]!)) end += 1
      } else {
        while (start > 0 && /\s/u.test(text[start - 1]!)) start -= 1
      }
    }
    return { start, end }
  }
  if (object === '"' || object === "'" || object === '`')
    return quoteObjectRange(text, position, modifier, object, count)
  // Mutation triage: a stray close pops an injected or empty stack element, whose numeric
  // comparison is false; past-end reads cannot equal a bracket; and the redundant open guard is
  // covered by that numeric comparison.
  const pair = PAIRS[object]
  if (pair === undefined) return undefined
  const openCharacter = '([{<'.includes(object) ? object : pair
  const closeCharacter = '([{<'.includes(object) ? pair : object
  const stack: number[] = []
  const enclosing: VimTextObjectRange[] = []
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === openCharacter) stack.push(index)
    else if (text[index] === closeCharacter) {
      const open = stack.pop()
      if (open !== undefined && open <= position && position <= index) enclosing.push({ start: open, end: index + 1 })
    }
  }
  const match = enclosing[count - 1]
  if (match === undefined) return undefined
  return modifier === 'a' ? match : { start: match.start + 1, end: match.end - 1 }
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
 * closing quote, or before the opening quote when none follows; a count of two or more includes the
 * quotes without whitespace.
 */
function quoteObjectRange(
  text: string,
  position: number,
  modifier: 'i' | 'a',
  quote: string,
  count: number,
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
  const inner = modifier === 'i' && count < 2
  return { start: start + open + (inner ? 1 : 0), end: start + close + (inner ? 0 : 1) }
}

// Mutation triage: entering the run on whitespace consumes the same run before the whitespace
// skip, and an inclusive or forced-true bound reads the empty string at the node edge.
/** Whether `position` is the only position of an empty logical line, which Vim treats as a word. */
function isEmptyLine(text: string, position: number): boolean {
  return text[position] === '\n' && (position === 0 || text[position - 1] === '\n')
}

export function moveWordForward(text: string, cursor: number): number {
  let next = Math.max(0, Math.min(cursor, text.length))
  if (next < text.length && characterClass(text[next] ?? '') !== 'space') {
    const kind = characterClass(text[next] ?? '')
    while (next < text.length && characterClass(text[next] ?? '') === kind) next += 1
  }
  while (next < text.length && characterClass(text[next] ?? '') === 'space') {
    if (next > cursor && isEmptyLine(text, next)) return next
    next += 1
  }
  return next
}

export function moveWordBackward(text: string, cursor: number): number {
  let next = Math.max(cursor - 1, 0)
  while (next > 0 && characterClass(text[next] ?? '') === 'space') {
    if (isEmptyLine(text, next)) return next
    next -= 1
  }
  const kind = characterClass(text[next] ?? '')
  while (next > 0 && characterClass(text[next - 1] ?? '') === kind) next -= 1
  return next
}

// Mutation triage: an over-extended clamp is corrected by the terminal guard below; entering the
// space skip from a non-space reaches the same run end; and inclusive bounds read the empty string
// at the node edge.
export function moveWordEnd(text: string, cursor: number): number {
  if (text.length === 0) return 0
  let next = Math.max(0, Math.min(cursor, text.length - 1))
  if (characterClass(text[next] ?? '') !== 'space') next += 1
  while (next < text.length && characterClass(text[next] ?? '') === 'space') next += 1
  if (next >= text.length) return text.length - 1
  const kind = characterClass(text[next] ?? '')
  while (next + 1 < text.length && characterClass(text[next + 1] ?? '') === kind) next += 1
  return next
}

// Mutation triage: as in `moveWordForward`, forcing the whitespace skip true reads only the node
// edge, where the empty string is not whitespace.
export function moveWORDForward(text: string, cursor: number): number {
  let next = Math.max(0, Math.min(cursor, text.length))
  while (next < text.length && !/\s/u.test(text[next] ?? '')) next += 1
  while (next < text.length && /\s/u.test(text[next] ?? '')) {
    if (next > cursor && isEmptyLine(text, next)) return next
    next += 1
  }
  return next
}

export function moveWORDBackward(text: string, cursor: number): number {
  let next = Math.max(cursor - 1, 0)
  while (next > 0 && /\s/u.test(text[next] ?? '')) {
    if (isEmptyLine(text, next)) return next
    next -= 1
  }
  while (next > 0 && !/\s/u.test(text[next - 1] ?? '')) next -= 1
  return next
}

// Mutation triage: an over-extended clamp falls through to the terminal guard; forcing the
// non-whitespace test true lets the following run scan reach the same WORD end; and inclusive
// bounds read the empty string at the node edge.
export function moveWORDEnd(text: string, cursor: number): number {
  if (text.length === 0) return 0
  let next = Math.max(0, Math.min(cursor, text.length - 1))
  if (!/\s/u.test(text[next] ?? '')) next += 1
  while (next < text.length && /\s/u.test(text[next] ?? '')) next += 1
  if (next >= text.length) return text.length - 1
  while (next + 1 < text.length && !/\s/u.test(text[next + 1] ?? '')) next += 1
  return next
}

// Mutation triage: the empty-text and non-positive-cursor guards both return `0` on their own, and
// the inclusive scan bounds stop at the same non-matching or out-of-range character.
export function moveWordEndBackward(text: string, cursor: number): number {
  if (text.length === 0 || cursor <= 0) return 0
  let next = Math.min(cursor - 1, text.length - 1)
  const currentKind = characterClass(text[Math.min(cursor, text.length - 1)] ?? '')
  if (currentKind !== 'space' && characterClass(text[next] ?? '') === currentKind) {
    while (next >= 0 && characterClass(text[next] ?? '') === currentKind) next -= 1
  }
  while (next > 0 && /\s/u.test(text[next] ?? '') && !isEmptyLine(text, next)) next -= 1
  return Math.max(0, next)
}

// Mutation triage: the empty-text guard returns `0`, and the unguarded path also returns `0`.
export function currentWordEnd(text: string, cursor: number): number {
  if (text.length === 0) return 0
  let next = Math.max(0, Math.min(cursor, text.length - 1))
  const kind = characterClass(text[next] ?? '')
  while (next + 1 < text.length && characterClass(text[next + 1] ?? '') === kind) next += 1
  return next
}

/** The last character of the WORD under the cursor, which `cW` changes through like `cE`. */
export function currentWORDEnd(text: string, cursor: number): number {
  if (text.length === 0) return 0
  let next = Math.max(0, Math.min(cursor, text.length - 1))
  while (next + 1 < text.length && !/\s/u.test(text[next + 1] ?? '')) next += 1
  return next
}

export function findCharacter(
  text: string,
  cursor: number,
  character: string,
  direction: 'forward' | 'backward',
  count = 1,
): number | undefined {
  // Finds stay on the caret's logical line, as in Vim.
  const first = lineStart(text, cursor)
  const last = lineEnd(text, cursor)
  let position = cursor
  for (let index = 0; index < count; index += 1) {
    if (direction === 'backward' && position <= first) return undefined
    position =
      direction === 'forward' ? text.indexOf(character, position + 1) : text.lastIndexOf(character, position - 1)
    if (position < first || position >= last) return undefined
  }
  return position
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

export function isImageCaretCursor(hasAttachment: boolean, textLength: number, cursor: number): boolean {
  return hasAttachment && cursor >= textLength
}
