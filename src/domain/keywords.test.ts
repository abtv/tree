import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Document, TreeNode } from './document-types'
import {
  KeywordMatcher,
  keywordAt,
  keywordKey,
  keywordMatcherFor,
  keywordPhraseAt,
  keywordQueryMatches,
  nodesWithKeyword,
  normalizeKeyword,
  normalizeKeywordList,
  sortedKeywords,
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

  // @requirement PRODUCT.md §20.16.1
  it('treats Greek final and medial sigma and canonically equivalent spellings as one identity', () => {
    expect(normalizeKeywordList(['Σ', 'σ', 'ς'])).toEqual(['Σ'])
    expect(keywordKey('Οςμή')).toBe(keywordKey('ΟΣΜΉ'))
    expect(normalizeKeywordList(['Café', 'café'])).toEqual(['Café'])
  })
})

describe('folding keyword case', () => {
  // @requirement PRODUCT.md §20.16.1
  // @requirement PRODUCT.md §20.16.2
  // @requirement PRODUCT.md §20.16.5
  it('folds case as recognition does, so one keyword is one identity everywhere', () => {
    const kelvin = String.fromCodePoint(0x212a)
    const micro = String.fromCodePoint(0xb5)
    const linked = 'Mass https://example.com'

    expect(normalizeKeywordList(['Mass', 'Maſſ', `${kelvin}ilo`, 'kilo', micro, 'μ'])).toEqual(['Mass', 'Kilo', micro])
    expect(suggestKeywords(['Massachusetts'], 'Maſſ', 4)?.suggestions).toEqual(['Massachusetts'])
    expect(new KeywordMatcher(['Mass', 'Maſſ https://example.com']).find(linked, [{ start: 5, end: 24 }])).toEqual([
      { start: 0, end: 4, key: keywordKey('Mass') },
    ])
    // Neither the dotless `ı` and `i` nor `ß` and `ss` match each other in recognition.
    expect(normalizeKeywordList(['ı', 'i', 'ß', 'ss'])).toEqual(['ı', 'i', 'ß', 'ss'])
  })

  // @requirement PRODUCT.md §20.16.1
  it('uses simple folding when a Greek letter expands to two letters in uppercase', () => {
    const stored = 'ᾼ'
    const lowercase = 'ᾳ'

    expect(normalizeKeywordList([stored, lowercase, 'ΑΙ'])).toEqual([stored, 'ΑΙ'])
    expect(new KeywordMatcher([stored]).find(lowercase)).toEqual([{ start: 0, end: 1, key: lowercase }])
  })

  // @requirement PRODUCT.md §20.16.3
  it('finds query words in a Search keyword result, merging overlaps', () => {
    const decomposedQuery = `CAFE${String.fromCodePoint(0x301)}`

    expect(keywordQueryMatches('Maſſ Bobby', 'mass bo ob')).toEqual([
      { start: 0, end: 4 },
      { start: 5, end: 8 },
    ])
    expect(keywordQueryMatches('Café', decomposedQuery)).toEqual([{ start: 0, end: 4 }])
    expect(keywordQueryMatches('Café', '  ')).toEqual([])
  })

  // @requirement PRODUCT.md §20.16.3
  it('highlights each match in display order at the offsets of the stored spelling', () => {
    const letter = String.fromCodePoint(0x10400)

    expect(keywordQueryMatches(`${letter}ab ab café`, 'CAFÉ  B a')).toEqual([
      { start: 2, end: 4 },
      { start: 5, end: 7 },
      { start: 8, end: 12 },
    ])
    expect(keywordQueryMatches(letter, letter.toLowerCase())).toEqual([{ start: 0, end: 2 }])
  })
})

