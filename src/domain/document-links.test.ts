import { describe, expect, it } from 'vitest'
import { applyTextEdits, caseEdits, hasHttpLink, linkAtPosition, nodeLinks, transformCase } from './document-links'

describe('linkAtPosition', () => {
  const url = 'https://example.com'
  const link = { start: 1, end: 1 + url.length, url }

  it('matches the link at its first and last character', () => {
    expect(linkAtPosition([link], link.start)).toEqual(link)
    expect(linkAtPosition([link], link.end - 1)).toEqual(link)
  })

  it('does not match the characters immediately before or after the link', () => {
    expect(linkAtPosition([link], link.start - 1)).toBeUndefined()
    expect(linkAtPosition([link], link.end)).toBeUndefined()
  })

  it('returns undefined when there are no links', () => {
    expect(linkAtPosition([], 0)).toBeUndefined()
  })

  it('picks the link that actually covers the position among several', () => {
    const other = { start: link.end + 5, end: link.end + 10, url: 'https://example.org' }

    expect(linkAtPosition([link, other], other.start)).toEqual(other)
    expect(linkAtPosition([link, other], link.start)).toEqual(link)
  })
})

// @requirement PRODUCT.md §13
describe('hyperlinks of a node', () => {
  it('finds every whitespace-delimited HTTP(S) address of the text, in text order', () => {
    const text = 'see https://a.test and\tHTTP://B.TEST\nhttps://c.test/path?q=1'

    expect(nodeLinks({ text })).toEqual([
      { start: 4, end: 18, url: 'https://a.test' },
      { start: 23, end: 36, url: 'HTTP://B.TEST' },
      { start: 37, end: text.length, url: 'https://c.test/path?q=1' },
    ])
  })

  it.each([
    ['plain text', 'ordinary text'],
    ['a scheme without a host', 'https://'],
    ['another scheme', 'ftp://a.test mailto:a@a.test'],
    ['an address in brackets', '(https://a.test)'],
    ['an address after other characters', 'Xhttps://a.test'],
    ['an address after a control character', '\u0000https://a.test'],
  ])('finds no hyperlink in %s', (_case, text) => {
    expect(nodeLinks({ text })).toEqual([])
    expect(hasHttpLink(text)).toBe(false)
  })

  it('takes the whole word as the address, including punctuation that follows it', () => {
    expect(nodeLinks({ text: 'https://a.test. https://a.testhttps://b.test' })).toEqual([
      { start: 0, end: 15, url: 'https://a.test.' },
      { start: 16, end: 44, url: 'https://a.testhttps://b.test' },
    ])
  })

  it('reads the text alone and ignores a range kept with the node by an older build', () => {
    const stored = { text: 'Xhttps://a.test b', links: [{ start: 1, end: 15, url: 'https://a.test' }] }

    expect(nodeLinks(stored)).toEqual([])
  })

  it('keeps one result for a node object and computes another node from its own text', () => {
    const node = { text: 'https://a.test' }

    const first = nodeLinks(node)

    expect(nodeLinks(node)).toBe(first)
    expect(nodeLinks({ text: 'https://a.test' })).toEqual(first)
    expect(nodeLinks({ text: 'https://b.test' })).toEqual([{ start: 0, end: 14, url: 'https://b.test' }])
  })

  it('shares one empty result between all nodes without a hyperlink', () => {
    const none = nodeLinks({ text: 'plain' })

    expect(nodeLinks({ text: 'a scheme alone: https://' })).toBe(none)
    expect(Object.isFrozen(none)).toBe(true)
  })

  it('reports whether any word is a hyperlink', () => {
    expect(hasHttpLink('a https://a.test')).toBe(true)
    expect(hasHttpLink('HTTPS://A.TEST')).toBe(true)
    expect(hasHttpLink('a https: //a.test')).toBe(false)
  })

  // @requirement PRODUCT.md §5.1
  // @requirement PRODUCT.md §8.3
  it.each([
    ['whitespace typed inside an address', 'https://a.test/ https://b.test', ['https://a.test/', 'https://b.test']],
    ['a character deleted inside an address', 'go https://exmple.com now', ['https://exmple.com']],
    ['a character typed at the end of an address', 'go https://example.com/ now', ['https://example.com/']],
    ['a path typed after one address', 'https://a.test/a https://b.test', ['https://a.test/a', 'https://b.test']],
    ['words typed after an address and a space', 'http://a.co/ hello this is a great resource', ['http://a.co/']],
    ['a scheme broken by an edit', 'htps://example.com', []],
    ['a broken scheme repaired by an edit', 'A https://example.com B', ['https://example.com']],
    ['a separator deleted after an address', 'https://a.test/path', ['https://a.test/path']],
    ['a scheme typed before a host name', 'see https://a.test', ['https://a.test']],
    ['brackets removed around an address', 'https://a.test', ['https://a.test']],
    ['a character typed before an address', 'xhttps://a.test', []],
    ['a bracket typed after a scheme', 'https://[a.test', []],
    ['two notes joined at an address', 'see https://a.testmore', ['https://a.testmore']],
    ['a note split inside an address', 'https://a.test', ['https://a.test']],
  ])('has the hyperlinks of the text left by %s', (_case, text, urls) => {
    expect(nodeLinks({ text }).map((link) => link.url)).toEqual(urls)
  })
})

