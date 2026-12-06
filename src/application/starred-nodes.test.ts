import { expect, it } from 'vitest'
import { markedAndStarredNodes } from './starred-nodes'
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

  const results = markedAndStarredNodes(document)

  expect(results.map((item) => item.id)).toEqual([
    'z-child',
    'release-14',
    'release-9',
    'release-9-child',
    'a-child',
    'a-child2',
  ])
  expect(results[0]!.path).toBe(prefix)
  expect(markedAndStarredNodes(document)).toBe(results)
})

it('lists every starred node and reflects star removal', () => {
  const document: Document = {
    roots: Array.from({ length: 12 }, (_, i) => node(`${i}`, `${i}`, [], i < 10 ? true : undefined)),
  }

  expect(markedAndStarredNodes(document).map((entry) => entry.id)).toEqual([
    '0',
    '1',
    '2',
    '3',
    '4',
    '5',
    '6',
    '7',
    '8',
    '9',
  ])

  const changed = toggleStarNode(document, '0')

  expect(markedAndStarredNodes(changed).map((entry) => entry.id)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9'])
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

  const visible = markedAndStarredNodes(source)

  expect(visible).toEqual([
    { id: 'archive', text: 'Archived', path: null, starred: true, struckThrough: true },
    { id: 'empty', text: 'Empty node', path: null, starred: true },
    { id: 'report', text: 'Report', path: 'Workspace › Projects', parentId: 'projects', starred: true },
    { id: 'active', text: 'Active', path: null, starred: true },
  ])
  expect(markedAndStarredNodes(source)).toBe(visible)
})

// @requirement PRODUCT.md §20.14.5
it('lists marked nodes then starred nodes, each in document order', () => {
  const document: Document = {
    roots: [
      node('star-a', 'Alpha', [], true),
      { ...node('mark-z', 'Zulu'), marked: true },
      node('plain', 'Plain', [{ ...node('mark-child', 'Marked child'), marked: true }]),
      { ...node('mark-b', 'Bravo'), marked: true },
      { ...node('mark-a', 'Able'), marked: true },
      node('star-c', 'Charlie', [], true),
    ],
  }

  const results = markedAndStarredNodes(document)

  expect(results.map((item) => item.id)).toEqual(['mark-z', 'mark-child', 'mark-b', 'mark-a', 'star-a', 'star-c'])
  expect(results[1]).toEqual({
    id: 'mark-child',
    text: 'Marked child',
    path: 'Plain',
    parentId: 'plain',
    marked: true,
  })
})

// @requirement PRODUCT.md §20.14.3
// @requirement PRODUCT.md §20.14.5
it('lists the flagged notes of Agenda days after the Tree ones in each group, with a path from the date', () => {
  const day = (id: string, children: TreeNode[]): TreeNode => node(id, '2026-12-03', children)
  const document: Document = {
    roots: [node('tree-star', 'Tree star', [], true), { ...node('tree-mark', 'Tree mark'), marked: true }],
    agendaDays: [
      day('agenda-day:1', [
        node('day-star', 'Day star', [], true),
        node('plain', 'Plain', [{ ...node('day-mark', 'Day mark'), marked: true }]),
      ]),
      day('agenda-day:2', [node('other', 'Other')]),
    ],
  }

  const results = markedAndStarredNodes(document)

  expect(results.map((item) => item.id)).toEqual(['tree-mark', 'day-mark', 'tree-star', 'day-star'])
  expect(results[1]).toEqual({
    id: 'day-mark',
    text: 'Day mark',
    path: '2026-12-03 › Plain',
    parentId: 'plain',
    marked: true,
  })
  expect(results[3]).toEqual({
    id: 'day-star',
    text: 'Day star',
    path: '2026-12-03',
    parentId: 'agenda-day:1',
    starred: true,
  })
})

// @requirement PRODUCT.md §20.14.5
it('omits unmarked, unstarred nodes and drops a node when its mark is removed', () => {
  const document: Document = {
    roots: [{ ...node('0', 'Zero'), marked: true }, node('1', 'One'), node('2', 'Two')],
  }

  expect(markedAndStarredNodes(document).map((entry) => entry.id)).toEqual(['0'])

  const changed = toggleMarkNode(document, '0')

  expect(markedAndStarredNodes(changed)).toEqual([])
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
  markedAndStarredNodes({ roots: [unstarred, star] })
  childReads = 0

  const results = markedAndStarredNodes({ roots: [unstarred, { ...star, text: 'Edited' }] })

  expect(results).toEqual([{ id: 'star', text: 'Edited', path: null, starred: true }])
  expect(childReads).toBe(0)
})
