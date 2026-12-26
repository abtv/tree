import fc from 'fast-check'
import { expect, it, vi } from 'vitest'
import {
  createOutlineInput,
  interruptOutline,
  lineOffset,
  outlineKey,
  outlineRow,
  selectOutlinePosition,
} from './outline-input'

const focus = { nodeId: 'row', token: 3, cursor: 1 }
const line = { key: 'row', offset: 1 }

// @requirement PRODUCT.md §27.6.1
it.each([
  ['a character inside the text', 'abcd', 2, 2],
  ['the end of the text', 'abcd', 4, 3],
  ['an offset past the text', 'abcd', 9, 3],
  ['a negative offset', 'abcd', -2, 0],
  ['the second half of an emoji', 'a🙂b', 2, 1],
  ['the line break that ends a line', 'ab\ncd', 2, 1],
  ['an empty line', 'ab\n\ncd', 3, 3],
  ['an empty text', '', 5, 0],
])('names the display line of %s by a character drawn on it', (_case, text, offset, expected) => {
  expect(lineOffset(text, offset)).toBe(expected)
})

// @requirement PRODUCT.md §27.6.1
it('names a line by the start of a character of the text, for any text and offset, and keeps that name', () => {
  const texts = fc.array(fc.constantFrom('a', ' ', '\n', '🙂', 'é'), { maxLength: 24 }).map((parts) => parts.join(''))

  fc.assert(
    fc.property(texts, fc.integer({ min: -4, max: 60 }), (text, offset) => {
      const named = lineOffset(text, offset)
      const starts = new Set<number>([0])
      let at = 0
      for (const character of text) {
        starts.add(at)
        at += character.length
      }

      expect(named).toBeGreaterThanOrEqual(0)
      expect(named).toBeLessThanOrEqual(text.length)
      expect(starts.has(named) || named === text.length).toBe(true)
      expect(lineOffset(text, named)).toBe(named)
      // A character of the text names its own line: no line break lies between it and the name.
      if (offset >= 0 && offset < text.length) expect(text.slice(named, offset)).not.toContain('\n')
    }),
  )
})

// @requirement PRODUCT.md §27.6.1
it('selects a line of the text in both editing modes and the empty view', () => {
  const end = { ...focus, cursor: 4 }
  const input = createOutlineInput()

  expect(outlineRow(input, focus, 'abcd', true, false)).toEqual({ mode: 'normal', position: line })
  expect(outlineRow(input, focus, 'abcd', false, false)).toEqual({ mode: 'standard', position: line })
  expect(outlineRow(input, end, 'a🙂b', false, false).position).toEqual({ key: 'row', offset: 3 })
  expect(outlineRow(input, end, 'a🙂b', true, false).position).toEqual({ key: 'row', offset: 3 })
  expect(outlineRow(input, end, '', true, true)).toEqual({ mode: 'empty', position: { key: 'row', offset: 0 } })
})

// @requirement PRODUCT.md §20.2.9
// @requirement PRODUCT.md §27.6
it('keeps an image return only for the current Normal focus', () => {
  const end = { ...focus, cursor: 4 }
  const image = { key: 'row', offset: 4, image: { returnOffset: 1 } }
  const input = selectOutlinePosition(createOutlineInput(), end.token, image, 'normal')

  const borrowed = outlineRow(interruptOutline(input, 'borrow'), end, 'abcd', true, false, true)

  expect(borrowed).toEqual({ mode: 'normal', position: image })
  expect(outlineRow(input, { ...end, token: 4 }, 'abcd', true, false, true).position.image).toBeUndefined()
  expect(outlineRow(input, end, 'abcd', false, false, true).position.image).toBeUndefined()
  expect(outlineRow(input, end, 'abcd', true, false, false).position.image).toBeUndefined()
  for (const next of [interruptOutline(input, 'navigate'), selectOutlinePosition(input, end.token, line, 'normal')])
    expect(outlineRow(next, end, 'abcd', true, false, true).position.image).toBeUndefined()
})

it('selects the sole image stop in Normal mode without a saved return, and no image in standard editing', () => {
  const input = createOutlineInput()
  const empty = { ...focus, cursor: 0 }

  expect(outlineRow(input, empty, '', true, false, true).position).toEqual({
    key: 'row',
    offset: 0,
    image: { returnOffset: undefined },
  })
  expect(outlineRow(input, empty, '', false, false, true).position).toEqual({ key: 'row', offset: 0 })
})

