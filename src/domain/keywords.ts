import type { DateTextRange } from './date-recognition'
import type { Document, LinkRange, NodeId, TreeNode } from './document-types'

/** A recognized keyword occurrence. `key` is the case-insensitive identity of the keyword. */
export interface KeywordRange extends DateTextRange {
  readonly key: string
}

const WORD_CLASS = '[\\p{L}\\p{N}_]'
/** A hyphen-minus or U+2010 HYPHEN. Between two word characters it joins them into one word. */
const HYPHEN_CLASS = '[-\\u2010]'
const WORD_CHARACTER = new RegExp(WORD_CLASS, 'u')
const HYPHEN = new RegExp(HYPHEN_CLASS, 'u')

const isWord = (character: string | undefined): boolean => character !== undefined && WORD_CHARACTER.test(character)

/** Whether `offset` lies inside one word, so `Non-Vim` is one word and `Vim` does not end inside it (§20.16.2). */
function insideWord(text: string, offset: number): boolean {
  const before = text[offset - 1]
  const after = text[offset]
  if (isWord(before) && isWord(after)) return true
  if (after !== undefined && HYPHEN.test(after)) return isWord(before) && isWord(text[offset + 1])
  if (before !== undefined && HYPHEN.test(before)) return isWord(after) && isWord(text[offset - 2])
  return false
}

/**
 * The stored form of a keyword phrase: Unicode NFC, surrounding whitespace removed and every inner
 * whitespace run collapsed to one space. Returns undefined when no letter or digit remains, because
 * a keyword names words.
 */
export function normalizeKeyword(phrase: string): string | undefined {
  const normalized = phrase.normalize('NFC').trim().replace(/\s+/gu, ' ')
  return /[\p{L}\p{N}]/u.test(normalized) ? normalized : undefined
}

/** The case-insensitive identity of a phrase, so `Foo  Bar` and `foo bar` are one keyword. */
export function keywordKey(phrase: string): string {
  return (normalizeKeyword(phrase) ?? '').toLowerCase()
}

/** Normalizes a stored list and keeps the first spelling of each identity. */
export function normalizeKeywordList(phrases: readonly string[]): readonly string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const phrase of phrases) {
    const normalized = normalizeKeyword(phrase)
    if (normalized === undefined) continue
    const key = normalized.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(normalized)
  }
  return result
}

export function documentKeywords(document: Document): readonly string[] {
  return document.keywords ?? []
}

/** Keywords in alphabetical order ignoring case, as the keyword list shows them (§20.16.3). */
export function sortedKeywords(keywords: readonly string[]): readonly string[] {
  return keywords.toSorted((first, second) => first.localeCompare(second, undefined, { sensitivity: 'base' }))
}

/** The stored spelling of the document's keyword with this identity. */
export function findKeyword(document: Document, key: string): string | undefined {
  return documentKeywords(document).find((keyword) => keyword.toLowerCase() === key)
}

