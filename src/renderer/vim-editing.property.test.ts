import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { findCharacter, wordMotionTarget, textObjectRange } from './vim-editing'
import { imageTextReturnCursor, moveCharacterCursor } from './vim-editing'
import { calculateTextChange, normalEditCursor, textMotion } from './vim-text-commands'
import { propertyRuns } from '../test/property-runs'

describe('Vim character-find invariants', () => {
  // @requirement PRODUCT.md §20.2.9
  it('finds distinct occurrences strictly beyond the starting cursor without wrapping', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('a', 'b', 'c'), { maxLength: 80 }),
        fc.nat(80),
        fc.constantFrom('a', 'b', 'c'),
        fc.constantFrom('forward', 'backward'),
        fc.integer({ min: 1, max: 10 }),
        (characters, rawCursor, character, direction, count) => {
          const text = characters.join('')
          const cursor = Math.min(rawCursor, text.length)
          const matches = characters.flatMap((value, index) =>
            value === character && (direction === 'forward' ? index > cursor : index < cursor) ? [index] : [],
          )
          if (direction === 'backward') matches.reverse()

          expect(findCharacter(text, cursor, character, direction, count)).toBe(matches[count - 1])
        },
      ),
      { numRuns: propertyRuns(300) },
    )
  })
})

describe('Vim character-cursor invariants with attachments', () => {
  it('never records a text return position for an image-only node', () => {
    fc.assert(
      fc.property(fc.nat(1000), (count) => {
        expect(imageTextReturnCursor(0, count + 1, 'x'.repeat(0))).toBeUndefined()
      }),
    )
  })

  it('records a valid final text position when a counted motion reaches the image', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 256 }),
        fc.nat(1000),
        fc.integer({ min: 1, max: 1000 }),
        (length, arbitraryCursor, count) => {
          const cursor = arbitraryCursor % length
          if (moveCharacterCursor(cursor, 'right', 'x'.repeat(length), true, count) !== length) return

          const restored = imageTextReturnCursor(cursor, count, 'x'.repeat(length))

          expect(restored).toBeGreaterThanOrEqual(cursor)
          expect(restored).toBeLessThan(length)
          expect(restored).toBe(length - 1)
        },
      ),
    )
  })

  it('keeps horizontal movement within text and the optional terminal image character', () => {
    fc.assert(
      fc.property(
        fc.nat(256),
        fc.nat(256),
        fc.boolean(),
        fc.integer({ min: 1, max: 300 }),
        (length, cursor, hasImage, count) => {
          const maximum = hasImage ? length : Math.max(0, length - 1)
          const start = Math.min(cursor, maximum)

          const right = moveCharacterCursor(start, 'right', 'x'.repeat(length), hasImage, count)
          const left = moveCharacterCursor(start, 'left', 'x'.repeat(length), hasImage, count)

          expect(right).toBeGreaterThanOrEqual(0)
          expect(right).toBeLessThanOrEqual(maximum)
          expect(left).toBeGreaterThanOrEqual(0)
          expect(left).toBeLessThanOrEqual(maximum)
          expect(moveCharacterCursor(maximum, 'right', 'x'.repeat(length), hasImage)).toBe(maximum)
          expect(moveCharacterCursor(0, 'left', 'x'.repeat(length), hasImage)).toBe(0)
          if (hasImage && length > 0) {
            expect(moveCharacterCursor(length - 1, 'right', 'x'.repeat(length), true)).toBe(length)
            expect(moveCharacterCursor(length, 'left', 'x'.repeat(length), true)).toBe(length - 1)
          }
        },
      ),
    )
  })

  it('keeps edited cursors on a text character or the terminal image', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('a', 'B', 'c'), { minLength: 1, maxLength: 80 }).map((parts) => parts.join('')),
        fc.boolean(),
        (text, hasImage) => {
          const cursor = text.length - 1
          const deleted = calculateTextChange(text, cursor, { kind: 'delete', motion: 'x', count: 1 })
          const toggled = calculateTextChange(text, cursor, { kind: 'case', mode: 'toggle', count: 1 })
          if (deleted === undefined || deleted.kind !== 'edit' || toggled === undefined || toggled.kind !== 'edit')
            throw new Error('The final text character must be editable')
          const deletionCursor = normalEditCursor(deleted.nextCursor, deleted.nextText.length, hasImage)
          const caseCursor = normalEditCursor(toggled.nextCursor, toggled.nextText.length, hasImage)

          expect(deletionCursor).toBe(hasImage ? deleted.nextText.length : Math.max(0, deleted.nextText.length - 1))
          expect(caseCursor).toBe(hasImage ? toggled.nextText.length : toggled.nextText.length - 1)
        },
      ),
    )
  })

  it('replays deletion-only Insert edits at the Escape-relative caret', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('a', 'b', 'c'), { minLength: 2, maxLength: 80 }).map((parts) => parts.join('')),
        fc.nat(),
        (text, arbitraryCursor) => {
          const cursor = 1 + (arbitraryCursor % (text.length - 1))
          const replayed = calculateTextChange(
            text,
            cursor,
            { kind: 'insert', entry: 'i', insertedText: '', insertOffset: 0, deleteCount: 1 },
            true,
          )
          if (replayed === undefined || replayed.kind !== 'edit') throw new Error('The replay must edit text')

          expect(normalEditCursor(replayed.nextCursor, replayed.nextText.length, false)).toBe(cursor - 1)
        },
      ),
    )
  })
})

