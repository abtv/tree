import { describe, expect, it } from 'vitest'
import {
  caseEdits,
  changeCaseOutsideLinks,
  hasHttpLink,
  insertLinks,
  linkAtPosition,
  linksForLine,
  nodeLinks,
  normalizeLinks,
  reconcileLinkTextEdit,
  replaceLinkedText,
  replaceLinkedTextRanges,
  replayLinkedTextSplices,
  splitLinks,
  transformCase,
} from './document-links'

// @requirement PRODUCT.md §5.1
it('keeps a complete hyperlink before a node split exactly at its end', () => {
  const url = 'https://a.test'
  const link = { start: 0, end: url.length, url }

  const result = splitLinks([link], url.length)

  expect(result).toEqual({ before: [link], after: [] })
})

describe('link normalization and edit outcomes', () => {
  it('recognizes split URL words only inside the edited link after a text prefix', () => {
    const original = 'note https://a.test/path'
    const url = 'https://a.test/path'
    const links = [{ start: 5, end: original.length, url }]

    const result = reconcileLinkTextEdit(original, links, 'note https://a.test/ path')

    expect(result).toEqual({
      links: [{ start: 5, end: 20, url: 'https://a.test/' }],
      createsNewLink: true,
    })
  })

  const url = 'https://a.test'
  const link = { start: 0, end: url.length, url }

  // @requirement PRODUCT.md §16.1.1
  it.each([
    [`${url} remove this`, 0],
    [`remove this ${url}`, 'remove this '.length],
    [`hello ${url}`, 'hello '.length],
  ] as const)('does not request an immediate save after deleting adjacent text from %s', (text, start) => {
    const result = reconcileLinkTextEdit(text, [{ ...link, start, end: start + url.length }], url)

    expect(result).toEqual({ links: [link], createsNewLink: false })
  })

  // @requirement PRODUCT.md §16.1.1
  it('requests an immediate save when deletion creates a second link with the same URL', () => {
    const start = url.length + 1

    const result = reconcileLinkTextEdit(`${url} x${url}`, [link], `${url} ${url}`)

    expect(result).toEqual({ links: [link, { start, end: start + url.length, url }], createsNewLink: true })
  })

  // @requirement PRODUCT.md §16.1.1
  it('requests an immediate save when deletion creates a different URL at the same range', () => {
    const nextUrl = `${url.slice(0, -2)}AB`

    const result = reconcileLinkTextEdit(`${url}XAB`, [link], nextUrl)

    expect(result).toEqual({ links: [{ ...link, url: nextUrl }], createsNewLink: true })
  })

  // @requirement PRODUCT.md §16.1.1
  it('still requests an immediate save when a replacement contains a URL at the old range', () => {
    const originalLink = { start: 4, end: 4 + url.length, url }

    const result = reconcileLinkTextEdit(`one ${url} two`, [originalLink], `new ${url} end`)

    expect(result).toEqual({ links: [originalLink], createsNewLink: true })
  })

  it('does not create a link from an unchanged unlinked URL', () => {
    expect(reconcileLinkTextEdit(url, [], url)).toEqual({ links: [], createsNewLink: false })
  })

  // @requirement PRODUCT.md §13
  it('does not recognize an untouched plain URL after an inserted word and space', () => {
    const result = reconcileLinkTextEdit(url, [], `See ${url}`)

    expect(result).toEqual({ links: [], createsNewLink: false })
  })

  it('keeps an appended word separate even when it shares the URL suffix', () => {
    const original = `${url}/aaa`
    const range = { start: 0, end: original.length, url: original }

    expect(reconcileLinkTextEdit(original, [range], `${original} ba`)).toEqual({
      links: [range],
      createsNewLink: false,
    })
  })

  it('keeps URL recovery after a middle replacement even when its tail repeats', () => {
    expect(reconcileLinkTextEdit(url, [link], 'https://a.tesa bt')).toEqual({
      links: [{ start: 0, end: 14, url: 'https://a.tesa' }],
      createsNewLink: true,
    })
    expect(reconcileLinkTextEdit(url, [link], 'https://a.t^sa bt')).toEqual({
      links: [],
      createsNewLink: false,
      draft: { start: 0, end: 17, url: 'https://a.t^sa bt' },
    })
    expect(reconcileLinkTextEdit(`${url} z`, [link], 'https://a.tz')).toEqual({
      links: [{ start: 0, end: 12, url: 'https://a.tz' }],
      createsNewLink: true,
    })
    expect(reconcileLinkTextEdit(`${url} z`, [link], 'https://a.taz')).toEqual({
      links: [{ start: 0, end: 13, url: 'https://a.taz' }],
      createsNewLink: true,
    })
  })

  it('extends the recognized URL when deleting a separator after an existing link', () => {
    expect(reconcileLinkTextEdit(`${url} z`, [link], `${url}z`)).toEqual({
      links: [{ start: 0, end: url.length + 1, url: `${url}z` }],
      createsNewLink: true,
    })
  })

  it('preserves a draft before a deletion whose repeated suffix matches its last characters', () => {
    const draft = { start: 0, end: 3, url: 'baa' }

    expect(
      reconcileLinkTextEdit(`baaaa ${url}`, [{ ...link, start: 6, end: 6 + url.length }], `baa ${url}`, draft),
    ).toEqual({
      links: [{ ...link, start: 4, end: 4 + url.length }],
      draft,
      createsNewLink: false,
    })
  })

  it('rebuilds links touched by disjoint replacements and insertions', () => {
    const text = `${url} tail`
    for (const edit of [
      { start: 0, end: url.length, inserted: 'https://b.test' },
      { start: 9, end: 9, inserted: 'b' },
      { start: 8, end: 9, inserted: 'b' },
    ]) {
      const result = replaceLinkedTextRanges(
        text,
        [link],
        [edit, { start: text.length, end: text.length, inserted: '!' }],
      )
      const expectedUrl = url.slice(0, edit.start) + edit.inserted + url.slice(edit.end)

      expect(result).toEqual({
        text: `${expectedUrl} tail!`,
        links: [{ start: 0, end: expectedUrl.length, url: expectedUrl }],
        createsNewLink: true,
      })
    }
  })

  it('preserves absence of draft metadata on unchanged and ordinary edits', () => {
    expect(reconcileLinkTextEdit('abc', [], 'abc')).not.toHaveProperty('draft')
    expect(reconcileLinkTextEdit('abc', [], 'abcd')).not.toHaveProperty('draft')
  })

  it('retains a draft without reinterpreting an unchanged invalid token', () => {
    const draft = { start: 0, end: 3, url: 'bad' }

    expect(reconcileLinkTextEdit('bad', [], 'bad', draft)).toEqual({ links: [], draft, createsNewLink: false })
  })

  it('keeps the unchanged suffix out of a newly typed URL', () => {
    expect(reconcileLinkTextEdit('a.test tail', [], 'https://a.test tail')).toEqual({
      links: [link],
      createsNewLink: true,
    })
  })

  it('replaces a whitespace-containing link edit without treating it as an append', () => {
    expect(reconcileLinkTextEdit(`${url} tail`, [link], 'https://a.tes words tail')).toEqual({
      links: [{ start: 0, end: 13, url: 'https://a.tes' }],
      createsNewLink: true,
    })
    expect(reconcileLinkTextEdit(`${url} tail`, [link], 'https://a.t^ words tail')).toEqual({
      links: [],
      draft: { start: 0, end: 18, url: 'https://a.t^ words' },
      createsNewLink: false,
    })
  })

  it('links each valid word left by whitespace typed inside a link', () => {
    // Typing a URL directly before an existing word links the joined word; the space that follows
    // splits it, and the URL half must stay a link while the remainder is plain text.
    const joined = { start: 0, end: 14, url: 'http://x.comcd' }

    expect(reconcileLinkTextEdit('http://x.comcd', [joined], 'http://x.com cd')).toEqual({
      links: [{ start: 0, end: 12, url: 'http://x.com' }],
      createsNewLink: true,
    })
    expect(
      reconcileLinkTextEdit(
        'http://x.comhttp://y.org',
        [{ start: 0, end: 24, url: 'http://x.comhttp://y.org' }],
        'http://x.com http://y.org',
      ),
    ).toEqual({
      links: [
        { start: 0, end: 12, url: 'http://x.com' },
        { start: 13, end: 25, url: 'http://y.org' },
      ],
      createsNewLink: true,
    })
  })

  it('drops intersected drafts and shifts drafts after an adjacent deletion', () => {
    const draft = { start: 2, end: 5, url: 'bad' }

    expect(reconcileLinkTextEdit('x bad z', [], 'Xad z', draft)).toEqual({ links: [], createsNewLink: false })
    expect(reconcileLinkTextEdit('x bad z', [], 'x!bad z', draft)).toEqual({ links: [], draft, createsNewLink: false })
    expect(reconcileLinkTextEdit('x bad z', [], 'xbad z', draft)).toEqual({
      links: [],
      draft: { start: 1, end: 4, url: 'bad' },
      createsNewLink: false,
    })
  })

  it('leaves a draft unchanged when replacing text immediately after it', () => {
    const draft = { start: 2, end: 5, url: 'bad' }

    expect(reconcileLinkTextEdit('x bad z', [], 'x bad!z', draft)).toEqual({ links: [], draft, createsNewLink: false })
  })

  it('recognizes a larger URL instead of retaining the old link it absorbs', () => {
    const text = `https://b.test/${url}`
    const start = text.indexOf(url)

    expect(reconcileLinkTextEdit(text, [{ ...link, start, end: text.length }], `https://c.test/${url}`)).toEqual({
      links: [{ start: 0, end: text.length, url: `https://c.test/${url}` }],
      createsNewLink: true,
    })
  })

  it('recognizes larger URL tokens formed by insertion at either link endpoint', () => {
    const other = 'https://b.test'
    for (const edits of [
      [{ start: 0, end: 0, inserted: other }],
      [{ start: url.length, end: url.length, inserted: other }],
    ]) {
      const result = replaceLinkedTextRanges(url, [link], edits)

      expect(result.links).toEqual([{ start: 0, end: url.length + other.length, url: result.text }])
      expect(result.createsNewLink).toBe(true)
    }
  })

  it('reports no new link for rejected overlapping edits', () => {
    expect(
      replaceLinkedTextRanges(
        url,
        [link],
        [
          { start: 0, end: 4, inserted: '' },
          { start: 2, end: 5, inserted: '' },
        ],
      ),
    ).toEqual({ text: url, links: [link], createsNewLink: false })
  })

  it('keeps link edits at the first character and at a middle-node endpoint distinct from new link creation', () => {
    expect(reconcileLinkTextEdit(url, [link], 'Https://a.test')).toEqual({
      links: [{ ...link, url: 'Https://a.test' }],
      createsNewLink: false,
    })

    const text = `before ${url} after`

    expect(reconcileLinkTextEdit(text, [{ ...link, start: 7, end: 7 + url.length }], `before ${url}/x after`)).toEqual({
      links: [{ start: 7, end: 7 + url.length + 2, url: `${url}/x` }],
      createsNewLink: false,
    })
  })

  it('rejects invalid range bounds even when matching text is not required', () => {
    for (const invalid of [
      { ...link, start: -1 },
      { ...link, start: 2, end: 2 },
      { ...link, end: url.length + 1 },
      { ...link, start: 5, end: 4 },
    ])
      expect(normalizeLinks([invalid], url, false)).toEqual([])
    expect(
      normalizeLinks(
        [
          { ...link, start: -1 },
          { ...link, start: 2, end: 2 },
          { ...link, end: url.length + 1 },
          { ...link, start: 5, end: 4 },
          link,
        ],
        url,
        false,
      ),
    ).toEqual([link])
  })

  it('retains or shifts an invalid URL draft when an unrelated word changes', () => {
    const draft = { start: 2, end: 5, url: 'bad' }

    expect(reconcileLinkTextEdit('x bad z', [], 'xx bad z', draft)).toEqual({
      links: [],
      createsNewLink: false,
      draft: { start: 3, end: 6, url: 'bad' },
    })
    expect(reconcileLinkTextEdit('x bad z', [], 'x bad zz', draft)).toEqual({
      links: [],
      createsNewLink: false,
      draft,
    })
  })

  it('recognizes a URL completed by inserting its scheme before an existing hostname', () => {
    expect(replaceLinkedTextRanges('before a.test after', [], [{ start: 7, end: 7, inserted: 'https://' }])).toEqual({
      text: `before ${url} after`,
      links: [{ ...link, start: 7, end: 7 + url.length }],
      createsNewLink: true,
    })
  })

  it('does not move a deleted link onto identical following text during disjoint edits', () => {
    expect(replaceLinkedTextRanges(url + url, [link], [{ start: 0, end: url.length, inserted: '' }])).toEqual({
      text: url,
      links: [link],
      createsNewLink: true,
    })
    // The remaining URL becomes a new link through token recognition, rather
    // than inheriting the removed range. The creation flag distinguishes them.
  })

  it('returns normalized links and the existing draft for an unchanged edit', () => {
    const draft = { start: url.length + 1, end: url.length + 4, url: 'bad' }

    expect(reconcileLinkTextEdit(`${url} bad`, [link], `${url} bad`, draft)).toEqual({
      links: [link],
      draft,
      createsNewLink: false,
    })
    expect(reconcileLinkTextEdit(url, [link], url)).toEqual({ links: [link], createsNewLink: false })
  })

  it('extends a link at its first and last character without creating a new link', () => {
    expect(reconcileLinkTextEdit(url, [link], `${url}/path`)).toEqual({
      links: [{ ...link, end: url.length + 5, url: `${url}/path` }],
      createsNewLink: false,
    })

    const http = 'http://a.test'

    expect(reconcileLinkTextEdit(http, [{ start: 0, end: http.length, url: http }], url)).toEqual({
      links: [link],
      createsNewLink: false,
    })
  })

  it('keeps unrelated whitespace after a link outside its range', () => {
    expect(reconcileLinkTextEdit(url, [link], `${url} words`)).toEqual({ links: [link], createsNewLink: false })

    const invalid = reconcileLinkTextEdit(url, [link], 'https ://a.test')

    expect(invalid).toEqual({
      links: [],
      draft: { start: 0, end: url.length + 1, url: 'https ://a.test' },
      createsNewLink: false,
    })
    expect(reconcileLinkTextEdit('https ://a.test', [], url, invalid.draft)).toEqual({
      links: [link],
      createsNewLink: false,
    })
    expect(reconcileLinkTextEdit(url, [link], '')).toEqual({ links: [], createsNewLink: false })
  })

  it.each(['htps://a.test', 'ttps://a.test'])('restores the draft %s without linking adjacent characters', (draft) => {
    const text = `A${url}B`
    const linked = { start: 1, end: 1 + url.length, url }
    const changed = `A${draft}B`

    const invalid = reconcileLinkTextEdit(text, [linked], changed)

    expect(invalid).toEqual({
      links: [],
      draft: { start: 1, end: url.length, url: draft },
      createsNewLink: false,
    })

    const restored = reconcileLinkTextEdit(changed, [], text, invalid.draft)

    expect(restored).toEqual({ links: [linked], createsNewLink: false })
  })

  // @requirement PRODUCT.md §13
  it.each([`x${url}`, `${url}]`])('recognizes a URL when deleting an invalid character from %s', (source) => {
    const before = reconcileLinkTextEdit('', [], source)

    const result = reconcileLinkTextEdit(source, before.links, url)

    expect(before.links).toEqual([])
    expect(result).toEqual({ links: [link], createsNewLink: true })
  })

  it('shifts neighboring links when replacing text immediately before them', () => {
    const text = `abc${url}`

    expect(reconcileLinkTextEdit(text, [{ ...link, start: 3, end: text.length }], `x${url}`)).toEqual({
      links: [{ ...link, start: 1, end: url.length + 1 }],
      createsNewLink: false,
    })
  })

  it('creates a new URL token without consuming unrelated neighboring links', () => {
    const text = `${url} https://b.tes ${url}`
    const lastStart = text.lastIndexOf(url)

    expect(
      reconcileLinkTextEdit(
        text,
        [link, { ...link, start: lastStart, end: text.length }],
        text.replace('b.tes ', 'b.test '),
      ),
    ).toEqual({
      links: [
        link,
        { start: url.length + 1, end: url.length * 2 + 1, url: 'https://b.test' },
        { ...link, start: lastStart + 1, end: text.length + 1 },
      ],
      createsNewLink: true,
    })
  })

  it('recognizes a URL in replacement text without losing the surrounding links', () => {
    const before = 'https://before.test'
    const after = 'https://after.test'
    const text = `${before} old ${url} end ${after}`
    const middleStart = before.length + 5
    const lastStart = text.length - after.length
    const firstLink = { start: 0, end: before.length, url: before }
    const lastLink = { start: lastStart, end: text.length, url: after }

    const result = replaceLinkedText(
      text,
      [firstLink, { start: middleStart, end: middleStart + url.length, url }, lastLink],
      before.length + 1,
      lastStart - 1,
      `new ${url} fin`,
    )

    expect(result).toEqual({
      text: `${before} new ${url} fin ${after}`,
      links: [firstLink, { start: middleStart, end: middleStart + url.length, url }, lastLink],
      createsNewLink: true,
    })
  })

  it('maps rich ranges for each line and excludes ranges that cross a newline', () => {
    const lines = [url, '', 'https://b.test']
    const start = url.length + 2
    const last = { start, end: start + url.length, url: lines[2]! }
    const links = [link, last, { start: url.length - 1, end: start + 1, url }]

    expect(linksForLine(links, 0, url.length)).toEqual([link])
    expect(linksForLine(links, url.length + 1, 0)).toEqual([])
    expect(linksForLine(links, start, lines[2]!.length)).toEqual([{ ...link, url: lines[2] }])
    expect(linksForLine(undefined, start, lines[2]!.length)).toEqual([])
  })

  it('applies disjoint replacements in document order and preserves links next to both edits', () => {
    const text = `abc${url}xyz`

    const result = replaceLinkedTextRanges(
      text,
      [{ ...link, start: 3, end: 3 + url.length }],
      [
        { start: text.length - 3, end: text.length, inserted: '!' },
        { start: 3, end: 0, inserted: '?' },
      ],
    )

    expect(result).toEqual({
      text: `?${url}!`,
      links: [{ ...link, start: 1, end: 1 + url.length }],
      createsNewLink: false,
    })
  })

  it('orders an insertion before a replacement at the same offset', () => {
    expect(
      replaceLinkedTextRanges(
        'abc',
        [],
        [
          { start: 0, end: 1, inserted: 'X' },
          { start: 0, end: 0, inserted: 'Y' },
        ],
      ),
    ).toEqual({ text: 'YXbc', links: [], createsNewLink: false })
  })

  it('recognizes a URL token completed by an edit in the middle of surrounding text', () => {
    expect(
      replaceLinkedTextRanges(
        `before https://a.tes after`,
        [],
        [
          {
            start: 20,
            end: 20,
            inserted: 't',
          },
        ],
      ),
    ).toEqual({
      text: `before ${url} after`,
      links: [{ ...link, start: 7, end: 7 + url.length }],
      createsNewLink: true,
    })
  })

  it('does not report a retained URL token as newly created', () => {
    expect(replaceLinkedTextRanges(url, [link], [{ start: url.length, end: url.length, inserted: '' }])).toEqual({
      text: url,
      links: [link],
      createsNewLink: false,
    })
  })

  it('preserves links on both sides of a newly inserted URL', () => {
    const text = `${url}  ${url}`
    const lastStart = url.length + 2
    const inserted = 'https://b.test'

    expect(
      replaceLinkedTextRanges(
        text,
        [link, { ...link, start: lastStart, end: text.length }],
        [{ start: url.length + 1, end: url.length + 1, inserted }],
      ),
    ).toEqual({
      text: `${url} ${inserted} ${url}`,
      links: [
        link,
        { ...link, start: url.length + 1, end: url.length * 2 + 1, url: inserted },
        { ...link, start: lastStart + inserted.length, end: text.length + inserted.length },
      ],
      createsNewLink: true,
    })
  })
})

