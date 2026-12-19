import { expect, it } from 'vitest'
import { parsePersistedState, serializeState, validatePersistedState } from './document'

const location = { currentParentId: null, selectedNodeId: 'root' }

/** Notes as a build with marks saved them (formats 6 and later): the flag sits on the node itself. */
function savedWithMark(marked: unknown, starred?: true) {
  return {
    version: 7,
    document: {
      roots: [
        {
          id: 'root',
          text: 'Root',
          ...(starred === undefined ? {} : { starred }),
          marked,
          children: [{ id: 'child', text: 'Child', marked, children: [] }],
        },
      ],
    },
    location,
    view: { expandedIds: [] },
  }
}

// @requirement PRODUCT.md §16.1.3
it.each([true, false, 'yes', 1, null])('opens notes saved with a mark of %s and saves without it', (marked) => {
  const stored = savedWithMark(marked)

  const validated = validatePersistedState(stored)
  const parsed = parsePersistedState(stored)
  const saved = JSON.stringify(serializeState(parsed.document, parsed.location, parsed.view))

  expect(validated).toStrictEqual(stored)
  expect(parsed.document.roots).toEqual([
    { id: 'root', text: 'Root', children: [{ id: 'child', text: 'Child', children: [] }] },
  ])
  expect(saved).not.toContain('marked')
})

// @requirement PRODUCT.md §2.6
// @requirement PRODUCT.md §16.1.3
it('keeps the star and its view of a node that an older build saved both starred and marked', () => {
  const stored = { ...savedWithMark(true, true), view: { expandedIds: [], starredExpandedIds: { root: ['child'] } } }

  const parsed = parsePersistedState(validatePersistedState(stored))

  expect(parsed.document.roots[0]).toEqual({
    id: 'root',
    text: 'Root',
    starred: true,
    children: [{ id: 'child', text: 'Child', children: [] }],
  })
  expect(parsed.view).toEqual({ expandedIds: [], starredExpandedIds: { root: ['child'] } })
})