/** Adds the phrase, or removes it when the document already has a keyword with the same identity. */
export function toggleKeyword(document: Document, phrase: string): Document {
  const normalized = normalizeKeyword(phrase)
  if (normalized === undefined) return document
  const key = normalized.toLowerCase()
  const keywords = documentKeywords(document)
  const remaining = keywords.filter((keyword) => keyword.toLowerCase() !== key)
  const next = remaining.length === keywords.length ? [...keywords, normalized] : remaining
  return next.length === 0 ? { roots: document.roots } : { roots: document.roots, keywords: next }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

function phrasePattern(phrase: string): string {
  return phrase.split(' ').map(escapeRegExp).join('\\s+')
}

// The guards are `insideWord` as lookarounds: no word character, and no joining hyphen, at either end.
const LEADING_BOUNDARY = `(?<!${WORD_CLASS}|${WORD_CLASS}${HYPHEN_CLASS})`
const TRAILING_BOUNDARY = `(?!${WORD_CLASS}|${HYPHEN_CLASS}${WORD_CLASS})`

/** A keyword match before overlaps are settled; `alternative` indexes the matcher's longest-first phrases. */
interface Candidate {
  readonly start: number
  readonly end: number
  readonly alternative: number
}

/**
 * Whether each candidate, in start order, overlaps one of the `excluded` ranges, which must be sorted by
 * start and disjoint, as a node's links are. One cursor walks the ranges once.
 */
function overlapsExcluded(candidates: readonly Candidate[], excluded: readonly DateTextRange[]): readonly boolean[] {
  let next = 0
  return candidates.map(({ start, end }) => {
    // A range that ends at or before this start ends before every later start too.
    while (next < excluded.length && excluded[next]!.end <= start) next += 1
    return next < excluded.length && excluded[next]!.start < end
  })
}

/** Recognizes the keywords of one document in node text. */
export class KeywordMatcher {
  /** At every position where a keyword starts, the longest keyword that starts there. */
  private readonly pattern: RegExp | undefined
  /** The stored phrase of each alternative of `pattern`, longest first. */
  private readonly phrases: readonly string[] = []
  /** The identity of each alternative, in the same order. */
  private readonly keys: readonly string[] = []
  /**
   * For each alternative, the shorter alternatives that are a whole-word prefix of it, such as `foo` of
   * `foo bar`: the only keywords that can also match where it starts.
   */
  private readonly prefixes: readonly (readonly number[])[] = []
  /** Matches one alternative at a given position; built when a longer keyword loses there. */
  private readonly prefixPatterns = new Map<number, RegExp>()
  private readonly cache = new WeakMap<TreeNode, readonly KeywordRange[]>()
  public readonly keywords: readonly string[]

  public constructor(keywords: readonly string[]) {
    this.keywords = keywords
    if (keywords.length === 0) return
    // Alternation tries longer phrases first, so the longest keyword wins at each position.
    this.phrases = keywords.toSorted((first, second) => second.length - first.length)
    this.keys = this.phrases.map(keywordKey)
    const alternatives = new Map(this.keys.map((key, index) => [key, index]))
    this.prefixes = this.keys.map((key) => {
      const shorter: number[] = []
      for (let end = 1; end < key.length; end += 1) {
        const index = insideWord(key, end) ? undefined : alternatives.get(key.slice(0, end))
        if (index !== undefined) shorter.push(index)
      }
      return shorter
    })
    // One group per keyword names the matched keyword: case-insensitive matching folds letters such as
    // `ς` and `σ` together, which lowercasing the matched text does not. The lookahead reports a match at
    // every start, also inside another match, so a longer keyword that starts later can win (§20.16.2).
    this.pattern = new RegExp(
      `${LEADING_BOUNDARY}(?=(?:${this.phrases.map((phrase) => `(${phrasePattern(phrase)})`).join('|')})${TRAILING_BOUNDARY})`,
      'giu',
    )
  }

  public get empty(): boolean {
    return this.pattern === undefined
  }

  /**
   * Occurrences in `text`, in text order, outside the `excluded` ranges, which must be sorted by start and
   * disjoint, as a node's links are. Where keywords overlap, the longest wins (§20.16.2).
   */
  public find(text: string, excluded: readonly DateTextRange[] = []): readonly KeywordRange[] {
    if (this.pattern === undefined) return []
    const candidates: Candidate[] = []
    for (const match of text.matchAll(this.pattern)) {
      const alternative = match.findIndex((group, index) => index > 0 && group !== undefined) - 1
      candidates.push({ start: match.index, end: match.index + match[alternative + 1]!.length, alternative })
    }
    const linked = overlapsExcluded(candidates, excluded)
    // Sorted by start, candidates overlap exactly when two consecutive ones do.
    const separate = candidates.every(
      (candidate, index) => !linked[index] && (index === 0 || candidates[index - 1]!.end <= candidate.start),
    )
    const occurrences = separate ? candidates : this.settle(text, candidates, linked, excluded)
    return occurrences.map(({ start, end, alternative }) => ({ start, end, key: this.keys[alternative]! }))
  }

  /**
   * Settles overlapping candidates: the longest keyword wins wherever it starts, and of two of equal length
   * the earlier one. A candidate that loses or reaches into an excluded range leaves its text to the shorter
   * keywords that also match where it starts and fit beside the winners.
   */
  private settle(
    text: string,
    primary: readonly Candidate[],
    primaryLinked: readonly boolean[],
    excluded: readonly DateTextRange[],
  ): readonly Candidate[] {
    const candidates: Candidate[] = []
    for (const candidate of primary) {
      candidates.push(candidate)
      for (const alternative of this.prefixes[candidate.alternative]!) {
        const end = this.prefixEnd(text, candidate.start, alternative)
        if (end !== undefined) candidates.push({ start: candidate.start, end, alternative })
      }
    }
    // Shorter keywords share their start with the longer one, so the list stays in start order.
    const linked = candidates.length === primary.length ? primaryLinked : overlapsExcluded(candidates, excluded)
    const ranked = candidates
      .filter((_, index) => !linked[index])
      .sort(
        (first, second) =>
          this.phrases[second.alternative]!.length - this.phrases[first.alternative]!.length ||
          first.start - second.start,
      )
    const covered = new Uint8Array(text.length)
    const occurrences: Candidate[] = []
    for (const candidate of ranked) {
      if (covered.subarray(candidate.start, candidate.end).includes(1)) continue
      covered.fill(1, candidate.start, candidate.end)
      occurrences.push(candidate)
    }
    return occurrences.sort((first, second) => first.start - second.start)
  }

  /** Where `alternative` ends when it matches at `start`, if it does there. */
  private prefixEnd(text: string, start: number, alternative: number): number | undefined {
    let pattern = this.prefixPatterns.get(alternative)
    if (pattern === undefined) {
      pattern = new RegExp(`(?:${phrasePattern(this.phrases[alternative]!)})${TRAILING_BOUNDARY}`, 'iuy')
      this.prefixPatterns.set(alternative, pattern)
    }
    pattern.lastIndex = start
    const match = pattern.exec(text)
    return match === null ? undefined : start + match[0].length
  }

  /** Occurrences outside hyperlinks. */
  public nodeKeywords(node: TreeNode): readonly KeywordRange[] {
    if (this.pattern === undefined) return []
    let ranges = this.cache.get(node)
    if (ranges === undefined) {
      ranges = this.find(node.text, node.links)
      this.cache.set(node, ranges)
    }
    return ranges
  }
}

const matchers = new WeakMap<readonly string[], KeywordMatcher>()
const NO_KEYWORDS: readonly string[] = []

/** The shared recognizer of a document's keywords, rebuilt only when its keyword list changes. */
export function keywordMatcherFor(document: Document): KeywordMatcher {
  const keywords = document.keywords ?? NO_KEYWORDS
  let matcher = matchers.get(keywords)
  if (matcher === undefined) {
    matcher = new KeywordMatcher(keywords)
    matchers.set(keywords, matcher)
  }
  return matcher
}

/** The occurrence that contains `offset`, treating a caret on a character as inside it. */
export function keywordAt(ranges: readonly KeywordRange[], offset: number): KeywordRange | undefined {
  return ranges.find((range) => range.start <= offset && offset < range.end)
}

/**
 * Nodes with an occurrence of the keyword, and nodes that `listed` names, in document order. An occurrence
 * follows §20.16.2, so text that a longer keyword wins does not count. A listed node stays in the result
 * after its occurrence or the keyword itself is removed. The document's shared matcher caches each node's
 * occurrences, so a view rebuilt on every keystroke rescans only the edited node.
 */
export function nodesWithKeyword(document: Document, key: string, listed?: ReadonlySet<NodeId>): readonly TreeNode[] {
  const matcher = findKeyword(document, key) === undefined ? undefined : keywordMatcherFor(document)
  const found: TreeNode[] = []
  const stack = [...document.roots].reverse()
  while (stack.length > 0) {
    const node = stack.pop()!
    if (listed?.has(node.id) === true || matcher?.nodeKeywords(node).some((range) => range.key === key) === true)
      found.push(node)
    for (let index = node.children.length - 1; index >= 0; index -= 1) stack.push(node.children[index]!)
  }
  return found
}

/**
 * Expands a text selection to whole words, so a Visual selection inside a word still names a phrase
 * that can match on word boundaries.
 */
export function keywordPhraseAt(text: string, start: number, end: number): string | undefined {
  let from = Math.max(0, Math.min(start, end))
  let to = Math.min(text.length, Math.max(start, end))
  if (from === to) {
    if (!isWord(text[from]) && !insideWord(text, from + 1)) {
      if (isWord(text[from - 1])) from -= 1
      else return undefined
    }
    to = from + 1
  }
  while (from > 0 && insideWord(text, from)) from -= 1
  while (to < text.length && insideWord(text, to)) to += 1
  return normalizeKeyword(text.slice(from, to))
}

export interface KeywordCompletion {
  readonly start: number
  readonly end: number
  readonly suggestions: readonly string[]
}

/**
 * Keywords that the text before the caret begins, ignoring case and whitespace runs. The fragment
 * starts at a word boundary, has at least two characters and ends a word at the caret.
 */
export function suggestKeywords(
  keywords: readonly string[],
  text: string,
  caret: number,
  links: readonly LinkRange[] = [],
): KeywordCompletion | undefined {
  if (keywords.length === 0 || caret <= 0 || caret > text.length) return undefined
  if (!isWord(text[caret - 1]) || insideWord(text, caret)) return undefined
  if (links.some((link) => link.start < caret && link.end >= caret)) return undefined
  const longest = Math.max(...keywords.map((keyword) => keyword.length))
  const lineStart = text.lastIndexOf('\n', caret - 1) + 1
  let best: KeywordCompletion | undefined
  for (let start = caret - 1; start >= lineStart && caret - start <= longest * 2; start -= 1) {
    if (!isWord(text[start]) || insideWord(text, start)) continue
    const fragment = text.slice(start, caret).replace(/\s+/gu, ' ').toLowerCase()
    if (fragment.length < 2) continue
    const suggestions = keywords
      .filter((keyword) => {
        const key = keyword.toLowerCase()
        return key.startsWith(fragment) && key !== fragment
      })
      .toSorted((first, second) => first.localeCompare(second))
    if (suggestions.length > 0) best = { start, end: caret, suggestions }
  }
  return best
}