describe('replaceLinkedText', () => {
  it('does not turn unchanged plain URL text into a hyperlink', () => {
    const url = 'https://a.test'

    expect(replaceLinkedText(url, [], 0, url.length, url)).toEqual({
      text: url,
      links: [],
      createsNewLink: false,
    })
  })

  // @requirement PRODUCT.md §20.2.16
  it('does not mistake a repeated character beside a link for a character inside it', () => {
    const url = 'https://a.test'
    const link = { start: 0, end: url.length, url }

    expect(replaceLinkedText(`h${url}`, [{ ...link, start: 1, end: url.length + 1 }], 0, 1, '')).toEqual({
      text: url,
      links: [link],
      createsNewLink: false,
    })
    expect(replaceLinkedText(`${url}t`, [link], url.length, url.length + 1, '')).toEqual({
      text: url,
      links: [link],
      createsNewLink: false,
    })
    // Deleting the link's own h produces identical text but must invalidate the touched link.
    expect(replaceLinkedText(`h${url}`, [{ ...link, start: 1, end: url.length + 1 }], 1, 2, '')).toEqual({
      text: url,
      links: [],
      createsNewLink: false,
    })
  })

  it('keeps the original link when inserting directly before it', () => {
    const url = 'https://a.test'
    const prefix = 'https://b.test/'

    expect(replaceLinkedText(url, [{ start: 0, end: url.length, url }], 0, 0, prefix)).toEqual({
      text: prefix + url,
      links: [{ start: prefix.length, end: prefix.length + url.length, url }],
      createsNewLink: false,
    })
  })

  // @requirement PRODUCT.md §20.2.16
  it('does not expand an untouched link into a neighboring word after an explicit deletion', () => {
    const url = 'https://a.test'
    const link = { start: 0, end: url.length, url }

    expect(replaceLinkedText(`${url} B`, [link], url.length, url.length + 1, '')).toEqual({
      text: `${url}B`,
      links: [link],
      createsNewLink: false,
    })
  })

  it('preserves unaffected links and shifts them around an edit', () => {
    const url = 'https://example.com'
    const text = `before ${url} after`
    const start = text.indexOf(url)

    expect(replaceLinkedText(text, [{ start, end: start + url.length, url }], 0, 6, 'now').links).toEqual([
      { start: 4, end: 4 + url.length, url },
    ])
  })

  it('removes a link intersected by the replacement', () => {
    const url = 'https://example.com'

    expect(replaceLinkedText(url, [{ start: 0, end: url.length, url }], 3, 4, '').links).toEqual([])
  })

  it('inserts at the requested character within a link', () => {
    const url = 'https://example.com'

    const result = replaceLinkedText(url, [{ start: 0, end: url.length, url }], 2, 2, 'X')

    expect(result.text).toBe('htXtps://example.com')
    expect(result.links).toEqual([])

    const valid = replaceLinkedText(url, [{ start: 0, end: url.length, url }], url.length, url.length, '/a')

    expect(valid.links).toEqual([{ start: 0, end: url.length + 2, url: `${url}/a` }])
  })
})

