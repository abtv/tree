import { describe, expect, it, vi } from 'vitest'
import fc from 'fast-check'
import type { TreeNode } from '../domain/document'
import { propertyRuns } from '../test/property-runs'
import { horizontalNavigation } from './vim-horizontal-navigation'

const node = (id: string, text: string, image = false): TreeNode => ({
  id,
  text,
  children: [],
  ...(image ? { attachment: { id: `image-${id}`, mimeType: 'image/png' as const } } : {}),
})

/** The caret after `presses` presses of `h` or `l`. */
function navigate(nodes: TreeNode[], index: number, cursor: number, direction: 'left' | 'right', presses: number) {
  let position: ReturnType<typeof horizontalNavigation<TreeNode>> = {
    node: nodes[index]!,
    caret: { cursor, imageActive: nodes[index]!.attachment !== undefined && cursor === nodes[index]!.text.length },
  }
  for (let press = 0; press < presses; press += 1) {
    const { node } = position
    position = horizontalNavigation({
      ...position,
      direction,
      adjacent: () => nodes[nodes.indexOf(node) + (direction === 'right' ? 1 : -1)],
    })
  }
  return position
}

// @requirement PRODUCT.md §4.3
// @requirement PRODUCT.md §20.2.9
describe('horizontal navigation', () => {
  it('crosses at the final and first grapheme without spending a step on text end', () => {
    const nodes = [node('a', 'a👩🏽‍🚀'), node('b', '🇫🇷z')]

    expect(navigate(nodes, 0, 1, 'right', 1)).toEqual({ node: nodes[1], caret: { cursor: 0, imageActive: false } })
    expect(navigate(nodes, 1, 0, 'left', 1)).toEqual({ node: nodes[0], caret: { cursor: 1, imageActive: false } })
    expect(navigate(nodes, 0, 0, 'right', 3)).toEqual({ node: nodes[1], caret: { cursor: 4, imageActive: false } })
  })

  it('counts empty and image-only nodes as one position each', () => {
    const nodes = [node('a', 'ab'), node('empty', ''), node('image', '', true), node('b', 'cd')]

    expect(navigate(nodes, 0, 1, 'right', 2)).toEqual({ node: nodes[2], caret: { cursor: 0, imageActive: true } })
    expect(navigate(nodes, 3, 0, 'left', 3)).toEqual({ node: nodes[0], caret: { cursor: 1, imageActive: false } })
  })

  it('enters a previous image without reusing the source image return position', () => {
    const nodes = [node('a', 'abc', true), node('b', 'xyz', true)]

    const result = horizontalNavigation({
      node: nodes[1]!,
      caret: { cursor: 0, imageActive: false, imageTextReturnCursor: 0 },
      direction: 'left',
      adjacent: () => nodes[0],
    })

    expect(result).toEqual({ node: nodes[0], caret: { cursor: 3, imageActive: true } })
    expect(navigate(nodes, 1, 0, 'left', 2)).toEqual({ node: nodes[0], caret: { cursor: 2, imageActive: false } })
  })

  it('preserves an image return position when clamped and restores it with h', () => {
    const current = node('a', 'abcd', true)
    const caret = { cursor: 4, imageActive: true, imageTextReturnCursor: 1 }

    expect(horizontalNavigation({ node: current, caret, direction: 'right', adjacent: () => undefined }).caret).toEqual(
      caret,
    )
    expect(horizontalNavigation({ node: current, caret, direction: 'left', adjacent: () => undefined }).caret).toEqual({
      cursor: 1,
      imageActive: false,
    })
  })

  it('asks for the adjacent row only at a node boundary', () => {
    const current = node('a', 'xyz')
    const adjacent = vi.fn(() => undefined)
    const step = (cursor: number) =>
      horizontalNavigation({ node: current, caret: { cursor, imageActive: false }, direction: 'right', adjacent })

    expect(step(1).caret.cursor).toBe(2)
    expect(adjacent).not.toHaveBeenCalled()
    expect(step(2).caret.cursor).toBe(2)
    expect(adjacent).toHaveBeenCalledOnce()
  })

  it('crosses a line break with one press and enters an image after an empty last line', () => {
    const lines = [node('a', 'ab\ncd')]
    const image = [node('b', 'ab\n', true)]

    expect(navigate(lines, 0, 1, 'right', 1).caret).toEqual({ cursor: 3, imageActive: false })
    expect(navigate(lines, 0, 3, 'left', 1).caret).toEqual({ cursor: 1, imageActive: false })
    expect(navigate(image, 0, 1, 'right', 1).caret).toMatchObject({ cursor: 3, imageActive: true })
  })

  it('steps between whole characters, empty lines and a final image', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('a', ' ', 'Ж', 'é', '👩🏽‍🚀', '\n'), { minLength: 1, maxLength: 30 }),
        fc.boolean(),
        fc.nat(100),
        (characters, image, initial) => {
          const text = characters.join('')
          const current = node('a', text, image)
          const stops: number[] = []
          let offset = 0
          for (const [index, character] of characters.entries()) {
            if (character !== '\n' || index === 0 || characters[index - 1] === '\n') stops.push(offset)
            offset += character.length
          }
          const index = initial % stops.length
          const start = stops[index]!
          if (image) stops.push(text.length)

          for (const direction of ['left', 'right'] as const) {
            const target = stops[index + (direction === 'left' ? -1 : 1)] ?? start
            const { caret } = navigate([current], 0, start, direction, 1)

            expect(caret.cursor).toBe(target)
            expect(caret.imageActive).toBe(image && target === text.length)
          }
        },
      ),
      { numRuns: propertyRuns(250) },
    )
  })

  it('matches a flattened visible-character model in both directions', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ length: fc.integer({ min: 0, max: 8 }), image: fc.boolean() }), {
          minLength: 1,
          maxLength: 8,
        }),
        fc.nat(100),
        fc.nat(100),
        fc.constantFrom<'left' | 'right'>('left', 'right'),
        (specs, initial, count, direction) => {
          const nodes = specs.map((spec, i) => node(String(i), 'x'.repeat(spec.length), spec.image))
          const positions = nodes.flatMap((current) =>
            Array.from(
              { length: Math.max(1, current.text.length + Number(current.attachment !== undefined)) },
              (_, cursor) => ({ node: current, cursor }),
            ),
          )
          const start = initial % positions.length
          const origin = positions[start]!
          const target =
            positions[Math.max(0, Math.min(positions.length - 1, start + (direction === 'right' ? count : -count)))]!

          const actual = navigate(nodes, nodes.indexOf(origin.node), origin.cursor, direction, count)

          expect(actual.node).toBe(target.node)
          expect(actual.caret.cursor).toBe(target.cursor)
          expect(actual.caret.imageActive).toBe(
            target.node.attachment !== undefined && target.cursor === target.node.text.length,
          )
        },
      ),
      { numRuns: propertyRuns(250) },
    )
  })
})
