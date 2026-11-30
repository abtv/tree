import { expect, it, vi } from 'vitest'
import * as tree from '../domain/document'
import { ReturnPositions } from './return-positions'

it('does not resolve the ancestry again for a text-only document publication', () => {
  const original = { roots: [{ id: 'a', text: 'Parent', children: [{ id: 'b', text: 'Child', children: [] }] }] }
  const edited = tree.editNodeText(original, 'b', 'Edited')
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
