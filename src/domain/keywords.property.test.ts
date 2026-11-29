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

// @requirement PRODUCT.md §20.16.2
it('recognizes in a prefix exactly the whole-text occurrences that end within it', () => {
  // A long whitespace run lets `a b` cross the limit by more than any fixed look-ahead, where `a` alone
  // would end before it.
  const piece = fc.constantFrom('a', 'b', 'ab', ' ', '  ', 'a    \n   b', '\n', '-', 'é', '\u{1D400}', '😀')
  const keywords = fc.subarray(['b', 'b a b', 'ab']).map((extra) => ['a', 'a b', ...extra])
  fc.assert(
    fc.property(
      fc.array(piece, { maxLength: 40 }),
      keywords,
      fc.nat({ max: 50 }),
      fc.option(fc.tuple(fc.nat({ max: 50 }), fc.nat({ max: 10 })), { nil: undefined }),
      (pieces, phrases, limit, link) => {
        const text = pieces.join('')
        const matcher = new KeywordMatcher(phrases)
        const excluded = link === undefined ? [] : [{ start: link[0], end: link[0] + link[1] + 1 }]

        expect(matcher.findInPrefix(text, limit, excluded)).toEqual(
          matcher.find(text, excluded).filter(({ end }) => end <= limit),
        )
      },
    ),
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