describe('insertLinks', () => {
  const url = 'https://example.com'
  const link = { start: 0, end: url.length, url }

  it('recognizes every whitespace-delimited URL in pasted text at its inserted offset', () => {
    const other = 'http://other.test/path'
    const text = ` See ${url}\nthen\t${other} `

    expect(insertLinks([], 3, text)).toEqual([
      { start: 3 + text.indexOf(url), end: 3 + text.indexOf(url) + url.length, url },
      { start: 3 + text.indexOf(other), end: 3 + text.indexOf(other) + other.length, url: other },
    ])
    expect(insertLinks([], 0, text, [])).toEqual([])
  })

  // @requirement PRODUCT.md §13
  it('keeps a pasted token as plain text when a control character precedes its URL scheme', () => {
    const text = `\u0001${url} ${url}`
    const start = text.lastIndexOf(url)

    const links = insertLinks([], 0, text)

    expect(links).toEqual([{ start, end: start + url.length, url }])
  })

  it('recognizes links when Vim puts a line containing ordinary text and URLs', () => {
    const inserted = `See ${url} now`

    expect(replaceLinkedText('First line\n', [], 11, 11, inserted)).toEqual({
      text: `First line\n${inserted}`,
      links: [{ start: 15, end: 15 + url.length, url }],
      createsNewLink: true,
    })
  })

  it('recomputes the URL and keeps a link a paste lands inside when the covered text stays valid', () => {
    expect(insertLinks([link], 15, 'x')).toEqual([{ start: 0, end: 20, url: 'https://examplex.com' }])
  })

  it('drops a link a paste lands inside when the covered text is no longer a valid URL', () => {
    expect(insertLinks([link], 5, 'XYZ')).toEqual([])
  })

  it('leaves a link untouched when the paste lands exactly at either boundary', () => {
    expect(insertLinks([link], url.length, '!')).toEqual([link])
    expect(insertLinks([link], 0, '!')).toEqual([{ start: 1, end: url.length + 1, url }])
  })

  it('keeps a valid pasted link range when the surrounding link is dropped', () => {
    const pasted = 'https://paste.example'

    const result = insertLinks([link], 5, pasted, [{ start: 0, end: pasted.length, url: pasted }])

    expect(result).toEqual([{ start: 5, end: 5 + pasted.length, url: pasted }])
  })
})

