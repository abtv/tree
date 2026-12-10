import { describe, expect, it } from 'vitest'
import type { Document, TreeNode } from './document-types'
import {
  keywordKey,
  keywordPhraseAt,
  normalizeKeyword,
  normalizeKeywordList,
  suggestKeywords,
  toggleKeyword,
} from './keywords'

const node = (id: string, text: string, children: readonly TreeNode[] = []): TreeNode => ({ id, text, children })
// Composition matters in these tests, so accented spellings are built from code points.
const ACUTE = String.fromCodePoint(0x301)
const CAFE = `Caf${String.fromCodePoint(0xe9)}`
const DECOMPOSED_CAFE = `Cafe${ACUTE}`

describe('keyword normalization', () => {
  // @requirement PRODUCT.md §20.16.1
  it.each([
    ['  Foo \t  Bar  ', 'Foo Bar'],
    ['foo  bar', 'foo bar'],
    [DECOMPOSED_CAFE, CAFE],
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
    expect(normalizeKeywordList([DECOMPOSED_CAFE, CAFE.toLowerCase()])).toEqual([CAFE])
  })
})

describe('folding keyword case', () => {
  // @requirement PRODUCT.md §20.16.1
  // @requirement PRODUCT.md §20.16.5
  it('folds case the same way for marking and completion, so one keyword is one identity everywhere', () => {
    const kelvin = String.fromCodePoint(0x212a)
    const micro = String.fromCodePoint(0xb5)

    expect(normalizeKeywordList(['Mass', 'Maſſ', `${kelvin}ilo`, 'kilo', micro, 'μ'])).toEqual(['Mass', 'Kilo', micro])
    expect(suggestKeywords(['Massachusetts'], 'Maſſ', 4)?.suggestions).toEqual(['Massachusetts'])
    // Neither the dotless `ı` and `i` nor `ß` and `ss` are one identity.
    expect(normalizeKeywordList(['ı', 'i', 'ß', 'ss'])).toEqual(['ı', 'i', 'ß', 'ss'])
  })

  // @requirement PRODUCT.md §20.16.1
  it('uses simple folding when a Greek letter expands to two letters in uppercase', () => {
    const stored = String.fromCodePoint(0x1fbc)
    const lowercase = String.fromCodePoint(0x1fb3)

    expect(normalizeKeywordList([stored, lowercase, 'ΑΙ'])).toEqual([stored, 'ΑΙ'])
  })
})

