import { expect, it } from 'vitest'
import fc from 'fast-check'
import { propertyRuns } from '../test/property-runs'
import type { Document } from './document-types'
import { parsePersistedState, serializeState } from './document-serialization'
import { KeywordMatcher, keywordKey, normalizeKeyword, normalizeKeywordList, toggleKeyword } from './keywords'

const word = fc.stringMatching(/^[a-zA-Zа-яА-Я0-9]{1,6}$/)
const phraseWords = fc.array(word, { minLength: 1, maxLength: 3 })
const space = fc.constantFrom(' ', '  ', '\t', '   ', '\n')
const separator = fc.constantFrom('', ' ', '. ', ', ', '(', ')')
// Combining characters are spelled by code point, because they are invisible or merge with a neighbor.
const acute = String.fromCodePoint(0x301)
const tilde = String.fromCodePoint(0x303)
const emojiSelector = String.fromCodePoint(0xfe0f)
const keycap = String.fromCodePoint(0x20e3)
// A letter outside the Basic Multilingual Plane, which takes two UTF-16 code units.
const deseret = String.fromCodePoint(0x10400)
// Keyword lengths count characters as the caret moves over them: grapheme clusters.
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' })

function randomCase(text: string, flips: readonly boolean[]): string {
  return [...text]
    .map((character, index) => (flips[index] ? character.toUpperCase() : character.toLowerCase()))
    .join('')
}

// @requirement PRODUCT.md §20.16.2
it('recognizes a phrase in any case with any whitespace runs between its words', () => {
  fc.assert(
    fc.property(
      phraseWords,
      fc.array(space, { minLength: 2, maxLength: 2 }),
      fc.array(fc.boolean(), { maxLength: 30 }),
      separator,
      separator,
      (words, spaces, flips, before, after) => {
        const keyword = words.join(' ')
        const typed = randomCase(words.join(spaces[0]!), flips)
        const text = `${before}${typed}${after}`
        const ranges = new KeywordMatcher([keyword]).find(text)

        expect(ranges).toHaveLength(1)
        expect(text.slice(ranges[0]!.start, ranges[0]!.end)).toBe(typed)
        expect(ranges[0]!.key).toBe(keywordKey(keyword))
      },
    ),
    { numRuns: propertyRuns(300) },
  )
})

// @requirement PRODUCT.md §20.16.2
it('never recognizes a phrase that continues into an adjacent word character', () => {
  fc.assert(
    fc.property(phraseWords, word, fc.boolean(), (words, extra, prefix) => {
      const keyword = words.join(' ')
      const text = prefix ? `${extra}${keyword}` : `${keyword}${extra}`

      expect(new KeywordMatcher([keyword]).find(text).every(({ start, end }) => end - start !== text.length)).toBe(true)
    }),
    { numRuns: propertyRuns(200) },
  )
})

/**
 * The occurrences §20.16.2 defines, found the slow way: every match of every keyword at every start, with the
 * marks after it, outside the links, then the longest first, an earlier start first among equals, each kept
 * unless it overlaps one kept before.
 */
function referenceOccurrences(
  keywords: readonly string[],
  text: string,
  links: readonly { start: number; end: number }[],
): { start: number; end: number; key: string }[] {
  // A combining mark belongs to a word only after a letter and its other marks; the text is already NFC.
  const base = '[\\p{L}\\p{N}_]'
  const before = '(?:\\p{L}\\p{M}*|[\\p{N}_])'
  const hyphen = '[-\\u2010]'
  const after = `(?!${base}|${hyphen}${base}|(?<=\\p{L}\\p{M}*)\\p{M})`
  const matches = keywords.flatMap((keyword) => {
    const phrase = keyword.split(' ').join('\\s+')
    const pattern = new RegExp(`(?<!${before}|${before}${hyphen})(?=(${phrase})${after}(\\p{M}*))`, 'giu')
    return [...text.matchAll(pattern)].map((match) => ({
      start: match.index,
      end: match.index + match[1]!.length + match[2]!.length,
      length: [...graphemes.segment(keyword)].length,
      key: keywordKey(keyword),
    }))
  })
  const overlap = (first: { start: number; end: number }, second: { start: number; end: number }): boolean =>
    first.start < second.end && second.start < first.end
  const kept: typeof matches = []
  for (const match of matches
    .filter((candidate) => !links.some((link) => overlap(link, candidate)))
    .sort((first, second) => second.length - first.length || first.start - second.start))
    if (!kept.some((other) => overlap(other, match))) kept.push(match)
  return kept.sort((first, second) => first.start - second.start).map(({ start, end, key }) => ({ start, end, key }))
}

