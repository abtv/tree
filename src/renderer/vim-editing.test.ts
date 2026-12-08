import { describe, expect, it } from 'vitest'
import {
  findCharacter,
  wordMotionTarget,
  firstNonWhitespace,
  imageTextReturnCursor,
  isWordMotion,
  lineFirstNonBlank,
  lineLastCharacter,
  normalLineCursor,
  isImageCaretCursor,
  moveCharacterCursor,
  textObjectRange,
  vimPastePosition,
} from './vim-editing'

// @requirement PRODUCT.md §20.2.9
describe('Vim image character positions (PRODUCT §4.3 and §20.2.9)', () => {
  it.each([
    {
      name: 'plain text ends on its final character',
      cursor: 2,
      direction: 'right' as const,
      length: 3,
      image: false,
      count: 1,
      expected: 2,
    },
    {
      name: 'the image follows the final text character',
      cursor: 2,
      direction: 'right' as const,
      length: 3,
      image: true,
      count: 1,
      expected: 3,
    },
    {
      name: 'a count reaches the image from a middle character',
      cursor: 1,
      direction: 'right' as const,
      length: 3,
      image: true,
      count: 2,
      expected: 3,
    },
    {
      name: 'repeating right on the image stays there',
      cursor: 3,
      direction: 'right' as const,
      length: 3,
      image: true,
      count: 2,
      expected: 3,
    },
    {
      name: 'left leaves the image for the final text character',
      cursor: 3,
      direction: 'left' as const,
      length: 3,
      image: true,
      count: 1,
      expected: 2,
    },
    {
      name: 'counted left clamps at the first text character',
      cursor: 3,
      direction: 'left' as const,
      length: 3,
      image: true,
      count: 9,
      expected: 0,
    },
    {
      name: 'an image-only node has one character',
      cursor: 0,
      direction: 'right' as const,
      length: 0,
      image: true,
      count: 3,
      expected: 0,
    },
    {
      name: 'left stays on an image-only character',
      cursor: 0,
      direction: 'left' as const,
      length: 0,
      image: true,
      count: 3,
      expected: 0,
    },
    {
      name: 'empty text has one insertion position',
      cursor: 0,
      direction: 'right' as const,
      length: 0,
      image: false,
      count: 3,
      expected: 0,
    },
  ])('$name', ({ cursor, direction, length, image, count, expected }) => {
    expect(moveCharacterCursor(cursor, direction, 'x'.repeat(length), image, count)).toBe(expected)
  })
})

