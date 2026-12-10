import { describe, expect, it } from 'vitest'
import type { TextMatch } from '../domain/text-search'
import { ResultTextPieces, type ResultTextPiece } from './search-result-pieces'

function pieceLabel({ start, end, struck }: ResultTextPiece): string {
  return `${start}-${end}${struck ? ' struck' : ''}`
}

function describePieces(pieces: ResultTextPieces, spans: readonly (readonly [number, number])[]): string[] {
  return spans.flatMap(([start, end]) => pieces.split(start, end).map(pieceLabel))
}

describe('ResultTextPieces', () => {
  // @requirement PRODUCT.md §20.14
  it('splits consecutive spans at struck boundaries', () => {
    const struck: TextMatch[] = [
      { start: 2, end: 5 },
      { start: 8, end: 14 },
    ]

    const pieces = describePieces(new ResultTextPieces(struck), [
      [0, 3],
      [3, 3],
      [3, 12],
      [12, 16],
    ])

    expect(pieces).toEqual(['0-2', '2-3 struck', '3-5 struck', '5-8', '8-12 struck', '12-14 struck', '14-16'])
  })

  // @requirement PRODUCT.md §20.14
  it('keeps adjacent struck ranges apart and returns one plain piece without ranges', () => {
    const adjacent = describePieces(
      new ResultTextPieces([
        { start: 0, end: 3 },
        { start: 3, end: 6 },
      ]),
      [[0, 6]],
    )
    const plain = describePieces(new ResultTextPieces([]), [[0, 4]])

    expect(adjacent).toEqual(['0-3 struck', '3-6 struck'])
    expect(plain).toEqual(['0-4'])
  })
})
