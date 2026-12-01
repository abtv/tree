import { changeVimNumber } from '../domain/vim-number'
import {
  currentWORDEnd,
  currentWordEnd,
  findCharacter,
  lineEnd,
  lineFirstNonBlank,
  lineLastCharacter,
  lineStart,
  normalLineCursor,
  moveWORDBackward,
  moveWORDEnd,
  moveWORDForward,
  moveWordBackward,
  moveWordEnd,
  moveWordEndBackward,
  moveWordForward,
  textObjectRange,
} from './vim-editing'
import {
  applySurroundEdits,
  surroundChangeEdits,
  surroundDeleteEdits,
  surroundLineRange,
  surroundWrapEdits,
  type VimSurroundEdits,
} from './vim-surround'
import type { LinkedTextEdit, LinkRange } from '../domain/document'
import type { VimFindCommand } from './vim-keyboard-types'
import type { VimSurroundChange, VimTextChange } from './vim-keyboard-types'
import { vimPastePosition } from './vim-editing'
import { characterBoundaries, characterStart, moveCharacterOffset } from '../domain/text-characters'

// Mutation triage: `Number('')` is `0`, which the surrounding `Math.max(1, ...)` raises to `1`, so
// both the empty-string test and its forced-false branch are equivalent to the literal `1`.
export function parseCount(value: string): number {
  return value === '' ? 1 : Math.max(1, Math.min(Number.MAX_SAFE_INTEGER, Number(value)))
}

export function isTextMotion(key: string): boolean {
  return 'hlwWbBeE0^$'.includes(key) && key.length === 1
}

export function isTextObjectKey(key: string): boolean {
  return key.length === 1 && 'wW"\'`()[]{}<>'.includes(key)
}

/** Where an Insert entry starts; `I` and `A` use the caret's logical line, as in Vim. */
export function insertPosition(text: string, cursor: number, entry: 'i' | 'a' | 'I' | 'A'): number {
  if (entry === 'I') return lineFirstNonBlank(text, cursor)
  if (entry === 'A') return lineEnd(text, cursor)
  // `a` on an empty line inserts on that line, not after its line break.
  if (entry === 'a') return text[cursor] === '\n' ? cursor : moveCharacterOffset(text, cursor, 1)
  return cursor
}

/** Clamp a completed Normal-mode edit to text, or to its terminal image character. */
export function normalEditCursor(cursor: number, textLength: number, hasAttachment: boolean): number {
  return Math.max(0, Math.min(cursor, hasAttachment ? textLength : Math.max(0, textLength - 1)))
}

interface TextMotionResult {
  target: number
  start: number
  end: number
}

/**
 * The target and range of a Normal or Visual motion. Line-wise motions (`0`, `^`, `$`, `h`, `l`, `X`,
 * finds and the whole-line `all`) act on the caret's logical line, as in Vim; `x` is the unclamped
 * character count that Visual and surround replays use. `operator` marks an operator range, where a
 * `w` that crosses a line break ends at the last word it moved over.
 */
