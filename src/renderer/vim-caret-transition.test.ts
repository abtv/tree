import { describe, expect, it } from 'vitest'
import {
  characterCaretTransition,
  editCaretTransition,
  focusCaretTransition,
  horizontalCaretTransition,
  normalCaretTransition,
  pointerCaretTransition,
  pointerCellTransition,
  pointerSelectionTransition,
  sameNodeImageTransition,
  verticalCaretTransition,
  visualExitCaret,
} from './vim-caret-transition'

describe('Vim caret transitions', () => {
  // @requirement PRODUCT.md §4.3
  it('normalizes a restored text caret inside an emoji to its complete character', () => {
    const caret = { cursor: 2, imageActive: false }

    expect(characterCaretTransition(caret, 'A🚀')).toEqual({ cursor: 1, imageActive: false })
  })

  // @requirement PRODUCT.md §4.3
  it('normalizes the saved image return without moving the active image caret', () => {
    const caret = { cursor: 3, imageActive: true, imageTextReturnCursor: 2 }
    const normalized = characterCaretTransition(caret, 'A🚀')

    expect(normalized).toEqual({ cursor: 3, imageActive: true, imageTextReturnCursor: 1 })
    expect(horizontalCaretTransition(normalized, 'left', 1, 'A🚀', true)).toEqual({
      cursor: 1,
      imageActive: false,
    })
  })

  // @requirement PRODUCT.md §4.3
  it('discards a saved text return when an attached node becomes image-only', () => {
    const caret = { cursor: 0, imageActive: true, imageTextReturnCursor: 2 }

    expect(characterCaretTransition(caret, '')).toEqual({
      cursor: 0,
      imageActive: true,
      imageTextReturnCursor: undefined,
    })
  })

  it('preserves an already normalized caret instead of publishing a new state', () => {
    const caret = { cursor: 3, imageActive: true, imageTextReturnCursor: 1 }

    expect(characterCaretTransition(caret, 'A🚀')).toBe(caret)
  })

  // @requirement PRODUCT.md §4.3
  it('counts complete emoji and restores the complete final character from an attached image', () => {
    const text = 'A🚀👩‍💻'
    const rocket = horizontalCaretTransition({ cursor: 0, imageActive: false }, 'right', 1, text, true)

    expect(rocket.cursor).toBe(1)

    const woman = horizontalCaretTransition(rocket, 'right', 1, text, true)

    expect(woman.cursor).toBe(3)

    const image = horizontalCaretTransition(woman, 'right', 1, text, true)

    expect(image).toEqual({ cursor: text.length, imageActive: true, imageTextReturnCursor: 3 })
    expect(horizontalCaretTransition(image, 'left', 1, text, true)).toEqual({ cursor: 3, imageActive: false })
    expect(horizontalCaretTransition(image, 'left', 2, text, true)).toEqual({ cursor: 1, imageActive: false })
    expect(horizontalCaretTransition({ cursor: 0, imageActive: false }, 'right', 99, text, false).cursor).toBe(3)
  })
  it('saves the last traversed text character on a counted image entry and restores it', () => {
    const image = horizontalCaretTransition({ cursor: 0, imageActive: false }, 'right', 99, 'x'.repeat(3), true)

    expect(image).toEqual({ cursor: 3, imageActive: true, imageTextReturnCursor: 2 })
    expect(horizontalCaretTransition(image, 'left', 2, 'x'.repeat(3), true)).toEqual({ cursor: 1, imageActive: false })
  })

  it('preserves the return position on repeated image-boundary motions', () => {
    const image = sameNodeImageTransition({ cursor: 1, imageActive: false }, 'enter', 3)

    expect(horizontalCaretTransition(image, 'right', 5, 'x'.repeat(3), true)).toEqual(image)
    expect(sameNodeImageTransition(image, 'exit', 3)).toEqual({ cursor: 1, imageActive: false })
  })

  it('keeps an image-only node on its sole character', () => {
    for (const direction of ['left', 'right'] as const) {
      expect(horizontalCaretTransition({ cursor: 0, imageActive: true }, direction, 10, 'x'.repeat(0), true)).toEqual({
        cursor: 0,
        imageActive: true,
        imageTextReturnCursor: undefined,
      })
    }
  })

  it('clamps ordinary text at both ends', () => {
    expect(horizontalCaretTransition({ cursor: 0, imageActive: false }, 'left', 5, 'x'.repeat(3), false)).toEqual({
      cursor: 0,
      imageActive: false,
    })
    expect(horizontalCaretTransition({ cursor: 2, imageActive: false }, 'right', 5, 'x'.repeat(3), false)).toEqual({
      cursor: 2,
      imageActive: false,
    })
  })

  it('round trips between a non-final text position and its image with vertical keys', () => {
    const text = { cursor: 1, imageActive: false }
    const entered = verticalCaretTransition(text, 'down', 4, true, true)

    expect(entered).toEqual({
      caret: { cursor: 4, imageActive: true, imageTextReturnCursor: 1 },
      crossNode: false,
      focusCursor: 4,
    })
    expect(verticalCaretTransition(entered.caret, 'up', 4, true, true).caret).toEqual({
      cursor: 1,
      imageActive: false,
    })
  })

  it('crosses to another node at the caret position unless leaving an image downward', () => {
    expect(verticalCaretTransition({ cursor: 2, imageActive: false }, 'down', 5, false, true)).toEqual({
      caret: { cursor: 2, imageActive: false },
      crossNode: true,
      focusCursor: 2,
    })
    expect(verticalCaretTransition({ cursor: 2, imageActive: false }, 'up', 5, true, true).focusCursor).toBe(2)
  })

  it('clamps a stale image return position to the last text character on exit', () => {
    expect(sameNodeImageTransition({ cursor: 3, imageActive: true, imageTextReturnCursor: 9 }, 'exit', 3)).toEqual({
      cursor: 2,
      imageActive: false,
    })
  })

  it('preserves an image-only caret and return position at vertical no-op boundaries', () => {
    const image = { cursor: 3, imageActive: true, imageTextReturnCursor: 1 }
    const step = verticalCaretTransition(image, 'down', 3, true, false)

    expect(step.caret).toBe(image)
    expect(step.crossNode).toBe(false)
    expect(focusCaretTransition(image, 0, 3, true, false)).toBe(image)

    const onlyImage = { cursor: 0, imageActive: true }

    expect(verticalCaretTransition(onlyImage, 'up', 0, true, false).caret).toBe(onlyImage)
  })

  it('transfers authority across nodes and never carries the previous image return position', () => {
    const oldImage = { cursor: 4, imageActive: true, imageTextReturnCursor: 1 }

    expect(verticalCaretTransition(oldImage, 'down', 4, true, true).focusCursor).toBe(0)
    expect(focusCaretTransition(oldImage, 2, 5, false, true)).toEqual({
      cursor: 2,
      imageActive: false,
      imageTextReturnCursor: undefined,
    })
    expect(focusCaretTransition(oldImage, 2, 5, true, true, true)).toEqual({
      cursor: 5,
      imageActive: true,
      imageTextReturnCursor: 2,
    })
  })

  it('keeps the return position of an image entered from below on the last text character', () => {
    const text = { cursor: 0, imageActive: false }

    for (const focusCursor of [5, 9]) {
      expect(focusCaretTransition(text, focusCursor, 5, true, true, true)).toEqual({
        cursor: 5,
        imageActive: true,
        imageTextReturnCursor: 4,
      })
    }
  })

  it('treats pointer placement as a new caret intent on the selected node', () => {
    const image = { cursor: 4, imageActive: true, imageTextReturnCursor: 1 }

    expect(pointerCaretTransition(image, 2, 4, true)).toEqual({
      cursor: 2,
      imageActive: false,
      imageTextReturnCursor: undefined,
    })
    expect(pointerCaretTransition(image, 4, 4, true)).toEqual({
      cursor: 4,
      imageActive: true,
      imageTextReturnCursor: undefined,
    })
  })

  // @requirement PRODUCT.md §20.2.6
  it.each([
    ['forward drag', 'abcdef', { anchor: 1, focus: 4 }, { mode: 'visual', anchor: 1, focus: 3 }],
    ['backward drag', 'abcdef', { anchor: 4, focus: 1 }, { mode: 'visual', anchor: 3, focus: 1 }],
    ['one character', 'abcdef', { anchor: 2, focus: 3 }, { mode: 'visual', anchor: 2, focus: 2 }],
    ['collapsed click', 'abcdef', { anchor: 2, focus: 2 }, { mode: 'normal' }],
    ['emoji at the active end', 'A🚀b', { anchor: 0, focus: 3 }, { mode: 'visual', anchor: 0, focus: 1 }],
    ['emoji at the anchored end', 'A🚀b', { anchor: 3, focus: 0 }, { mode: 'visual', anchor: 1, focus: 0 }],
    [
      'combining accent at the active end',
      'Ae\u0301',
      { anchor: 0, focus: 3 },
      { mode: 'visual', anchor: 0, focus: 1 },
    ],
    ['joined emoji at the anchored end', 'A👩‍💻', { anchor: 6, focus: 0 }, { mode: 'visual', anchor: 1, focus: 0 }],
  ] as const)(
    'turns the selection a pointer press leaves into Visual endpoints: %s',
    (_case, text, selection, expected) => {
      expect(pointerSelectionTransition(text, selection)).toEqual(expected)
    },
  )

  // @requirement PRODUCT.md §20.2.6
  it.each([
    ['a press released on its own character', 'abcdef', 2, 2, { mode: 'normal', cursor: 2, anchorBoundary: 2 }],
    ['a forward drag', 'abcdef', 1, 3, { mode: 'visual', anchor: 1, focus: 3, anchorBoundary: 1, focusBoundary: 4 }],
    ['a backward drag', 'abcdef', 3, 1, { mode: 'visual', anchor: 3, focus: 1, anchorBoundary: 4, focusBoundary: 1 }],
    [
      'the next character',
      'abcdef',
      2,
      3,
      { mode: 'visual', anchor: 2, focus: 3, anchorBoundary: 2, focusBoundary: 4 },
    ],
    [
      'a joined emoji under the pointer',
      'A👩‍💻b',
      0,
      1,
      { mode: 'visual', anchor: 0, focus: 1, anchorBoundary: 0, focusBoundary: 6 },
    ],
    [
      'a joined emoji pressed before a backward drag',
      'A👩‍💻b',
      1,
      0,
      { mode: 'visual', anchor: 1, focus: 0, anchorBoundary: 6, focusBoundary: 0 },
    ],
    ['empty text', '', 0, 0, { mode: 'normal', cursor: 0, anchorBoundary: 0 }],
  ] as const)(
    'includes the characters under the press and the pointer for %s',
    (_case, text, pressCell, pointerCell, expected) => {
      expect(pointerCellTransition(text, pressCell, pointerCell)).toEqual(expected)
    },
  )

  // @requirement PRODUCT.md §20.2.33
  describe('normalCaretTransition', () => {
    it.each([
      { place: 'inside the text', text: 'abc', caret: 1, cursor: 1 },
      { place: 'the end of the text', text: 'ab', caret: 2, cursor: 1 },
      { place: 'the end of a final emoji', text: 'a🚀', caret: 3, cursor: 1 },
      { place: 'the end of an inner line', text: 'ab\ncd', caret: 2, cursor: 1 },
      { place: 'the end of an inner line with a final emoji', text: 'a🚀\ncd', caret: 3, cursor: 1 },
      { place: 'an empty inner line', text: 'ab\n\ncd', caret: 3, cursor: 3 },
      { place: 'the end of a text that ends with a line break', text: 'ab\n', caret: 3, cursor: 1 },
      { place: 'an empty text', text: '', caret: 0, cursor: 0 },
    ])('rests on a character for a caret at $place', ({ text, caret, cursor }) => {
      expect(normalCaretTransition({ cursor: caret, imageActive: false }, text)).toEqual({
        cursor,
        imageActive: false,
      })
    })

    it('keeps an image caret with its return position', () => {
      const onImage = { cursor: 3, imageActive: true, imageTextReturnCursor: 1 }

      expect(normalCaretTransition(onImage, 'abc')).toBe(onImage)
    })
  })

  // @requirement PRODUCT.md §20.2.6
  describe('visualExitCaret', () => {
    it.each([
      { at: 'active-end', cursor: 1 },
      { at: 'start', cursor: 1 },
    ] as const)('leaves a backward range at its first character for $at', ({ at, cursor }) => {
      expect(visualExitCaret({ anchor: 3, focus: 1 }, at, 4, true)).toEqual({ cursor, imageActive: false })
    })

    it.each([
      { at: 'active-end', cursor: 3 },
      { at: 'start', cursor: 1 },
    ] as const)('leaves a forward range on text for $at', ({ at, cursor }) => {
      expect(visualExitCaret({ anchor: 1, focus: 3 }, at, 4, true)).toEqual({ cursor, imageActive: false })
    })

    it('returns to the image from a range that never left it', () => {
      expect(visualExitCaret({ anchor: 4, focus: 4 }, 'active-end', 4, true)).toMatchObject({
        cursor: 4,
        imageActive: true,
      })
      expect(visualExitCaret({ anchor: 0, focus: 0 }, 'start', 0, false)).toEqual({ cursor: 0, imageActive: false })
    })
  })

  describe('editCaretTransition', () => {
    it('lands on text after an edit that leaves the caret on text', () => {
      expect(editCaretTransition({ cursor: 3, imageActive: false }, 1, 3, true)).toEqual({
        cursor: 1,
        imageActive: false,
      })
    })

    it('records a fresh return position when an edit first lands the caret on the image', () => {
      expect(editCaretTransition({ cursor: 2, imageActive: false }, 3, 3, true)).toEqual({
        cursor: 3,
        imageActive: true,
        imageTextReturnCursor: 2,
      })
    })

    it('drops the return position when an edit moves the caret from the image back onto text', () => {
      const onImage = { cursor: 3, imageActive: true, imageTextReturnCursor: 1 }

      expect(editCaretTransition(onImage, 0, 3, true)).toEqual({ cursor: 0, imageActive: false })
    })

    it('preserves a saved return position across a true no-op while already on the image', () => {
      const onImage = { cursor: 3, imageActive: true, imageTextReturnCursor: 1 }

      expect(editCaretTransition(onImage, 3, 3, true)).toBe(onImage)
    })

    it('recomputes a fresh return position when a mutation still leaves the caret on the image', () => {
      const onImage = { cursor: 4, imageActive: true, imageTextReturnCursor: 1 }

      expect(editCaretTransition(onImage, 2, 2, true)).toEqual({
        cursor: 2,
        imageActive: true,
        imageTextReturnCursor: 1,
      })
    })
  })
})