describe('linkAtPosition', () => {
  const url = 'https://example.com'
  const link = { start: 1, end: 1 + url.length, url }

  it('matches the link at its first and last character', () => {
    expect(linkAtPosition([link], link.start)).toEqual(link)
    expect(linkAtPosition([link], link.end - 1)).toEqual(link)
  })

  it('does not match the characters immediately before or after the link', () => {
    expect(linkAtPosition([link], link.start - 1)).toBeUndefined()
    expect(linkAtPosition([link], link.end)).toBeUndefined()
  })

  it('returns undefined when there are no links', () => {
    expect(linkAtPosition(undefined, 0)).toBeUndefined()
    expect(linkAtPosition([], 0)).toBeUndefined()
  })

  it('picks the link that actually covers the position among several', () => {
    const other = { start: link.end + 5, end: link.end + 10, url: 'https://example.org' }

    expect(linkAtPosition([link, other], other.start)).toEqual(other)
    expect(linkAtPosition([link, other], link.start)).toEqual(link)
  })
})

// @requirement PRODUCT.md §13
describe('hyperlinks of a node', () => {
  it('finds every whitespace-delimited HTTP(S) address of the text, in text order', () => {
    const text = 'see https://a.test and\tHTTP://B.TEST\nhttps://c.test/path?q=1'

    expect(nodeLinks({ text })).toEqual([
      { start: 4, end: 18, url: 'https://a.test' },
      { start: 23, end: 36, url: 'HTTP://B.TEST' },
      { start: 37, end: text.length, url: 'https://c.test/path?q=1' },
    ])
  })

  it.each([
    ['plain text', 'ordinary text'],
    ['a scheme without a host', 'https://'],
    ['another scheme', 'ftp://a.test mailto:a@a.test'],
    ['an address in brackets', '(https://a.test)'],
    ['an address after other characters', 'Xhttps://a.test'],
  ])('finds no hyperlink in %s', (_case, text) => {
    expect(nodeLinks({ text })).toEqual([])
    expect(hasHttpLink(text)).toBe(false)
  })

  it('takes the whole word as the address, including punctuation that follows it', () => {
    expect(nodeLinks({ text: 'https://a.test. https://a.testhttps://b.test' })).toEqual([
      { start: 0, end: 15, url: 'https://a.test.' },
      { start: 16, end: 44, url: 'https://a.testhttps://b.test' },
    ])
  })

  it('reads the text alone and ignores a range stored with the node', () => {
    const stored = { text: 'Xhttps://a.test b', links: [{ start: 1, end: 15, url: 'https://a.test' }] }

    expect(nodeLinks(stored)).toEqual([])
  })

  it('keeps one result for a node object and computes another node from its own text', () => {
    const node = { text: 'https://a.test' }

    const first = nodeLinks(node)

    expect(nodeLinks(node)).toBe(first)
    expect(nodeLinks({ text: 'https://a.test' })).toEqual(first)
    expect(nodeLinks({ text: 'https://b.test' })).toEqual([{ start: 0, end: 14, url: 'https://b.test' }])
  })

  it('reports whether any word is a hyperlink', () => {
    expect(hasHttpLink('a https://a.test')).toBe(true)
    expect(hasHttpLink('HTTPS://A.TEST')).toBe(true)
    expect(hasHttpLink('a https: //a.test')).toBe(false)
  })
})

