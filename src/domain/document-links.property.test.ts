import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { applyTextEdits, hasHttpLink, isHttpUrl, nodeLinks, type TextEdit } from './document-links'
import { propertyRuns } from '../test/property-runs'

const address = fc.webUrl().filter(isHttpUrl)

/** Edits of separate spans of a text, in text order. */
function orderedEdits(text: string): fc.Arbitrary<TextEdit[]> {
  return fc
    .array(fc.tuple(fc.nat(text.length), fc.nat(3), fc.string({ maxLength: 3 })), { maxLength: 3 })
    .map((raw) => {
      const edits: TextEdit[] = []
      let next = 0
      for (const [offset, span, inserted] of [...raw].sort((a, b) => a[0] - b[0])) {
        const start = Math.max(next, Math.min(offset, text.length))
        const end = Math.min(text.length, start + span)
        edits.push({ start, end, inserted })
        next = end
      }
      return edits
    })
}

// @requirement PRODUCT.md §13
describe('hyperlinks of a text', () => {
  it('finds every address at its place between arbitrary ordinary words and whitespace', () => {
    fc.assert(
      fc.property(
        fc.array(address, { minLength: 1, maxLength: 8 }),
        fc.constantFrom(' ', '\t', '\r\n', '\n'),
        (urls, separator) => {
          const text = urls.map((url) => `plain${separator}${url}`).join(separator)

          const links = nodeLinks({ text })

          expect(links.map((link) => link.url)).toEqual(urls)
          for (const link of links) expect(text.slice(link.start, link.end)).toBe(link.url)
        },
      ),
      { numRuns: propertyRuns(100) },
    )
  })

  it('gives ordered whole words that are valid addresses, whatever the text and its edits', () => {
    const fragment = fc.constantFrom(' ', '\n', '\r\n', '\u00a0', '\u2028', '(', 'x', '🪿', 'HTTPs://a.io', 'http:')
    const scenario = fc
      .array(fc.oneof(fc.string({ maxLength: 12 }), address, fragment), { maxLength: 8 })
      .map((parts) => parts.join(''))
      .chain((text) => orderedEdits(text).map((edits) => applyTextEdits(text, edits)))

    fc.assert(
      fc.property(scenario, (text) => {
        const expected = text.split(/\s+/).filter(isHttpUrl)
        const links = nodeLinks({ text })

        expect(links.map((link) => link.url)).toEqual(expected)
        expect(hasHttpLink(text)).toBe(expected.length > 0)

        let previousEnd = 0
        for (const link of links) {
          expect(link.start).toBeGreaterThanOrEqual(previousEnd)
          expect(link.end).toBeGreaterThan(link.start)
          expect(text.slice(link.start, link.end)).toBe(link.url)
          expect(isHttpUrl(link.url)).toBe(true)
          expect(link.start === 0 || /\s/.test(text[link.start - 1]!)).toBe(true)
          expect(link.end === text.length || /\s/.test(text[link.end]!)).toBe(true)

          previousEnd = link.end
        }
      }),
      { numRuns: propertyRuns(300) },
    )
  })

  // @requirement PRODUCT.md §20.2.16
  it('keeps each address and moves it with the text when the words around it change', () => {
    fc.assert(
      fc.property(
        address,
        address,
        fc.string({ maxLength: 12 }),
        fc.string({ maxLength: 12 }),
        (first, second, prefix, suffix) => {
          const text = `old ${first} ${second} end`

          const result = applyTextEdits(text, [
            { start: 0, end: 3, inserted: prefix },
            { start: text.length - 3, end: text.length, inserted: suffix },
          ])

          expect(result).toBe(`${prefix} ${first} ${second} ${suffix}`)
          // The surrounding text is separated by spaces, so both addresses stay hyperlinks whether or
          // not a replacement also holds one.
          expect(nodeLinks({ text: result })).toEqual(
            expect.arrayContaining([
              { start: prefix.length + 1, end: prefix.length + 1 + first.length, url: first },
              {
                start: prefix.length + first.length + 2,
                end: prefix.length + first.length + 2 + second.length,
                url: second,
              },
            ]),
          )
        },
      ),
      { numRuns: propertyRuns(100) },
    )
  })
})

describe('edits of separate spans', () => {
  it('give the text of one splice for each edit, applied from the last to the first', () => {
    const scenario = fc.string({ maxLength: 40 }).chain((text) => orderedEdits(text).map((edits) => ({ text, edits })))

    fc.assert(
      fc.property(scenario, ({ text, edits }) => {
        const spliced = edits.reduceRight(
          (later, edit) => later.slice(0, edit.start) + edit.inserted + later.slice(edit.end),
          text,
        )

        expect(applyTextEdits(text, edits)).toBe(spliced)
      }),
      { numRuns: propertyRuns(300) },
    )
  })
})
