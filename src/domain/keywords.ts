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

/** Recognizes the keywords of one document in node text. */
export class KeywordMatcher {
  private readonly pattern: RegExp | undefined
  /** The identity of each alternative of `pattern`, in group order. */
  private readonly keys: readonly string[] = []
  private readonly cache = new WeakMap<TreeNode, readonly KeywordRange[]>()
  public readonly keywords: readonly string[]

  public constructor(keywords: readonly string[]) {
    this.keywords = keywords
    if (keywords.length === 0) return
    // Alternation tries longer phrases first, so the longest keyword wins at each position.
    const ordered = keywords.toSorted((first, second) => second.length - first.length)
    this.keys = ordered.map(keywordKey)
    // One group per keyword names the matched keyword: case-insensitive matching folds letters such as
    // `ς` and `σ` together, which lowercasing the matched text does not.
    // The guards are `insideWord` as lookarounds: no word character, and no joining hyphen, at either end.
    this.pattern = new RegExp(
      `(?<!${WORD_CLASS}|${WORD_CLASS}${HYPHEN_CLASS})` +
        `(?:${ordered.map((keyword) => `(${phrasePattern(keyword)})`).join('|')})` +
        `(?!${WORD_CLASS}|${HYPHEN_CLASS}${WORD_CLASS})`,
      'giu',
    )
  }

  public get empty(): boolean {
    return this.pattern === undefined
  }

  /**
   * Occurrences in `text` outside the `excluded` ranges, which must be sorted by start and disjoint, as a
   * node's links are. Occurrences come in text order, so one cursor walks the ranges once.
   */
  public find(text: string, excluded: readonly DateTextRange[] = []): readonly KeywordRange[] {
    if (this.pattern === undefined) return []
    const ranges: KeywordRange[] = []
    let next = 0
    for (const match of text.matchAll(this.pattern)) {
      const start = match.index
      const end = start + match[0].length
      // A range that ends at or before this occurrence ends before every later one too.
      while (next < excluded.length && excluded[next]!.end <= start) next += 1
      if (next < excluded.length && excluded[next]!.start < end) continue
      ranges.push({ start, end, key: this.keyOf(match) })
    }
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
