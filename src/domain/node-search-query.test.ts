import { expect, it } from 'vitest'
import { matchesEverySearchTerm, nodeSearchHighlights, prepareNodeSearch } from './node-search-query'

function matchesEvery(text: string, query: string): boolean {
  const work = matchesEverySearchTerm(text, query)
  let step = work.next()
  while (!step.done) step = work.next()
  return step.value
}

function highlights(text: string, query: string) {
  const work = nodeSearchHighlights(text, query)
  let step = work.next()
  while (!step.done) step = work.next()
  return step.value
}

// @requirement PRODUCT.md §20.14.3
it('keeps literal punctuation and original UTF-16 offsets with Unicode smart case', () => {
  const text = '😀 [x] Σ #K &Été'

  expect(highlights(text, '[x] σ #k')).toEqual([
    { start: 3, end: 6 },
    { start: 7, end: 8 },
    { start: 9, end: 11 },
  ])
  expect(highlights(text, '#k.* [.*]')).toEqual([])
})

// @requirement PRODUCT.md §20.14.3
it('treats #, @ and & terms as literal text, including inside words and as partial names', () => {
  const text = 'mail me@work.com #workshop &mdash'

  expect(highlights(text, '@work #work &md').map(({ start, end }) => text.slice(start, end))).toEqual([
    '@work',
    '#work',
    '&md',
  ])
})

it('can interrupt preparation of a long pasted term before compiling a search pattern', () => {
  const preparation = prepareNodeSearch('x'.repeat(100_000))

  for (let step = 0; step < 1000; step++) expect(preparation.next()).toEqual({ done: false, value: undefined })
  preparation.return([])

  expect(preparation.next().done).toBe(true)
})

// @requirement PRODUCT.md §20.14.2
it.each([
  ['abcd cdef', [{ start: 0, end: 6 }]],
  [
    'abc def',
    [
      { start: 0, end: 3 },
      { start: 3, end: 6 },
    ],
  ],
])('merges overlapping but not adjacent literal highlights (%s)', (query, expected) => {
  expect(highlights('abcdef', query)).toEqual(expected)
})

// @requirement PRODUCT.md §20.14.3
it.each([
  ['Top level', 'top', true],
  ['Top level', 'lev top', true],
  ['Top level', 'Top', true],
  ['Top level', 'TOP', false],
  ['Top level', 'top starred', false],
  ['Starred', 'arr', true],
  ['Starred', '   ', false],
  ['Starred', '', false],
])('requires every term to match the text literally (%s, %s)', (text, query, expected) => {
  expect(matchesEvery(text, query)).toBe(expected)
})

// @requirement PRODUCT.md §20.14.3
it('prepares repeated terms once while preserving independent smart case', () => {
  const work = prepareNodeSearch('  alpha alpha\tAlpha\nalpha ')
  let step = work.next()
  while (!step.done) step = work.next()

  expect(step.value.map((pattern) => [pattern.characters.join(''), pattern.sensitive])).toEqual([
    ['alpha', false],
    ['Alpha', true],
  ])
})
