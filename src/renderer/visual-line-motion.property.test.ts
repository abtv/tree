import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { characterBoundaries } from '../domain/text-characters'
import { visualLineCursor } from './editor-dom'

describe('visual line motion invariants', () => {
  it('keeps the earliest nearest column across gaps and ties in ordered text', () => {
    fc.assert(
      fc.property(
        fc.array(fc.nat(100), { minLength: 1, maxLength: 120 }),
        fc.integer({ min: -10, max: 110 }),
        fc.nat(140),
        (columns, goal, incoming) => {
          const left = columns.toSorted((a, b) => a - b)
          const text = 'a'.repeat(left.length)
          const position = (offset: number) => ({ top: 0, left: left[offset]! })
          const distances = left.map((value) => Math.abs(value - goal))

          const result = visualLineCursor(text, { position, orderedText: text }, 0, 'down', goal, true)
          const measured = { position, orderedText: text, singleLine: { text, firstLeft: left[0] } }
          const fromBelow = visualLineCursor(text, measured, incoming, 'up', goal, true)

          expect(result).toBe(distances.indexOf(Math.min(...distances)))
          expect(fromBelow).toBe(result)
          const candidate = incoming % left.length
          const exact = visualLineCursor(text, measured, candidate, 'down', left[candidate]!, true)
          expect(exact).toBe(left.indexOf(left[candidate]!))
          expect(visualLineCursor(text, measured, 0, 'down', goal)).toBeUndefined()
        },
      ),
    )
  })

  it('lands on a whole character of the adjacent line, clamped to its available columns', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('a', ' ', 'Ж', '👩‍💻', 'é'), { minLength: 1, maxLength: 80 }),
        fc.integer({ min: 1, max: 12 }),
        fc.nat(100),
        fc.nat(20),
        fc.boolean(),
        fc.boolean(),
        (characters, columns, rawIndex, desiredColumn, down, reversed) => {
          const text = characters.join('')
          const boundaries = characterBoundaries(text).slice(0, -1)
          const index = rawIndex % boundaries.length
          const coordinate = (column: number) => (reversed ? columns - 1 - column : column) * 10
          const position = (offset: number) => {
            const character = boundaries.findLastIndex((boundary) => boundary <= offset)
            const column = character % columns
            return { top: Math.floor(character / columns) * 20, left: coordinate(column) }
          }
          const targetLine = Math.floor(index / columns) + (down ? 1 : -1)
          const result = visualLineCursor(
            text,
            { position },
            boundaries[index]!,
            down ? 'down' : 'up',
            desiredColumn * 10,
          )
          if (!reversed) {
            const ordered = visualLineCursor(
              text,
              { position, orderedText: text },
              boundaries[index]!,
              down ? 'down' : 'up',
              desiredColumn * 10,
            )

            expect(ordered).toBe(result)
          }

          if (targetLine < 0 || targetLine * columns >= boundaries.length) expect(result).toBeUndefined()
          else {
            const logicalColumn = reversed ? Math.max(0, columns - 1 - desiredColumn) : desiredColumn
            const expectedIndex = Math.min(
              targetLine * columns + Math.min(logicalColumn, columns - 1),
              boundaries.length - 1,
            )

            expect(result).toBe(boundaries[expectedIndex])
          }

          if (boundaries.length <= columns) {
            const geometry = { position, singleLine: { text, firstLeft: undefined } }
            const entry = visualLineCursor(text, geometry, 0, down ? 'down' : 'up', desiredColumn * 10, true)
            const distances = boundaries.map((_, column) => Math.abs(coordinate(column) - desiredColumn * 10))

            expect(entry).toBe(boundaries[distances.indexOf(Math.min(...distances))])
          }
        },
      ),
    )
  })
})