describe('Vim text motions', () => {
  it('moves between word starts', () => {
    expect(wordMotionTarget('one  two', 0, 'w')).toBe(5)
    expect(wordMotionTarget('one  two', 5, 'w')).toBe(8)
    expect(wordMotionTarget('one  two', 8, 'b')).toBe(5)
    expect(wordMotionTarget('one  two', 5, 'b')).toBe(0)
  })

  it('finds the first non-whitespace character', () => {
    expect(firstNonWhitespace('   text')).toBe(3)
    expect(firstNonWhitespace('   ')).toBe(0)
  })

  it('treats punctuation runs as words and handles accented letters', () => {
    expect(wordMotionTarget('foo.bar baz', 0, 'w')).toBe(3)
    expect(wordMotionTarget('foo.bar baz', 3, 'w')).toBe(4)
    expect(wordMotionTarget('foo.bar baz', 4, 'b')).toBe(3)
    expect(wordMotionTarget('café! next', 0, 'w')).toBe(4)
    expect(wordMotionTarget('foo.bar', 0, 'e')).toBe(2)
    expect(wordMotionTarget('foo.bar', 2, 'e')).toBe(3)
    expect(wordMotionTarget('foo.bar', 3, 'e')).toBe(6)
    expect(wordMotionTarget('foo.bar', 3, 'w', 1, true)).toBe(3)
  })

  it('finds counted characters in both directions without wrapping', () => {
    expect(findCharacter('a.b.c', 0, '.', 'forward', 2)).toBe(3)
    expect(findCharacter('a.b.c', 4, '.', 'backward', 2)).toBe(1)
    expect(findCharacter('a.b.c', 3, '.', 'forward')).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.2.9
  it.each([
    { cursor: 0, count: 1 },
    { cursor: 2, count: 2 },
    { cursor: 2, count: 3 },
  ])('does not reuse position zero during a backward find: %j', ({ cursor, count }) => {
    expect(findCharacter('aba', cursor, 'a', 'backward', count)).toBeUndefined()
  })

  it('can find position zero once and still search forward from it', () => {
    expect(findCharacter('aba', 2, 'a', 'backward')).toBe(0)
    expect(findCharacter('aba', 0, 'a', 'forward')).toBe(2)
  })

  it('moves by whitespace-delimited WORDs and backward word ends', () => {
    expect(wordMotionTarget('foo.bar  baz', 0, 'W')).toBe(9)
    expect(wordMotionTarget('foo.bar  baz', 12, 'B')).toBe(9)
    expect(wordMotionTarget('foo.bar  baz', 0, 'E')).toBe(6)
    expect(wordMotionTarget('one two.three', 13, 'ge')).toBe(7)
    expect(wordMotionTarget('one two', 4, 'ge')).toBe(2)
  })
})

describe('Vim text objects', () => {
  it('selects words, WORDs, adjacent space, and counts without leaving the node', () => {
    expect(textObjectRange('one.two  three', 1, 'i', 'w')).toEqual({ start: 0, end: 3 })
    expect(textObjectRange('one.two  three', 1, 'a', 'w')).toEqual({ start: 0, end: 3 })
    expect(textObjectRange('one.two  three', 1, 'i', 'W')).toEqual({ start: 0, end: 7 })
    expect(textObjectRange('one two three', 1, 'i', 'w', 2)).toEqual({ start: 0, end: 4 })
    expect(textObjectRange('one  two', 6, 'a', 'w')).toEqual({ start: 3, end: 8 })
    expect(textObjectRange('café next', 2, 'i', 'w')).toEqual({ start: 0, end: 4 })
    expect(textObjectRange('', 0, 'i', 'w')).toBeUndefined()
  })

  it('selects quoted text and nested brackets, and ignores unmatched pairs', () => {
    expect(textObjectRange('say "a \\"b\\" c" now', 9, 'i', '"')).toEqual({ start: 5, end: 14 })
    expect(textObjectRange('say "abc" now', 5, 'a', '"')).toEqual({ start: 4, end: 10 })
    expect(textObjectRange('a(b[c]d)e', 4, 'i', '[')).toEqual({ start: 4, end: 5 })
    expect(textObjectRange('a(b[c]d)e', 4, 'a', '[', 1)).toEqual({ start: 3, end: 6 })
    expect(textObjectRange('a(b[c]d)e', 4, 'a', '[', 2)).toBeUndefined()
    expect(textObjectRange('a(b[c]d)e', 4, 'a', '(', 1)).toEqual({ start: 1, end: 8 })
    expect(textObjectRange('a(b[c]d', 4, 'i', '(')).toBeUndefined()
  })

  it('accepts either bracket delimiter and all supported quote delimiters', () => {
    expect(textObjectRange('a{b}', 2, 'i', '}')).toEqual({ start: 2, end: 3 })
    expect(textObjectRange('a<b>', 2, 'a', '>')).toEqual({ start: 1, end: 4 })
    expect(textObjectRange("a'b'", 2, 'i', "'")).toEqual({ start: 2, end: 3 })
    expect(textObjectRange('a`b`', 2, 'a', '`')).toEqual({ start: 1, end: 4 })
    expect(textObjectRange('a"b', 2, 'i', '"')).toBeUndefined()
    expect(textObjectRange('one two', 3, 'i', 'w')).toEqual({ start: 3, end: 4 })
    expect(textObjectRange('one two', 0, 'a', 'w')).toEqual({ start: 0, end: 4 })
  })

  it('uses outer pairs for counts and leaves incomplete or out-of-range objects untouched', () => {
    expect(textObjectRange('a(b(c)d)e', 4, 'i', '(', 1)).toEqual({ start: 4, end: 5 })
    expect(textObjectRange('a(b(c)d)e', 4, 'i', '(', 2)).toEqual({ start: 2, end: 7 })
    expect(textObjectRange('a(b(c)d)e', 4, 'a', ')', 2)).toEqual({ start: 1, end: 8 })
    expect(textObjectRange(')orphan(', 0, 'i', ')')).toBeUndefined()
    expect(textObjectRange('abc', 0, 'i', '?')).toBeUndefined()
    expect(textObjectRange('abc', 0, 'i', 'w', 0)).toBeUndefined()
    expect(textObjectRange('abc', 2, 'i', 'w', 3)).toBeUndefined()
  })
})

describe('Vim counted word objects', () => {
  // @requirement PRODUCT.md §20.2.17
  // Expected ranges verified with Vim 9.1 using y[count]iw/iW/aw/aW on the same one-line text.
  it.each([
    ['one ...', 1, 'i', 'w', 2, { start: 0, end: 4 }],
    ['one ...', 7, 'i', 'w', 1, { start: 4, end: 7 }],
    ['one.two  three', 1, 'i', 'W', 2, { start: 0, end: 9 }],
    ['one.two  three', 1, 'i', 'W', 3, { start: 0, end: 14 }],
    ['one.two  three', 1, 'i', 'w', 3, { start: 0, end: 7 }],
    ['one  two  three', 3, 'a', 'w', 1, { start: 3, end: 8 }],
    ['one  two  three', 3, 'a', 'w', 2, { start: 3, end: 15 }],
    ['one  two  three', 3, 'a', 'W', 2, { start: 3, end: 15 }],
    ['one  two  three', 3, 'i', 'w', 3, { start: 3, end: 10 }],
    ['one.two three', 3, 'a', 'w', 2, { start: 3, end: 8 }],
    ['  one two  ', 0, 'a', 'W', 2, { start: 0, end: 9 }],
    ['one two', 4, 'a', 'w', 1, { start: 3, end: 7 }],
    ['one  ', 4, 'a', 'w', 1, undefined],
    ['   ', 1, 'a', 'W', 1, undefined],
    ['   ', 1, 'i', 'W', 1, { start: 0, end: 3 }],
    ['one two', 0, 'i', 'w', 4, undefined],
    ['one.two', 0, 'a', 'W', 2, undefined],
  ] as const)('resolves %s at %i with %s%s count %i', (text, cursor, modifier, object, count, expected) => {
    expect(textObjectRange(text, cursor, modifier, object, count)).toEqual(expected)
  })

  // @requirement PRODUCT.md §20.2.17
  // @requirement PRODUCT.md §22.1
  it.each(['w', 'W'])('rejects an unavailable %s count without iterating beyond the node', (object) => {
    expect(textObjectRange('one two', 0, 'i', object, Number.MAX_SAFE_INTEGER)).toBeUndefined()
    expect(textObjectRange('one two', 0, 'a', object, Number.MAX_SAFE_INTEGER)).toBeUndefined()
  })
})

describe('Vim paste positions', () => {
  it('puts after the current character for p', () => {
    expect(vimPastePosition('abc', 1, true)).toBe(2)
    expect(vimPastePosition('abc', 2, true)).toBe(3)
  })

  // @requirement PRODUCT.md §4.3
  it('puts after a whole joined emoji for p, never inside it', () => {
    expect(vimPastePosition('a👩‍💻b', 1, true)).toBe(6)
  })

  it('puts before the current character for P', () => {
    expect(vimPastePosition('abc', 1, false)).toBe(1)
  })

  it('clamps positions for empty and boundary nodes', () => {
    expect(vimPastePosition('', 0, true)).toBe(0)
    expect(vimPastePosition('abc', 99, false)).toBe(3)
    expect(vimPastePosition('abc', -1, false)).toBe(0)
  })
})

describe('Vim image caret cursor rule', () => {
  it('is active only once the cursor reaches the terminal image position of an attached node', () => {
    expect(isImageCaretCursor(true, 2, 1)).toBe(false)
    expect(isImageCaretCursor(true, 2, 2)).toBe(true)
  })

  it('is never active without an attachment, regardless of cursor', () => {
    expect(isImageCaretCursor(false, 2, 2)).toBe(false)
  })
})

describe('Vim image text return cursor', () => {
  it('has no return position for an image-only node', () => {
    expect(imageTextReturnCursor(0, 3, 'x'.repeat(0))).toBeUndefined()
  })

  it('records the final text character reached by a counted motion', () => {
    expect(imageTextReturnCursor(0, 1, 'x'.repeat(5))).toBe(0)
    expect(imageTextReturnCursor(2, 3, 'x'.repeat(10))).toBe(4)
    expect(imageTextReturnCursor(8, 5, 'x'.repeat(10))).toBe(9)
  })
})

describe('Vim word motions at boundaries', () => {
  it('recognizes each word motion key and no other key', () => {
    expect(['w', 'W', 'b', 'B', 'e', 'E', 'ge'].every(isWordMotion)).toBe(true)
    expect(['', 'g', 'x', 'eE', 'Enter'].some(isWordMotion)).toBe(false)
  })

  it('moves across whitespace runs and stops at the next word start', () => {
    expect(wordMotionTarget('one  two', 0, 'w')).toBe(5)
    expect(wordMotionTarget('one  two', 3, 'w')).toBe(5)
    expect(wordMotionTarget('one  two', 5, 'w')).toBe(8)
    expect(wordMotionTarget('a b', 0, 'w')).toBe(2)
    expect(wordMotionTarget('one', 2, 'w')).toBe(3)
    expect(wordMotionTarget('', 0, 'w')).toBe(0)
    expect(wordMotionTarget('one  two', 8, 'b')).toBe(5)
    expect(wordMotionTarget('one  two', 3, 'b')).toBe(0)
    expect(wordMotionTarget('', 0, 'b')).toBe(0)
  })

  it('moves to word ends, including across whitespace and the empty node', () => {
    expect(wordMotionTarget('one two', 0, 'e')).toBe(2)
    expect(wordMotionTarget('one two', 3, 'e')).toBe(6)
    expect(wordMotionTarget('one ', 0, 'e')).toBe(2)
    expect(wordMotionTarget('one  ', 2, 'e')).toBe(4)
    expect(wordMotionTarget('', 0, 'e')).toBe(0)
  })

  it('moves by whitespace-delimited WORDs at boundaries', () => {
    expect(wordMotionTarget('foo  bar', 3, 'W')).toBe(5)
    expect(wordMotionTarget('foo', 3, 'W')).toBe(3)
    expect(wordMotionTarget('foo  bar', 5, 'B')).toBe(0)
    expect(wordMotionTarget('', 0, 'B')).toBe(0)
    expect(wordMotionTarget('foo.bar  baz', 9, 'E')).toBe(11)
    expect(wordMotionTarget('', 0, 'E')).toBe(0)
    expect(wordMotionTarget('one two', 0, 'ge')).toBe(0)
    expect(wordMotionTarget('', 0, 'ge')).toBe(0)
    expect(wordMotionTarget('one two', 4, 'ge')).toBe(2)
  })

  it('finds the current word end and handles the empty node', () => {
    expect(wordMotionTarget('foo.bar', 3, 'w', 1, true)).toBe(3)
    expect(wordMotionTarget('', 0, 'w', 1, true)).toBe(0)
  })

  it('finds a counted character and returns the cursor for a zero count', () => {
    expect(findCharacter('abc', 1, 'x', 'forward', 0)).toBe(1)
  })
})

describe('Vim text-object boundaries', () => {
  // @requirement PRODUCT.md §20.2.33
  it('keeps word and WORD objects on the current logical line', () => {
    const text = 'first\none.two  three'

    expect(textObjectRange(text, 1, 'a', 'w')).toEqual({ start: 0, end: 5 })
    expect(textObjectRange(text, 7, 'a', 'w')).toEqual({ start: 6, end: 9 })
    expect(textObjectRange(text, 7, 'a', 'W')).toEqual({ start: 6, end: 15 })
    expect(textObjectRange(text, 16, 'i', 'w')).toEqual({ start: 15, end: 20 })
    expect(textObjectRange(text, 1, 'i', 'w', 2)).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.2.17
  // Expected range verified with Vim using yaw on the same two-line text: the line break is not
  // trailing whitespace, so the object takes the whitespace before the word.
  it('includes preceding whitespace for an around-word object that ends its line before another line', () => {
    const text = 'x first\nnext'

    expect(textObjectRange(text, 3, 'a', 'w')).toEqual({ start: 1, end: 7 })
    expect(textObjectRange(text, 3, 'a', 'W')).toEqual({ start: 1, end: 7 })
  })

  // @requirement PRODUCT.md §20.2.17
  it.each([
    ['[', '[word]'],
    [']', '[word]'],
    ['{', '{word}'],
    ['}', '{word}'],
  ])('selects inner and around ranges using the %s delimiter', (delimiter, text) => {
    expect(textObjectRange(text, 2, 'i', delimiter)).toEqual({ start: 1, end: 5 })
    expect(textObjectRange(text, 2, 'a', delimiter)).toEqual({ start: 0, end: 6 })
  })

  // @requirement PRODUCT.md §20.2.17
  it('includes preceding whitespace for an around-word object followed by punctuation', () => {
    expect(textObjectRange(' one.two', 2, 'a', 'w')).toEqual({ start: 0, end: 4 })
    expect(textObjectRange(' one.two', 2, 'i', 'w')).toEqual({ start: 1, end: 4 })
  })

  // @requirement PRODUCT.md §20.2.17
  it('does not include preceding punctuation as an around-word separator', () => {
    expect(textObjectRange('one.two', 5, 'a', 'w')).toEqual({ start: 4, end: 7 })
  })

  it('selects around a WORD run and extends over following whitespace', () => {
    expect(textObjectRange('one.two  three', 1, 'a', 'W')).toEqual({ start: 0, end: 9 })
  })

  it('selects words, whitespace runs and counts without leaving the node', () => {
    expect(textObjectRange('one  two', 1, 'i', 'w')).toEqual({ start: 0, end: 3 })
    expect(textObjectRange('one  two', 3, 'a', 'w')).toEqual({ start: 3, end: 8 })
    expect(textObjectRange('  ', 1, 'i', 'w')).toEqual({ start: 0, end: 2 })
    expect(textObjectRange('one', 0, 'a', 'w')).toEqual({ start: 0, end: 3 })
    expect(textObjectRange('one two', 0, 'i', 'w', 5)).toBeUndefined()
  })

  // Vim's `current_quote` honors the escape when it searches backward and for the closing quote, but
  // takes the next quote after the cursor as the opening one without checking for an escape.
  it('honors backslash parity before a quote delimiter as Vim does', () => {
    expect(textObjectRange('a\\"b"c', 3, 'i', '"')).toEqual({ start: 3, end: 4 })
    expect(textObjectRange('a\\\\"b"c', 4, 'i', '"')).toEqual({ start: 4, end: 5 })
    expect(textObjectRange('\\"x"', 2, 'i', '"')).toEqual({ start: 2, end: 3 })
    expect(textObjectRange('"a\\"b"', 2, 'i', '"')).toEqual({ start: 1, end: 5 })
  })

  // @requirement PRODUCT.md §20.2.17
  it('uses the nearest quote preceded by an even backslash run, not an earlier pair', () => {
    const text = String.raw`"old" \\"new"`

    const range = textObjectRange(text, 9, 'i', '"')

    expect(range).toEqual({ start: 9, end: 12 })
  })

  // @requirement PRODUCT.md §20.2.17
  it('counts an escaped opening quote under the caret as Vim does', () => {
    const text = String.raw`before \"new"`

    const range = textObjectRange(text, 8, 'i', '"')

    expect(range).toEqual({ start: 9, end: 12 })
  })

  it('treats the opening and closing bracket positions as inside the pair', () => {
    expect(textObjectRange('a(b)c', 1, 'i', '(')).toEqual({ start: 2, end: 3 })
    expect(textObjectRange('a(b)c', 3, 'i', '(')).toEqual({ start: 2, end: 3 })
    expect(textObjectRange('a(b)c', 1, 'a', '(')).toEqual({ start: 1, end: 4 })
  })

  // @requirement PRODUCT.md §20.2.17
  it.each([0, 4])('ignores a bracket pair outside the caret at %i', (cursor) => {
    expect(textObjectRange('a(b)c', cursor, 'i', '(')).toBeUndefined()
  })

  it('selects both bracket delimiters from either side', () => {
    expect(textObjectRange('a<b>', 2, 'i', '<')).toEqual({ start: 2, end: 3 })
    expect(textObjectRange('a<b>', 2, 'a', '<')).toEqual({ start: 1, end: 4 })
    expect(textObjectRange('a<b>', 2, 'i', '>')).toEqual({ start: 2, end: 3 })
  })

  it('selects a quote pair when the cursor sits on either delimiter', () => {
    expect(textObjectRange('"x"', 0, 'i', '"')).toEqual({ start: 1, end: 2 })
    expect(textObjectRange('"x"', 2, 'i', '"')).toEqual({ start: 1, end: 2 })
  })

  // @requirement PRODUCT.md §20.2.17
  it('skips the escaped quote when matching the opening delimiter under the caret', () => {
    const text = '"a\\"b"'

    expect(textObjectRange(text, 0, 'i', '"')).toEqual({ start: 1, end: 5 })
  })

  // @requirement PRODUCT.md §20.2.17
  it('skips an earlier quoted string when the caret is on a later delimiter', () => {
    const text = '"one" "two"'

    expect(textObjectRange(text, 6, 'i', '"')).toEqual({ start: 7, end: 10 })
    expect(textObjectRange(text, 10, 'i', '"')).toEqual({ start: 7, end: 10 })
  })

  // @requirement PRODUCT.md §20.2.17
  it.each([
    ['the first string after the caret', 'x "ab"', 0, 'i', 1, { start: 3, end: 5 }],
    ['the gap between two strings, as in Vim', '"a" x "b"', 4, 'i', 1, { start: 3, end: 6 }],
    ['trailing whitespace for an around object', 'x "ab"  y', 3, 'a', 1, { start: 2, end: 8 }],
    ['leading whitespace when none follows', 'x  "ab"', 4, 'a', 1, { start: 1, end: 7 }],
    ['the quotes without whitespace for a count of two', 'x "ab" y', 3, 'i', 2, { start: 2, end: 6 }],
    ['an around object unchanged by a count', 'x "ab" y', 3, 'a', 3, { start: 2, end: 7 }],
    ['an empty string', 'x "" y', 2, 'i', 1, { start: 3, end: 3 }],
    ['only the current line of a multiline text', '"a\nb" "c"', 4, 'i', 1, { start: 5, end: 6 }],
    ['a tab as whitespace but never a line break', '"a"\tb\n"c"', 1, 'a', 1, { start: 0, end: 4 }],
  ] as const)('selects %s', (_name, text, cursor, modifier, count, expected) => {
    expect(textObjectRange(text, cursor, modifier, '"', count)).toEqual(expected)
  })

  it.each([
    ['no quote after the caret', '"x" a', 4],
    ['an unclosed quote', 'a "x', 0],
    ['the opening delimiter of a later unclosed quote', '"one" "two', 6],
    ['a quote only on another line', '"a"\nb', 4],
    ['an empty first line before a quoted line', '\n"ab"', 0],
  ] as const)('selects nothing for %s', (_name, text, cursor) => {
    expect(textObjectRange(text, cursor, 'i', '"')).toBeUndefined()
  })

  it('extends a count across a following punctuation run and spaces', () => {
    expect(textObjectRange('one.two', 1, 'i', 'w', 2)).toEqual({ start: 0, end: 4 })
    expect(textObjectRange('one.', 1, 'i', 'w', 2)).toEqual({ start: 0, end: 4 })
    expect(textObjectRange('one two.three', 1, 'i', 'w', 2)).toEqual({ start: 0, end: 4 })
  })
})

describe('Vim word motions at clamped boundaries', () => {
  // @requirement PRODUCT.md §20.2.33
  it('keeps the Normal caret on the first empty line', () => {
    expect(normalLineCursor('\ntext', 0)).toBe(0)
  })

  // @requirement PRODUCT.md §20.2.33
  it.each(['w', 'W'] as const)('stops %s on the next consecutive empty line', (motion) => {
    const text = 'one\n\n\n  two'

    expect(wordMotionTarget(text, 4, motion)).toBe(5)
    expect(wordMotionTarget(text, 4, motion, 2)).toBe(8)
  })

  // @requirement PRODUCT.md §20.2.33
  it('stops on an empty middle line and lets a second motion leave it', () => {
    const text = 'one\n\ntwo'
    const indented = 'one\n  two'

    for (const motion of ['w', 'W'] as const) {
      expect(wordMotionTarget(text, 0, motion)).toBe(4)
      expect(wordMotionTarget(text, 4, motion)).toBe(5)
      expect(wordMotionTarget(indented, 0, motion)).toBe(6)
    }
    for (const motion of ['b', 'B', 'ge'] as const) {
      expect(wordMotionTarget(text, 5, motion)).toBe(4)
    }
    expect(normalLineCursor(text, 3)).toBe(2)
    expect(normalLineCursor(text, 4)).toBe(4)
    expect(lineLastCharacter(text, 4)).toBe(4)
    expect(vimPastePosition(text, 4, true)).toBe(4)
  })

  // @requirement PRODUCT.md §20.2.16
  it('reaches the end of the next WORD when counted cW steps through an empty line', () => {
    const text = 'one\n\ntwo three'

    expect(wordMotionTarget(text, 0, 'W', 2, true)).toBe(7)
  })

  it('moves ge from within indentation to the preceding empty line', () => {
    const text = 'abc\n\n  def'

    expect(wordMotionTarget(text, 6, 'ge')).toBe(4)
  })

  it('uses the start of a whitespace-only middle line as its first nonblank position', () => {
    const text = 'one\n \t\n two'

    expect(lineFirstNonBlank(text, 5)).toBe(4)
  })

  it('stops a word-end motion at the final punctuation run without passing the node edge', () => {
    expect(wordMotionTarget('word...', 4, 'e')).toBe(6)
    expect(wordMotionTarget('...', 0, 'e')).toBe(2)
  })

  it('stops a backward word-end motion at the beginning of a punctuation-only prefix', () => {
    expect(wordMotionTarget('... word', 2, 'ge')).toBe(0)
    expect(wordMotionTarget('...', 2, 'ge')).toBe(0)
  })

  it('clamps a cursor beyond the text for the end motions', () => {
    expect(wordMotionTarget('one two', 99, 'e')).toBe(6)
    expect(wordMotionTarget('one two', 99, 'E')).toBe(6)
    expect(wordMotionTarget('ab', 99, 'w', 1, true)).toBe(1)
    expect(wordMotionTarget('ab', 5, 'ge')).toBe(0)
  })

  it('does not move a backward word motion below the start', () => {
    expect(wordMotionTarget('  a', 2, 'b')).toBe(0)
    expect(wordMotionTarget('  ', 2, 'b')).toBe(0)
    expect(wordMotionTarget('  ', 2, 'B')).toBe(0)
    expect(wordMotionTarget('ab', 5, 'b')).toBe(0)
  })

  it('advances to the end of the next WORD run and stops at a non-space', () => {
    expect(wordMotionTarget('foo  bar', 3, 'W')).toBe(5)
    expect(wordMotionTarget('   ab', 0, 'E')).toBe(4)
    expect(wordMotionTarget('  a b', 0, 'E')).toBe(2)
    expect(wordMotionTarget('a b', 0, 'E')).toBe(2)
    expect(wordMotionTarget('one  two three', 3, 'e')).toBe(7)
  })

  it('finds the current word end at punctuation, counts and the terminal character', () => {
    expect(wordMotionTarget('foo.bar', 0, 'w', 1, true)).toBe(2)
    expect(wordMotionTarget('.', 0, 'w', 1, true)).toBe(0)
  })
})
