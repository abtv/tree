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
  const positions = new ReturnPositions()
  positions.remember('a', null, 300)
  positions.retainPath(document, 'a', 1)

  positions.retainPath(document, null, 1)

  expect(positions.take('a', null)).toBeUndefined()
})

// @requirement PRODUCT.md §7.1
it('forgets a node off the path that was recorded after a check with nothing to forget', () => {
  const document = { roots: [{ id: 'a', text: 'Parent', children: [{ id: 'b', text: 'Child', children: [] }] }] }
  const positions = new ReturnPositions()
  positions.retainPath(document, null, 1)
  positions.remember('a', null, 300)

  positions.retainPath(document, null, 1)

  expect(positions.take('a', null)).toBeUndefined()
})

it('does not resolve the ancestry again for a text-only publication', () => {
  const original = { roots: [{ id: 'a', text: 'Parent', children: [{ id: 'b', text: 'Child', children: [] }] }] }
  const edited = tree.editNodeContent(original, 'b', 'Edited', [])
  const positions = new ReturnPositions()
  positions.remember('a', null, 300)
  const locate = vi.spyOn(tree, 'locateNode')

  try {
    positions.retainPath(original, 'b', 1)
    expect(locate).toHaveBeenCalledWith(original, 'b')
    locate.mockClear()

    positions.retainPath(edited, 'b', 1)

    expect(locate).not.toHaveBeenCalled()
    expect(positions.take('a', null)).toBe(300)
  } finally {
    locate.mockRestore()
  }
})
