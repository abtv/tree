import type { KeywordRange } from '../domain/keywords'

const HORIZONTAL_SPACE = /^[\p{Zs}\t]+$/u

/** Marks both members of each neighboring pair with different keyword identities. */
export function underlinedKeywords(
  text: string,
  ranges: readonly KeywordRange[],
): ReadonlySet<KeywordRange> | undefined {
  if (ranges.length < 2) return undefined

  let underlined: Set<KeywordRange> | undefined
  let previous = ranges[0]!
  for (let index = 1; index < ranges.length; index++) {
    const current = ranges[index]!
    if (previous.key !== current.key && HORIZONTAL_SPACE.test(text.slice(previous.end, current.start))) {
      underlined ??= new Set()
      underlined.add(previous)
      underlined.add(current)
    }
    previous = current
  }
  return underlined
}
