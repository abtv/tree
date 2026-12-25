import { describe, expect, it } from 'vitest'
import { countInsertedWords, countPastedWords, insertsHyperlink, type TextSpan } from './save-policy'

describe('countInsertedWords', () => {
  it('counts a word once as it is typed one character at a time', () => {
    let text = ''
    let count = 0
    for (const character of 'hello') {
      const next = text + character
      count += countInsertedWords(text, next)
      text = next
    }

    expect(count).toBe(1)
  })

  it('counts each new word separated by whitespace', () => {
    let text = ''
    let count = 0
    for (const character of 'hello world again') {
      const next = text + character
      count += countInsertedWords(text, next)
      text = next
    }

    expect(count).toBe(3)
  })

  it('ignores deletions', () => {
    expect(countInsertedWords('hello world', 'hello')).toBe(0)
    expect(countInsertedWords('hello world', 'hello wold')).toBe(0)
    expect(countInsertedWords('hello', '')).toBe(0)
  })

  it('does not count a continued word when its prefix was already present', () => {
    expect(countInsertedWords('cat', 'cats')).toBe(0)
    expect(countInsertedWords('wor', 'word')).toBe(0)
  })

  it('counts words inserted in the middle of existing text', () => {
    expect(countInsertedWords('hello world', 'hello brave world')).toBe(1)
  })

  it('counts every word of a longer replacement of the old text', () => {
    expect(countInsertedWords('cat', 'dog and bird')).toBe(3)
    expect(countInsertedWords('hello world', 'hello big wide')).toBe(2)
  })

  it('counts a word repeated after text that already ends with it', () => {
    expect(countInsertedWords('a', 'a a')).toBe(1)
    expect(countInsertedWords('ab', 'ab ab')).toBe(1)
  })
})

// @requirement PRODUCT.md §16.1.1
describe('insertsHyperlink', () => {
  const edit = (previous: string, next: string, written?: readonly TextSpan[]): boolean =>
    insertsHyperlink({ text: previous }, { text: next }, written)

  it.each([
    ['an address completed by typing', 'see http://', 'see http://e'],
    ['an address completed by an input method', 'see ', 'see https://example.com/日本'],
    ['whitespace typed before a joined address', 'xhttps://example.com', 'x https://example.com'],
    ['a character deleted before a joined address', '(https://example.com', 'https://example.com'],
    ['a broken address that becomes valid again', 'htps://example.com', 'https://example.com'],
    ['a second address beside the first', 'https://a.test', 'https://a.test https://b.test'],
    ['one address split into two by a space', 'https://a.testhttps://b.test', 'https://a.test https://b.test'],
  ])('is true for %s', (_case, previous, next) => {
    expect(edit(previous, next)).toBe(true)
  })

  it.each([
    ['one valid address edited into another', 'https://example.com', 'https://example.com/a'],
    ['a character replaced inside an address', 'https://example.com', 'https://exbmple.com'],
    // Two addresses always share their scheme, so the difference between the texts never holds a whole one.
    ['an address replaced by another without written spans', 'https://old.example', 'http://new.example'],
    ['text typed beside a hyperlink', 'https://example.com ', 'https://example.com a'],
    ['text deleted beside a hyperlink', 'see https://example.com now', 'see https://example.com no'],
    ['a space typed inside a hyperlink that leaves one hyperlink', 'https://a.test/b', 'https://a.test /b'],
    ['an address joined to a typed character', 'https://example.com', 'xhttps://example.com'],
    ['an address broken by an edit', 'https://example.com', 'htps://example.com'],
    ['two addresses joined into one', 'https://a.test https://b.test', 'https://a.testhttps://b.test'],
    ['the same text', 'see https://example.com', 'see https://example.com'],
    ['text without an address', 'one', 'one two'],
  ])('is false for %s', (_case, previous, next) => {
    expect(edit(previous, next)).toBe(false)
  })

  it('takes the written spans it is given instead of the difference between the texts', () => {
    const previous = 'see this and https://old.example'
    const next = 'see it and https://new.example'

    expect(edit(previous, next, [{ start: 11, end: 30 }])).toBe(true)
    expect(edit(previous, next, [{ start: 4, end: 6 }])).toBe(false)
    expect(edit(previous, next, [{ start: 12, end: 30 }])).toBe(false)
    expect(edit(previous, next, [{ start: 11, end: 29 }])).toBe(false)
    expect(edit(previous, next, [])).toBe(false)
  })

  it('counts an address written again over the same address', () => {
    const text = 'see https://example.com'

    expect(edit(text, text, [{ start: 4, end: 23 }])).toBe(true)
    expect(edit(text, text, [{ start: 0, end: 23 }])).toBe(true)
  })

  it('counts more hyperlinks than before whatever spans are given', () => {
    expect(edit('a', 'a https://example.com', [])).toBe(true)
  })
})

describe('countPastedWords', () => {
  it('counts whole pasted words', () => {
    expect(countPastedWords('foo bar', undefined)).toBe(2)
  })

  it('does not count a paste that continues an existing word', () => {
    expect(countPastedWords('foo', 'a')).toBe(0)
  })

  it('counts a paste that begins after whitespace', () => {
    expect(countPastedWords('foo', ' ')).toBe(1)
  })

  it('counts each pasted line independently', () => {
    expect(countPastedWords('a\nb c', undefined)).toBe(3)
    expect(countPastedWords('one\ntwo', 'x')).toBe(1)
  })

  it('treats CRLF and lone CR as line breaks between words', () => {
    expect(countPastedWords('one\r\ntwo\rthree', undefined)).toBe(3)
  })
})
