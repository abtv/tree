import { describe, expect, it } from 'vitest'
import type { TreeNode } from '../domain/document'
import { createEditorStoreDouble } from './test/editor-store-double'
import { navigateHorizontalRows } from './vim-horizontal-navigation'

const node = (id: string, children: TreeNode[] = []): TreeNode => ({ id, text: id, children })
const heading = node('up', [node('one'), node('two')])
const [one, two] = heading.children as [TreeNode, TreeNode]
const hidden = node('other')

function move(
  from: TreeNode,
  cursor: number,
  direction: 'left' | 'right',
  count = 1,
  currentParentId: string | null = 'up',
) {
  const store = createEditorStoreDouble({
    snapshot: {
      status: 'ready',
      document: { roots: [heading, hidden] },
      location: { currentParentId, selectedNodeId: from.id },
    },
  })
  const result = navigateHorizontalRows({
    store,
    node: from,
    caret: { cursor, imageActive: false },
    direction,
    count,
  })
  return [result.node.id, result.caret.cursor]
}

// @requirement PRODUCT.md §20.2.9
describe('h and l between displayed rows', () => {
  it('places the heading before the first row', () => {
    expect(move(heading, 1, 'right')).toEqual(['one', 0])
    expect(move(one, 0, 'left')).toEqual(['up', 1])
    expect(move(heading, 0, 'right', 8)).toEqual(['two', 2])
    expect(move(two, 2, 'left', 7)).toEqual(['up', 0])
  })

  it('moves between rows without passing through the heading', () => {
    expect(move(one, 2, 'right')).toEqual(['two', 0])
    expect(move(two, 0, 'left')).toEqual(['one', 2])
  })

  it('stops at both ends of the displayed list', () => {
    expect(move(heading, 0, 'left')).toEqual(['up', 0])
    expect(move(two, 2, 'right')).toEqual(['two', 2])
    expect(move(heading, 0, 'left', 1, null)).toEqual(['up', 0])
  })

  it('stays on a row that the list does not show', () => {
    expect(move(hidden, 4, 'right')).toEqual(['other', 4])
    expect(move(hidden, 0, 'left')).toEqual(['other', 0])
  })

  it('moves only inside the row while the store is unavailable', () => {
    const store = createEditorStoreDouble()
    const from = { node: one, caret: { cursor: 1, imageActive: false }, direction: 'right' } as const

    expect(navigateHorizontalRows({ store, ...from, count: 9 })).toMatchObject({ node: one, caret: { cursor: 2 } })
  })
})
