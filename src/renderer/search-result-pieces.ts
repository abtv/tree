import type { TextMatch } from '../domain/text-search'

/** A span of result text and whether struck-through text covers all of it. */
export interface ResultTextPiece {
  readonly start: number
  readonly end: number
  readonly struck: boolean
}

/**
 * Splits consecutive spans of result text at struck-through boundaries in one pass over the struck ranges,
 * which must be sorted and disjoint. Each `split` starts where the previous one ended, so highlighting a
 * result costs its pieces plus its ranges rather than their product.
 */
export class ResultTextPieces {
  private index = 0
  private current: TextMatch | undefined

  public constructor(private readonly ranges: readonly TextMatch[]) {
    this.current = ranges[0]
  }

  public split(start: number, end: number): readonly ResultTextPiece[] {
    const pieces: ResultTextPiece[] = []
    let position = start
    while (position < end) {
      // Skip the ranges that end at or before the position.
      while (this.current !== undefined && this.current.end <= position) {
        this.index += 1
        this.current = this.ranges[this.index]
      }
      const covering = this.current !== undefined && this.current.start <= position
      const next = this.current === undefined ? end : Math.min(end, covering ? this.current.end : this.current.start)
      pieces.push({ start: position, end: next, struck: covering })
      position = next
    }
    return pieces
  }
}
