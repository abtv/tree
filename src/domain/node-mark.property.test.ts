import { expect, it } from 'vitest'
import fc from 'fast-check'
import { propertyRuns } from '../test/property-runs'
import {
  cloneNodeWithNewIds,
  editNodeContent,
  parsePersistedState,
  serializeState,
  toggleMarkNode,
  toggleStarNode,
  validatePersistedState,
  type Document,
} from './document'

// @requirement PRODUCT.md §2.7
it('replaces the target flag without changing identity, content, descendants or unrelated branches', () => {
  fc.assert(
    fc.property(fc.string(), fc.constantFrom('marked', 'starred', undefined), (text, flag) => {
      const child = { id: 'child', text: 'Child', children: [] }
      const other = { id: 'other', text: 'Other', children: [] }
      const document: Document = {
        roots: [
          {
            id: 'root',
            text,
            ...(flag === undefined ? {} : { [flag]: true as const }),
            children: [child],
          },
          other,
        ],
      }

      const changed = toggleMarkNode(document, 'root')

      expect(changed.roots[0]!.marked === true).toBe(flag !== 'marked')
      expect(changed.roots[0]!.starred).toBeUndefined()
      expect(changed.roots[0]!.children[0]).toBe(child)
      expect(changed.roots[1]).toBe(other)
      expect(toggleMarkNode(toggleStarNode(changed, 'root'), 'root').roots[0]!.starred).toBeUndefined()
      const saved = serializeState(changed, { currentParentId: null, selectedNodeId: 'root' })
      expect(parsePersistedState(JSON.parse(JSON.stringify(saved))).document).toEqual(changed)
    }),
    { numRuns: propertyRuns(100) },
  )
})

// @requirement PRODUCT.md §2.7
it('copies the replacement star and unaffected child mark with fresh identities', () => {
  const document: Document = {
    roots: [
      { id: 'root', text: 'A', marked: true, children: [{ id: 'child', text: 'B', marked: true, children: [] }] },
    ],
  }

  const edited = toggleStarNode(editNodeContent(document, 'root', 'Changed', []), 'root')
  let id = 0
  const copy = cloneNodeWithNewIds(edited.roots[0]!, () => `copy-${id++}`)

  expect(copy).toMatchObject({
    id: 'copy-0',
    text: 'Changed',
    starred: true,
    children: [{ id: 'copy-1', marked: true }],
  })
  expect(copy.marked).toBeUndefined()
})

// @requirement PRODUCT.md §2.7
it('saves marks in the current schema and loads older documents without marks', () => {
  const location = { currentParentId: null, selectedNodeId: 'root' }
  const marked: Document = { roots: [{ id: 'root', text: '', marked: true, children: [] }] }

  const saved = serializeState(marked, location)
  const older = parsePersistedState({
    version: 5,
    document: { roots: [{ id: 'root', text: '', starred: true, children: [] }] },
    location,
    view: { expandedIds: [] },
  })

  expect(saved.version).toBe(7)
  expect(JSON.parse(JSON.stringify(saved)).document.roots[0].marked).toBe(true)
  expect(older.document.roots[0]).toEqual({ id: 'root', text: '', starred: true, children: [] })
})

// @requirement PRODUCT.md §2.7
it('validates an old dual flag, keeps the mark on load and drops only its starred view', () => {
  const legacy = {
    version: 7,
    document: {
      roots: [
        {
          id: 'root',
          text: 'Root',
          starred: true,
          marked: true,
          children: [{ id: 'star', text: 'Star', starred: true, children: [] }],
        },
      ],
    },
    location: { currentParentId: 'root', selectedNodeId: 'star' },
    view: { expandedIds: ['root'], starredExpandedIds: { root: ['star'], star: [] } },
  }

  const parsed = parsePersistedState(validatePersistedState(legacy))

  expect(parsed.document.roots[0]).not.toHaveProperty('starred')
  expect(parsed.document.roots[0]).toMatchObject({
    id: 'root',
    text: 'Root',
    marked: true,
    children: [{ id: 'star', starred: true }],
  })
  expect(parsed.location).toEqual(legacy.location)
  expect(parsed.view).toEqual({ expandedIds: ['root'], starredExpandedIds: { star: [] } })
})

// @requirement PRODUCT.md §2.7
it.each([false, 'yes', 1, null])('rejects malformed mark data: %s', (marked) => {
  const state = {
    version: 6,
    document: { roots: [{ id: 'root', text: '', children: [], marked }] },
    location: { currentParentId: null, selectedNodeId: 'root' },
    view: { expandedIds: [] },
  }

  expect(() => parsePersistedState(state)).toThrow()
  expect(() => validatePersistedState(state)).toThrow()
})