describe('edits of separate spans', () => {
  it('applies the edits in text order and keeps the text between them', () => {
    expect(
      applyTextEdits('one two three', [
        { start: 0, end: 3, inserted: 'ONE' },
        { start: 4, end: 4, inserted: '(' },
        { start: 7, end: 13, inserted: ')' },
      ]),
    ).toBe('ONE (two)')
    expect(applyTextEdits('abc', [])).toBe('abc')
  })

  it('applies an insertion and a replacement that start at the same offset in their given order', () => {
    expect(
      applyTextEdits('abc', [
        { start: 1, end: 1, inserted: '<' },
        { start: 1, end: 2, inserted: 'B' },
        { start: 3, end: 3, inserted: '>' },
      ]),
    ).toBe('a<Bc>')
  })

  it.each([
    [
      'overlap',
      [
        { start: 0, end: 4, inserted: 'X' },
        { start: 2, end: 5, inserted: 'Y' },
      ],
    ],
    [
      'are out of text order',
      [
        { start: 4, end: 5, inserted: 'X' },
        { start: 0, end: 1, inserted: 'Y' },
      ],
    ],
    ['end before they start', [{ start: 3, end: 2, inserted: 'X' }]],
    ['reach past the text', [{ start: 5, end: 7, inserted: 'X' }]],
  ])('changes nothing when the edits %s', (_case, edits) => {
    expect(applyTextEdits('abcdef', edits)).toBe('abcdef')
  })
})

describe('Vim case change', () => {
  it('toggles, lowers and uppers each character independently', () => {
    expect(transformCase('aBc', 'toggle')).toBe('AbC')
    expect(transformCase('aBc', 'lower')).toBe('abc')
    expect(transformCase('aBc', 'upper')).toBe('ABC')
  })

  it('keeps Unicode case expansion', () => {
    expect(transformCase('İ', 'lower')).toBe('i̇')
    expect(transformCase('ß', 'upper')).toBe('SS')
  })

  // @requirement PRODUCT.md §20.2.11
  it('rewrites case around hyperlinks and across a length change', () => {
    const url = 'https://Example.test'
    const text = `ß ${url} ß`

    expect(caseEdits(text, 0, text.length, 'upper')).toEqual([
      { start: 0, end: 2, inserted: 'SS ' },
      { start: 2 + url.length, end: text.length, inserted: ' SS' },
    ])
    expect(caseEdits(text, 3, 10, 'upper')).toEqual([])
    expect(caseEdits('abc', 1, 3, 'upper')).toEqual([{ start: 1, end: 3, inserted: 'BC' }])
    expect(caseEdits('ABC', 0, 3, 'upper')).toEqual([])
  })

  // @requirement PRODUCT.md §20.2.11
  it('limits the edits to the selected text between hyperlinks', () => {
    const first = 'https://first.test'
    const second = 'https://second.test'
    const text = `${first} alpha beta ${second} tail`
    const start = first.length + 1
    const end = start + 'alpha'.length
    const secondStart = text.indexOf(second)

    expect(caseEdits(text, start, end, 'upper')).toEqual([{ start, end, inserted: 'ALPHA' }])
    expect(caseEdits(text, 0, text.length, 'upper')).toEqual([
      { start: first.length, end: secondStart, inserted: ' ALPHA BETA ' },
      { start: secondStart + second.length, end: text.length, inserted: ' TAIL' },
    ])
  })

  // @requirement PRODUCT.md §20.2.11
  it('changes an address joined to other text, because the whole word is no hyperlink', () => {
    const text = '(https://a.test) Xhttps://b.test'

    expect(caseEdits(text, 0, text.length, 'upper')).toEqual([
      { start: 0, end: text.length, inserted: '(HTTPS://A.TEST) XHTTPS://B.TEST' },
    ])
  })

  // @requirement PRODUCT.md §20.2.11
  it('changes a whole text outside its hyperlinks and moves each hyperlink with the text before it', () => {
    const first = 'https://First.test'
    const second = 'https://Second.test'
    const text = `ß ${first} ß ${second} ß`
    const secondStart = text.indexOf(second)

    const result = applyTextEdits(text, caseEdits(text, 0, text.length, 'upper'))

    expect(result).toBe(`SS ${first} SS ${second} SS`)
    expect(nodeLinks({ text: result })).toEqual([
      { start: 3, end: 3 + first.length, url: first },
      { start: secondStart + 2, end: secondStart + 2 + second.length, url: second },
    ])
  })

  it('leaves a text whose case does not change, and a text that is one address, as they are', () => {
    const url = 'https://a.test'

    expect(applyTextEdits(`${url} ABC`, caseEdits(`${url} ABC`, 0, url.length + 4, 'upper'))).toBe(`${url} ABC`)
    expect(caseEdits('HTTPS://A.TEST', 0, 14, 'lower')).toEqual([])
    expect(applyTextEdits('aB', caseEdits('aB', 0, 2, 'toggle'))).toBe('Ab')
  })
})