describe('Vim word-motion invariants', () => {
  // @requirement PRODUCT.md §4.3
  it('keeps counted word motions and word objects on complete visible characters', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('x', 'é', '𐐷', '👩‍💻', '1️⃣', '.', ' ', '\n'), { minLength: 1, maxLength: 40 }),
        fc.nat(),
        fc.integer({ min: 1, max: 12 }),
        (characters, arbitraryCursor, count) => {
          const text = characters.join('')
          const boundaries = [0]
          for (const character of characters) boundaries.push(boundaries.at(-1)! + character.length)
          const cursor = boundaries[arbitraryCursor % characters.length]!

          for (const motion of ['w', 'W', 'b', 'B', 'e', 'E', 'ge', 'iw', 'iW', 'aw', 'aW']) {
            const range = textMotion(text, cursor, motion, count, false, true)
            if (range === undefined) continue
            expect(boundaries).toContain(range.target)
            expect(boundaries).toContain(range.start)
            expect(boundaries).toContain(range.end)
            expect(range.end).toBeGreaterThanOrEqual(range.start)
          }
        },
      ),
      { numRuns: propertyRuns(300) },
    )
  })

  it('keeps every cursor within the node and moves in the requested direction', () => {
    fc.assert(
      fc.property(fc.string(), fc.nat(), (text, arbitraryCursor) => {
        const cursor = Math.min(arbitraryCursor, Math.max(0, text.length - 1))

        const forward = wordMotionTarget(text, cursor, 'w')
        const backward = wordMotionTarget(text, cursor, 'b')
        const end = wordMotionTarget(text, cursor, 'e')
        const wordForward = wordMotionTarget(text, cursor, 'W')
        const wordBackward = wordMotionTarget(text, cursor, 'B')
        const wordEnd = wordMotionTarget(text, cursor, 'E')
        const previousEnd = wordMotionTarget(text, cursor, 'ge')

        expect(forward).toBeGreaterThanOrEqual(cursor)
        expect(forward).toBeLessThanOrEqual(text.length)
        expect(backward).toBeGreaterThanOrEqual(0)
        expect(backward).toBeLessThanOrEqual(cursor)
        expect(end).toBeGreaterThanOrEqual(0)
        expect(end).toBeLessThanOrEqual(Math.max(0, text.length - 1))
        expect(wordForward).toBeGreaterThanOrEqual(cursor)
        expect(wordForward).toBeLessThanOrEqual(text.length)
        expect(wordBackward).toBeGreaterThanOrEqual(0)
        expect(wordBackward).toBeLessThanOrEqual(cursor)
        expect(wordEnd).toBeGreaterThanOrEqual(0)
        expect(wordEnd).toBeLessThanOrEqual(Math.max(0, text.length - 1))
        expect(previousEnd).toBeGreaterThanOrEqual(0)
        expect(previousEnd).toBeLessThanOrEqual(cursor)
      }),
    )
  })
})

describe('Vim text-object invariants', () => {
  // @requirement PRODUCT.md §20.2.17
  it('matches the word-run contract for inner and around counts at arbitrary positions', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('alpha', 'βeta', '...', '_id', '  ', '\t'), { minLength: 1, maxLength: 12 }),
        fc.nat(100),
        fc.constantFrom('w', 'W'),
        fc.constantFrom('i' as const, 'a' as const),
        fc.integer({ min: 1, max: 20 }),
        (parts, cursorSeed, object, modifier, count) => {
          const text = parts.join('')
          const cursor = cursorSeed % text.length
          const pattern = object === 'W' ? /\s+|\S+/gu : /\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]+/gu
          const runs = Array.from(text.matchAll(pattern), (match) => ({
            start: match.index,
            end: match.index + match[0].length,
            space: /^\s/u.test(match[0]),
          }))
          const first = runs.findIndex((run) => run.start <= cursor && cursor < run.end)
          const candidates = runs.slice(first).filter((run) => modifier === 'i' || !run.space)
          const last = candidates[count - 1]
          let expected: { start: number; end: number } | undefined
          if (last !== undefined) {
            let start = runs[first]!.start
            let end = last.end
            if (modifier === 'a' && !runs[first]!.space) {
              const trailing = runs.find((run) => run.start === end && run.space)
              if (trailing !== undefined) end = trailing.end
              else if (runs[first - 1]?.space === true) start = runs[first - 1]!.start
            }
            expected = { start, end }
          }

          expect(textObjectRange(text, cursor, modifier, object, count)).toEqual(expected)
        },
      ),
      { numRuns: propertyRuns(500) },
    )
  })

  it('keeps each selected range inside its node and inner ranges inside around ranges', () => {
    fc.assert(
      fc.property(
        fc.string(),
        fc.nat(),
        fc.constantFrom('w', 'W', '"', "'", '`', '(', '[', '{', '<'),
        fc.integer({ min: 1, max: 3 }),
        (text, cursor, object, count) => {
          const inner = textObjectRange(text, cursor, 'i', object, count)
          const around = textObjectRange(text, cursor, 'a', object, count)
          for (const range of [inner, around]) {
            if (range === undefined) continue

            expect(range.start).toBeGreaterThanOrEqual(0)
            expect(range.end).toBeGreaterThanOrEqual(range.start)
            expect(range.end).toBeLessThanOrEqual(text.length)
          }

          if (inner !== undefined && around !== undefined) {
            expect(inner.start).toBeGreaterThanOrEqual(around.start)
            expect(inner.end).toBeLessThanOrEqual(around.end)
          }
        },
      ),
    )
  })
})
