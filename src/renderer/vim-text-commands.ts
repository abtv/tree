import { changeVimNumber } from '../domain/vim-number'
import {
  findCharacter,
  isWordMotion,
  lineEnd,
  lineFirstNonBlank,
  lineLastCharacter,
  lineStart,
  normalLineCursor,
  textObjectRange,
  vimPastePosition,
  wordMotionTarget,
} from './vim-editing'
import { caseEdits, type LinkedTextEdit, type LinkRange } from '../domain/document'
import type { VimFindCommand, VimTextChange } from './vim-keyboard-types'
import {
  characterBoundaries,
  characterIndexAtOffset,
  characterStart,
  moveCharacterOffset,
} from '../domain/text-characters'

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
 * finds and the whole-line `all`) act on the caret's logical line, as in Vim. Only `x`, which replays a
 * character Visual change, reads `characters` and may cross a line break. `operator` marks an operator
 * range, where a `w` that crosses a line break ends at the last word it moved over.
 */
export function textMotion(
  text: string,
  cursor: number,
  motion: string,
  characters = 1,
  changeWord = false,
  operator = false,
): TextMotionResult | undefined {
  let target = cursor
  let start = cursor
  let end: number
  if (motion.length === 2 && (motion[0] === 'i' || motion[0] === 'a') && isTextObjectKey(motion[1]!)) {
    const range = textObjectRange(text, cursor, motion[0], motion[1]!)
    if (range === undefined) return undefined
    return { target: range.start, start: range.start, end: range.end }
  }
  const first = lineStart(text, cursor)
  // `x` and `X` cover whole characters, so a joined emoji is deleted entirely and never split.
  if (motion === 'x') end = moveCharacterOffset(text, cursor, 1, characters)
  else if (motion === 'X') {
    start = cursor <= first ? cursor : moveCharacterOffset(text, cursor, -1)
    end = cursor
    target = start
  } else if (motion === 'all') {
    // `cc`, `S` and `guu` cover the caret's line.
    start = first
    end = lineEnd(text, cursor)
    target = start
  } else if (motion === '0' || motion === '^') {
    target = motion === '0' ? first : lineFirstNonBlank(text, cursor)
    start = Math.min(cursor, target)
    end = Math.max(cursor, target)
  } else if (motion === '$') {
    end = lineEnd(text, cursor)
    target = lineLastCharacter(text, end)
  } else if (motion === 'h') {
    target = Math.max(first, moveCharacterOffset(text, cursor, -1))
    start = target
    end = cursor
  } else if (motion === 'l') {
    // The caret stops on the line's last character, while `dl` there still deletes it.
    const last = lineEnd(text, cursor)
    end = Math.min(last, moveCharacterOffset(text, cursor, 1))
    target = Math.max(cursor, Math.min(end, lineLastCharacter(text, cursor)))
  } else if (isWordMotion(motion)) {
    // `cw` and `cW` on a nonblank change through the word end, like `ce` and `cE` (Vim's special case).
    const changeToEnd = changeWord && (motion === 'w' || motion === 'W') && /\S/u.test(text[cursor] ?? '')
    target = wordMotionTarget(text, cursor, motion, changeToEnd)
    // A backward word motion that cannot move must not start a change at the same position.
    if (target === cursor && (motion === 'ge' || (operator && (motion === 'b' || motion === 'B')))) return undefined
    start = Math.min(cursor, target)
    end = Math.max(cursor, target)
    // `e`, `E`, and `ge` are inclusive: the range also covers the character at its far end.
    if (motion === 'e' || motion === 'E' || motion === 'ge' || changeToEnd) end = moveCharacterOffset(text, end, 1)
    else if (operator && (motion === 'w' || motion === 'W')) {
      // Vim: an operator `w` whose last word ends a line stops at that word's end, not on the next line.
      const boundaries = characterBoundaries(text)
      let boundary = characterIndexAtOffset(boundaries, target)
      while (boundary > 0 && boundaries[boundary]! > cursor && /\s/u.test(text[boundaries[boundary - 1]!] ?? '')) {
        boundary -= 1
      }
      const wordEnd = boundaries[boundary]!
      if (text.slice(wordEnd, target).includes('\n')) {
        const lineBoundary = boundaries[characterIndexAtOffset(boundaries, lineEnd(text, cursor))]!
        end = wordEnd > cursor ? wordEnd : lineBoundary
      }
    }
    // Mutation triage: a motion is at most two characters, so removing the `^` anchor cannot make a
    // non-find motion match `[fFtT].`.
  } else if (/^;?[fFtT]./u.test(motion)) {
    const repeat = motion.startsWith(';')
    const find = repeat ? motion.slice(1) : motion
    const kind = find[0]
    const forward = kind === 'f' || kind === 't'
    // Vim without `;` in 'cpoptions': `;` or `,` repeating `t` or `T` skips the adjacent match, so the
    // repeat moves on instead of staying in front of the same character.
    const skipsAdjacent = repeat && (kind === 't' || kind === 'T')
    // Compute the skip from the original line, not from a position on an adjacent line.
    if (skipsAdjacent && !forward && cursor <= first) return undefined
    const origin = skipsAdjacent ? moveCharacterOffset(text, cursor, forward ? 1 : -1) : cursor
    if (skipsAdjacent && forward && origin >= lineEnd(text, cursor)) return undefined
    const found = findCharacter(
      text,
      origin,
      find.slice(1),
      // Mutation triage: `findCharacter` treats any direction other than `'forward'` as backward.
      forward ? 'forward' : 'backward',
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
      /** Exact ranges for a case change or a replay that edits separate spans. */
      edits?: LinkedTextEdit[]
    }

export function calculateTextChange(
  text: string,
  cursor: number,
  change: VimTextChange,
  replay = false,
  links: readonly LinkRange[] = [],
): CalculatedTextChange | undefined {
  let edits: LinkedTextEdit[] | undefined
  let projectedText: string | undefined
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
    const range = textMotion(text, cursor, change.motion, change.characters, change.kind === 'change', true)
    if (range === undefined) return undefined
    start = range.start
    end = range.end
    if (change.kind === 'yank') {
      return { kind: 'yank', start, ...(start === end ? {} : { registerText: text.slice(start, end) }) }
    }
    inserted = change.insertedText ?? ''
    nextCursor = start + Math.max(0, inserted.length - 1)
  } else if (change.kind === 'replace') {
    // `r` replaces one whole character, and never the line break, as in Vim.
    end = moveCharacterOffset(text, cursor, 1)
    if (end === cursor || end > lineEnd(text, cursor)) return undefined
    inserted = change.character
  } else if (change.kind === 'substitute') {
    end = Math.min(lineEnd(text, cursor), moveCharacterOffset(text, cursor, 1))
    inserted = change.insertedText ?? ''
    nextCursor = start + Math.max(0, inserted.length - 1)
  } else if (change.kind === 'insert') {
    start = insertPosition(text, cursor, change.entry)
    end = start
    inserted = change.insertedText ?? ''
    nextCursor = start + Math.max(0, inserted.length - 1)
  } else if (change.kind === 'paste') {
    start = vimPastePosition(text, cursor, change.after)
    end = start
    inserted = change.text
    // `gp` and `gP` leave the caret on the character after the text; the Normal caret clamps it.
    nextCursor = start + inserted.length - (change.past === true ? 0 : 1)
  } else if (change.kind === 'overwrite') {
    // `replaced` counts whole characters, so a repeat never splits an emoji it overwrites.
    end = change.replaced > 0 ? moveCharacterOffset(text, cursor, 1, change.replaced) : cursor
    inserted = change.text
    nextCursor = cursor + (inserted === '' ? 0 : characterStart(inserted, inserted.length - 1))
    // Mutation triage: `case` is the last arm of an exhaustive union, so only `case` reaches it.
  } else if (change.kind === 'case') {
    if (change.motion === undefined) end = Math.min(lineEnd(text, cursor), moveCharacterOffset(text, cursor, 1))
    else {
      const range = textMotion(text, cursor, change.motion, change.characters, false, true)
      if (range === undefined) return undefined
      start = range.start
      end = range.end
    }
    if (start === end) return undefined
    edits = caseEdits(text, links, start, end, change.mode)
    projectedText = applyTextEdits(text, edits)
    inserted = projectedText.slice(start, projectedText.length - (text.length - end))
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
      // Project the typing splice from the shortened baseline back into the original text.
      // Keeping both ranges preserves any intervening hyperlink.
      const offset = position < start ? 0 : end - start
      const typing = { start: position + offset, end: after + offset, inserted }
      const removal = { start, end, inserted: '' }
      edits = position < start ? [typing, removal] : [removal, typing]
      projectedText = applyTextEdits(text, edits)
    }
  }
  const nextText = projectedText ?? text.slice(0, start) + inserted + text.slice(end)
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
    ...(edits === undefined ? {} : { edits }),
  }
}

/** Apply an ordered list of disjoint text edits, leaving the unedited spans in place. */
export function applyTextEdits(text: string, edits: readonly LinkedTextEdit[]): string {
  let output = ''
  let consumed = 0
  for (const edit of edits) {
    output += text.slice(consumed, edit.start) + edit.inserted
    consumed = edit.end
  }
  return output + text.slice(consumed)
}
