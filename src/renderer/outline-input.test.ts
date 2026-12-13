import { expect, it } from 'vitest'
import { createOutlineInput, interruptOutline, outlineMarks, outlineRow, selectOutlineText } from './outline-input'

const focus = { nodeId: 'row', token: 3, cursor: 1 }
const range = { key: 'row', anchor: 3, focus: 1 }

// @requirement PRODUCT.md §20.2.9
// @requirement PRODUCT.md §27.6
it('keeps an image return only for the current Normal focus and hides the text caret', () => {
  const end = { ...focus, cursor: 4 }
  const image = { key: 'row', anchor: 4, focus: 4, image: { returnCursor: 1 } }
  const input = selectOutlineText(createOutlineInput(), end.token, image, 'normal')

  const borrowed = outlineRow(interruptOutline(input, 'borrow'), end, 'abcd', true, false, true)

  expect(borrowed.caret).toEqual(image)
  expect(outlineMarks(borrowed.mode, borrowed.caret, 'abcd')).toEqual([])
  expect(outlineRow(input, { ...end, token: 4 }, 'abcd', true, false, true).caret.image).toBeUndefined()
  expect(outlineRow(input, end, 'abcd', false, false, true).caret.image).toBeUndefined()
  expect(outlineRow(input, end, 'abcd', true, false, false).caret.image).toBeUndefined()
  for (const next of [
    interruptOutline(input, 'navigate'),
    selectOutlineText(input, end.token, range, 'normal'),
    selectOutlineText(input, end.token, range, 'visual'),
  ])
    expect(outlineRow(next, end, 'abcd', true, false, true).caret.image).toBeUndefined()
})

it('selects the sole image stop in Normal mode without a saved return', () => {
  const input = createOutlineInput()
  const row = outlineRow(input, { ...focus, cursor: 0 }, '', true, false, true)

  expect(row.caret.image).toEqual({ returnCursor: undefined })
  expect(outlineMarks(row.mode, row.caret, '')).toEqual([])
})

// @requirement PRODUCT.md §20.2.23
it('keeps an image return through whole-node selection only while focus stays on that row', () => {
  const image = { ...focus, cursor: 4 }
  const caret = { key: 'row', anchor: 4, focus: 4, image: { returnCursor: 1 } }
  const input = selectOutlineText(createOutlineInput(), image.token, { ...caret, nodeAnchorId: 'row' }, 'visual-node')

  const selected = outlineRow(input, image, 'abcd', true, false, true)
  const exited = selectOutlineText(input, image.token, selected.caret, 'normal')

  expect(selected.mode).toBe('visual-node')
  expect(outlineRow(exited, image, 'abcd', true, false, true).caret).toEqual(caret)
  expect(outlineRow(input, { ...focus, token: 4 }, 'abcd', true, false, true).mode).toBe('normal')
})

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
