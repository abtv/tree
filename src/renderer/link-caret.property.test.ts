import fc from 'fast-check'
import { expect, it } from 'vitest'
import { normalCaretTarget } from './link-caret'

it('keeps every Normal caret target on exactly one character or the terminal position', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 200 }),
      fc.integer({ min: -5, max: 205 }),
      fc.boolean(),
      (textLength, position, hasAttachment) => {
        const target = normalCaretTarget('x'.repeat(textLength), position, hasAttachment)

        if (target.kind === 'block') {
          expect(target.start).toBeGreaterThanOrEqual(0)
          expect(target.end).toBe(target.start + 1)
          expect(target.end).toBeLessThanOrEqual(textLength)
        } else {
          expect(target.position).toBeGreaterThanOrEqual(0)
          expect(target.position).toBeLessThanOrEqual(textLength)
        }
      },
    ),
  )
})

it('never selects a character outside the link under the caret', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 200 }),
      fc.nat(199),
      fc.integer({ min: 1, max: 200 }),
      fc.boolean(),
      (textLength, linkStartSeed, linkLengthSeed, hasAttachment) => {
        const linkStart = linkStartSeed % textLength
        const linkLength = 1 + (linkLengthSeed % (textLength - linkStart))
        const link = { start: linkStart, end: linkStart + linkLength }
        const caret = link.start + (linkStartSeed % linkLength)
        const target = normalCaretTarget('x'.repeat(textLength), caret, hasAttachment)

        expect(target.kind).toBe('block')

        if (target.kind !== 'block') return

        expect(target.start).toBe(caret)
        expect(target.start).toBeGreaterThanOrEqual(link.start)
        expect(target.end).toBeLessThanOrEqual(link.end)
      },
    ),
  )
})
