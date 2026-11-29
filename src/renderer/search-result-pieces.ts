import type { TextMatch } from '../domain/text-search'

/** A span of result text and the decorations that cover all of it. */
export interface ResultTextPiece {
  readonly start: number
  readonly end: number
  readonly struck: boolean
  readonly keyword: boolean
  readonly keywordUnderlined: boolean
}

/** Reads sorted, disjoint ranges once, in step with a position that only moves forward. */
class RangeCursor {
  private index = 0
  private current: TextMatch | undefined

  public constructor(private readonly ranges: readonly TextMatch[]) {
    this.current = ranges[0]
  }

  /** Skips the ranges that end at or before `position`. */
  public advance(position: number): void {
    while (this.current !== undefined && this.current.end <= position) {
      this.index += 1
      this.current = this.ranges[this.index]
    }
  }

  public covering(position: number): TextMatch | undefined {
    return this.current !== undefined && this.current.start <= position ? this.current : undefined
  }

  /** The next position after `position` where coverage changes, or `limit`. */
  public nextChange(position: number, limit: number): number {
    if (this.current === undefined) return limit
    return Math.min(limit, this.current.start <= position ? this.current.end : this.current.start)
  }
}

/**
 * Splits consecutive spans of result text at struck-through and keyword boundaries in one pass over
 * both range lists, which must be sorted and disjoint. Each `split` starts where the previous one ended,
 * so highlighting a result costs its pieces plus its ranges rather than their product.
 */
export class ResultTextPieces {
  private readonly struck: RangeCursor
  private readonly keywords: RangeCursor

  public constructor(
    struck: readonly TextMatch[],
    keywords: readonly TextMatch[],
    private readonly underlined?: ReadonlySet<TextMatch>,
  ) {
    this.struck = new RangeCursor(struck)
    this.keywords = new RangeCursor(keywords)
  }

  public split(start: number, end: number): readonly ResultTextPiece[] {
    const pieces: ResultTextPiece[] = []
    let position = start
    while (position < end) {
      this.struck.advance(position)
      this.keywords.advance(position)
      const next = this.keywords.nextChange(position, this.struck.nextChange(position, end))
      const keyword = this.keywords.covering(position)
      pieces.push({
        start: position,
        end: next,
        struck: this.struck.covering(position) !== undefined,
        keyword: keyword !== undefined,
        keywordUnderlined: keyword !== undefined && this.underlined?.has(keyword) === true,
      })
      position = next
    }
    return pieces
  }
}
