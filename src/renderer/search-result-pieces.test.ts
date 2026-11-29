import { describe, expect, it } from 'vitest'
import type { TextMatch } from '../domain/text-search'
import { ResultTextPieces, type ResultTextPiece } from './search-result-pieces'

function pieceLabel({ start, end, struck, keyword }: ResultTextPiece): string {
  return `${start}-${end}${struck ? ' struck' : ''}${keyword ? ' keyword' : ''}`
}

function describePieces(pieces: ResultTextPieces, spans: readonly (readonly [number, number])[]): string[] {
  return spans.flatMap(([start, end]) => pieces.split(start, end).map(pieceLabel))
}

describe('ResultTextPieces', () => {
  // @requirement PRODUCT.md §20.16.2
  it('splits consecutive spans at overlapping struck and keyword boundaries', () => {
    const struck: TextMatch[] = [{ start: 0, end: 10 }]
    const keywords: TextMatch[] = [
      { start: 2, end: 5 },
      { start: 8, end: 14 },
    ]

    const pieces = describePieces(new ResultTextPieces(struck, keywords), [
      [0, 3],
      [3, 3],
      [3, 12],
      [12, 16],
    ])

    expect(pieces).toEqual([
      '0-2 struck',
      '2-3 struck keyword',
      '3-5 struck keyword',
      '5-8 struck',
      '8-10 struck keyword',
      '10-12 keyword',
      '12-14 keyword',
      '14-16',
    ])
  })

  // @requirement PRODUCT.md §20.16.2
  it('keeps adjacent keywords apart and returns one plain piece without ranges', () => {
    const adjacent = describePieces(
      new ResultTextPieces(
        [],
        [
          { start: 0, end: 3 },
          { start: 3, end: 6 },
        ],
      ),
      [[0, 6]],
    )
    const plain = describePieces(new ResultTextPieces([], []), [[0, 4]])

    expect(adjacent).toEqual(['0-3 keyword', '3-6 keyword'])
    expect(plain).toEqual(['0-4'])
  })
})
