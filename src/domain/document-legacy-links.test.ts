import { expect, it } from 'vitest'
import { nodeLinks, parsePersistedState, serializeState, validatePersistedState } from './document'

const url = 'https://example.com'
const location = { currentParentId: null, selectedNodeId: 'root' }

/** Notes as a build that stored hyperlink ranges saved them: a `links` field sits on the node itself. */
function savedWithLinks(links: unknown) {
  return {
    version: 9,
    document: {
      roots: [{ id: 'root', text: `see ${url}`, links, children: [{ id: 'child', text: url, links, children: [] }] }],
      trash: [{ id: 'archived', text: `(${url}) ${url}`, links, children: [] }],
    },
    location,
    view: { expandedIds: [] },
  }
}

// @requirement PRODUCT.md §13
// @requirement PRODUCT.md §16.1.3
it.each([
  ['the ranges of its addresses', [{ start: 4, end: 4 + url.length, url }]],
  ['a range whose text is not its address', [{ start: 0, end: 3, url }]],
  ['a range outside the text', [{ start: 90, end: 99, url }]],
  ['an address that is not HTTP(S)', [{ start: 0, end: 3, url: 'javascript:alert(1)' }]],
  ['an address that is not text', [{ start: 0, end: 3, url: 7 }]],
  ['a value that is not a list', {}],
  ['a list of other values', [null, 'https://example.com', 7]],
])('opens live and archived notes saved with %s and saves without the field', (_case, links) => {
  const stored = savedWithLinks(links)

  const validated = validatePersistedState(stored)
  const parsed = parsePersistedState(stored)
  const saved = serializeState(parsed.document, parsed.location, parsed.view)

  expect(validated).toStrictEqual(stored)
  expect(parsed.document).toEqual({
    roots: [{ id: 'root', text: `see ${url}`, children: [{ id: 'child', text: url, children: [] }] }],
    trash: [{ id: 'archived', text: `(${url}) ${url}`, children: [] }],
  })
  expect(JSON.stringify(saved)).not.toContain('links')
  expect(saved.version).toBe(stored.version)
})

// @requirement PRODUCT.md §13
it('takes the hyperlinks of opened notes from their text, whatever the saved ranges name', () => {
  const stored = savedWithLinks([{ start: 0, end: 3, url: 'https://other.example' }])

  const { roots, trash } = parsePersistedState(stored).document

  expect(nodeLinks(roots[0]!)).toEqual([{ start: 4, end: 4 + url.length, url }])
  expect(nodeLinks(roots[0]!.children[0]!)).toEqual([{ start: 0, end: url.length, url }])
  expect(nodeLinks(trash![0]!)).toEqual([{ start: url.length + 3, end: 2 * url.length + 3, url }])
})