export function textMotion(
  text: string,
  cursor: number,
  motion: string,
  count: number,
  changeWord = false,
  operator = false,
): TextMotionResult | undefined {
  const length = text.length
  let target = cursor
  let start = cursor
  let end: number
  if (motion.length === 2 && (motion[0] === 'i' || motion[0] === 'a') && isTextObjectKey(motion[1]!)) {
    const range = textObjectRange(text, cursor, motion[0], motion[1]!, count)
    if (range === undefined) return undefined
    return { target: range.start, start: range.start, end: range.end }
  }
  const first = lineStart(text, cursor)
  // `x` and `X` count whole characters, so a joined emoji is deleted entirely and never split.
  if (motion === 'x') end = moveCharacterOffset(text, cursor, 1, count)
  else if (motion === 'X') {
    start = cursor <= first ? cursor : Math.max(first, moveCharacterOffset(text, cursor, -1, count))
    end = cursor
    target = start
  } else if (motion === 'all') {
    // `cc`, `S` and `guu` cover the caret's line and the count's following lines, clamped at the end.
    start = first
    end = lineEnd(text, cursor)
    for (let line = 1; line < count && end < length; line += 1) end = lineEnd(text, end + 1)
    target = start
  } else if (motion === '0' || motion === '^') {
    target = motion === '0' ? first : lineFirstNonBlank(text, cursor)
    start = Math.min(cursor, target)
    end = Math.max(cursor, target)
  } else if (motion === '$') {
    // `{count}$` ends count - 1 lines down, clamped at the last line; it fails on the last line.
    end = lineEnd(text, cursor)
    for (let line = 1; line < count; line += 1) {
      if (end >= length) {
        if (line === 1) return undefined
        break
      }
      end = lineEnd(text, end + 1)
    }
    target = lineLastCharacter(text, end)
  } else if (motion === 'h') {
    target = Math.max(first, moveCharacterOffset(text, cursor, -1, count))
    start = target
    end = cursor
  } else if (motion === 'l') {
    // The caret stops on the line's last character, while `dl` there still deletes it.
    const last = lineEnd(text, cursor)
    end = Math.min(last, moveCharacterOffset(text, cursor, 1, count))
    target = Math.max(cursor, Math.min(end, lineLastCharacter(text, cursor)))
  } else if (
    motion === 'w' ||
    motion === 'W' ||
    motion === 'b' ||
    motion === 'B' ||
    motion === 'e' ||
    motion === 'E' ||
    motion === 'ge'
  ) {
    // `cw` and `cW` on a nonblank change through the word end, like `ce` and `cE` (Vim's special case).
    const changeToEnd = changeWord && (motion === 'w' || motion === 'W') && /\S/u.test(text[cursor] ?? '')
    for (let index = 0; index < count; index += 1) {
      const before = target
      if (motion === 'b') target = moveWordBackward(text, target)
      else if (motion === 'B') target = moveWORDBackward(text, target)
      else if (motion === 'e') target = moveWordEnd(text, target)
      else if (motion === 'E') target = moveWORDEnd(text, target)
      else if (motion === 'ge') target = moveWordEndBackward(text, target)
      else if (changeToEnd && index === count - 1)
        target = motion === 'w' ? currentWordEnd(text, target) : currentWORDEnd(text, target)
      else if (motion === 'W') target = moveWORDForward(text, target)
      else target = moveWordForward(text, target)
      if (target === before) break
    }
    // `ge` cannot move from the first character, so its operator fails there as in Vim.
    if (motion === 'ge' && target === cursor) return undefined
    start = Math.min(cursor, target)
    end = Math.max(cursor, target)
    // `e`, `E`, and `ge` are inclusive: the range also covers the character at its far end.
    if (motion === 'e' || motion === 'E' || changeToEnd) end = Math.min(length, end + 1)
    else if (motion === 'ge') end = moveCharacterOffset(text, end, 1)
    else if (operator && (motion === 'w' || motion === 'W')) {
      // Vim: an operator `w` whose last word ends a line stops at that word's end, not on the next line.
      let wordEnd = target
      while (wordEnd > cursor && /\s/u.test(text[wordEnd - 1] ?? '')) wordEnd -= 1
      if (text.slice(wordEnd, target).includes('\n')) end = wordEnd > cursor ? wordEnd : lineEnd(text, cursor)
    }
    // Mutation triage: a motion is at most two characters, so removing the `^` anchor cannot make a
    // non-find motion match `[fFtT].`.
  } else if (/^;?[fFtT]./u.test(motion)) {
    const repeat = motion.startsWith(';')
    const find = repeat ? motion.slice(1) : motion
    const kind = find[0]
    const forward = kind === 'f' || kind === 't'
    // Vim without `;` in 'cpoptions': an uncounted `;` or `,` repeating `t` or `T` skips the adjacent
    // match, so the repeat moves on instead of staying in front of the same character.
    const skipsAdjacent = repeat && count === 1 && (kind === 't' || kind === 'T')
    // The skip never steps back onto the previous line.
    if (skipsAdjacent && !forward && cursor <= first) return undefined
    const origin = skipsAdjacent ? moveCharacterOffset(text, cursor, forward ? 1 : -1) : cursor
    const found = findCharacter(
      text,
      origin,
      find.slice(1),
      // Mutation triage: `findCharacter` treats any direction other than `'forward'` as backward.
      forward ? 'forward' : 'backward',
      count,
    )
    if (found === undefined) return undefined
    // Targets and ranges step over whole characters, so a found character is never split.
    const after = moveCharacterOffset(text, found, 1)
    target = kind === 't' ? moveCharacterOffset(text, found, -1) : kind === 'T' ? after : found
    if (forward) {
      start = cursor
      end = kind === 'f' ? after : found
    } else {
      start = target
      end = cursor
    }
  } else return undefined
  return { target, start, end }
}

/** The motion for `;` or `,`: the last find, marked with a leading `;` as a repeat for `textMotion`. */
export function repeatedFindMotion(find: VimFindCommand | undefined, reverse: boolean): string | undefined {
  if (find === undefined) return undefined
  const kind = reverse ? (find.kind === 'f' ? 'F' : find.kind === 'F' ? 'f' : find.kind === 't' ? 'T' : 't') : find.kind
  return ';' + kind + find.character
}

