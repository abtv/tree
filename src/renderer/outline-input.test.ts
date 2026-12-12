import { expect, it } from 'vitest'
import { createOutlineInput, interruptOutline, outlineMarks, outlineRow, selectOutlineText } from './outline-input'

const focus = { nodeId: 'row', token: 3, cursor: 1 }
const range = { key: 'row', anchor: 3, focus: 1 }

// @requirement PRODUCT.md §27.6
it('keeps only the anchor of the current Visual selection while a dialog borrows focus', () => {
  const input = selectOutlineText(createOutlineInput(), focus.token, range, 'visual')
  input.commands.pending = { operator: 'd', count: '2', motionCount: '' }

  const borrowed = interruptOutline(input, 'borrow')

  expect(borrowed.commands.pending).toBeUndefined()
  expect(outlineRow(borrowed, focus, 'abcd', true, false)).toEqual({ mode: 'visual', caret: range })
  expect(outlineRow(borrowed, { ...focus, token: 4 }, 'abcd', true, false)).toEqual({
    mode: 'normal',
    caret: { ...range, anchor: 1 },
  })
  expect(outlineRow(interruptOutline(borrowed, 'navigate'), focus, 'abcd', true, false).mode).toBe('normal')
})

// @requirement PRODUCT.md §27.6
it('bounds the range by the row and keeps a standard selection out of Vim and the empty view', () => {
  const end = { ...focus, cursor: 4 }
  const input = selectOutlineText(createOutlineInput(), end.token, { ...range, anchor: 0, focus: 4 }, 'standard')

  const standard = outlineRow(input, end, 'a🙂b', false, false)
  const normal = outlineRow(input, end, 'a🙂b', true, false)
  const empty = outlineRow(input, end, '', true, true)

  expect(outlineMarks(standard.mode, standard.caret, 'a🙂b')).toEqual([
    { start: 0, end: 4, className: 'row-selection' },
  ])
  expect(normal).toEqual({ mode: 'normal', caret: { key: 'row', anchor: 3, focus: 3 } })
  expect(empty.mode).toBe('empty')
  expect(outlineMarks(empty.mode, empty.caret, '')).toEqual([])
})