describe('replayLinkedTextSplices', () => {
  it.each([
    ['overlaps a previous range', 0, 2],
    ['precedes a previous range', 0, 0],
    ['starts below zero', -1, 0],
    ['ends before its start', 3, 2],
    ['has a fractional start', 2.5, 3],
    ['has a fractional end', 2, 3.5],
  ] as const)('keeps the original text and links when a splice %s', (_name, start, end) => {
    const url = 'https://a.test'
    const text = `x ${url}`
    const links = [{ start: 2, end: text.length, url }]

    const result = replayLinkedTextSplices(text, links, [
      { start: 0, end: 1, inserted: '' },
      { start, end, inserted: 'changed' },
      { start: text.length, end: text.length, inserted: ' https://b.test' },
    ])

    expect(result).toEqual({ text, links, createsNewLink: false })
  })

  it('rejects the whole replay if its final splice extends beyond the original text', () => {
    const url = 'https://a.test'
    const text = `x ${url}`
    const links = [{ start: 2, end: text.length, url }]

    const result = replayLinkedTextSplices(text, links, [
      { start: 0, end: 1, inserted: 'edited' },
      { start: text.length, end: text.length + 1, inserted: ' https://b.test' },
    ])

    expect(result).toEqual({ text, links, createsNewLink: false })
  })

  it('recognizes each new URL from one of several disjoint edits', () => {
    const text = 'x note'
    const inserted = ' https://b.test https://c.test'

    const result = replayLinkedTextSplices(
      text,
      [],
      [
        { start: 0, end: 1, inserted: '' },
        { start: text.length, end: text.length, inserted },
      ],
    )

    expect(result.links.map((link) => link.url)).toEqual(['https://b.test', 'https://c.test'])
    expect(result.createsNewLink).toBe(true)
  })

  it('preserves a retained link when a disjoint deletion exposes a longer URL token', () => {
    const url = 'https://a.test/p'
    const text = `x${url}TAIL q`

    const result = replayLinkedTextSplices(
      text,
      [{ start: 1, end: 1 + url.length, url }],
      [
        { start: 0, end: 1, inserted: '' },
        { start: text.length, end: text.length, inserted: '!' },
      ],
    )

    expect(result.text).toBe(`${url}TAIL q!`)
    expect(result.links).toEqual([{ start: 0, end: url.length, url }])
    expect(result.createsNewLink).toBe(false)
  })

  it('preserves a retained link when a disjoint insertion prefixes another URL', () => {
    const url = 'https://a.test'
    const prefix = 'https://b.test/'
    const text = `x ${url}`

    const result = replayLinkedTextSplices(
      text,
      [{ start: 2, end: text.length, url }],
      [
        { start: 0, end: 1, inserted: '' },
        { start: 2, end: 2, inserted: prefix },
      ],
    )

    expect(result.text).toBe(` ${prefix}${url}`)
    expect(result.links).toEqual([{ start: 1 + prefix.length, end: result.text.length, url }])
    expect(result.createsNewLink).toBe(false)
  })
})