export function transformCase(text: string, mode: 'toggle' | 'lower' | 'upper'): string {
  if (mode === 'lower') return text.toLocaleLowerCase()
  if (mode === 'upper') return text.toLocaleUpperCase()
  return Array.from(text, (character) =>
    character === character.toLocaleUpperCase() ? character.toLocaleLowerCase() : character.toLocaleUpperCase(),
  ).join('')
}

/**
 * The edits that change the case of `[start, end)` outside every hyperlink. A link's text is its URL,
 * so recasing it would change the address and drop the link; the case commands leave link text as it
 * is (`docs/PRODUCT.md` §20.2.11) and rewrite only the segments between links. Segments whose case does
 * not change produce no edit.
 */
export function caseEdits(
  text: string,
  links: readonly LinkRange[],
  start: number,
  end: number,
  mode: 'toggle' | 'lower' | 'upper',
): LinkedTextEdit[] {
  const edits: LinkedTextEdit[] = []
  const addSegment = (from: number, to: number): void => {
    if (to <= from) return
    const original = text.slice(from, to)
    const inserted = transformCase(original, mode)
    if (inserted !== original) edits.push({ start: from, end: to, inserted })
  }
  let from = start
  for (const link of [...links].sort((a, b) => a.start - b.start)) {
    if (link.end <= from) continue
    if (link.start >= end) break
    addSegment(from, link.start)
    from = Math.max(from, link.end)
  }
  addSegment(from, end)
  return edits
}

// Mutation triage: the two prefix bounds are redundant with each other, and a forced-true or
// inclusive bound still stops when `before[start]` and `after[start]` differ or one is undefined.
export function textDifference(before: string, after: string): { start: number; end: number; inserted: string } {
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1
  let suffix = 0
  while (
    suffix < before.length - start &&
    suffix < after.length - start &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  )
    suffix += 1
  return { start, end: before.length - suffix, inserted: after.slice(start, after.length - suffix) }
}

export type CalculatedTextChange =
  /** `start` is where Vim leaves the caret: the first yanked character. */
  | { kind: 'yank'; start: number; registerText?: string }
  | {
      kind: 'edit'
      start: number
      end: number
      inserted: string
      nextText: string
      nextCursor: number
      registerText?: string
      /** Set for a case change: the disjoint edits that rewrite the range around its hyperlinks. */
      edits?: LinkedTextEdit[]
    }

