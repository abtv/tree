import { expect, it } from 'vitest'
import { dayNumberOf } from '../domain/calendar-date'
import { recognizeCompletion } from './completion-sources'
import { suggestKeywords } from '../domain/keywords'

const today = dayNumberOf({ year: 2026, month: 10, day: 8 })

// @requirement PRODUCT.md §20.9
// @requirement PRODUCT.md §20.16.5
it('completes dates and keywords after #, @ and & like after any other punctuation', () => {
  for (const prefix of ['#', '@', '&']) {
    const text = `${prefix}tomo`

    expect(recognizeCompletion(text, text.length, today)).toMatchObject({
      start: 1,
      end: text.length,
      listLabel: 'Date suggestions',
    })
    expect(
      recognizeCompletion(text, text.length, today, undefined, suggestKeywords(['Tomorrow plan'], text, text.length)),
    ).toMatchObject({ start: 1, listLabel: 'Date and keyword suggestions' })
  }
})

// @requirement PRODUCT.md §20.9
// @requirement PRODUCT.md §20.12
it('adapts date and emoji matches to shared suggestions with their selection policies', () => {
  expect(recognizeCompletion('x tomor', 7, today)).toEqual({
    start: 2,
    end: 7,
    listLabel: 'Date suggestions',
    retainsSelection: true,
    preferredSuggestionId: `date:${today + 1}:tomorrow`,
    suggestions: [
      {
        id: `date:${today + 1}:tomorrow`,
        replacement: '2026-10-09',
        label: '2026-10-09',
        description: 'Fri · tomorrow',
      },
    ],
  })
  expect(recognizeCompletion(':+1', 3, today)).toMatchObject({
    start: 0,
    end: 3,
    listLabel: 'Emoji suggestions',
    retainsSelection: false,
  })
  expect(recognizeCompletion(':+1', 3, today)?.suggestions).toContainEqual({
    id: 'emoji:+1',
    replacement: '👍',
    label: '👍',
    description: ':+1:',
  })
  expect(recognizeCompletion('plain', 5, today)).toBeUndefined()
})

// @requirement PRODUCT.md §20.16.5
it('lists keywords alone, after dates that the same text begins, and never inside emoji', () => {
  const keywords = ['Tomorrow plan', 'Top Bob']

  expect(recognizeCompletion(':to', 3, today, undefined, suggestKeywords(keywords, ':to', 3))?.listLabel).toBe(
    'Emoji suggestions',
  )
  // An explicit emoji fragment without emoji matches offers nothing, not the keywords after its colon.
  const unmatched = ['qzxqzx project']
  expect(recognizeCompletion(':qzxqzx', 7, today, undefined, suggestKeywords(unmatched, ':qzxqzx', 7))).toBeUndefined()
  expect(recognizeCompletion('qzxqzx', 6, today, undefined, suggestKeywords(unmatched, 'qzxqzx', 6))?.listLabel).toBe(
    'Keyword suggestions',
  )
  expect(recognizeCompletion('x to', 4, today, undefined, suggestKeywords(keywords, 'x to', 4))).toEqual({
    start: 2,
    end: 4,
    listLabel: 'Keyword suggestions',
    retainsSelection: false,
    preferredSuggestionId: 'keyword:tomorrow plan',
    suggestions: [
      { id: 'keyword:tomorrow plan', replacement: 'Tomorrow plan', label: 'Tomorrow plan', description: 'keyword' },
      { id: 'keyword:top bob', replacement: 'Top Bob', label: 'Top Bob', description: 'keyword' },
    ],
  })

  const combined = recognizeCompletion('x tomo', 6, today, undefined, suggestKeywords(keywords, 'x tomo', 6))

  expect(combined).toMatchObject({ start: 2, end: 6, listLabel: 'Date and keyword suggestions' })
  expect(combined?.suggestions.map(({ id, start }) => [id, start])).toEqual([
    [`date:${today + 1}:tomorrow`, undefined],
    ['keyword:tomorrow plan', undefined],
  ])

  // The keyword fragment starts before the date expression, so each date keeps its own start.
  const earlier = recognizeCompletion(
    'x meet tomo',
    11,
    today,
    undefined,
    suggestKeywords(['Meet tomorrow'], 'x meet tomo', 11),
  )

  expect(earlier).toMatchObject({ start: 2, end: 11, listLabel: 'Date and keyword suggestions' })
  expect(earlier?.suggestions.map(({ id, start }) => [id, start])).toEqual([
    [`date:${today + 1}:tomorrow`, 7],
    ['keyword:meet tomorrow', undefined],
  ])
})

// @requirement PRODUCT.md §20.16.5
it('keeps the keyword replacement after the beginning of an overlapping date expression', () => {
  const text = 'Plan next wee'
  const keywords = suggestKeywords(['Week plan'], text, text.length)

  const match = recognizeCompletion(text, text.length, today, undefined, keywords)

  expect(match).toMatchObject({ start: 5, end: 13, listLabel: 'Date and keyword suggestions' })
  expect(match?.suggestions.at(-1)).toMatchObject({
    id: 'keyword:week plan',
    replacement: 'Week plan',
    start: 10,
  })
})

// @requirement PRODUCT.md §20.9
// @requirement PRODUCT.md §20.9.3
it('sorts dates chronologically without changing the preferred candidate', () => {
  for (const [text, expected, preferred] of [
    ['in sep', ['2026-09-01', '2027-09-01'], '2027-09-01'],
    ['Oct 2', ['2026-10-02', '2027-10-02'], '2027-10-02'],
    ['Monday', ['2026-10-05', '2026-10-12'], '2026-10-12'],
    ['Friday', ['2026-10-09', '2026-10-16'], '2026-10-09'],
    ['last January', ['2026-01-01'], '2026-01-01'],
    ['in October', ['2026-10-15'], '2026-10-15'],
    ['next month', ['2026-11-01', '2026-11-15', '2026-11-30'], '2026-11-01'],
    ['last month', ['2026-09-01', '2026-09-15', '2026-09-30'], '2026-09-30'],
    [
      'next wee',
      ['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16', '2026-10-17', '2026-10-18'],
      '2026-10-12',
    ],
  ] as const) {
    const match = recognizeCompletion(text, text.length, today)!

    expect(
      match.suggestions.map(({ replacement }) => replacement),
      text,
    ).toEqual(expected)
    expect(match.suggestions.find(({ id }) => id === match.preferredSuggestionId)?.replacement, text).toBe(preferred)
  }
})

// @requirement PRODUCT.md §20.9
it('describes each date with its weekday', () => {
  for (let offset = 1; offset <= 7; offset += 1) {
    const day = today + offset
    const expression = `in ${offset} ${offset === 1 ? 'day' : 'days'}`
    const description = recognizeCompletion(`in ${offset} days`, `in ${offset} days`.length, today)?.suggestions.find(
      (suggestion) => suggestion.id === `date:${day}:${expression}`,
    )?.description

    expect(description).toBe(`${['Fri', 'Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu'][offset - 1]} · ${expression}`)
  }
})
