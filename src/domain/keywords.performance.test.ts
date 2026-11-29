import { expect, it } from 'vitest'
import { KeywordMatcher } from './keywords'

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
