import { afterEach, expect, it, vi } from 'vitest'
import type { TreeNode } from '../domain/document'
import { KeywordMatcher } from '../domain/keywords'
import { pathKeywords } from './node-result'

afterEach(() => {
  vi.restoreAllMocks()
})

const ancestor = (text: string): TreeNode => ({ id: 'a', text, children: [] })

// @requirement PRODUCT.md §20.16.2
it.each([
  ['a longer phrase that crosses the label end', ['foo', 'foo bar'], `${'x'.repeat(154)} foo   bar`],
  ['a phrase that starts earlier and crosses the label end', ['a b c', 'b'], `${'x'.repeat(156)} a b c`],
  ['a word that an astral letter after the label end continues', ['Lau'], `${'x '.repeat(78)}Lau\u{1D400}`],
])('shows no occurrence in a path that only the label cut would create: %s', (_case, keywords, text) => {
  expect(pathKeywords([ancestor(text)], new KeywordMatcher(keywords))).toEqual([])
})

// @requirement PRODUCT.md §20.16.2
it('keeps an occurrence that ends at the label end and skips one inside a link', () => {
  // `x ` repeated 78 times ends at offset 156, so the second `Lau` ends exactly at the 160-character label end.
  const text = `Lau ${'x '.repeat(76)}Lau Lau`
  const linked: TreeNode = { ...ancestor(text), links: [{ start: 0, end: 3, url: 'https://example.com' }] }
  const matcher = new KeywordMatcher(['Lau'])

  expect(pathKeywords([ancestor(text)], matcher).map(({ start }) => start)).toEqual([0, 156])
  expect(pathKeywords([linked], matcher)).toEqual([{ start: 156, end: 159, key: 'lau' }])
})

// @requirement PRODUCT.md §20.16.2
it('keeps path highlight offsets through trimmed whitespace and a supplementary character', () => {
  const letter = String.fromCodePoint(0x10400)
  const ancestors = [ancestor(' \t Alex\n  notes'), { ...ancestor(`  ${letter} Alex`), id: 'b' }]
  const matcher = new KeywordMatcher(['Alex', letter])

  expect(pathKeywords(ancestors, matcher)).toEqual([
    { start: 0, end: 4, key: 'alex' },
    { start: 13, end: 15, key: letter.toLowerCase() },
    { start: 16, end: 20, key: 'alex' },
  ])
})

// @requirement PRODUCT.md §20.16.2
// @requirement PRODUCT.md §22.1
it('searches a long ancestor once and reads its occurrences from the cache on every later path', () => {
  const long: TreeNode = ancestor('Launch '.repeat(100_000))
  const matcher = new KeywordMatcher(['Launch'])
  const search = vi.spyOn(matcher, 'find')
  pathKeywords([long], matcher)

  const ranges = pathKeywords([long], matcher)

  // The 160-character label shows 23 whole occurrences.
  expect(ranges).toHaveLength(23)
  expect(ranges.at(-1)).toEqual({ start: 154, end: 160, key: 'launch' })
  expect(search).toHaveBeenCalledTimes(1)
})
