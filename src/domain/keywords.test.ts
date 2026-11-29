import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Document, TreeNode } from './document-types'
import {
  KeywordMatcher,
  keywordAt,
  keywordKey,
  keywordMatcherFor,
  keywordPhraseAt,
  nodesWithKeyword,
  normalizeKeyword,
  normalizeKeywordList,
  suggestKeywords,
  toggleKeyword,
} from './keywords'

const node = (id: string, text: string, children: readonly TreeNode[] = []): TreeNode => ({ id, text, children })
const texts = (text: string, ranges: readonly { start: number; end: number }[]): string[] =>
  ranges.map(({ start, end }) => text.slice(start, end))

describe('keyword normalization', () => {
  // @requirement PRODUCT.md §20.16.1
  it.each([
    ['  Foo \t  Bar  ', 'Foo Bar'],
    ['foo  bar', 'foo bar'],
    ['Café', 'Café'],
    ['x', 'x'],
    ['42', '42'],
  ])('stores %j as %j', (phrase, stored) => {
    expect(normalizeKeyword(phrase)).toBe(stored)
  })

  // @requirement PRODUCT.md §20.16.1
  it.each(['', '   ', '!', '-- ?'])('rejects %j because it names no word', (phrase) => {
    expect(normalizeKeyword(phrase)).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.16.1
  it('keeps the first spelling of each case-insensitive identity and drops empty entries', () => {
    expect(normalizeKeywordList(['Foo  Bar', 'foo bar', '  ', 'Baz', 'BAZ', '!'])).toEqual(['Foo Bar', 'Baz'])
    expect(keywordKey(' FOO\tbar ')).toBe('foo bar')
  })
})

describe('toggling keywords', () => {
  const document: Document = { roots: [node('a', 'text')] }

  // @requirement PRODUCT.md §20.16.1
  it('adds a normalized phrase, removes it by any spelling, and omits an empty list', () => {
    const added = toggleKeyword(document, 'Foo   Bar')

    expect(added.keywords).toEqual(['Foo Bar'])
    expect(added.roots).toBe(document.roots)

    const removed = toggleKeyword(added, 'foo bar')

    expect(removed).toEqual(document)
    expect(removed).not.toHaveProperty('keywords')
  })

  // @requirement PRODUCT.md §20.16.1
  it('changes nothing for a phrase without a word', () => {
    expect(toggleKeyword(document, ' ? ')).toBe(document)
  })
})

describe('recognizing keywords', () => {
  // @requirement PRODUCT.md §20.16.2
  it('matches whole words, any case and any whitespace run inside one node', () => {
    const matcher = new KeywordMatcher(['Foo Bar', 'cat'])
    const text = 'x foo \t BAR, category cat Cat. foo\nbar'

    expect(texts(text, matcher.find(text))).toEqual(['foo \t BAR', 'cat', 'Cat', 'foo\nbar'])
    expect(matcher.find(text).map(({ key }) => key)).toEqual(['foo bar', 'cat', 'cat', 'foo bar'])
  })

  // @requirement PRODUCT.md §20.16.2
  it('prefers the longest keyword at a position', () => {
    const matcher = new KeywordMatcher(['foo', 'foo bar'])

    expect(texts('foo bar foo', matcher.find('foo bar foo'))).toEqual(['foo bar', 'foo'])
  })

  // @requirement PRODUCT.md §20.16.2
  it('identifies an occurrence by its keyword when case folding differs from lowercase', () => {
    const matcher = new KeywordMatcher(['σ', 'Mass'])
    const text = 'ς Σ maſſ'

    expect(texts(text, matcher.find(text))).toEqual(['ς', 'Σ', 'maſſ'])
    expect(matcher.find(text).map(({ key }) => key)).toEqual(['σ', 'σ', 'mass'])
  })

  // @requirement PRODUCT.md §20.16.2
  it('treats regular-expression characters in a phrase literally', () => {
    const matcher = new KeywordMatcher(['C++ (core)', 'a.b'])

    expect(texts('use C++ (core) not axb or a.b', matcher.find('use C++ (core) not axb or a.b'))).toEqual([
      'C++ (core)',
      'a.b',
    ])
    expect(new KeywordMatcher(['core']).find('C++ (core)')).toEqual([{ start: 5, end: 9, key: 'core' }])
  })

  // @requirement PRODUCT.md §20.16.2
  it('excludes hyperlink text but recognizes a keyword after #, @ or &', () => {
    const matcher = new KeywordMatcher(['alex', 'review'])
    const linked: TreeNode = {
      ...node('n', 'alex #alex @alex &review review'),
      links: [{ start: 0, end: 4, url: 'https://example.com' }],
    }

    expect(texts(linked.text, matcher.nodeKeywords(linked))).toEqual(['alex', 'alex', 'review', 'review'])
  })

  // @requirement PRODUCT.md §20.16.2
  it('recognizes nothing without keywords and caches occurrences by node identity', () => {
    const value = node('n', 'alex')
    const matcher = new KeywordMatcher(['alex'])

    expect(new KeywordMatcher([]).empty).toBe(true)
    expect(new KeywordMatcher([]).nodeKeywords(value)).toEqual([])
    expect(matcher.nodeKeywords(value)).toBe(matcher.nodeKeywords(value))
  })

  // @requirement PRODUCT.md §20.16.2
  it('shares one matcher per keyword list', () => {
    const document: Document = { roots: [node('a', 'text')], keywords: ['alex'] }

    expect(keywordMatcherFor(document)).toBe(keywordMatcherFor({ ...document }))
    expect(keywordMatcherFor({ roots: [] }).empty).toBe(true)
  })

  // @requirement PRODUCT.md §20.16.2
  it('finds the occurrence under a caret, which stands on a character', () => {
    const ranges = new KeywordMatcher(['alex']).find('to alex.')

    expect(keywordAt(ranges, 3)?.key).toBe('alex')
    expect(keywordAt(ranges, 6)?.key).toBe('alex')
    expect(keywordAt(ranges, 7)).toBeUndefined()
    expect(keywordAt(ranges, 2)).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.16.4
  it('lists every node containing the keyword in document order, including folded descendants', () => {
    const document: Document = {
      roots: [node('a', 'Alex', [node('b', 'none', [node('c', 'see ALEX')])]), node('d', 'alexander')],
      keywords: ['alex'],
    }

    expect(nodesWithKeyword(document, 'alex').map(({ id }) => id)).toEqual(['a', 'c'])
    expect(nodesWithKeyword(document, 'bob')).toEqual([])
  })

  // @requirement PRODUCT.md §20.16.2
  // @requirement PRODUCT.md §20.16.4
  it('lists a node only where the keyword itself occurs, not inside a longer keyword that wins', () => {
    const document: Document = {
      roots: [node('both', 'foo bar'), node('short', 'foo baz'), node('long', 'say foo bar, then foo')],
      keywords: ['foo', 'foo bar'],
    }

    expect(nodesWithKeyword(document, 'foo').map(({ id }) => id)).toEqual(['short', 'long'])
    expect(nodesWithKeyword(document, 'foo bar').map(({ id }) => id)).toEqual(['both', 'long'])
    // A node listed before stays listed even without an occurrence.
    expect(nodesWithKeyword(document, 'foo', new Set(['both'])).map(({ id }) => id)).toEqual(['both', 'short', 'long'])
  })
})

describe('recognizing keywords in a text prefix', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  // @requirement PRODUCT.md §20.16.2
  it.each([
    ['a longer phrase that crosses the limit', ['foo', 'foo bar'], `${'x'.repeat(154)} foo   bar`],
    ['a phrase that starts earlier and crosses the limit', ['a b c', 'b'], `${'x'.repeat(156)} a b c`],
    ['a word that an astral letter after the limit continues', ['Lau'], `${'x '.repeat(78)}Lau\u{1D400}`],
  ])('leaves out an occurrence that only the cut would create: %s', (_case, keywords, text) => {
    const matcher = new KeywordMatcher(keywords)

    expect(matcher.find(text).filter(({ end }) => end <= 160)).toEqual([])
    expect(matcher.findInPrefix(text, 160)).toEqual([])
  })

  // @requirement PRODUCT.md §20.16.2
  it('keeps an occurrence that ends at the limit before a non-letter and skips one inside a link', () => {
    const matcher = new KeywordMatcher(['Lau'])
    const text = `Lau ${'x '.repeat(76)}Lau😀 Lau`
    const link = { start: 0, end: 3, url: 'https://example.com' }

    expect(texts(text, matcher.findInPrefix(text, 159))).toEqual(['Lau', 'Lau'])
    expect(matcher.findInPrefix(text, 159, [link])).toEqual([{ start: 156, end: 159, key: 'lau' }])
  })

  // @requirement PRODUCT.md §20.16.2
  // @requirement PRODUCT.md §22.1
  it('reads each link once per node version and searches nothing again for the same node', () => {
    const matcher = new KeywordMatcher(['Launch'])
    const linkCount = 100_000
    let linkReads = 0
    const links = new Proxy(
      [
        { start: 0, end: 6, url: 'https://example.com' },
        ...Array.from({ length: linkCount }, (_, index) => ({
          start: 200 + index * 2,
          end: 201 + index * 2,
          url: 'https://example.com',
        })),
      ],
      {
        get(target, key, receiver) {
          if (typeof key === 'string' && /^\d+$/.test(key)) linkReads++
          return Reflect.get(target, key, receiver) as unknown
        },
      },
    )
    const linked: TreeNode = { id: 'a', text: 'Launch '.repeat(30), links, children: [] }

    const first = matcher.nodePrefixKeywords(linked, 160)

    expect(first).toHaveLength(22)
    expect(first[0]).toEqual({ start: 7, end: 13, key: 'launch' })
    // A per-occurrence link check reads every link for each of the 22 occurrences.
    expect(linkReads).toBeLessThanOrEqual(linkCount + 10)

    linkReads = 0
    const exec = vi.spyOn(RegExp.prototype, 'exec')
    const second = matcher.nodePrefixKeywords(linked, 160)

    expect(second).toBe(first)
    expect(exec).not.toHaveBeenCalled()
    expect(linkReads).toBe(0)
  })
})

describe('choosing a phrase to mark', () => {
  // @requirement PRODUCT.md §20.16.1
  it.each([
    [3, 4, 'hello'],
    [8, 14, 'wonderful'],
    [2, 13, 'hello wonderful'],
    [5, 5, 'hello'],
    [21, 21, 'world'],
  ])('extends %i–%i of "hello wonderful world" to %j', (start, end, phrase) => {
    expect(keywordPhraseAt('hello wonderful world', start, end)).toBe(phrase)
  })

  // @requirement PRODUCT.md §20.16.1
  it('finds no word under a Normal caret on a space or between punctuation', () => {
    expect(keywordPhraseAt('hello wonderful', 5, 6)).toBeUndefined()
    expect(keywordPhraseAt('a -- b', 2, 3)).toBeUndefined()
    expect(keywordPhraseAt('', 0, 0)).toBeUndefined()
  })
})

describe('completing keywords', () => {
  const keywords = ['Foo Bar', 'Fondue', 'Top Bob']

  // @requirement PRODUCT.md §20.16.5
  it('offers keywords that the word before the caret begins, from two characters', () => {
    expect(suggestKeywords(keywords, 'say fo', 6)).toEqual({ start: 4, end: 6, suggestions: ['Fondue', 'Foo Bar'] })
    expect(suggestKeywords(keywords, 'say f', 5)).toBeUndefined()
    expect(suggestKeywords(keywords, 'say TO', 6)?.suggestions).toEqual(['Top Bob'])
  })

  // @requirement PRODUCT.md §20.16.5
  it('continues a phrase across any whitespace run and omits a phrase typed in full', () => {
    expect(suggestKeywords(keywords, 'say foo  \tb', 11)).toEqual({ start: 4, end: 11, suggestions: ['Foo Bar'] })
    expect(suggestKeywords(keywords, 'foo bar', 7)).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.16.5
  it('offers nothing inside a word, after a space, inside a link or without keywords', () => {
    expect(suggestKeywords(keywords, 'fox', 2)).toBeUndefined()
    expect(suggestKeywords(keywords, 'fo ', 3)).toBeUndefined()
    expect(suggestKeywords(keywords, 'xfo', 3)).toBeUndefined()
    expect(suggestKeywords(keywords, 'fo', 2, [{ start: 0, end: 2, url: 'https://example.com' }])).toBeUndefined()
    expect(suggestKeywords([], 'fo', 2)).toBeUndefined()
  })
})
