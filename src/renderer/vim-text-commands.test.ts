import { describe, expect, it } from 'vitest'
import { replayLinkedTextSplices } from '../domain/document-links'
import {
  calculateTextChange,
  insertPosition,
  isTextMotion,
  isTextObjectKey,
  normalEditCursor,
  repeatedFindMotion,
  textMotion,
} from './vim-text-commands'

describe('Vim text command calculations', () => {
  // @requirement PRODUCT.md §4.3
  it('keeps horizontal motion and operator ranges on whole emoji boundaries', () => {
    expect(textMotion('A👩‍💻Z', 1, 'l')).toEqual({ target: 6, start: 1, end: 6 })
    expect(textMotion('A👩‍💻Z', 6, 'h')).toEqual({ target: 1, start: 1, end: 6 })
  })

  // @requirement PRODUCT.md §4.3
  it.each([
    ['x on a joined emoji', 1, 'x', 1, { target: 1, start: 1, end: 6 }],
    ['a two-character Visual repeat across an emoji', 0, 'x', 2, { target: 0, start: 0, end: 6 }],
    ['X after a joined emoji', 6, 'X', 1, { target: 1, start: 1, end: 6 }],
  ] as const)('deletes whole characters with %s', (_case, cursor, motion, characters, expected) => {
    expect(textMotion('A👩‍💻Zb', cursor, motion, characters)).toEqual(expected)
  })

  // @requirement PRODUCT.md §4.3
  it.each([
    ['r', { kind: 'replace', character: 'z' }, 1, 'azb', 1],
    ['s', { kind: 'substitute', insertedText: 'z' }, 1, 'azb', 1],
    ['~', { kind: 'case', mode: 'toggle' }, 1, 'a👩‍💻b', 6],
    ['a Visual ~ repeat', { kind: 'case', mode: 'toggle', motion: 'x', characters: 2 }, 1, 'a👩‍💻B', 1],
    ['p', { kind: 'paste', text: 'z', after: true }, 1, 'a👩‍💻zb', 6],
    ['a Visual put repeat', { kind: 'overwrite', text: 'z', replaced: 1 }, 1, 'azb', 1],
  ] as const)('keeps a joined emoji whole for %s', (_name, change, cursor, nextText, nextCursor) => {
    expect(calculateTextChange('a👩‍💻b', cursor, change)).toMatchObject({ kind: 'edit', nextText, nextCursor })
  })

  it('does not replace a complete CRLF when its first offset is still before the line end', () => {
    expect(calculateTextChange('a\r\nb', 1, { kind: 'replace', character: 'z' })).toBeUndefined()
  })

  // @requirement PRODUCT.md §4.3
  it('enters Insert after the complete emoji with a', () => {
    expect(insertPosition('A👩‍💻Z', 1, 'a')).toBe(6)
  })

  it('returns inclusive word-end ranges', () => {
    expect(textMotion('one two', 0, 'e')).toEqual({ target: 2, start: 0, end: 3 })
    expect(textMotion('one two', 0, 'fZ')).toBeUndefined()
  })

  it('inverts the last character-find motion', () => {
    expect(repeatedFindMotion({ kind: 't', character: 'x' }, true)).toBe(';Tx')
    expect(repeatedFindMotion(undefined, false)).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.2.11
  // @requirement PRODUCT.md §20.2.16
  it.each(['Fa', 'Ta'])('does not calculate an edit for an exhausted backward find: %s', (motion) => {
    expect(calculateTextChange('aba', 0, { kind: 'delete', motion })).toBeUndefined()
  })

  it('calculates an edit and preserves the removed text for the register', () => {
    expect(calculateTextChange('one two', 0, { kind: 'delete', motion: 'w' })).toEqual({
      kind: 'edit',
      start: 0,
      end: 4,
      inserted: '',
      nextText: 'two',
      nextCursor: 0,
      registerText: 'one ',
    })
  })

  // @requirement PRODUCT.md §20.2.16
  it.each(['w', 'W'])('changes only the current word with c%s before an empty line', (motion) => {
    const text = 'one\n\n  two three'

    expect(calculateTextChange(text, 0, { kind: 'change', motion, insertedText: 'Z' })).toMatchObject({
      nextText: 'Z\n\n  two three',
      nextCursor: 0,
    })
    expect(calculateTextChange(text, 2, { kind: 'change', motion, insertedText: 'Z' })).toMatchObject({
      nextText: 'onZ\n\n  two three',
      nextCursor: 2,
    })
  })

  // @requirement PRODUCT.md §20.2.19
  it('replays a word change from its new offset', () => {
    const text = 'keep one\n\n  two three'

    const result = calculateTextChange(text, 5, { kind: 'change', motion: 'W', insertedText: 'Z' }, true)

    expect(result).toMatchObject({ kind: 'edit', nextText: 'keep Z\n\n  two three', nextCursor: 5 })
  })

  it('replays an insertion using its recorded offset and deletion count', () => {
    expect(
      calculateTextChange(
        'abc',
        1,
        { kind: 'insert', entry: 'i', insertedText: 'XY', insertOffset: 1, deleteCount: 1 },
        true,
      ),
    ).toEqual({ kind: 'edit', start: 2, end: 3, inserted: 'XY', nextText: 'abXY', nextCursor: 3 })
  })

  // @requirement PRODUCT.md §20.2.16
  it('replays an insertion or deletion at its exact offset beside identical text', () => {
    const url = 'https://a.test'

    expect(calculateTextChange(url, 0, { kind: 'insert', entry: 'i', insertedText: 'h' }, true)).toMatchObject({
      start: 0,
      end: 0,
      inserted: 'h',
      nextText: `h${url}`,
    })
    expect(
      calculateTextChange(`h${url}`, 0, { kind: 'insert', entry: 'i', insertedText: '', deleteCount: 1 }, true),
    ).toMatchObject({ start: 0, end: 1, inserted: '', nextText: url })
  })

  // @requirement PRODUCT.md §20.2.16
  it('keeps a substitute without typed text at its original range', () => {
    const url = 'https://a.test'
    const change = { kind: 'substitute', insertedText: '', insertOffset: 2 } as const

    // No `edits`: an empty typing splice inside the following link would touch that link.
    expect(calculateTextChange(`h${url}`, 0, change, true)).toEqual({
      kind: 'edit',
      start: 0,
      end: 1,
      inserted: '',
      nextText: url,
      nextCursor: 1,
      registerText: 'h',
    })
  })

  // @requirement PRODUCT.md §20.2.16
  it('merges adjacent deletions when a replayed substitute includes Backspace', () => {
    const url = 'https://a.test'
    const change = { kind: 'substitute', insertedText: '', insertOffset: -1, deleteCount: 1 } as const

    expect(calculateTextChange(`hh${url}`, 1, change, true)).toMatchObject({
      start: 0,
      end: 2,
      inserted: '',
      nextText: url,
    })
  })

  // @requirement PRODUCT.md §20.2.19
  it.each(['left', 'right'])('preserves an intervening link when replay starts on the %s', (direction) => {
    const url = 'https://a.test'
    const text = `x ${url} q`
    const fromLeft = direction === 'left'
    const lastCharacter = text.length - 1
    const cursor = fromLeft ? 0 : lastCharacter
    const change = {
      kind: 'substitute',
      insertedText: 'https://b.test https://c.test',
      insertOffset: fromLeft ? lastCharacter - 1 : -lastCharacter,
      deleteCount: 1,
    } as const

    const result = calculateTextChange(text, cursor, change, true)

    expect(result).toMatchObject({ kind: 'edit', registerText: fromLeft ? 'x' : 'q' })
    if (result?.kind !== 'edit' || result.edits === undefined) throw new Error('Expected two exact splices')
    const projected = replayLinkedTextSplices(text, [{ start: 2, end: 2 + url.length, url }], result.edits)
    expect(projected.text).toBe(fromLeft ? ` ${url} ${change.insertedText}` : `${change.insertedText} ${url} `)
    expect(projected.links.map((link) => link.url)).toEqual(
      fromLeft ? [url, 'https://b.test', 'https://c.test'] : ['https://b.test', 'https://c.test', url],
    )
    expect(projected.createsNewLink).toBe(true)
  })

  // @requirement PRODUCT.md §20.2.19
  it.each([
    ['an insertion', 'Z', 0, 'Zq'],
    ['a deletion', '', 1, ''],
  ] as const)('replays %s across a link after a substitute', (_name, inserted, deleted, tail) => {
    const url = 'https://a.test'
    const text = `x ${url} q`
    const link = { start: 2, end: 2 + url.length, url }

    const result = calculateTextChange(
      text,
      0,
      { kind: 'substitute', insertOffset: text.length - 2, insertedText: inserted, deleteCount: deleted },
      true,
    )

    if (result?.kind !== 'edit' || result.edits === undefined) throw new Error('Expected separate edit ranges')
    expect(result.nextText).toBe(` ${url} ${tail}`)
    expect(replayLinkedTextSplices(text, [link], result.edits)).toEqual({
      text: result.nextText,
      links: [{ start: 1, end: 1 + url.length, url }],
      createsNewLink: false,
    })
  })

  // @requirement PRODUCT.md §20.2.19
  it('clamps a replayed typing offset to the end of a shorter node without losing its link', () => {
    const url = 'https://a.test'
    const text = `pre x ${url}`
    const link = { start: 6, end: text.length, url }
    const change = { kind: 'substitute', insertOffset: text.length + 5, insertedText: ' Z' } as const

    const result = calculateTextChange(text, 4, change, true)

    if (result?.kind !== 'edit' || result.edits === undefined) throw new Error('Expected separate edit ranges')
    expect(replayLinkedTextSplices(text, [link], result.edits)).toEqual({
      text: `pre  ${url} Z`,
      links: [{ start: 5, end: text.length - 1, url }],
      createsNewLink: false,
    })
  })

  it('replays a deletion-only Insert edit at the caret left by Escape', () => {
    expect(
      calculateTextChange(
        'acd',
        1,
        { kind: 'insert', entry: 'i', insertedText: '', insertOffset: 0, deleteCount: 1 },
        true,
      ),
    ).toMatchObject({ nextText: 'ad', nextCursor: 0 })
    expect(
      calculateTextChange(
        'abc',
        0,
        { kind: 'insert', entry: 'i', insertedText: '', insertOffset: 0, deleteCount: 1 },
        true,
      ),
    ).toMatchObject({ nextText: 'bc', nextCursor: 0 })
  })

  it('advances a case toggle past the final text character for an attached image', () => {
    expect(calculateTextChange('ab', 1, { kind: 'case', mode: 'toggle' })).toMatchObject({
      nextText: 'aB',
      nextCursor: 2,
    })
    expect(normalEditCursor(2, 2, true)).toBe(2)
    expect(normalEditCursor(2, 2, false)).toBe(1)
  })

  it('keeps Unicode case expansion in the calculated edit', () => {
    expect(calculateTextChange('İA', 0, { kind: 'case', mode: 'lower' })).toMatchObject({
      start: 0,
      end: 1,
      inserted: 'i̇',
      nextText: 'i̇A',
      nextCursor: 2,
    })
  })
})

describe('Vim key classification', () => {
  it('accepts single-character text motions and rejects multi-character lookalikes', () => {
    expect(isTextMotion('w')).toBe(true)
    expect(isTextMotion('h')).toBe(true)
    expect(isTextMotion('q')).toBe(false)
    expect(isTextMotion('hl')).toBe(false)
  })

  it('accepts single-character text-object keys and rejects unsupported ones', () => {
    expect(isTextObjectKey('w')).toBe(true)
    expect(isTextObjectKey('"')).toBe(true)
    expect(isTextObjectKey('(')).toBe(true)
    expect(isTextObjectKey('z')).toBe(false)
    expect(isTextObjectKey('ww')).toBe(false)
    expect(isTextObjectKey('wW')).toBe(false)
    expect(isTextObjectKey('')).toBe(false)
  })
})

describe('Vim insert entries', () => {
  it('resolves each insert entry to its starting position', () => {
    expect(insertPosition('  abc', 1, 'i')).toBe(1)
    expect(insertPosition('  abc', 1, 'a')).toBe(2)
    expect(insertPosition('  abc', 4, 'a')).toBe(5)
    expect(insertPosition('  abc', 1, 'I')).toBe(2)
    expect(insertPosition('  abc', 1, 'A')).toBe(5)
  })
})

describe('Vim motion ranges', () => {
  it('covers character-delete and whole-line motions', () => {
    expect(textMotion('abcdef', 1, 'x', 2)).toEqual({ target: 1, start: 1, end: 3 })
    expect(textMotion('abcdef', 5, 'x', 9)).toEqual({ target: 5, start: 5, end: 6 })
    expect(textMotion('abcdef', 3, 'X')).toEqual({ target: 2, start: 2, end: 3 })
    expect(textMotion('abcdef', 0, 'X')).toEqual({ target: 0, start: 0, end: 0 })
    expect(textMotion('abcdef', 2, 'all')).toEqual({ target: 0, start: 0, end: 6 })
  })

  it('covers line-boundary motions 0, ^ and $', () => {
    expect(textMotion('  abc', 2, '0')).toEqual({ target: 0, start: 0, end: 2 })
    expect(textMotion('  abc', 3, '^')).toEqual({ target: 2, start: 2, end: 3 })
    expect(textMotion('abc  ', 1, '$')).toEqual({ target: 4, start: 1, end: 5 })
  })

  it('covers horizontal motions with clamping', () => {
    expect(textMotion('abc', 1, 'l')).toEqual({ target: 2, start: 1, end: 2 })
    expect(textMotion('abc', 1, 'h')).toEqual({ target: 0, start: 0, end: 1 })
    expect(textMotion('abc', 2, 'l')).toEqual({ target: 2, start: 2, end: 3 })
    expect(textMotion('abc', 0, 'h')).toEqual({ target: 0, start: 0, end: 0 })
  })

  it('covers word motions and the change-word variant', () => {
    expect(textMotion('one two three', 8, 'b')).toEqual({ target: 4, start: 4, end: 8 })
    expect(textMotion('one two', 0, 'e')).toEqual({ target: 2, start: 0, end: 3 })
    expect(textMotion('one.two baz', 0, 'W')).toEqual({ target: 8, start: 0, end: 8 })
    expect(textMotion('one two', 4, 'B')).toEqual({ target: 0, start: 0, end: 4 })
    expect(textMotion('one.two baz', 0, 'E')).toEqual({ target: 6, start: 0, end: 7 })
    expect(textMotion('one two', 2, 'ge')).toEqual({ target: 0, start: 0, end: 3 })
    expect(textMotion('one two', 0, 'w', 1, true)).toEqual({ target: 2, start: 0, end: 3 })
    expect(textMotion('one two', 3, 'w', 1, true)).toEqual({ target: 4, start: 3, end: 4 })
    expect(textMotion('one two', 0, 'w')).toEqual({ target: 4, start: 0, end: 4 })
    expect(textMotion('one two', 0, 'W')).toEqual({ target: 4, start: 0, end: 4 })
    expect(textMotion('one two', 4, 'b')).toEqual({ target: 0, start: 0, end: 4 })
    expect(textMotion('one two', 4, 'b', 1, true)).toEqual({ target: 0, start: 0, end: 4 })
  })

  it('ends a w range at the last word of its line only for an operator', () => {
    expect(textMotion('one\ntwo', 0, 'w')).toEqual({ target: 4, start: 0, end: 4 })
    expect(textMotion('one\ntwo', 0, 'w', 1, false, true)).toEqual({ target: 4, start: 0, end: 3 })
  })

  it('finds backward from the position after the last text character, where the image caret stands', () => {
    expect(textMotion('a.b', 3, 'F.')).toEqual({ target: 1, start: 1, end: 3 })
    expect(textMotion('a.b', 3, 'T.')).toEqual({ target: 2, start: 2, end: 3 })
  })

  it('covers character-find motions and stops when the motion repeats in place', () => {
    expect(textMotion('a.b.c', 0, 'f.')).toEqual({ target: 1, start: 0, end: 2 })
    expect(textMotion('a.b.c', 4, 'F.')).toEqual({ target: 3, start: 3, end: 4 })
    expect(textMotion('a.b.c', 0, 't.')).toEqual({ target: 0, start: 0, end: 1 })
    expect(textMotion('a.b.c', 4, 'Tb')).toEqual({ target: 3, start: 3, end: 4 })
    expect(textMotion('abc', 0, 'q')).toBeUndefined()
    expect(textMotion('abc', 0, 'fZ')).toBeUndefined()
  })

  it('resolves text-object motions for delete and change ranges', () => {
    expect(textMotion('one two', 0, 'iw')).toEqual({ target: 0, start: 0, end: 3 })
    expect(textMotion('one two', 1, 'aw')).toEqual({ target: 0, start: 0, end: 4 })
    expect(textMotion('one two', 0, 'iz')).toBeUndefined()
    expect(textMotion('one two', 0, 'aq')).toBeUndefined()
    expect(textMotion('one two', 0, 'i')).toBeUndefined()
    expect(textMotion('one two', 0, 'zw')).toBeUndefined()
    expect(textMotion('one z two', 8, 'qz')).toBeUndefined()
  })
})

describe('Vim repeated find motion', () => {
  it('inverts both find directions, preserves the character and marks the motion as a repeat', () => {
    expect(repeatedFindMotion({ kind: 'f', character: 'x' }, true)).toBe(';Fx')
    expect(repeatedFindMotion({ kind: 'F', character: 'x' }, true)).toBe(';fx')
    expect(repeatedFindMotion({ kind: 'T', character: 'x' }, true)).toBe(';tx')
    expect(repeatedFindMotion({ kind: 't', character: 'x' }, false)).toBe(';tx')
    expect(repeatedFindMotion({ kind: 'f', character: 'x' }, false)).toBe(';fx')
  })

  // @requirement PRODUCT.md §20.2.9
  it.each([
    ['; after t. moves on to the next match', 'a.b.c', 0, ';t.', 2],
    ['; after T. moves on to the previous match', 'a.b.c', 4, ';T.', 2],
    [', after t. (as T) moves on to the previous match', '.a.b', 3, ';T.', 1],
    ['; after f. stops at the adjacent match', 'a..b.', 1, ';f.', 2],
  ] as const)('%s', (_name, text, cursor, motion, target) => {
    expect(textMotion(text, cursor, motion)?.target).toBe(target)
  })

  // @requirement PRODUCT.md §20.2.11
  it('deletes from a repeated t up to the next match instead of stopping at the adjacent one', () => {
    expect(calculateTextChange('a.b.c', 0, { kind: 'delete', motion: ';t.' })).toMatchObject({
      nextText: '.c',
    })
  })

  it('fails a repeated t that has no further match', () => {
    expect(textMotion('a.b', 0, ';t.')).toBeUndefined()
  })
})

describe('Vim logical lines in a multiline node', () => {
  // Lines: "ab cd" [0, 5), "  ef gh" [6, 13), an empty line at 14, "ij" [15, 17).
  const text = 'ab cd\n  ef gh\n\nij'

  // @requirement PRODUCT.md §20.2.33
  it.each([
    ['0 to the line start', 9, '0', 6],
    ['^ to the first non-blank', 12, '^', 8],
    ['$ to the line end', 8, '$', 12],
    ['$ to the end of the final line', 15, '$', 16],
    ['w stops on an empty line', 11, 'w', 14],
    ['b stops on an empty line', 15, 'b', 14],
    ['l stops on the last character', 12, 'l', 12],
    ['h stops at the line start', 6, 'h', 6],
  ] as const)('moves %s', (_name, cursor, motion, target) => {
    expect(textMotion(text, cursor, motion)?.target).toBe(target)
  })

  it.each([
    ['f to a character on another line', 0, 'fe'],
    ['F to a character on another line', 9, 'Fa'],
    ['a repeated T at the line start', 6, ';Tb'],
  ] as const)('fails %s', (_name, cursor, motion) => {
    expect(textMotion(text, cursor, motion)).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.2.10
  // @requirement PRODUCT.md §20.2.11
  it.each([
    ['D', 9, { kind: 'delete', motion: '$' }, 'ab cd\n  e\n\nij'],
    ['x at the line end', 12, { kind: 'delete', motion: 'l' }, 'ab cd\n  ef g\n\nij'],
    ['X at the line start', 6, { kind: 'delete', motion: 'X' }, text],
    ['s at the line end', 12, { kind: 'substitute' }, 'ab cd\n  ef g\n\nij'],
    ['s on an empty line', 14, { kind: 'substitute' }, text],
    ['cc', 9, { kind: 'change', motion: 'all' }, 'ab cd\n\n\nij'],
    ['dw on the last word of a line', 11, { kind: 'delete', motion: 'w' }, 'ab cd\n  ef \n\nij'],
    ['~ at the line end', 12, { kind: 'case', mode: 'toggle' }, 'ab cd\n  ef gH\n\nij'],
    ['guu', 9, { kind: 'case', mode: 'upper', motion: 'all' }, 'ab cd\n  EF GH\n\nij'],
    ['p on an empty line', 14, { kind: 'paste', after: true, text: 'z' }, 'ab cd\n  ef gh\nz\nij'],
    ['a on an empty line', 14, { kind: 'insert', entry: 'a', insertedText: '!' }, 'ab cd\n  ef gh\n!\nij'],
    ['A text after the line', 8, { kind: 'insert', entry: 'A', insertedText: '!' }, 'ab cd\n  ef gh!\n\nij'],
    ['I text at the first non-blank', 12, { kind: 'insert', entry: 'I', insertedText: '!' }, 'ab cd\n  !ef gh\n\nij'],
  ] as const)('edits the caret line for %s', (_name, cursor, change, nextText) => {
    const result = calculateTextChange(text, cursor, change)

    expect(result?.kind === 'edit' ? result.nextText : text).toBe(nextText)
  })

  it.each([
    ['r on an empty line', 14, { kind: 'replace', character: 'z' }],
    ['~ on an empty line', 14, { kind: 'case', mode: 'toggle' }],
    ['x on an empty line', 14, { kind: 'delete', motion: 'l' }],
  ] as const)('changes nothing for %s', (_name, cursor, change) => {
    const result = calculateTextChange(text, cursor, change)

    expect(result === undefined || (result.kind === 'edit' && result.nextText === text)).toBe(true)
  })

  it('never leaves the caret on the line break after x deletes a line’s last character', () => {
    expect(calculateTextChange(text, 12, { kind: 'delete', motion: 'l' })).toMatchObject({ nextCursor: 11 })
  })
})

describe('Vim operator ranges', () => {
  // @requirement PRODUCT.md §4.3
  it.each([
    ['w', 'delete', 0, 'next', 'éx '],
    ['e', 'delete', 0, ' next', 'éx'],
    ['W', 'change', 0, ' next', 'éx'],
    ['iw', 'delete', 0, ' next', 'éx'],
    ['aw', 'delete', 0, 'next', 'éx '],
  ] as const)('keeps a decomposed letter inside the word for %s', (motion, kind, cursor, nextText, registerText) => {
    expect(calculateTextChange('éx next', cursor, { kind, motion })).toMatchObject({
      nextText,
      registerText,
    })
  })

  // @requirement PRODUCT.md §4.3
  it.each([
    ['e', 'a é z', 0, 2, 4],
    ['E', 'a é z', 0, 2, 4],
    ['w', '𐐷x z', 0, 4, 4],
    ['b', '𐐷x z', 2, 0, 2],
  ] as const)('moves by whole word characters for %s', (motion, text, cursor, target, end) => {
    expect(textMotion(text, cursor, motion)).toMatchObject({ target, end })
  })

  // @requirement PRODUCT.md §20.2.11
  it.each([
    ['dge includes the character under the caret', 'foo bar', 5, 'delete', 'ge', 'for'],
    ['dge from inside the first word reaches its start', 'foo bar', 2, 'delete', 'ge', ' bar'],
    ['cW changes through the end of the WORD', 'a.b c', 0, 'change', 'W', ' c'],
    ['cW on whitespace changes the whitespace like dW', 'a  b', 1, 'change', 'W', 'ab'],
    ['dW preserves the line break after a punctuated WORD', 'go foo.bar\n  baz', 3, 'delete', 'W', 'go \n  baz'],
    ['dW removes spaces before a same-line WORD', 'go foo.bar  baz\nnext', 3, 'delete', 'W', 'go baz\nnext'],
  ] as const)('%s', (_name, text, cursor, kind, motion, nextText) => {
    expect(calculateTextChange(text, cursor, { kind, motion })).toMatchObject({ nextText })
  })

  // @requirement PRODUCT.md §20.2.33
  it('preserves the full line break when dw starts on a whitespace-only CRLF line', () => {
    expect(calculateTextChange(' \r\nx', 0, { kind: 'delete', motion: 'w' })).toMatchObject({
      nextText: '\r\nx',
      registerText: ' ',
    })
  })

  // @requirement PRODUCT.md §20.2.33
  it.each([
    ['the last word without trailing spaces', 'one  \n  two', 0, '  \n  two', 'one'],
    ['the indentation without a preceding line break', 'one\n  two', 4, 'one\ntwo', '  '],
  ] as const)('deletes %s with dw', (_name, text, cursor, nextText, registerText) => {
    const result = calculateTextChange(text, cursor, { kind: 'delete', motion: 'w' })

    expect(result).toMatchObject({ kind: 'edit', nextText, registerText })
  })

  // @requirement PRODUCT.md §20.2.16
  it.each(['b', 'B'])('does not start a change with c%s at the first character', (motion) => {
    expect(calculateTextChange('one two', 0, { kind: 'change', motion })).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.2.16
  it('includes the final character in de even when e cannot move the caret', () => {
    const result = calculateTextChange('go 👩‍💻', 3, { kind: 'delete', motion: 'e' })

    expect(result).toMatchObject({ kind: 'edit', nextText: 'go ', registerText: '👩‍💻' })
  })

  it('makes no change for ge at the first character', () => {
    expect(calculateTextChange('foo', 0, { kind: 'delete', motion: 'ge' })).toBeUndefined()
    expect(calculateTextChange('foo', 0, { kind: 'case', mode: 'upper', motion: 'ge' })).toBeUndefined()
  })

  it('reports where a yank starts', () => {
    expect(calculateTextChange('foo bar', 5, { kind: 'yank', motion: 'iw' })).toEqual({
      kind: 'yank',
      registerText: 'bar',
      start: 4,
    })
  })
})

describe('Vim character finds and whole characters', () => {
  // @requirement PRODUCT.md §20.2.33
  it('does not repeat a forward till-find from an empty line onto the next line', () => {
    const text = 'a!b\n\na!b'

    expect(textMotion(text, 4, ';t!')).toBeUndefined()
    expect(calculateTextChange(text, 4, { kind: 'delete', motion: ';t!' })).toBeUndefined()
  })

  // `1️⃣` is the digit 1 followed by two combining code points; `T1` and `f1` find its first one.
  const keycap = '1️⃣'

  // @requirement PRODUCT.md §4.3
  it.each([
    ['T stops after the whole character it found', `${keycap}ab`, 4, 'T1', { target: 3, start: 3, end: 4 }],
    ['t stops before the whole character it found', `a${keycap}x`, 0, 'tx', { target: 1, start: 0, end: 4 }],
    ['f covers the whole character it found', `a${keycap}x`, 0, 'f1', { target: 1, start: 0, end: 4 }],
  ] as const)('%s', (_name, text, cursor, motion, expected) => {
    expect(textMotion(text, cursor, motion)).toEqual(expected)
  })

  // @requirement PRODUCT.md §4.3
  it('never splits a character with dT', () => {
    expect(calculateTextChange(`${keycap}ab`, 4, { kind: 'delete', motion: 'T1' })).toMatchObject({
      nextText: `${keycap}b`,
    })
  })
})

describe('Vim text changes beyond deletion', () => {
  it('yanks a range, and reports no register for an empty range', () => {
    expect(calculateTextChange('one two', 0, { kind: 'yank', motion: 'w' })).toEqual({
      kind: 'yank',
      registerText: 'one ',
      start: 0,
    })
    expect(calculateTextChange('one two', 3, { kind: 'yank', motion: 'x', characters: 0 })).toEqual({
      kind: 'yank',
      start: 3,
    })
  })

  it('changes a range and records the removed text for the register', () => {
    expect(calculateTextChange('one two', 0, { kind: 'change', motion: 'w', insertedText: 'X' })).toEqual({
      kind: 'edit',
      start: 0,
      end: 3,
      inserted: 'X',
      nextText: 'X two',
      nextCursor: 0,
      registerText: 'one',
    })
    expect(calculateTextChange('one two', 0, { kind: 'change', motion: 'w' })).toMatchObject({
      inserted: '',
      nextText: ' two',
      nextCursor: 0,
      registerText: 'one',
    })
  })

  it('replaces one character, keeps the caret on it and rejects a position after the text', () => {
    expect(calculateTextChange('abc', 1, { kind: 'replace', character: 'x' })).toEqual({
      kind: 'edit',
      start: 1,
      end: 2,
      inserted: 'x',
      nextText: 'axc',
      nextCursor: 1,
    })
    expect(calculateTextChange('abc', 3, { kind: 'replace', character: 'x' })).toBeUndefined()
  })

  it('substitutes a character and keeps the removed text in the register', () => {
    expect(calculateTextChange('abc', 1, { kind: 'substitute' })).toMatchObject({
      inserted: '',
      nextText: 'ac',
      nextCursor: 1,
      registerText: 'b',
    })
  })

  it('resolves each insert entry to its edit span', () => {
    expect(calculateTextChange('  abc', 1, { kind: 'insert', entry: 'I', insertedText: 'x' })).toMatchObject({
      start: 2,
      end: 2,
      nextText: '  xabc',
    })
    expect(calculateTextChange('abc', 0, { kind: 'insert', entry: 'A', insertedText: 'x' })).toMatchObject({
      start: 3,
      end: 3,
      nextText: 'abcx',
    })
    expect(calculateTextChange('abc', 0, { kind: 'insert', entry: 'a', insertedText: 'x' })).toMatchObject({
      start: 1,
      end: 1,
      nextText: 'axbc',
    })
    expect(calculateTextChange('abc', 1, { kind: 'insert', entry: 'i', insertedText: 'x' })).toMatchObject({
      start: 1,
      end: 1,
      nextText: 'axbc',
    })
  })

  it('pastes before and after the cursor', () => {
    expect(calculateTextChange('abc', 1, { kind: 'paste', after: true, text: 'XY' })).toEqual({
      kind: 'edit',
      start: 2,
      end: 2,
      inserted: 'XY',
      nextText: 'abXYc',
      nextCursor: 3,
    })
    expect(calculateTextChange('abc', 1, { kind: 'paste', after: false, text: 'XY' })).toEqual({
      kind: 'edit',
      start: 1,
      end: 1,
      inserted: 'XY',
      nextText: 'aXYbc',
      nextCursor: 2,
    })
  })

  it('puts with the caret after the inserted text for gp and gP', () => {
    expect(calculateTextChange('abc', 1, { kind: 'paste', after: true, text: 'XY', past: true })).toMatchObject({
      nextText: 'abXYc',
      nextCursor: 4,
    })
    expect(calculateTextChange('abc', 1, { kind: 'paste', after: false, text: 'XY', past: true })).toMatchObject({
      nextText: 'aXYbc',
      nextCursor: 3,
    })
    // At the end of the text the raw cursor equals the text length; the Normal caret clamps it.
    expect(calculateTextChange('abc', 2, { kind: 'paste', after: true, text: 'XY', past: true })).toMatchObject({
      nextText: 'abcXY',
      nextCursor: 5,
    })
  })

  it('overwrites without extending past the text', () => {
    expect(calculateTextChange('abc', 0, { kind: 'overwrite', text: 'XY', replaced: 1 })).toEqual({
      kind: 'edit',
      start: 0,
      end: 1,
      inserted: 'XY',
      nextText: 'XYbc',
      nextCursor: 1,
    })
    expect(calculateTextChange('abc', 2, { kind: 'overwrite', text: 'XY', replaced: 5 })).toEqual({
      kind: 'edit',
      start: 2,
      end: 3,
      inserted: 'XY',
      nextText: 'abXY',
      nextCursor: 3,
    })
  })

  // @requirement PRODUCT.md §20.2.20
  it('replaces a line break when replaying a Visual put over it', () => {
    const put = calculateTextChange('ab\ncd', 1, { kind: 'overwrite', text: 'xy', replaced: 2 }, true)

    expect(put).toMatchObject({ kind: 'edit', start: 1, end: 3, nextText: 'axycd', nextCursor: 2 })
  })

  it('changes case over one character or a Visual span and rejects an empty range', () => {
    expect(calculateTextChange('aBc', 0, { kind: 'case', mode: 'toggle' })).toEqual({
      kind: 'edit',
      start: 0,
      end: 1,
      inserted: 'A',
      nextText: 'ABc',
      nextCursor: 1,
      edits: [{ start: 0, end: 1, inserted: 'A' }],
    })
    const span = { kind: 'case', motion: 'x', characters: 2 } as const
    expect(calculateTextChange('aBc', 0, { ...span, mode: 'upper' })).toMatchObject({ inserted: 'AB', nextCursor: 0 })
    expect(calculateTextChange('aBc', 0, { ...span, mode: 'lower' })).toMatchObject({ inserted: 'ab', nextCursor: 0 })
    expect(calculateTextChange('abc', 3, { kind: 'case', mode: 'toggle' })).toBeUndefined()
  })

  it('changes case over a motion range and leaves the caret at its start', () => {
    expect(calculateTextChange('foo bar baz', 4, { kind: 'case', mode: 'upper', motion: 'w' })).toMatchObject({
      start: 4,
      end: 8,
      inserted: 'BAR ',
      nextText: 'foo BAR baz',
      nextCursor: 4,
    })
    expect(calculateTextChange('foo bar', 4, { kind: 'case', mode: 'upper', motion: 'b' })).toMatchObject({
      nextText: 'FOO bar',
      nextCursor: 0,
    })
    expect(calculateTextChange('foo bar', 0, { kind: 'case', mode: 'toggle', motion: 'all' })).toMatchObject({
      nextText: 'FOO BAR',
      nextCursor: 0,
    })
    expect(calculateTextChange('foo', 0, { kind: 'case', mode: 'upper', motion: 'fz' })).toBeUndefined()
    expect(calculateTextChange('', 0, { kind: 'case', mode: 'upper', motion: 'all' })).toBeUndefined()
  })

  it('ends a case change with w at the last word of its line, as an operator range', () => {
    expect(calculateTextChange('one\ntwo', 0, { kind: 'case', mode: 'upper', motion: 'w' })).toEqual({
      kind: 'edit',
      start: 0,
      end: 3,
      inserted: 'ONE',
      nextText: 'ONE\ntwo',
      nextCursor: 0,
      edits: [{ start: 0, end: 3, inserted: 'ONE' }],
    })
  })

  it('rewrites case around hyperlinks and across a length change', () => {
    const url = 'https://Example.test'
    const links = [{ start: 2, end: 2 + url.length, url }]
    const text = `ß ${url} ß`

    expect(calculateTextChange(text, 0, { kind: 'case', mode: 'upper', motion: 'all' }, false, links)).toMatchObject({
      nextText: `SS ${url} SS`,
      nextCursor: 0,
    })
  })

  // @requirement PRODUCT.md §20.2.11
  it('limits a case change to its selected text between hyperlinks', () => {
    const first = 'https://first.test'
    const second = 'https://second.test'
    const text = `${first} alpha beta ${second} tail`
    const start = first.length + 1
    const end = start + 'alpha'.length
    const secondStart = text.indexOf(second)
    const links = [
      { start: 0, end: first.length, url: first },
      { start: secondStart, end: secondStart + second.length, url: second },
    ]

    const change = { kind: 'case', mode: 'upper', motion: 'x', characters: 5 } as const
    expect(calculateTextChange(text, start, change, false, links)).toMatchObject({
      nextText: `${first} ALPHA beta ${second} tail`,
      edits: [{ start, end, inserted: 'ALPHA' }],
    })
  })

  // @requirement PRODUCT.md §20.2.11
  it('does not change either hyperlink when a case selection starts and ends inside links', () => {
    const first = 'https://First.test'
    const second = 'https://Second.test'
    const text = `${first} ß ${second} tail`
    const start = first.length - 3
    const linkStart = text.indexOf(second)
    const end = linkStart + 'https://Second'.length
    const links = [
      { start: 0, end: first.length, url: first },
      { start: linkStart, end: linkStart + second.length, url: second },
    ]

    const change = calculateTextChange(
      text,
      start,
      { kind: 'case', mode: 'upper', motion: 'x', characters: end - start },
      false,
      links,
    )

    expect(change).toMatchObject({
      edits: [{ start: first.length, end: linkStart, inserted: ' SS ' }],
      nextText: `${first} SS ${second} tail`,
    })
  })

  it('replays change and substitute edits through their recorded offset', () => {
    expect(
      calculateTextChange(
        'abc',
        1,
        { kind: 'change', motion: 'x', insertedText: 'XY', insertOffset: 0, deleteCount: 1 },
        true,
      ),
      // Typing at the removal site and the removal are one range, not two edits.
    ).toEqual({ kind: 'edit', start: 1, end: 3, inserted: 'XY', nextText: 'aXY', nextCursor: 2, registerText: 'b' })
    expect(
      calculateTextChange(
        'abc',
        1,
        { kind: 'change', motion: 'x', characters: 2, insertedText: 'Z', insertOffset: 0, deleteCount: 0 },
        true,
      ),
    ).toMatchObject({ nextText: 'aZ', nextCursor: 1 })
    expect(
      calculateTextChange(
        'abc',
        1,
        { kind: 'change', motion: 'x', insertedText: 'Z', insertOffset: 0, deleteCount: 1 },
        true,
      ),
    ).toMatchObject({ nextText: 'aZ' })
    expect(
      calculateTextChange('abc', 1, { kind: 'substitute', insertedText: 'Z', insertOffset: 0, deleteCount: 1 }, true),
    ).toMatchObject({ nextText: 'aZ' })
  })

  it('returns undefined when a delete motion matches nothing', () => {
    expect(calculateTextChange('abc', 0, { kind: 'delete', motion: 'fZ' })).toBeUndefined()
  })

  it('keeps the caret for an edit that inserts and removes inside the text', () => {
    expect(calculateTextChange('aQc', 1, { kind: 'delete', motion: 'x', insertedText: 'QR' })).toMatchObject({
      nextText: 'aQRc',
      nextCursor: 2,
    })
  })

  it('bounds substitute spans and advances the caret by the inserted length', () => {
    expect(calculateTextChange('abc', 1, { kind: 'substitute', insertedText: 'Z' })).toEqual({
      kind: 'edit',
      start: 1,
      end: 2,
      inserted: 'Z',
      nextText: 'aZc',
      nextCursor: 1,
      registerText: 'b',
    })
    expect(calculateTextChange('abc', 0, { kind: 'substitute', insertedText: 'QR' })).toMatchObject({
      nextText: 'QRbc',
      nextCursor: 1,
    })
  })

  it('advances the insert caret by the inserted length', () => {
    expect(calculateTextChange('abc', 0, { kind: 'insert', entry: 'i', insertedText: 'QR' })).toMatchObject({
      nextText: 'QRabc',
      nextCursor: 1,
    })
    expect(calculateTextChange('abc', 1, { kind: 'insert', entry: 'i', insertedText: '' })).toMatchObject({
      start: 1,
      end: 1,
      nextText: 'abc',
      nextCursor: 1,
    })
  })

  it('omits the register for an empty deletion and keeps the caret in place', () => {
    expect(calculateTextChange('abc', 2, { kind: 'delete', motion: 'x', characters: 0 })).toEqual({
      kind: 'edit',
      start: 2,
      end: 2,
      inserted: '',
      nextText: 'abc',
      nextCursor: 2,
    })
    expect(calculateTextChange('one two', 4, { kind: 'delete', motion: 'x' })).toMatchObject({
      nextCursor: 4,
    })
  })
})
