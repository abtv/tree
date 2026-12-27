import { expect, it } from 'vitest'
import fc from 'fast-check'
import { nextOccurrence, occurrenceEnd, prepareSearch, scansNatively, searchText } from './text-search'

function pattern(query: string, nativeShortText = false) {
  const work = prepareSearch(query, { nativeShortText })
  let step = work.next()
  while (!step.done) step = work.next()
  return step.value
}

it('agrees with forward literal nonoverlapping search for arbitrary ASCII text', () => {
  fc.assert(
    fc.property(fc.string(), fc.string({ maxLength: 20 }), (text, query) => {
      const source = /[A-Z]/.test(query) ? text : text.toLowerCase()
      const expected: { start: number; end: number }[] = []
      if (query.length > 0) {
        let offset = source.indexOf(query)
        while (offset !== -1) {
          expected.push({ start: offset, end: offset + query.length })
          offset = source.indexOf(query, offset + query.length)
        }
      }

      expect([...searchText(text, pattern(query))].filter((match) => match !== undefined)).toEqual(expected)
    }),
  )
})

it('agrees with Unicode regular-expression matching across scripts, case folds, astral characters and overlaps', () => {
  const characters = [
    ...['a', 'A', 's', 'S', 'ſ', 'k', 'K', 'K', 'ß', 'ẞ', 'к', 'К', 'ё', 'Ё', 'σ', 'ς', 'Σ'],
    ...['\u{10400}', '\u{10428}', '😀', '́', ' ', '.'],
    // A case variant of ß in newer Unicode data, with twice its UTF-16 length.
    '\u{1df95}',
    // Lone surrogates, which adjacent draws can also join into a pair.
    ...['\ud83d', '\ude00'],
  ]
  const text = (maxLength: number) =>
    fc.array(fc.constantFrom(...characters), { maxLength }).map((parts) => parts.join(''))

  fc.assert(
    fc.property(text(60), text(4), (source, query) => {
      const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const flags = /\p{Lu}/u.test(query) ? 'gu' : 'giu'
      const expected =
        query.length === 0
          ? []
          : [...source.matchAll(new RegExp(literal, flags))].map((match) => ({
              start: match.index,
              end: match.index + match[0].length,
            }))
      // A lookahead consumes nothing, so it reports an occurrence at every position, overlapping or not.
      const every =
        query.length === 0
          ? []
          : [...source.matchAll(new RegExp(`(?=(${literal}))`, flags))].map((match) => ({
              start: match.index,
              end: match.index + match[1]!.length,
            }))

      for (const nativeShortText of [false, true]) {
        const prepared = pattern(query, nativeShortText)
        expect([...searchText(source, prepared)].filter((match) => match !== undefined)).toEqual(expected)
        expect([...searchText(source, prepared, { overlapping: true })].filter((match) => match !== undefined)).toEqual(
          every,
        )
      }

      const prepared = pattern(query, true)
      expect(scansNatively(source, prepared)).toBe(query.length > 0)
      const found: { start: number; end: number }[] = []
      let from = 0
      while (query.length > 0) {
        const start = nextOccurrence(source, prepared, from)
        if (start < 0) break
        found.push({ start, end: occurrenceEnd(source, prepared, start) })
        from = start + (source.codePointAt(start)! > 0xffff ? 2 : 1)
      }
      expect(found).toEqual(every)
    }),
  )
})

it('reports every occurrence on request in repetitive text, where occurrences often overlap', () => {
  const parts = (minLength: number, maxLength: number) =>
    fc.array(fc.constantFrom('a', 'A', 'b', '.', '😀'), { minLength, maxLength }).map((items) => items.join(''))

  fc.assert(
    fc.property(parts(0, 40), parts(1, 4), (text, query) => {
      const source = /[A-Z]/.test(query) ? text : text.toLowerCase()
      const expected: { start: number; end: number }[] = []
      for (let offset = 0; offset < source.length; offset++) {
        if (source.startsWith(query, offset)) expected.push({ start: offset, end: offset + query.length })
      }

      for (const nativeShortText of [false, true]) {
        const matches = [...searchText(text, pattern(query, nativeShortText), { overlapping: true })]

        expect(matches.filter((match) => match !== undefined)).toEqual(expected)
      }
    }),
  )
})

it('resumes the right match offset when iterators share a native pattern', () => {
  const prepared = pattern('.', true)
  const first = searchText('.. .,', prepared)
  const other = searchText('... .', prepared)

  expect(first.next().value).toEqual({ start: 0, end: 1 })
  expect(other.next().value).toEqual({ start: 0, end: 1 })
  expect(other.next().value).toEqual({ start: 1, end: 2 })
  expect(first.next().value).toEqual({ start: 1, end: 2 })
  expect(first.next().value).toEqual({ start: 3, end: 4 })
  expect(other.next().value).toEqual({ start: 2, end: 3 })
  expect(other.next().value).toEqual({ start: 4, end: 5 })
  expect(other.next().done).toBe(true)
})

it('uses bounded native work only when both the query and row fit the native limits', () => {
  const atQueryLimit = pattern('z'.repeat(32), true)
  const beyondQueryLimit = pattern('z'.repeat(33), true)
  const atTextLimit = 'a'.repeat(512)
  const beyondTextLimit = 'a'.repeat(513)

  expect(scansNatively(atTextLimit, atQueryLimit)).toBe(true)
  expect(scansNatively(beyondTextLimit, atQueryLimit)).toBe(false)
  expect(scansNatively(atTextLimit, beyondQueryLimit)).toBe(false)
  expect([...searchText(atTextLimit, atQueryLimit)]).toEqual([undefined])
  expect([...searchText(beyondTextLimit, atQueryLimit)]).toHaveLength(64)
  expect([...searchText(atTextLimit, beyondQueryLimit)]).toHaveLength(64)
})
