import { expect, it } from 'vitest'
import { keywordPhraseAt, suggestKeywords } from './keywords'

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
