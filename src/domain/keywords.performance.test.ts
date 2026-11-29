import { expect, it } from 'vitest'
import { KeywordMatcher, keywordPhraseAt, suggestKeywords } from './keywords'

// @requirement PRODUCT.md §20.16.2
// @requirement PRODUCT.md §22.1
it('settles overlapping keywords in a long note with thousands of keywords within a bounded time', () => {
  // Every occurrence overlaps a later keyword and starts with a shorter one, so each note takes the slow
  // path that finds a match at every start and tries the shorter keywords where a longer one loses.
  const count = 1024
  const keywords = Array.from({ length: count }, (_, index) => [
    `Project ${index.toString(36)}`,
    `Project ${index.toString(36)} checklist`,
    `checklist review ${index.toString(36)}`,
  ]).flat()
  const matcher = new KeywordMatcher(keywords)
  const text = Array.from(
    { length: 500 },
    (_, index) => `Project ${(index % count).toString(36)} checklist review ${(index % count).toString(36)} now`,
  ).join('. ')
  // The first scan also compiles the expressions of the shorter keywords.
  matcher.find(text)

  const start = performance.now()
  const occurrences = matcher.find(text)
  const elapsed = performance.now() - start

  expect(occurrences).toHaveLength(500)
  expect(occurrences.every(({ key }) => key.endsWith('checklist'))).toBe(true)
  // Measured at about 25 ms on 2026-11-29 (Apple silicon); the budget leaves room for slower machines.
  expect(elapsed).toBeLessThan(250)
})

// @requirement PRODUCT.md §20.16.1
// @requirement PRODUCT.md §22.1
it('recognizes keywords beside long runs of combining marks within a bounded time', () => {
  // A word boundary after a mark depends on the character before the whole run, in composed and decomposed
  // text alike.
  const marks = String.fromCodePoint(0x303).repeat(20_000)
  const matcher = new KeywordMatcher(['Deadline', 'q'])
  const composedText = `q${marks} Deadline ⚠${marks}Deadline`
  const decomposedText = `e${String.fromCodePoint(0x301)}${composedText}`

  const start = performance.now()
  const composedOccurrences = matcher.find(composedText)
  const decomposedOccurrences = matcher.find(decomposedText)
  const elapsed = performance.now() - start

  expect(composedOccurrences.map(({ key }) => key)).toEqual(['deadline', 'deadline'])
  expect(decomposedOccurrences.map(({ key }) => key)).toEqual(['deadline', 'deadline'])
  expect(elapsed).toBeLessThan(250)
})

// @requirement PRODUCT.md §20.16.2
// @requirement PRODUCT.md §22.1
it('recognizes keywords in long notes that are not NFC within a bounded time', () => {
  // NFD Hangul, as macOS file names hold it, decomposes every syllable; one decomposed `й` makes a whole
  // Cyrillic note non-NFC. Both notes hold about 200,000 code units, recognized against 200 keywords.
  const keywords = [
    '학교',
    'мир',
    ...Array.from({ length: 198 }, (_, index) => `ключ${index.toString(36)} 키${index.toString(36)}`),
  ]
  const matcher = new KeywordMatcher(keywords)
  const korean = '학교 가는 길에 '.normalize('NFD').repeat(11_200)
  const cyrillic = `${'й'.normalize('NFD')} ${'Привет, мир. '.repeat(15_380)}`
  const texts = [korean.normalize('NFC'), korean, cyrillic.normalize('NFC'), cyrillic]
  const median = (text: string): number => {
    const timings = Array.from({ length: 5 }, () => {
      const start = performance.now()
      matcher.find(text)
      return performance.now() - start
    })
    return timings.toSorted((first, second) => first - second)[2]!
  }
  const counts = texts.map((text) => matcher.find(text).length)

  const [composedKorean, decomposedKorean, composedCyrillic, decomposedCyrillic] = texts.map(median)

  expect(counts).toEqual([11_200, 11_200, 15_380, 15_380])
  // Measured on 2026-11-29 (Apple silicon, medians): NFC Korean 8.6 ms for half the code units, NFD Korean
  // 16.6 ms; NFC Cyrillic 13.3 ms, with one decomposed letter 16.5 ms. Composing character by character
  // took about three times as long, which the ratios catch.
  expect(decomposedKorean!).toBeLessThan(composedKorean! * 4)
  expect(decomposedCyrillic!).toBeLessThan(composedCyrillic! * 2)
  expect(Math.max(decomposedKorean!, decomposedCyrillic!)).toBeLessThan(250)
})

// @requirement PRODUCT.md §20.16.1
// @requirement PRODUCT.md §20.16.5
// @requirement PRODUCT.md §22.1
it('marks and completes a word with a long run of combining marks within a bounded time', () => {
  // Marking walks the whole word and completion scans twice the longest keyword back from the caret, each
  // asking at every offset whether the run of marks follows a letter.
  const word = `a${String.fromCodePoint(0x303).repeat(20_000)}`
  const longKeyword = `b${'c'.repeat(199)}`

  const start = performance.now()
  const phrase = keywordPhraseAt(word, 0, 0)
  const completion = suggestKeywords([longKeyword], word, word.length)
  const elapsed = performance.now() - start

  // The stored phrase is NFC, which composes the first mark into the letter.
  expect(phrase === word.normalize('NFC')).toBe(true)
  expect(completion).toBeUndefined()
  expect(elapsed).toBeLessThan(250)
})
