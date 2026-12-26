import { describe, expect, it } from 'vitest'
import type { TreeNode } from '../domain/document'
import { buildVisibleRows, findVisibleRowIndex, selectedSubtreeRowRange } from './visible-rows'

function node(id: string, children: TreeNode[] = []): TreeNode {
  return { id, text: id, children }
}

describe('buildVisibleRows', () => {
  it('flattens expanded descendants in preorder with actual sibling context', () => {
    const nodes = [node('a'), node('b', [node('b1'), node('b2')]), node('c')]

    const rows = buildVisibleRows(nodes, (id) => id === 'b')

    expect(rows.map((row) => row.node.id)).toEqual(['a', 'b', 'b1', 'b2', 'c'])
    expect(rows.find((row) => row.node.id === 'b1')).toMatchObject({
      depth: 1,
      parentId: 'b',
      siblingIndex: 0,
      siblingCount: 2,
    })
  })

  it('does not descend through a collapsed ancestor or an empty list', () => {
    const nodes = [node('a', [node('a1', [node('a1a')])])]

    expect(buildVisibleRows(nodes, (id) => id === 'a1')).toHaveLength(1)
    expect(buildVisibleRows([], () => true)).toEqual([])
  })

  it('does not ask whether a leaf is expanded', () => {
    const asked: string[] = []

    buildVisibleRows([node('leaf'), node('parent', [node('child')])], (id) => {
      asked.push(id)
      return false
    })

    expect(asked).toEqual(['parent'])
  })
})

// @requirement PRODUCT.md §22.2
describe('findVisibleRowIndex', () => {
  it('keeps repeated and adjacent lookups bounded at the end of a long list', () => {
    let reads = 0
    const rows = Array.from({ length: 10_000 }, (_, index) => {
      const item = node(String(index))
      return {
        get node() {
          reads += 1
          return item
        },
      }
    })
    expect(findVisibleRowIndex(rows, '9998')).toBe(9998)
    reads = 0

    const positions = ['9998', '9999', '9998', '9997'].map((id) => findVisibleRowIndex(rows, id))

    expect(positions).toEqual([9998, 9999, 9998, 9997])
    expect(reads).toBeLessThanOrEqual(4 * positions.length)
  })

  it('checks stale hints against the requested identity after a jump or a change of rows', () => {
    const nodes = [node('a', [node('child')]), node('b'), node('c'), node('d')]
    const open = buildVisibleRows(nodes, () => true)
    const closed = buildVisibleRows(nodes, () => false)

    expect(findVisibleRowIndex(open, 'd', 4)).toBe(4)
    expect(findVisibleRowIndex(open, 'a', 4)).toBe(0)
    expect(findVisibleRowIndex(closed, 'b', 2)).toBe(1)
    expect(findVisibleRowIndex(closed, 'child', 1)).toBe(-1)
    expect(findVisibleRowIndex(open, 'child')).toBe(1)
  })
})

// @requirement PRODUCT.md §20.2.23
describe('selected subtree row range', () => {
  const nodes = [node('a', [node('a1'), node('a2')]), node('b', [node('b1', [node('last')])]), node('outside')]
  const rows = buildVisibleRows(nodes, () => true)

  // @requirement PRODUCT.md §22.2
  it('extends and shrinks a selection near the end without rescanning earlier rows', () => {
    let reads = 0
    const long = buildVisibleRows(
      Array.from({ length: 10_000 }, (_, index) => node(String(index))),
      () => false,
    )
    const counted = long.map((row) => ({
      ...row,
      get node() {
        reads++
        return row.node
      },
    }))
    const range = (anchor: number, focus: number) =>
      selectedSubtreeRowRange(counted, { anchorId: String(anchor), focusId: String(focus) })
    expect(findVisibleRowIndex(counted, '9995')).toBe(9995)
    reads = 0

    expect(range(9995, 9995)).toEqual({ start: 9995, end: 9995 })
    expect(reads).toBeLessThanOrEqual(2)
    reads = 0

    const positions = [9996, 9997, 9998, 9997, 9996].map((focus) => range(9995, focus))

    expect(positions).toEqual([9996, 9997, 9998, 9997, 9996].map((end) => ({ start: 9995, end })))
    expect(reads).toBeLessThanOrEqual(4 * positions.length)

    expect(range(9996, 9995)).toEqual({ start: 9995, end: 9996 })
    expect(range(9996, 9994)).toEqual({ start: 9994, end: 9996 })
    expect(range(9999, 9999)).toEqual({ start: 9999, end: 9999 })
  })

  it('includes a single branch and stops before its unselected sibling', () => {
    expect(selectedSubtreeRowRange(rows, { anchorId: 'b', focusId: 'b' })).toEqual({ start: 3, end: 5 })
  })

  it('selects nested siblings without including their parent', () => {
    expect(selectedSubtreeRowRange(rows, { anchorId: 'a2', focusId: 'a1' })).toEqual({ start: 1, end: 2 })
  })

  it('keeps collapsed descendants collapsed', () => {
    expect(
      selectedSubtreeRowRange(
        buildVisibleRows(nodes, () => false),
        { anchorId: 'a', focusId: 'b' },
      ),
    ).toEqual({ start: 0, end: 1 })
  })

  it('rejects missing or mixed-parent endpoints without inventing a range', () => {
    expect(selectedSubtreeRowRange(rows, undefined)).toBeUndefined()
    expect(selectedSubtreeRowRange(rows, { anchorId: 'missing', focusId: 'b' })).toBeUndefined()
    expect(selectedSubtreeRowRange(rows, { anchorId: 'a', focusId: 'missing' })).toBeUndefined()
    expect(selectedSubtreeRowRange(rows, { anchorId: 'a1', focusId: 'b1' })).toBeUndefined()
  })
})