// @requirement PRODUCT.md §20.2.23
it('keeps an image return through whole-node selection only while focus stays on that row', () => {
  const end = { ...focus, cursor: 4 }
  const image = { key: 'row', offset: 4, image: { returnOffset: 1 } }
  const input = selectOutlinePosition(createOutlineInput(), end.token, { ...image, nodeAnchorId: 'row' }, 'visual-node')

  const selected = outlineRow(input, end, 'abcd', true, false, true)
  const exited = selectOutlinePosition(input, end.token, selected.position, 'normal')

  expect(selected.mode).toBe('visual-node')
  expect(outlineRow(exited, end, 'abcd', true, false, true).position).toEqual(image)
  expect(outlineRow(input, { ...focus, token: 4 }, 'abcd', true, false, true).mode).toBe('normal')
})

// @requirement PRODUCT.md §20.2.23
it('selects the image of a branch only where the row has no other stop, and never outside Vim', () => {
  const position = { key: 'row', offset: 1, nodeAnchorId: 'first' }
  const input = selectOutlinePosition(createOutlineInput(), focus.token, position, 'visual-node')
  const empty = { ...focus, cursor: 0 }

  expect(outlineRow(input, focus, 'abcd', true, false, true)).toEqual({ mode: 'visual-node', position })
  expect(outlineRow(input, empty, '', true, false, true).position.image).toEqual({ returnOffset: undefined })
  expect(outlineRow(input, empty, '', true, false).position.image).toBeUndefined()
  expect(outlineRow(createOutlineInput(), empty, '', true, false).position.image).toBeUndefined()
  expect(outlineRow(input, focus, 'abcd', false, false).mode).toBe('standard')
  expect(outlineRow(input, empty, '', true, true).mode).toBe('empty')
})

// @requirement PRODUCT.md §27.6
it('takes the mode of one key press through its placement and ends a selection only in Vim', () => {
  const place = vi.fn()
  const endSelection = vi.fn()

  const vim = outlineKey(createOutlineInput(), 'normal', place, endSelection)
  expect(vim.vim.mode).toBe('normal')
  expect(vim.standard).toBe(false)
  vim.vim.setMode('visual-node')
  expect(vim.vim.mode).toBe('visual-node')
  expect(endSelection).not.toHaveBeenCalled()
  vim.place(line)
  vim.vim.setMode('normal')
  expect(endSelection).toHaveBeenCalledOnce()
  vim.place(line)
  expect(place.mock.calls).toEqual([
    [line, 'visual-node'],
    [line, 'normal'],
  ])

  // Archive has no character Visual mode: asking for it leaves Normal mode.
  const visual = outlineKey(createOutlineInput(), 'normal', place, vi.fn())
  visual.vim.setMode('visual')
  expect(visual.vim.mode).toBe('normal')

  for (const mode of ['standard', 'empty'] as const) {
    const key = outlineKey(createOutlineInput(), mode, place, endSelection)
    key.vim.setMode('visual-node')
    key.vim.setMode('normal')
    key.place(line)
    expect(key.vim.mode).toBe('normal')
    expect(place).toHaveBeenLastCalledWith(line, mode)
  }
  expect(endSelection).toHaveBeenCalledOnce()
})

// @requirement PRODUCT.md §27.6
it('keeps the selected branches while a dialog borrows focus and drops an unfinished command', () => {
  const position = { key: 'row', offset: 1, nodeAnchorId: 'first' }
  const input = selectOutlinePosition(createOutlineInput(), focus.token, position, 'visual-node')
  input.commands.pending = { operator: 'd' }

  const borrowed = interruptOutline(input, 'borrow')

  expect(borrowed.commands.pending).toBeUndefined()
  expect(outlineRow(borrowed, focus, 'abcd', true, false)).toEqual({ mode: 'visual-node', position })
  expect(outlineRow(borrowed, { ...focus, token: 4 }, 'abcd', true, false)).toEqual({ mode: 'normal', position: line })
  expect(outlineRow(interruptOutline(borrowed, 'navigate'), focus, 'abcd', true, false).mode).toBe('normal')
})
