import { expect, it } from 'vitest'
import fc from 'fast-check'
import { propertyRuns } from '../test/property-runs'
import { CompletionController } from './completion-controller'

// @requirement PRODUCT.md §20.12
it('retains literal emoji fragments and bounds selection across arbitrary popup navigation', () => {
  fc.assert(
    fc.property(fc.constantFrom(':roc', ':ma', ':woman_techn'), fc.array(fc.constantFrom(-1, 1)), (text, commands) => {
      const assist = new CompletionController()

      assist.edit('n', text, text.length, () => [])
      const count = assist.popup!.suggestions.length
      let selected = 0
      for (const direction of commands) {
        assist.move(direction as -1 | 1)
        selected = (selected + direction + count) % count

        expect(assist.popup).toMatchObject({ text, start: 0, end: text.length, selected })
      }

      assist.close()
      assist.observe('n', text, text.length, text.length, true)

      expect(assist.popup).toBeUndefined()
    }),
    { numRuns: propertyRuns(500) },
  )
})

// @requirement PRODUCT.md §20.12
it('never reopens a dismissed popup through arbitrary observation and navigation sequences', () => {
  fc.assert(
    fc.property(fc.array(fc.integer({ min: -1, max: 1 })), (commands) => {
      const assist = new CompletionController()
      assist.edit('n', ':rocke', 6, () => [])
      const count = assist.popup!.suggestions.length
      let selected = 0
      for (const direction of commands) {
        if (direction === 0) assist.observe('n', ':rocke', 6, 6, true)
        else {
          assist.move(direction as -1 | 1)
          selected = (selected + direction + count) % count
        }

        expect(assist.popup?.selected).toBe(selected)
      }
      assist.close()
      for (const direction of commands) {
        if (direction === 0) assist.observe('n', ':rocke', 6, 6, true)
        else assist.move(direction as -1 | 1)

        expect(assist.popup).toBeUndefined()
      }
    }),
    { numRuns: propertyRuns(500) },
  )
})