describe('Vim case change', () => {
  it('toggles, lowers and uppers each character independently', () => {
    expect(transformCase('aBc', 'toggle')).toBe('AbC')
    expect(transformCase('aBc', 'lower')).toBe('abc')
    expect(transformCase('aBc', 'upper')).toBe('ABC')
  })

  it('keeps Unicode case expansion', () => {
    expect(transformCase('İ', 'lower')).toBe('i̇')
    expect(transformCase('ß', 'upper')).toBe('SS')
  })

  // @requirement PRODUCT.md §20.2.11
  it('rewrites case around hyperlinks and across a length change', () => {
    const url = 'https://Example.test'
    const text = `ß ${url} ß`

    expect(caseEdits(text, 0, text.length, 'upper')).toEqual([
      { start: 0, end: 2, inserted: 'SS ' },
      { start: 2 + url.length, end: text.length, inserted: ' SS' },
    ])
    expect(caseEdits(text, 3, 10, 'upper')).toEqual([])
    expect(caseEdits('abc', 1, 3, 'upper')).toEqual([{ start: 1, end: 3, inserted: 'BC' }])
    expect(caseEdits('ABC', 0, 3, 'upper')).toEqual([])
  })

  // @requirement PRODUCT.md §20.2.11
  it('limits the edits to the selected text between hyperlinks', () => {
    const first = 'https://first.test'
    const second = 'https://second.test'
    const text = `${first} alpha beta ${second} tail`
    const start = first.length + 1
    const end = start + 'alpha'.length
    const secondStart = text.indexOf(second)

    expect(caseEdits(text, start, end, 'upper')).toEqual([{ start, end, inserted: 'ALPHA' }])
    expect(caseEdits(text, 0, text.length, 'upper')).toEqual([
      { start: first.length, end: secondStart, inserted: ' ALPHA BETA ' },
      { start: secondStart + second.length, end: text.length, inserted: ' TAIL' },
    ])
  })

  // @requirement PRODUCT.md §20.2.11
  it('changes an address joined to other text, because the whole word is no hyperlink', () => {
    const text = '(https://a.test) Xhttps://b.test'

    expect(caseEdits(text, 0, text.length, 'upper')).toEqual([
      { start: 0, end: text.length, inserted: '(HTTPS://A.TEST) XHTTPS://B.TEST' },
    ])
  })

  // @requirement PRODUCT.md §20.2.11
  it('changes a whole text outside its hyperlinks and moves each link with the text before it', () => {
    const first = 'https://First.test'
    const second = 'https://Second.test'
    const text = `ß ${first} ß ${second} ß`
    const firstStart = 2
    const secondStart = text.indexOf(second)
    const links = [
      { start: firstStart, end: firstStart + first.length, url: first },
      { start: secondStart, end: secondStart + second.length, url: second },
    ]

    const result = changeCaseOutsideLinks(text, links, 'upper')

    expect(result.text).toBe(`SS ${first} SS ${second} SS`)
    expect(result.links).toEqual([
      { start: 3, end: 3 + first.length, url: first },
      { start: secondStart + 2, end: secondStart + 2 + second.length, url: second },
    ])
  })

  it('returns the same text and links when no case changes, and leaves an address without a stored range', () => {
    const url = 'https://a.test'
    const links = [{ start: 0, end: url.length, url }]

    expect(changeCaseOutsideLinks(`${url} ABC`, links, 'upper')).toEqual({ text: `${url} ABC`, links })
    expect(changeCaseOutsideLinks('HTTPS://A.TEST', [], 'lower')).toEqual({ text: 'HTTPS://A.TEST', links: [] })
    expect(changeCaseOutsideLinks('aB', [], 'toggle')).toEqual({ text: 'Ab', links: [] })
  })

  it('drops a stored range whose joined text the change rewrote', () => {
    const url = 'https://a.test'

    const result = changeCaseOutsideLinks(`(${url})`, [{ start: 1, end: 1 + url.length, url }], 'upper')

    expect(result).toEqual({ text: '(HTTPS://A.TEST)', links: [] })
  })
})

