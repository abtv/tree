import type { DateTextRange } from './date-recognition'
import type { Document, LinkRange, NodeId, TreeNode } from './document-types'

/** A recognized keyword occurrence. `key` is the case-insensitive identity of the keyword. */
export interface KeywordRange extends DateTextRange {
  readonly key: string
}

const WORD_CHARACTER = /[\p{L}\p{N}_]/u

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

/** A Unicode search moves past a whole surrogate pair, never into its second half. */
function isSurrogatePair(text: string, index: number): boolean {
  const high = text.charCodeAt(index)
  const low = text.charCodeAt(index + 1)
  return high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff
}

/** Recognizes the keywords of one document in node text. */
export class KeywordMatcher {
  private readonly pattern: RegExp | undefined
  /** `pattern` tried at one position only, so a search can stop before the end of a long text. */
  private readonly sticky: RegExp | undefined
  /** The identity of each alternative of `pattern`, in group order. */
  private readonly keys: readonly string[] = []
  private readonly cache = new WeakMap<TreeNode, readonly KeywordRange[]>()
  private readonly prefixCache = new WeakMap<TreeNode, { limit: number; ranges: readonly KeywordRange[] }>()
  public readonly keywords: readonly string[]

  public constructor(keywords: readonly string[]) {
    this.keywords = keywords
    if (keywords.length === 0) return
    // Alternation tries longer phrases first, so the longest keyword wins at each position.
    const ordered = keywords.toSorted((first, second) => second.length - first.length)
    this.keys = ordered.map(keywordKey)
    // One group per keyword names the matched keyword: case-insensitive matching folds letters such as
    // `ς` and `σ` together, which lowercasing the matched text does not.
    this.pattern = new RegExp(
      `(?<![\\p{L}\\p{N}_])(?:${ordered.map((keyword) => `(${phrasePattern(keyword)})`).join('|')})(?![\\p{L}\\p{N}_])`,
      'giu',
    )
    this.sticky = new RegExp(this.pattern.source, 'iuy')
  }

  public get empty(): boolean {
    return this.pattern === undefined
  }

  public find(text: string, excluded: readonly DateTextRange[] = []): readonly KeywordRange[] {
    if (this.pattern === undefined) return []
    const ranges: KeywordRange[] = []
    for (const match of text.matchAll(this.pattern)) {
      const start = match.index
      const end = start + match[0].length
      if (excluded.some((range) => range.start < end && range.end > start)) continue
      ranges.push({ start, end, key: this.keyOf(match) })
    }
    return ranges
  }

  /**
   * The occurrences `find` reports in the whole text that end within its first `limit` UTF-16 units.
   * Only positions before `limit` are tried, so a long text costs no more than its start.
   */
  public findInPrefix(text: string, limit: number, excluded: readonly DateTextRange[] = []): readonly KeywordRange[] {
    const sticky = this.sticky
    if (sticky === undefined) return []
    // A range that starts at the limit or later cannot overlap an occurrence that ends within it.
    const nearby = excluded.filter((range) => range.start < limit)
    const ranges: KeywordRange[] = []
    let start = 0
    // Tries each position in order, as a global search does, with the whole text in view: a phrase or
    // word that continues past the limit is still seen whole, as `find` sees it.
    while (start < limit && start < text.length) {
      sticky.lastIndex = start
      const match = sticky.exec(text)
      if (match === null) {
        start += isSurrogatePair(text, start) ? 2 : 1
        continue
      }
      const end = start + match[0].length
      // Every later occurrence starts after this one, which already ends past the limit.
      if (end > limit) break
      if (!nearby.some((range) => range.start < end && range.end > start)) {
        ranges.push({ start, end, key: this.keyOf(match) })
      }
      start = end
    }
    return ranges
  }

  /**
   * A node's occurrences outside hyperlinks that end within its first `limit` UTF-16 units, kept until
   * the node changes, so a view that redraws the same short label does not search its text again.
   */
  public nodePrefixKeywords(node: TreeNode, limit: number): readonly KeywordRange[] {
    if (this.pattern === undefined) return []
    const cached = this.prefixCache.get(node)
    if (cached?.limit === limit) return cached.ranges
    const ranges = this.findInPrefix(node.text, limit, node.links)
    this.prefixCache.set(node, { limit, ranges })
    return ranges
  }

  /** The identity of the keyword alternative that matched. */
  private keyOf(match: RegExpMatchArray): string {
    return this.keys[match.indexOf(match[0], 1) - 1]!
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

let lastSingleMatcher: KeywordMatcher | undefined

/**
 * The recognizer of one keyword, kept while the same keyword is asked for again, so a view rebuilt on
 * every keystroke rescans only the edited node rather than all node text.
 */
function singleKeywordMatcher(keyword: string): KeywordMatcher {
  if (lastSingleMatcher?.keywords[0] !== keyword) lastSingleMatcher = new KeywordMatcher([keyword])
  return lastSingleMatcher
}

/**
 * Nodes whose text contains the keyword in full, and nodes that `listed` names, in document order. A
 * listed node stays in the result after its occurrence or the keyword itself is removed.
 */
export function nodesWithKeyword(document: Document, key: string, listed?: ReadonlySet<NodeId>): readonly TreeNode[] {
  const keyword = findKeyword(document, key)
  const matcher = keyword === undefined ? undefined : singleKeywordMatcher(keyword)
  const found: TreeNode[] = []
  const stack = [...document.roots].reverse()
  while (stack.length > 0) {
    const node = stack.pop()!
    if (listed?.has(node.id) === true || (matcher?.nodeKeywords(node).length ?? 0) > 0) found.push(node)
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
    if (!WORD_CHARACTER.test(text[from] ?? '')) {
      if (from > 0 && WORD_CHARACTER.test(text[from - 1]!)) from -= 1
      else return undefined
    }
    to = from + 1
  }
  while (from > 0 && WORD_CHARACTER.test(text[from - 1]!) && WORD_CHARACTER.test(text[from]!)) from -= 1
  while (to < text.length && WORD_CHARACTER.test(text[to]!) && WORD_CHARACTER.test(text[to - 1]!)) to += 1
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
  if (!WORD_CHARACTER.test(text[caret - 1]!) || WORD_CHARACTER.test(text[caret] ?? '')) return undefined
  if (links.some((link) => link.start < caret && link.end >= caret)) return undefined
  const longest = Math.max(...keywords.map((keyword) => keyword.length))
  const lineStart = text.lastIndexOf('\n', caret - 1) + 1
  let best: KeywordCompletion | undefined
  for (let start = caret - 1; start >= lineStart && caret - start <= longest * 2; start -= 1) {
    if (!WORD_CHARACTER.test(text[start]!) || (start > 0 && WORD_CHARACTER.test(text[start - 1]!))) continue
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
