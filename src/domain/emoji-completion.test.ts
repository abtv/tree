import { expect, it } from 'vitest'
import { emojiFragmentStart, normalizeEmojiHistory, suggestEmoji } from './emoji-completion'
import catalog from './emoji-catalog.json'

it('keeps only the first 100 distinct known history names', () => {
  const names = Object.keys(catalog).slice(0, 101)

  expect(normalizeEmojiHistory([names[0], ...names, 'not_an_emoji'])).toEqual(names.slice(0, 100))
})

// @requirement PRODUCT.md §20.12
it.each([
  [
    '100',
    [
      { shortcode: '100', emoji: '💯' },
      { shortcode: 'clock1030', emoji: '🕥' },
    ],
  ],
  ['+1', [{ shortcode: '+1', emoji: '👍' }]],
  ['-1', [{ shortcode: '-1', emoji: '👎' }]],
] as const)('keeps numeric and signed shortcode expectations independent of the matcher: %s', (query, expected) => {
  expect(suggestEmoji(`:${query}`, query.length + 1)?.suggestions).toEqual(expected)
})

// @requirement PRODUCT.md §20.12
it('matches English shortcode prefixes at whitespace boundaries without consuming surrounding text', () => {
  expect(suggestEmoji(':roc', 4)?.suggestions).toContainEqual({ shortcode: 'rocket', emoji: '🚀' })
  expect(suggestEmoji('Plan :ROCKE tomorrow', 11)).toMatchObject({
    start: 5,
    end: 11,
    suggestions: expect.arrayContaining([{ shortcode: 'rocket', emoji: '🚀' }]),
  })
  expect(suggestEmoji('\n:woman_techn', 13)?.suggestions).toContainEqual({
    shortcode: 'woman_technologist',
    emoji: '👩‍💻',
  })

  for (const text of [':', 'Plan :', '\n:', ':r']) {
    const match = suggestEmoji(text, text.length)

    expect(match).toMatchObject({ start: text.lastIndexOf(':'), end: text.length })
    expect(match!.suggestions.length).toBeGreaterThan(8)
  }

  for (const text of ['https://roc', 'https://1', '12:100', '12:roc', 'word:roc', ':roc ', ':no_such_emoji', '(:roc']) {
    expect(suggestEmoji(text, text.length)).toBeUndefined()
  }
  expect(suggestEmoji(':rocket', 4)).toBeUndefined()
  for (const caret of [-1, 99, 2.5, NaN]) expect(suggestEmoji(':roc', caret)).toBeUndefined()
})

// @requirement PRODUCT.md §20.12
// @requirement PRODUCT.md §20.16.5
it('finds an explicit shortcode fragment at the caret whether or not any emoji matches it', () => {
  expect(emojiFragmentStart('Plan :qzxqzx', 12)).toBe(5)
  expect(emojiFragmentStart(':', 1)).toBe(0)
  expect(emojiFragmentStart('word:roc', 8)).toBeUndefined()
  expect(emojiFragmentStart(':roc ', 5)).toBeUndefined()
  expect(emojiFragmentStart(':rocket', 4)).toBeUndefined()
})

// @requirement PRODUCT.md §20.12
it('includes every ordered subsequence and uses lexical shortcode order for an empty query', () => {
  for (const query of ['', 'ma', 'r', 'rkt', 'wtech', 'thup', '+1', '-1']) {
    const text = `:${query}`
    const suggestions = suggestEmoji(text, text.length)!.suggestions
    const expected = Object.keys(catalog).filter((shortcode) => {
      let position = 0
      for (const letter of shortcode) if (letter === query[position]) position++
      return position === query.length
    })

    expect(suggestions.map((entry) => entry.shortcode).toSorted()).toEqual(expected.toSorted())
    if (query === '') expect(suggestions.map((entry) => entry.shortcode)).toEqual(expected.toSorted())
  }
})

// @requirement PRODUCT.md §20.12
it('prioritizes exact names and prefixes while finding English abbreviations without correcting typos', () => {
  const names = (query: string): string[] =>
    suggestEmoji(`:${query}`, query.length + 1)?.suggestions.map(({ shortcode }) => shortcode) ?? []

  expect(names('cat').slice(0, 2)).toEqual(['cat', 'cat2'])
  expect(names('cat')).toContain('joy_cat')
  expect(names('rkt')).toContain('rocket')
  expect(names('RKT')).toEqual(names('rkt'))
  expect(names('wtech')).toContain('woman_technologist')
  expect(names('mtech')).toContain('man_technologist')
  expect(names('techn')).toEqual(expect.arrayContaining(['woman_technologist', 'man_technologist']))
  expect(names('rocekt')).not.toContain('rocket')
  expect(names('raket')).not.toContain('rocket')
  expect(names('ракета')).toEqual([])

  const c = names('c')
  const prefixes = Object.keys(catalog).filter((name) => name.startsWith('c'))

  expect(c.slice(0, prefixes.length)).toEqual(prefixes)
  expect(c.indexOf('joy_cat')).toBeLessThan(c.indexOf('rocket'))
})

// @requirement PRODUCT.md §20.12
// Each query exercises the full catalog. Check every alias that shares a prefix against that one result.
const prefixes = new Map<string, { shortcode: string; emoji: string }[]>()
for (const [shortcode, emoji] of Object.entries(catalog)) {
  for (let length = 1; length <= shortcode.length; length++) {
    const prefix = shortcode.slice(0, length)
    const expected = prefixes.get(prefix) ?? []
    expected.push({ shortcode, emoji })
    prefixes.set(prefix, expected)
  }
}

const queries = [...prefixes]
const batchSize = 300
it.each(Array.from({ length: Math.ceil(queries.length / batchSize) }, (_, batch) => batch))(
  'keeps every catalog shortcode reachable through each typed prefix (prefix batch %i)',
  (batch) => {
    for (const [prefix, expected] of queries.slice(batch * batchSize, (batch + 1) * batchSize)) {
      const text = `Plan :${prefix}`

      const suggestions = suggestEmoji(text, text.length)?.suggestions

      for (const entry of expected) expect(suggestions, prefix).toContainEqual(entry)
    }
  },
)