describe('ordering keywords', () => {
  // @requirement PRODUCT.md §20.16.3
  it('sorts ignoring case and accents, and keeps the stored order of keywords that compare equal', () => {
    expect(sortedKeywords(['Beta', 'Alpha', 'alpha'])).toEqual(['Alpha', 'alpha', 'Beta'])
    expect(sortedKeywords(['é', 'e', 'd'])).toEqual(['d', 'é', 'e'])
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
  it('treats a hyphen between word characters as part of the word', () => {
    const matcher = new KeywordMatcher(['Vim', 'e-mail'])
    const text = 'Non-Vim Non‐Vim Vim-like Vim- -Vim Vim--x (Vim) e-mail'

    expect(texts(text, matcher.find(text))).toEqual(['Vim', 'Vim', 'Vim', 'Vim', 'e-mail'])
    expect(new KeywordMatcher(['mail']).find('e-mail x-ray mail')).toEqual([{ start: 13, end: 17, key: 'mail' }])
  })

  // @requirement PRODUCT.md §20.16.2
  it('prefers the longest keyword at a position', () => {
    const matcher = new KeywordMatcher(['foo', 'foo bar'])

    expect(texts('foo bar foo', matcher.find('foo bar foo'))).toEqual(['foo bar', 'foo'])
  })

  // @requirement PRODUCT.md §20.16.2
  it.each([
    ['1', '1̃'],
    ['1̃', '1'],
  ])('tries the keyword with more code units first when two have as many characters (%j, %j)', (first, second) => {
    const text = '1̃ x'

    expect(new KeywordMatcher([first, second]).find(text)).toEqual([{ start: 0, end: 2, key: keywordKey('1̃') }])
  })

  // @requirement PRODUCT.md §20.16.2
  it('lets the longest keyword win an overlap wherever it starts and keeps shorter ones beside it', () => {
    const text = 'Project Alpha meeting notes'

    expect(texts(text, new KeywordMatcher(['Project Alpha', 'Alpha meeting notes']).find(text))).toEqual([
      'Alpha meeting notes',
    ])
    expect(texts(text, new KeywordMatcher(['Project', 'Project Alpha', 'Alpha meeting notes']).find(text))).toEqual([
      'Project',
      'Alpha meeting notes',
    ])
    // Of two overlapping keywords of equal length, the earlier one wins.
    expect(texts('ab cd ef', new KeywordMatcher(['ab cd', 'cd ef']).find('ab cd ef'))).toEqual(['ab cd'])
  })

  // @requirement PRODUCT.md §20.16.1
  // @requirement PRODUCT.md §20.16.2
  it('measures keywords in whole characters, so a letter outside the BMP counts once', () => {
    // Both keywords have four characters; the Deseret letter takes two UTF-16 code units.
    const deseret = String.fromCodePoint(0x10400)
    const text = `X AB ${deseret}`

    expect(texts(text, new KeywordMatcher(['X AB', `AB ${deseret}`]).find(text))).toEqual(['X AB'])
    expect(texts(text, new KeywordMatcher([`AB ${deseret}`, 'X AB']).find(text))).toEqual(['X AB'])
  })

  // @requirement PRODUCT.md §20.16.1
  // @requirement PRODUCT.md §20.16.2
  it('counts a letter with its combining mark as one character when ranking overlaps', () => {
    // `q` with a dot above has no composed form: two code points, one character as the caret moves.
    const dotted = `q${String.fromCodePoint(0x307)}`
    const text = `X AB ${dotted}`

    expect(texts(text, new KeywordMatcher(['X AB', `AB ${dotted}`]).find(text))).toEqual(['X AB'])
  })

  // @requirement PRODUCT.md §20.16.2
  it('lets no phrase that reaches into a link hide a shorter occurrence beside it', () => {
    const matcher = new KeywordMatcher(['Team', 'Team Alex', 'Alex today'])
    const text = 'Team Alex today'

    expect(texts(text, matcher.find(text, [{ start: 5, end: 9 }]))).toEqual(['Team'])
    expect(texts(text, matcher.find(text, [{ start: 0, end: 4 }]))).toEqual(['Alex today'])
  })

  // @requirement PRODUCT.md §20.16.2
  it('keeps the shorter occurrence at each position where a link hides the longer one', () => {
    const matcher = new KeywordMatcher(['Team', 'Team Alex'])
    const text = 'see team Alex, then TEAM Alex'
    const links = [
      { start: 9, end: 13 },
      { start: 25, end: 29 },
    ]

    expect(matcher.find(text, links)).toEqual([
      { start: 4, end: 8, key: 'team' },
      { start: 20, end: 24, key: 'team' },
    ])
  })

  // @requirement PRODUCT.md §20.16.2
  it('keeps the original accent when a link leaves only the shorter keyword', () => {
    const url = 'https://example.com'
    const text = `Cafe\u0301\u3000${url} Cafe\u0301`
    const link = { start: 6, end: 6 + url.length, url }
    const matcher = new KeywordMatcher(['Café', `Café ${url}`])
    const next = { start: link.end + 1, end: text.length, key: 'café' }
    const linked = { ...node('a', text), links: [link] }

    // With no hyperlink the longer phrase wins; the real link excludes it, not the shorter phrase.
    expect(matcher.find(text)).toEqual([{ start: 0, end: link.end, key: `café ${url}` }, next])
    expect(matcher.nodeKeywords(linked)).toEqual([{ start: 0, end: 5, key: 'café' }, next])
  })

  // @requirement PRODUCT.md §20.16.2
  it('identifies an occurrence by its keyword when case folding differs from lowercase', () => {
    const matcher = new KeywordMatcher(['σ', 'Mass'])
    const text = 'ς Σ maſſ'

    expect(texts(text, matcher.find(text))).toEqual(['ς', 'Σ', 'maſſ'])
    expect(matcher.find(text).map(({ key }) => key)).toEqual(['σ', 'σ', 'mass'])
  })

  // @requirement PRODUCT.md §20.16.2
  it('recognizes canonically equivalent text and whole characters without changing offsets', () => {
    const text = 'Café and Café'

    expect(texts(text, new KeywordMatcher(['Café']).find(text))).toEqual(['Café', 'Café'])
    // A combining mark belongs to its letter, so `Cafe` does not end before it.
    expect(new KeywordMatcher(['Cafe']).find(text)).toEqual([])
    expect(texts('a 𐐀 b 𐐀𐐁', new KeywordMatcher(['𐐀']).find('a 𐐀 b 𐐀𐐁'))).toEqual(['𐐀'])
  })

  // @requirement PRODUCT.md §20.16.2
  it('maps each match back through nearby text with a different Unicode composition', () => {
    // U+0300 must stay attached to its base, both after Greek omega and after ASCII a.
    const text = 'α、β、ὼ、γ, à'.normalize('NFD')
    const matcher = new KeywordMatcher(['α', 'β', 'ὼ', 'γ', 'à'])

    expect(matcher.find(text)).toEqual([
      { start: 0, end: 1, key: 'α' },
      { start: 2, end: 3, key: 'β' },
      { start: 4, end: 6, key: 'ὼ' },
      { start: 7, end: 8, key: 'γ' },
      { start: 10, end: 12, key: 'à' },
    ])
  })

  // @requirement PRODUCT.md §20.16.2
  it('maps a keyword that composes across a non-composing mark in the middle of a stretch', () => {
    // Alpha composes with the iota subscript across the intervening combining small a.
    const original = '\u03b1\u0363\u0345'
    const keyword = '\u1fb3\u0363'
    const text = `β、${original}、γ`
    const matcher = new KeywordMatcher([keyword, 'γ'])

    expect(matcher.find(text)).toEqual([
      { start: 2, end: 5, key: keyword },
      { start: 6, end: 7, key: 'γ' },
    ])
  })

  // @requirement PRODUCT.md §20.16.2
  it('does not include preceding punctuation when that punctuation has a different NFC form', () => {
    const greekQuestionMark = String.fromCodePoint(0x37e)

    expect(new KeywordMatcher(['Launch']).find(`${greekQuestionMark}Launch`)).toEqual([
      { start: 1, end: 7, key: 'launch' },
    ])
  })

  // @requirement PRODUCT.md §20.16.2
  it('treats a hyphen after a letter with a combining mark as part of the word', () => {
    const text = `q${String.fromCodePoint(0x307)}‐Vim Vim`

    expect(new KeywordMatcher(['Vim']).find(text)).toEqual([{ start: 7, end: 10, key: 'vim' }])
  })

  // @requirement PRODUCT.md §20.16.1
  // @requirement PRODUCT.md §20.16.2
  // @requirement PRODUCT.md §20.16.5
  it('treats the variation selector and keycap mark of an emoji before a keyword as no part of its word', () => {
    const warning = `⚠${String.fromCodePoint(0xfe0f)}`
    const keycapOne = `1${String.fromCodePoint(0xfe0f, 0x20e3)}`
    const text = `${warning}Deadline, ${keycapOne}Deadline`

    expect(texts(text, new KeywordMatcher(['Deadline']).find(text))).toEqual(['Deadline', 'Deadline'])
    expect(keywordPhraseAt(text, 4, 4)).toBe('Deadline')
    expect(keywordPhraseAt(text, 16, 16)).toBe('Deadline')
    expect(suggestKeywords(['Deadline'], `${warning}De`, 4)).toEqual({ start: 2, end: 4, suggestions: ['Deadline'] })
    expect(suggestKeywords(['Deadline'], `${keycapOne}De`, 5)).toEqual({ start: 3, end: 5, suggestions: ['Deadline'] })
  })

  // @requirement PRODUCT.md §20.16.2
  it('maps the end of a keyword that closes the text back through two decomposed letters', () => {
    // Each `й` takes two code points, so the word ends four code units in, after the second composed piece.
    const text = 'йй'.normalize('NFD')

    expect(new KeywordMatcher(['йй']).find(text)).toEqual([{ start: 0, end: 4, key: keywordKey('йй') }])
  })

  // @requirement PRODUCT.md §20.16.2
  it('recognizes every canonically equivalent spelling, also partly composed, at its own offsets', () => {
    // Code points keep the composition of each spelling visible: ê + dot below, e + circumflex + dot below
    // in noncanonical order, and the Angstrom sign, against the stored NFC `ệ` and `Å`.
    const partly = `Vi${String.fromCodePoint(0xea, 0x323)}t`
    const reordered = `Vie${String.fromCodePoint(0x302, 0x323)}t`
    const angstrom = String.fromCodePoint(0x212b)
    const text = `${partly}, ${reordered} and ${angstrom}`
    const linked = `Cafe${String.fromCodePoint(0x301)} Alex`
    const keywords = [`Vi${String.fromCodePoint(0x1ec7)}t`, String.fromCodePoint(0xc5)]

    expect(texts(text, new KeywordMatcher(keywords).find(text))).toEqual([partly, reordered, angstrom])
    expect(new KeywordMatcher(['Café', 'Alex']).find(linked, [{ start: 6, end: 10 }])).toEqual([
      { start: 0, end: 5, key: 'café' },
    ])
  })

  // @requirement PRODUCT.md §20.16.2
  it('composes characters that are not combining marks, such as Kirat Rai vowel signs and Hangul jamo', () => {
    // Unicode 16 composes two Kirat Rai vowel signs E (U+16D67) into AI (U+16D68); conjoining jamo compose into
    // a Hangul syllable. Neither the vowel signs nor the jamo are combining marks. The ideographic comma
    // continues the run of Hangul, so the occurrence before it ends inside that run.
    const kiratAi = String.fromCodePoint(0x16d68)
    const syllable = String.fromCodePoint(0xac01)
    const school = '학교'
    const text = `${String.fromCodePoint(0x16d67, 0x16d67)} ${String.fromCodePoint(0x1100, 0x1161, 0x11a8)} ${`${school}、`.normalize('NFD')}`

    expect(new KeywordMatcher([kiratAi, syllable, school]).find(text)).toEqual([
      { start: 0, end: 4, key: kiratAi },
      { start: 5, end: 8, key: syllable },
      { start: 9, end: 14, key: school },
    ])
  })

  // @requirement PRODUCT.md §20.16.2
  it('lets an occurrence cover the combining marks after its last character in every spelling', () => {
    const keycapOne = `1${String.fromCodePoint(0xfe0f, 0x20e3)}`
    const oneWithTilde = `1${String.fromCodePoint(0x303)}`
    const composedText = `${keycapOne} ${oneWithTilde} é`
    const decomposedText = composedText.normalize('NFD')
    const matcher = new KeywordMatcher(['1'])

    expect(texts(composedText, matcher.find(composedText))).toEqual([keycapOne, oneWithTilde])
    expect(matcher.find(decomposedText)).toEqual(matcher.find(composedText))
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
    const empty = new KeywordMatcher([])

    expect(empty.empty).toBe(true)
    expect(matcher.empty).toBe(false)
    expect(empty.find(value.text)).toEqual([])
    expect(empty.nodeKeywords(value)).toEqual([])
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

  // @requirement PRODUCT.md §20.16.4
  // @requirement PRODUCT.md §22.1
  it('keeps listed nodes after their keyword is removed without searching unrelated text', () => {
    let unrelatedReads = 0
    const kept = node('kept', 'Removed')
    const other: TreeNode = {
      id: 'other',
      children: [],
      get text() {
        unrelatedReads += 1
        return 'Remaining'
      },
    }
    const document: Document = { roots: [kept, other], keywords: ['Remaining'] }

    const listed = nodesWithKeyword(document, 'removed', new Set([kept.id]))

    expect(listed).toEqual([kept])
    expect(unrelatedReads).toBe(0)
  })
})

describe('excluding hyperlinks', () => {
  afterEach(() => {
    vi.restoreAllMocks()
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

    const first = matcher.nodeKeywords(linked)

    // Of 30 occurrences, the first link covers one and the dense links from offset 200 cover the last two.
    expect(first).toHaveLength(27)
    expect(first[0]).toEqual({ start: 7, end: 13, key: 'launch' })
    // One cursor walks the sorted links; a check per occurrence reads every link for each of the 30.
    expect(linkReads).toBeLessThanOrEqual(linkCount + 100)

    linkReads = 0
    const exec = vi.spyOn(RegExp.prototype, 'exec')
    const second = matcher.nodeKeywords(linked)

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
  it.each([
    [5, 5, 'Non-Vim'],
    [3, 3, 'Non-Vim'],
    [4, 7, 'Non-Vim'],
    [8, 8, 'mode'],
  ])('extends %i–%i of "Non-Vim mode" across the joining hyphen to %j', (start, end, phrase) => {
    expect(keywordPhraseAt('Non-Vim mode', start, end)).toBe(phrase)
  })

  // @requirement PRODUCT.md §20.16.1
  it('takes a letter with its combining marks and a letter outside the Basic Multilingual Plane whole', () => {
    expect(keywordPhraseAt('Café at home', 2, 2)).toBe('Café')
    expect(keywordPhraseAt('Café at home', 5, 5)).toBe('Café')
    expect(keywordPhraseAt('𐐀 next', 0, 0)).toBe('𐐀')
    expect(keywordPhraseAt('say 𐐀𐐁', 8, 8)).toBe('𐐀𐐁')
    expect(keywordPhraseAt('say 𐐀𐐁 x', 5, 5)).toBe('𐐀𐐁')
  })

  // @requirement PRODUCT.md §20.16.1
  it('reads a long run of combining marks in linear time', () => {
    const run = 'a' + '́'.repeat(20_000)

    expect(keywordPhraseAt(run, run.length, run.length)).toBe(run.normalize('NFC'))
  })

  // @requirement PRODUCT.md §20.16.1
  it.each([0x10000, 0x1d7ff])('marks the whole character %i from the caret after it', (codePoint) => {
    const character = String.fromCodePoint(codePoint)

    expect(keywordPhraseAt(`${character} next`, character.length, character.length)).toBe(character)
  })

  // @requirement PRODUCT.md §20.16.1
  it('finds no word under a Normal caret on a space or between punctuation', () => {
    expect(keywordPhraseAt('hello wonderful', 5, 6)).toBeUndefined()
    expect(keywordPhraseAt('a -- b', 2, 3)).toBeUndefined()
    expect(keywordPhraseAt('a - b', 2, 2)).toBeUndefined()
    expect(keywordPhraseAt('', 0, 0)).toBeUndefined()
    expect(keywordPhraseAt('Vim- x', 0, 0)).toBe('Vim')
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
  it('continues a phrase across a whitespace run of any length', () => {
    const text = `say foo${' '.repeat(40)}ba`

    expect(suggestKeywords(keywords, text, text.length)).toEqual({
      start: 4,
      end: text.length,
      suggestions: ['Foo Bar'],
    })
  })

  // @requirement PRODUCT.md §20.16.1
  // @requirement PRODUCT.md §20.16.5
  it('counts the two characters before completion as the caret moves over them', () => {
    // `कि` is one character of two code points; `किता` is two.
    expect(suggestKeywords(['किताब'], 'कि', 2)).toBeUndefined()
    expect(suggestKeywords(['किताब'], 'किता', 4)).toEqual({ start: 0, end: 4, suggestions: ['किताब'] })
  })

  // @requirement PRODUCT.md §20.16.1
  // @requirement PRODUCT.md §20.16.5
  it('completes from a fragment in any canonically equivalent spelling, however many code units it takes', () => {
    // A decomposed Hangul syllable takes three code units and a decomposed `ᾄ` four, for one stored character.
    const station = '강남역점'
    const hangul = '강남역'.normalize('NFD')
    const greek = 'ᾄᾄ'.normalize('NFD')

    expect(suggestKeywords([station], hangul, hangul.length)).toEqual({
      start: 0,
      end: hangul.length,
      suggestions: [station],
    })
    expect(suggestKeywords(['ᾄᾄα'], greek, greek.length)?.suggestions).toEqual(['ᾄᾄα'])
  })

  // @requirement PRODUCT.md §20.16.5
  it('takes no fragment that reaches into a link or a previous line, so a shorter fragment completes', () => {
    const links = [{ start: 0, end: 4, url: 'https://example.com/team' }]

    expect(suggestKeywords(['Team Alex', 'Alpha'], 'Team al', 7, links)).toEqual({
      start: 5,
      end: 7,
      suggestions: ['Alpha'],
    })
    expect(suggestKeywords(['Team Alex', 'Alpha'], 'Team al', 7)?.start).toBe(0)
    expect(suggestKeywords(['Foo Bar', 'Bar baz'], 'foo\nba', 6)).toEqual({
      start: 4,
      end: 6,
      suggestions: ['Bar baz'],
    })
  })

  // @requirement PRODUCT.md §20.16.5
  it('completes before a link that starts exactly at the caret', () => {
    const links = [{ start: 3, end: 7, url: 'https://example.com' }]

    expect(suggestKeywords(['Foobar'], 'foo bar', 3, links)).toEqual({ start: 0, end: 3, suggestions: ['Foobar'] })
  })

  // @requirement PRODUCT.md §20.16.5
  it('completes before a line break or a following link without replacing either', () => {
    const expected = { start: 0, end: 2, suggestions: ['Fondue'] }
    const url = 'https://example.com'
    const links = [{ start: 3, end: 3 + url.length, url }]

    expect(suggestKeywords(['Fondue'], 'fo\nnext', 2)).toEqual(expected)
    expect(suggestKeywords(['Fondue'], 'fo ' + url, 2, links)).toEqual(expected)
  })

  // @requirement PRODUCT.md §20.16.5
  it('does not extend a completion to a one-letter word on the previous line', () => {
    expect(suggestKeywords(['X Foxtrot', 'Fondue'], 'x\nfo', 4)).toEqual({
      start: 2,
      end: 4,
      suggestions: ['Fondue'],
    })
  })

  // @requirement PRODUCT.md §20.16.5
  it('offers nothing inside a word, after a space, inside a link or without keywords', () => {
    const hostUrl = 'https://fo.example'
    const pathUrl = 'https://example.com/fo'
    const hostCaret = hostUrl.indexOf('.')

    expect(suggestKeywords(keywords, 'fox', 2)).toBeUndefined()
    expect(suggestKeywords(keywords, 'fo ', 3)).toBeUndefined()
    expect(suggestKeywords(keywords, 'xfo', 3)).toBeUndefined()
    expect(suggestKeywords(keywords, hostUrl, hostCaret)?.suggestions).toContain('Fondue')
    expect(
      suggestKeywords(keywords, hostUrl, hostCaret, [{ start: 0, end: hostUrl.length, url: hostUrl }]),
    ).toBeUndefined()
    expect(
      suggestKeywords(keywords, pathUrl, pathUrl.length, [{ start: 0, end: pathUrl.length, url: pathUrl }]),
    ).toBeUndefined()
    expect(suggestKeywords([], 'fo', 2)).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.16.5
  it('compares fragments as keywords compare text: final sigma, composition and whole characters', () => {
    expect(suggestKeywords(['ΜΟΣΧΑ'], 'ΜΟΣ', 3)?.suggestions).toEqual(['ΜΟΣΧΑ'])
    expect(suggestKeywords(['Οσμή'], 'Ος', 2)?.suggestions).toEqual(['Οσμή'])
    expect(suggestKeywords(['Café au lait'], 'café a', 7)).toEqual({ start: 0, end: 7, suggestions: ['Café au lait'] })
    // One letter outside the Basic Multilingual Plane is one character, too short to complete.
    expect(suggestKeywords(['𐐀𐐁𐐂'], '𐐀', 2)).toBeUndefined()
    expect(suggestKeywords(['𐐀𐐁𐐂'], '𐐀𐐁', 4)?.suggestions).toEqual(['𐐀𐐁𐐂'])
  })

  // @requirement PRODUCT.md §20.16.5
  it('takes a hyphenated word as one word', () => {
    const hyphenated = ['Vimrc', 'Non-Vim mode']

    expect(suggestKeywords(hyphenated, 'Non-Vi', 6)).toEqual({ start: 0, end: 6, suggestions: ['Non-Vim mode'] })
    expect(suggestKeywords(hyphenated, 'say Vi-x', 6)).toBeUndefined()
    expect(suggestKeywords(hyphenated, 'say vi', 6)?.suggestions).toEqual(['Vimrc'])
    expect(suggestKeywords(['Vimrc'], 'Non‐Vi', 6)).toBeUndefined()
    expect(suggestKeywords(['Vimrc'], '‐Vi', 3)).toEqual({ start: 1, end: 3, suggestions: ['Vimrc'] })
  })
})