describe('toggling keywords', () => {
  const document: Document = { roots: [node('a', 'text')] }

  // @requirement PRODUCT.md §20.16.1
  it('adds a normalized phrase, removes it by any spelling, and omits an empty list', () => {
    const added = toggleKeyword(document, 'Foo   Bar')!

    expect(added).toMatchObject({ keyword: 'Foo Bar', added: true })
    expect(added.document.keywords).toEqual(['Foo Bar'])
    expect(added.document.roots).toBe(document.roots)

    const removed = toggleKeyword(added.document, 'foo bar')!

    expect(removed).toMatchObject({ keyword: 'Foo Bar', added: false })
    expect(removed.document).toEqual(document)
    expect(removed.document).not.toHaveProperty('keywords')
  })

  // @requirement PRODUCT.md §20.16.1
  it('removes only the keyword with the same identity and adds a word of a longer keyword as its own', () => {
    const both = toggleKeyword({ ...document, keywords: ['New York', 'York'] }, 'york')!

    expect(both).toMatchObject({ keyword: 'York', added: false })
    expect(both.document.keywords).toEqual(['New York'])

    const word = toggleKeyword(both.document, 'york')!

    expect(word).toMatchObject({ keyword: 'york', added: true })
    expect(word.document.keywords).toEqual(['New York', 'york'])
  })

  // @requirement PRODUCT.md §20.16.1
  it('changes nothing for a phrase without a word', () => {
    expect(toggleKeyword(document, ' ? ')).toBeUndefined()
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
    expect(keywordPhraseAt(`${DECOMPOSED_CAFE} at home`, 2, 2)).toBe(CAFE)
    expect(keywordPhraseAt(`${DECOMPOSED_CAFE} at home`, 5, 5)).toBe(CAFE)
    expect(keywordPhraseAt('𐐀 next', 0, 0)).toBe('𐐀')
    expect(keywordPhraseAt('say 𐐀𐐁', 8, 8)).toBe('𐐀𐐁')
    expect(keywordPhraseAt('say 𐐀𐐁 x', 5, 5)).toBe('𐐀𐐁')
  })

  // @requirement PRODUCT.md §20.16.1
  it('reads a long run of combining marks in linear time', () => {
    const run = 'a' + ACUTE.repeat(20_000)

    expect(keywordPhraseAt(run, run.length, run.length)).toBe(run.normalize('NFC'))
  })

  // @requirement PRODUCT.md §20.16.1
  it.each([0x10000, 0x1d7ff])('marks the whole character %i from the caret after it', (codePoint) => {
    const character = String.fromCodePoint(codePoint)

    expect(keywordPhraseAt(`${character} next`, character.length, character.length)).toBe(character)
  })

  // @requirement PRODUCT.md §20.16.1
  it.each(['🙂', '𝄞'])('marks the word directly before %s from the caret between them', (symbol) => {
    expect(keywordPhraseAt(`cat${symbol}`, 3, 3)).toBe('cat')
    expect(keywordPhraseAt(`say cat${symbol} now`, 7, 7)).toBe('cat')
  })

  // @requirement PRODUCT.md §20.16.1
  // @requirement PRODUCT.md §20.16.5
  it('treats the variation selector and keycap mark of an emoji before a word as no part of it', () => {
    const warning = String.fromCodePoint(0x26a0, 0xfe0f)
    const keycapOne = `1${String.fromCodePoint(0xfe0f, 0x20e3)}`
    const text = `${warning}Deadline, ${keycapOne}Deadline`

    expect(keywordPhraseAt(text, 4, 4)).toBe('Deadline')
    expect(keywordPhraseAt(text, 16, 16)).toBe('Deadline')
    expect(suggestKeywords(['Deadline'], `${warning}De`, 4)).toEqual({ start: 2, end: 4, suggestions: ['Deadline'] })
    expect(suggestKeywords(['Deadline'], `${keycapOne}De`, 5)).toEqual({ start: 3, end: 5, suggestions: ['Deadline'] })
  })

  // @requirement PRODUCT.md §20.16.1
  it('treats a combining mark at the start of the text as no part of the word after it', () => {
    const text = `${ACUTE}abc`

    expect(keywordPhraseAt(text, 1, 1)).toBe('abc')
    expect(keywordPhraseAt(text, 0, 0)).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.16.1
  it('marks a one-character word from the caret directly after it, between punctuation', () => {
    expect(keywordPhraseAt('(b) x', 2, 2)).toBe('b')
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
    const station = String.fromCodePoint(0xac15, 0xb0a8, 0xc5ed, 0xc810)
    const hangul = station.slice(0, 3).normalize('NFD')
    const letter = String.fromCodePoint(0x1f84)
    const greek = `${letter}${letter}`.normalize('NFD')

    expect(suggestKeywords([station], hangul, hangul.length)).toEqual({
      start: 0,
      end: hangul.length,
      suggestions: [station],
    })
    expect(suggestKeywords([`${letter}${letter}α`], greek, greek.length)?.suggestions).toEqual([`${letter}${letter}α`])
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
    const fragment = `${DECOMPOSED_CAFE.toLowerCase()} a`

    expect(suggestKeywords(['ΜΟΣΧΑ'], 'ΜΟΣ', 3)?.suggestions).toEqual(['ΜΟΣΧΑ'])
    expect(suggestKeywords(['Οσμή'], 'Ος', 2)?.suggestions).toEqual(['Οσμή'])
    expect(suggestKeywords([`${CAFE} au lait`], fragment, 7)).toEqual({
      start: 0,
      end: 7,
      suggestions: [`${CAFE} au lait`],
    })
    // One letter outside the Basic Multilingual Plane is one character, too short to complete.
    expect(suggestKeywords(['𐐀𐐁𐐂'], '𐐀', 2)).toBeUndefined()
    expect(suggestKeywords(['𐐀𐐁𐐂'], '𐐀𐐁', 4)?.suggestions).toEqual(['𐐀𐐁𐐂'])
  })

  // @requirement PRODUCT.md §20.16.5
  it('takes a hyphenated word as one word', () => {
    const hyphenated = ['Vimrc', 'Non-Vim mode']
    // U+2010 HYPHEN joins two words as the ASCII hyphen-minus does.
    const hyphen = String.fromCodePoint(0x2010)

    expect(suggestKeywords(hyphenated, 'Non-Vi', 6)).toEqual({ start: 0, end: 6, suggestions: ['Non-Vim mode'] })
    expect(suggestKeywords(hyphenated, 'say Vi-x', 6)).toBeUndefined()
    expect(suggestKeywords(hyphenated, 'say vi', 6)?.suggestions).toEqual(['Vimrc'])
    expect(suggestKeywords(['Vimrc'], `Non${hyphen}Vi`, 6)).toBeUndefined()
    expect(suggestKeywords(['Vimrc'], `${hyphen}Vi`, 3)).toEqual({ start: 1, end: 3, suggestions: ['Vimrc'] })
  })
})
