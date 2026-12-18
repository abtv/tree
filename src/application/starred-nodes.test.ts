import { expect, it } from 'vitest'
import { starredNodes } from './starred-nodes'
import type { Document, TreeNode } from '../domain/document'
import { toggleMarkNode, toggleStarNode } from '../domain/document'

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
it('lists only starred nodes, keeping the mark of a node that is also starred', () => {
  const document: Document = {
    roots: [
      node('star-a', 'Alpha', [], true),
      { ...node('mark-z', 'Zulu'), marked: true },
      node('plain', 'Plain', [{ ...node('mark-star', 'Marked child', [], true), marked: true }]),
      { ...node('mark-b', 'Bravo', [node('star-child', 'Child', [], true)]), marked: true },
      node('star-c', 'Charlie', [], true),
    ],
  }

  const results = starredNodes(document)

  expect(results.map((item) => item.id)).toEqual(['star-a', 'mark-star', 'star-child', 'star-c'])
  expect(results[1]).toEqual({
    id: 'mark-star',
    text: 'Marked child',
    path: 'Plain',
    parentId: 'plain',
    starred: true,
    marked: true,
  })
})

// @requirement PRODUCT.md §20.14.5
it('keeps a starred node listed when its mark is removed and omits a node with only a mark', () => {
  const document: Document = {
    roots: [{ ...node('0', 'Zero', [], true), marked: true }, { ...node('1', 'One'), marked: true }, node('2', 'Two')],
  }

  expect(starredNodes(document).map((entry) => entry.id)).toEqual(['0'])

  const changed = toggleMarkNode(document, '0')

  expect(starredNodes(changed).map((entry) => entry.id)).toEqual(['0'])
  expect(starredNodes(changed)[0]).not.toHaveProperty('marked')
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
