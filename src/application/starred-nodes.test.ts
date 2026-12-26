import { expect, it } from 'vitest'
import { starredNodes } from './starred-nodes'
import {
  attachImage,
  deleteNode,
  editNodeText,
  moveSubtree,
  removeFromTrash,
  toggleStarNode,
  toggleStrikethrough,
  type Document,
  type TreeNode,
} from '../domain/document'

const node = (id: string, text: string, children: TreeNode[] = [], starred?: true): TreeNode => ({
  id,
  text,
  children,
  ...(starred ? { starred } : {}),
})

// @requirement PRODUCT.md §20.14.5
it('keeps document order, with each node before its descendants, regardless of names', () => {
  const prefix = 'a'.repeat(160)
  const document = {
    roots: [
      node('z', `${prefix}z`, [node('z-child', 'Alpha', [], true)]),
      node('release-14', 'Release 0.14', [], true),
      node('release-9', 'Release 0.9', [node('release-9-child', 'Zulu', [], true)], true),
      node('a', `${prefix}a`, [node('a-child', 'Zulu', [], true), node('a-child2', 'Beta', [], true)]),
    ],
  }

  const results = starredNodes(document)

  expect(results.map((item) => item.id)).toEqual([
    'z-child',
    'release-14',
    'release-9',
    'release-9-child',
    'a-child',
    'a-child2',
  ])
  expect(results[0]!.path).toBe(prefix)
  expect(starredNodes(document)).toBe(results)
})

it('lists every starred node and reflects star removal', () => {
  const document: Document = {
    roots: Array.from({ length: 12 }, (_, i) => node(`${i}`, `${i}`, [], i < 10 ? true : undefined)),
  }

  expect(starredNodes(document).map((entry) => entry.id)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'])

  const changed = toggleStarNode(document, '0')

  expect(starredNodes(changed).map((entry) => entry.id)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9'])
})

it('lists completed stars and reuses the prepared list', () => {
  const source: Document = {
    roots: [
      { ...node('archive', 'Archived', [], true), struckThrough: true },
      node('empty', '', [], true),
      node('workspace', 'Workspace', [
        node('projects', 'Projects', [node('draft', 'Draft'), node('report', 'Report', [], true)]),
      ]),
      node('active', 'Active', [], true),
    ],
  }

  const visible = starredNodes(source)

  expect(visible).toEqual([
    { id: 'archive', text: 'Archived', path: null, starred: true, struckThrough: true },
    { id: 'empty', text: 'Empty node', path: null, starred: true },
    { id: 'report', text: 'Report', path: 'Workspace › Projects', parentId: 'projects', starred: true },
    { id: 'active', text: 'Active', path: null, starred: true },
  ])
  expect(starredNodes(source)).toBe(visible)
})

// @requirement PRODUCT.md §20.14.5
it('lists only starred nodes, with their parent path, under unstarred ancestors', () => {
  const document: Document = {
    roots: [
      node('star-a', 'Alpha', [], true),
      node('zulu', 'Zulu'),
      node('plain', 'Plain', [node('child-star', 'Starred child', [], true)]),
      node('bravo', 'Bravo', [node('star-child', 'Child', [], true)]),
      node('star-c', 'Charlie', [], true),
    ],
  }

  const results = starredNodes(document)

  expect(results.map((item) => item.id)).toEqual(['star-a', 'child-star', 'star-child', 'star-c'])
  expect(results[1]).toEqual({
    id: 'child-star',
    text: 'Starred child',
    path: 'Plain',
    parentId: 'plain',
    starred: true,
  })
})

it('reuses a star-free subtree summary across immutable document changes', () => {
  let childReads = 0
  const children = [node('plain-child', 'Unstarred child')]
  const unstarred: TreeNode = {
    id: 'plain',
    text: 'Plain',
    get children() {
      childReads += 1
      return children
    },
  }
  const star = node('star', 'Original', [], true)
  starredNodes({ roots: [unstarred, star] })
  childReads = 0

  const results = starredNodes({ roots: [unstarred, { ...star, text: 'Edited' }] })

  expect(results).toEqual([{ id: 'star', text: 'Edited', path: null, starred: true }])
  expect(childReads).toBe(0)
})

it('refreshes starred siblings and their path after content changes without scanning the sibling list again', () => {
  let reads = 0
  const children = new Proxy(
    Array.from({ length: 100 }, (_, i) => node(String(i), '', [], i === 40 || i === 80 ? true : undefined)),
    {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads++
        return Reflect.get(target, key, receiver)
      },
    },
  )
  const deleted = node('deleted', 'Archived', [], true)
  const document = { roots: [node('root', 'Draft', children, true)], trash: [deleted] }
  const original = starredNodes(document)
  const edited = editNodeText(document, 'root', 'Latest plan')
  const struck = toggleStrikethrough(edited, 'root', 'root')!
  const attached = attachImage(struck, 'root', { id: 'image', mimeType: 'image/png', width: 80, height: 60 })
  const live = removeFromTrash(attached, [], [deleted])
  reads = 0

  const entries = starredNodes(live)

  const path = { path: 'Latest plan', parentId: 'root', pathStruckMatches: [{ start: 0, end: 11 }] }
  expect(entries).toEqual([
    {
      id: 'root',
      text: 'Latest plan',
      path: null,
      starred: true,
      struckThrough: true,
      attachment: { id: 'image', width: 80, height: 60 },
    },
    { id: '40', text: 'Empty node', starred: true, ...path },
    { id: '80', text: 'Empty node', starred: true, ...path },
  ])
  expect(reads).toBeLessThan(5)
  expect(starredNodes(document)).toBe(original)
  expect(original.map(({ path, text }) => [path, text])).toEqual([
    [null, 'Draft'],
    ['Draft', 'Empty node'],
    ['Draft', 'Empty node'],
  ])
})

it('picks up a new star in an empty list and its current location after a move and deletion', () => {
  const document = { roots: [node('a', 'A', [node('draft', 'Draft')]), node('b', 'B')] }
  expect(starredNodes(document)).toEqual([])
  const marked = toggleStarNode(document, 'draft')
  expect(starredNodes(marked)).toEqual([{ id: 'draft', text: 'Draft', starred: true, path: 'A', parentId: 'a' }])

  const moved = moveSubtree(marked, 'draft', 'b', 0)
  if (moved.kind !== 'moved') throw new Error('Expected a cross-parent move')
  const renamed = editNodeText(moved.document, 'draft', 'Review')

  expect(starredNodes(renamed)).toEqual([{ id: 'draft', text: 'Review', starred: true, path: 'B', parentId: 'b' }])
  expect(starredNodes(deleteNode(renamed, 'draft', true))).toEqual([])
  expect(starredNodes(marked)[0]?.path).toBe('A')
})

it('builds the path and completion ranges once for consecutive starred siblings', () => {
  let reads = 0
  const parent: TreeNode = {
    id: 'plan',
    get text() {
      reads++
      return '  Next\n   week 📅  '
    },
    struckThrough: true,
    children: [node('a', 'A', [], true), node('b', 'B', [], true)],
  }
  const document = { roots: [node('empty', '', [parent]), node('home', 'Home', [], true)] }

  const [a, b, home] = starredNodes(document)

  const path = { path: 'Empty node › Next week 📅', parentId: 'plan', pathStruckMatches: [{ start: 13, end: 25 }] }
  expect(a).toEqual({ ...path, id: 'a', text: 'A', starred: true })
  expect(b).toEqual({ ...path, id: 'b', text: 'B', starred: true })
  expect(home).toEqual({ id: 'home', text: 'Home', starred: true, path: null })
  expect(reads).toBe(1)
})
