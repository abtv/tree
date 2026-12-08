import { expect, it, vi } from 'vitest'
import * as tree from '../domain/document'
import { ReturnPositions } from './return-positions'

// @requirement PRODUCT.md §7.1
it('consumes a return position even when the return destination is in a different list', () => {
  const positions = new ReturnPositions()
  positions.remember('child', 'parent', 300)

  const wrongList = positions.take('child', null)
  const originalList = positions.take('child', 'parent')

  expect(wrongList).toBeUndefined()
  expect(originalList).toBeUndefined()
})

// @requirement PRODUCT.md §7.1
it('forgets an entered node when the list moves off its path without a structural change', () => {
  const document = { roots: [{ id: 'a', text: 'Parent', children: [{ id: 'b', text: 'Child', children: [] }] }] }
  const fromBranch = new ReturnPositions()
  fromBranch.remember('a', null, 300)
  fromBranch.retainPath(document, 'a', 1)
  const fromKeywordView = new ReturnPositions()
  fromKeywordView.remember('a', null, 300)
  fromKeywordView.retainPath(document, null, 1, { currentParentId: 'a', selectedNodeId: 'b' })

  fromBranch.retainPath(document, null, 1)
  fromKeywordView.retainPath(document, null, 1)

  expect(fromBranch.take('a', null)).toBeUndefined()
  expect(fromKeywordView.take('a', null)).toBeUndefined()
})

it.each(['tree', 'keyword'])('does not resolve %s ancestry again for a text-only publication', (view) => {
  const original = { roots: [{ id: 'a', text: 'Parent', children: [{ id: 'b', text: 'Child', children: [] }] }] }
  const edited = tree.editNodeText(original, 'b', 'Edited')
  const positions = new ReturnPositions()
  positions.remember('a', null, 300)
  const parent = view === 'tree' ? 'b' : null
  const origin = view === 'keyword' ? { currentParentId: 'b', selectedNodeId: 'b' } : undefined
  const locate = vi.spyOn(tree, 'locateNode')
  const validate = vi.spyOn(tree, 'isValidLocation')

  try {
    positions.retainPath(original, parent, 1, origin)
    expect(locate).toHaveBeenCalledWith(original, 'b')
    locate.mockClear()
    validate.mockClear()

    positions.retainPath(edited, parent, 1, origin)

    expect(locate).not.toHaveBeenCalled()
    expect(validate).not.toHaveBeenCalled()
    expect(positions.take('a', null)).toBe(300)
  } finally {
    locate.mockRestore()
    validate.mockRestore()
  }
})