export function calculateTextChange(
  text: string,
  cursor: number,
  change: VimTextChange,
  replay = false,
  links: readonly LinkRange[] = [],
): CalculatedTextChange | undefined {
  let caseEditList: LinkedTextEdit[] | undefined
  let start = cursor
  let end = cursor
  // Mutation triage: every branch that reads `inserted` assigns it first, so the initializer is dead.
  let inserted = ''
  let nextCursor = cursor
  if (change.kind === 'number') {
    const edit = changeVimNumber(text, cursor, change.amount)
    if (edit === undefined) return undefined
    start = edit.start
    end = edit.end
    inserted = edit.inserted
    nextCursor = edit.nextCursor
  } else if (change.kind === 'delete' || change.kind === 'change' || change.kind === 'yank') {
    const range = textMotion(text, cursor, change.motion, change.count, change.kind === 'change', true)
    if (range === undefined) return undefined
    start = range.start
    end = range.end
    if (change.kind === 'yank') {
      return { kind: 'yank', start, ...(start === end ? {} : { registerText: text.slice(start, end) }) }
    }
    inserted = change.insertedText ?? ''
    nextCursor = start + Math.max(0, inserted.length - 1)
  } else if (change.kind === 'replace') {
    // `r` replaces whole characters, and only when the count fits before the line's end, as in Vim.
    const last = lineEnd(text, cursor)
    const following = characterBoundaries(text).filter((boundary) => boundary > cursor && boundary <= last)
    if (cursor >= last || change.count <= 0 || following.length < change.count) return undefined
    end = following[change.count - 1]!
    inserted = change.character.repeat(change.count)
    nextCursor = start + inserted.length - change.character.length
  } else if (change.kind === 'substitute') {
    end = Math.min(lineEnd(text, cursor), moveCharacterOffset(text, cursor, 1, change.count))
    inserted = change.insertedText ?? ''
    nextCursor = start + Math.max(0, inserted.length - 1)
  } else if (change.kind === 'insert') {
    start = insertPosition(text, cursor, change.entry)
    end = start
    inserted = (change.insertedText ?? '').repeat(change.count ?? 1)
    nextCursor = start + Math.max(0, inserted.length - 1)
  } else if (change.kind === 'paste') {
    start = vimPastePosition(text, cursor, change.after)
    end = start
    inserted = change.text.repeat(change.count ?? 1)
    // `gp` and `gP` leave the caret on the character after the text; the Normal caret clamps it.
    nextCursor = start + inserted.length - (change.past === true ? 0 : 1)
  } else if (change.kind === 'overwrite') {
    // `replaced` counts whole characters, so a repeat never splits an emoji it overwrites.
    const replaced = change.replaced * (change.count ?? 1)
    end = replaced > 0 ? moveCharacterOffset(text, cursor, 1, replaced) : cursor
    // A repeated Replace (it records a count) stops before a line break, as Replace itself does; a
    // Visual put replaces exactly the characters it selected.
    if (change.count !== undefined) end = Math.min(end, Math.max(cursor, lineEnd(text, cursor)))
    inserted = change.text.repeat(change.count ?? 1)
    nextCursor = cursor + (inserted === '' ? 0 : characterStart(inserted, inserted.length - 1))
    // Mutation triage: `case` is the last arm of an exhaustive union, so only `case` reaches it.
  } else if (change.kind === 'case') {
    if (change.motion === undefined)
      end = Math.min(lineEnd(text, cursor), moveCharacterOffset(text, cursor, 1, change.count))
    else {
      const range = textMotion(text, cursor, change.motion, change.count, false, true)
      if (range === undefined) return undefined
      start = range.start
      end = range.end
    }
    if (start === end) return undefined
    caseEditList = caseEdits(text, links, start, end, change.mode)
    const recased = applySurroundEdits(text, caseEditList)
    inserted = recased.slice(start, recased.length - (text.length - end))
    // `~` advances past the changed text; an operator leaves the caret at the start of its range.
    nextCursor = change.motion === undefined ? start + inserted.length : start
  }
  const registerText =
    start !== end && (change.kind === 'delete' || change.kind === 'change' || change.kind === 'substitute')
      ? text.slice(start, end)
      : undefined
  // Mutation triage: this OR is evaluated only once `replay` is true, and callers set `replay` only
  // for insert/change/substitute, so forcing one disjunct true cannot change a replay.
  if (replay && (change.kind === 'insert' || change.kind === 'change' || change.kind === 'substitute')) {
    const baselineLength = text.length - (end - start)
    const position = Math.max(0, Math.min(start + (change.insertOffset ?? 0), baselineLength))
    const after = Math.min(baselineLength, position + (change.deleteCount ?? 0))
    nextCursor = Math.max(0, position + inserted.length - 1)
    // The splice is exact when Insert edits at one site. Re-diffing could move it into identical
    // neighboring text, including the first character of a hyperlink.
    if (start === end) {
      start = position
      end = after
    } else if (position <= start && after >= start) {
      // The typing splice touches the initial removal in the shortened text. Together they
      // replace one range in the original text, even when Backspace extends it to the left.
      end += after - start
      start = position
    } else if (position !== after || inserted !== '') {
      const baseline = text.slice(0, start) + text.slice(end)
      const finalText = baseline.slice(0, position) + inserted + baseline.slice(after)
      const edit = textDifference(text, finalText)
      start = edit.start
      end = edit.end
      inserted = edit.inserted
    }
  }
  const nextText = text.slice(0, start) + inserted + text.slice(end)
  return {
    kind: 'edit',
    start,
    end,
    inserted,
    nextText,
    // The Normal caret never rests on the line break of a nonempty line (`x` at a line's end).
    nextCursor: normalLineCursor(nextText, nextCursor),
    // Mutation triage: spreading `{ registerText: undefined }` is the same for every value reader.
    ...(registerText === undefined ? {} : { registerText }),
    ...(caseEditList === undefined ? {} : { edits: caseEditList }),
  }
}

export type CalculatedSurround = VimSurroundEdits & { nextText: string }

/** Resolve a surround command into the disjoint edits that apply it and the resulting text. */
export function calculateSurround(
  text: string,
  cursor: number,
  change: VimSurroundChange,
): CalculatedSurround | undefined {
  const resolved = resolveSurroundEdits(text, cursor, change)
  if (resolved === undefined) return undefined
  return { ...resolved, nextText: applySurroundEdits(text, resolved.edits) }
}

function resolveSurroundEdits(text: string, cursor: number, change: VimSurroundChange): VimSurroundEdits | undefined {
  if (change.kind === 'surround-delete') return surroundDeleteEdits(text, cursor, change.target, change.count)
  if (change.kind === 'surround-change')
    return surroundChangeEdits(text, cursor, change.target, change.delimiter, change.count)
  const range =
    change.motion === 'line'
      ? surroundLineRange(text, cursor)
      : textMotion(text, cursor, change.motion, change.count, false, true)
  if (range === undefined) return undefined
  return surroundWrapEdits(range.start, range.end, change.delimiter)
}
