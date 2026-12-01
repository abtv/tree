import { expect, it, vi } from 'vitest'
import * as tree from '../domain/document'
import { ReturnPositions } from './return-positions'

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