// @requirement PRODUCT.md §20.16.2
it('lets the longest keyword win each overlap wherever it starts, outside links', () => {
  // `b` with a combining acute has no composed form, so the text stays NFC. The warning sign ends in a
  // variation selector and the keycap `1` in a selector and a keycap mark, neither of them part of a word; a
  // lone keycap mark belongs to a word only after a letter.
  const piece = fc.constantFrom(
    ...['a', 'b', 'ab', ' ', '  ', 'a  \n b', '-', 'é', '😀', 'b a', 'a b', '1'],
    ...[`b${acute}`, `⚠${emojiSelector}`, `1${emojiSelector}${keycap}`, keycap, deseret],
  )
  // `b 𐐀` has as many whole characters as `a b` but one more code unit.
  const keywords = fc.uniqueArray(
    fc.constantFrom('a', 'b', 'ab', 'a b', 'b a', 'a b a', 'ab b', 'b a b', '1', 'a 1', `b ${deseret}`),
    { minLength: 1, maxLength: 5 },
  )
  // Links are sorted and disjoint, as a node stores them: gaps and lengths build them in order.
  const links = fc.array(fc.tuple(fc.nat({ max: 6 }), fc.nat({ max: 6 })), { maxLength: 5 }).map((parts) => {
    let at = 0
    return parts.map(([gap, length]) => {
      const start = at + gap
      at = start + length + 1
      return { start, end: at }
    })
  })
  fc.assert(
    fc.property(fc.array(piece, { maxLength: 30 }), keywords, links, (pieces, phrases, excluded) => {
      const text = pieces.join('')

      expect(new KeywordMatcher(phrases).find(text, excluded)).toEqual(referenceOccurrences(phrases, text, excluded))
    }),
    { numRuns: propertyRuns(500) },
  )
})

// @requirement PRODUCT.md §20.16.2
it('recognizes the same occurrences in canonically equivalent spellings of a text', () => {
  // The ideographic comma continues a run of characters at or above U+0300, so occurrences end inside it.
  const piece = fc.constantFrom('é', 'ệ', 'Å', 'a', 'b', ' ', `q${tilde}`, `⚠${emojiSelector}`, '-', `1${tilde}`, '、')
  const keywords = fc.uniqueArray(fc.constantFrom('é', 'ệ b', 'Å', 'a é', 'b', `q${tilde}`, '1'), {
    minLength: 1,
    maxLength: 4,
  })
  fc.assert(
    fc.property(fc.array(piece, { maxLength: 20 }), keywords, (pieces, phrases) => {
      const matcher = new KeywordMatcher(normalizeKeywordList(phrases))
      const composedText = pieces.join('').normalize('NFC')
      const decomposedText = composedText.normalize('NFD')
      const read = (text: string): { key: string; text: string }[] =>
        matcher.find(text).map(({ start, end, key }) => ({ key, text: text.slice(start, end).normalize('NFC') }))

      expect(read(decomposedText)).toEqual(read(composedText))
    }),
    { numRuns: propertyRuns(300) },
  )
})

// @requirement PRODUCT.md §20.16.1
// @requirement PRODUCT.md §20.16.2
it('gives two texts one identity exactly when case-insensitive recognition matches one with the other', () => {
  // Letters whose case classes hold more than two members, or none beyond themselves.
  const letter = fc.constantFrom(
    ...['a', 'A', 's', 'S', 'ſ', 'σ', 'ς', 'Σ', 'ß', 'ẞ', 'ı', 'i', 'I', 'İ', 'k', 'K', 'é', 'É', 'μ', 'Μ'],
    ...[String.fromCodePoint(0x212a), String.fromCodePoint(0xb5), String.fromCodePoint(0x10400)],
  )
  const text = fc.array(letter, { minLength: 1, maxLength: 4 }).map((letters) => letters.join(''))
  fc.assert(
    fc.property(text, text, (first, second) => {
      const matches = new RegExp(`^${first.normalize('NFC')}$`, 'iu').test(second.normalize('NFC'))

      expect(keywordKey(first) === keywordKey(second)).toBe(matches)
    }),
    { numRuns: propertyRuns(500) },
  )
})

// @requirement PRODUCT.md §20.16.1
it('normalizes idempotently and toggles a keyword back to the original document', () => {
  fc.assert(
    fc.property(fc.string(), fc.array(fc.string(), { maxLength: 4 }), (phrase, existing) => {
      const normalized = normalizeKeyword(phrase)
      const document: Document = {
        roots: [{ id: 'a', text: '', children: [] }],
        ...(normalizeKeywordList(existing).length === 0 ? {} : { keywords: normalizeKeywordList(existing) }),
      }

      if (normalized !== undefined) expect(normalizeKeyword(normalized)).toBe(normalized)
      expect(normalizeKeywordList(normalizeKeywordList(existing))).toEqual(normalizeKeywordList(existing))
      expect(toggleKeyword(toggleKeyword(document, phrase), phrase).keywords ?? []).toEqual(
        // Toggling an existing keyword removes it, and adding it back appends it at the end.
        (document.keywords ?? []).some((keyword) => keyword.toLowerCase() === normalized?.toLowerCase())
          ? [
              ...(document.keywords ?? []).filter((keyword) => keyword.toLowerCase() !== normalized!.toLowerCase()),
              normalized,
            ]
          : (document.keywords ?? []),
      )
    }),
    { numRuns: propertyRuns(300) },
  )
})

// @requirement PRODUCT.md §20.16
it('saves and restores any keyword list in its normalized form', () => {
  fc.assert(
    fc.property(fc.array(fc.string(), { maxLength: 5 }), (keywords) => {
      const document: Document = { roots: [{ id: 'a', text: '', children: [] }], keywords }
      const saved = JSON.parse(
        JSON.stringify(serializeState(document, { currentParentId: null, selectedNodeId: 'a' })),
      ) as unknown
      const restored = parsePersistedState(saved).document

      expect(restored.keywords ?? []).toEqual(normalizeKeywordList(keywords))
    }),
    { numRuns: propertyRuns(200) },
  )
})