describe('replaceLinkedTextRanges', () => {
  const url = 'https://example.com'

  it('keeps a link wrapped by two insertions and shifts it behind the opening delimiter', () => {
    const result = replaceLinkedTextRanges(
      url,
      [{ start: 0, end: url.length, url }],
      [
        { start: 0, end: 0, inserted: '(' },
        { start: url.length, end: url.length, inserted: ')' },
      ],
    )

    expect(result.text).toBe(`(${url})`)
    expect(result.links).toEqual([{ start: 1, end: url.length + 1, url }])
    expect(result.createsNewLink).toBe(false)
  })

  it('shifts a link that follows the wrapped range by both delimiters', () => {
    const text = `ab ${url}`

    const result = replaceLinkedTextRanges(
      text,
      [{ start: 3, end: text.length, url }],
      [
        { start: 0, end: 0, inserted: '"' },
        { start: 2, end: 2, inserted: '"' },
      ],
    )

    expect(result.text).toBe(`"ab" ${url}`)
    expect(result.links).toEqual([{ start: 5, end: text.length + 2, url }])
  })

  it('creates a link when removing delimiters exposes a bare URL', () => {
    const text = `"${url}"`

    const result = replaceLinkedTextRanges(
      text,
      [],
      [
        { start: 0, end: 1, inserted: '' },
        { start: text.length - 1, end: text.length, inserted: '' },
      ],
    )

    expect(result.text).toBe(url)
    expect(result.links).toEqual([{ start: 0, end: url.length, url }])
    expect(result.createsNewLink).toBe(true)
  })

  it('drops a link that an edit splits', () => {
    const result = replaceLinkedTextRanges(
      url,
      [{ start: 0, end: url.length, url }],
      [{ start: 4, end: 4, inserted: 'X' }],
    )

    expect(result.links).toEqual([])
  })

  it('leaves the text unchanged when two edits overlap', () => {
    const result = replaceLinkedTextRanges(
      'abcdef',
      [],
      [
        { start: 0, end: 4, inserted: 'X' },
        { start: 2, end: 5, inserted: 'Y' },
      ],
    )

    expect(result.text).toBe('abcdef')
  })

  it('clamps edit bounds to the text', () => {
    const result = replaceLinkedTextRanges('ab', [], [{ start: 5, end: 9, inserted: '!' }])

    expect(result.text).toBe('ab!')
  })
})
