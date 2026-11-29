import type { DateTextRange } from './date-recognition'
import type { Document, LinkRange, NodeId, TreeNode } from './document-types'
import { characterBoundaries } from './text-characters'

/** A recognized keyword occurrence. `key` is the case-insensitive identity of the keyword. */
export interface KeywordRange extends DateTextRange {
  readonly key: string
}

/**
 * A letter, digit or underscore. A word is a run of them, each letter with the combining marks that follow it
 * (§20.16.1); a mark after anything else, such as the variation selector of an emoji or the keycap mark of
 * `1️⃣`, is no part of a word.
 */
const BASE_CLASS = '[\\p{L}\\p{N}_]'
/** A hyphen-minus or U+2010 HYPHEN. Between two word characters it joins them into one word. */
const HYPHEN_CLASS = '[-\\u2010]'
const BASE = new RegExp(BASE_CLASS, 'u')
const LETTER = /\p{L}/u
const MARK = /\p{M}/u
const HYPHEN = new RegExp(HYPHEN_CLASS, 'u')

const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff
const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff

/** The whole character that starts at `offset`, so a letter outside the Basic Multilingual Plane is one. */
function characterAt(text: string, offset: number): string | undefined {
  const code = text.codePointAt(offset)
  return code === undefined ? undefined : String.fromCodePoint(code)
}

/** The whole character that ends at `offset`. */
function characterBefore(text: string, offset: number): string | undefined {
  if (offset <= 0) return undefined
  return offset >= 2 && isLowSurrogate(text.charCodeAt(offset - 1)) && isHighSurrogate(text.charCodeAt(offset - 2))
    ? text.slice(offset - 2, offset)
    : text[offset - 1]
}

/** How many characters `text` holds as the caret moves over them, so a letter with its marks counts once. */
function characterCount(text: string): number {
  return characterBoundaries(text).length - 1
}

/** The offset after the combining marks that start at `offset`. */
function afterMarks(text: string, offset: number): number {
  let at = offset
  for (let next = characterAt(text, at); next !== undefined && MARK.test(next); next = characterAt(text, at)) {
    at += next.length
  }
  return at
}

/**
 * Word tests over one text (§20.16.1). Whether a combining mark belongs to a word depends on the character
 * before its whole run of marks, so the reader remembers that answer for every offset of a run it has
 * walked, and stepping offset by offset through a long run costs linear time.
 */
class WordReader {
  private readonly text: string
  /** For an offset where a run of marks ends: whether the run follows a letter. */
  private readonly runs = new Map<number, boolean>()

  public constructor(text: string) {
    this.text = text
  }

  /** Whether the character that starts at `offset` belongs to a word. */
  public wordAt(offset: number): boolean {
    const character = characterAt(this.text, offset)
    if (character === undefined) return false
    return BASE.test(character) || (MARK.test(character) && this.letterBefore(offset))
  }

  /** Whether the character that ends at `offset` belongs to a word. */
  public wordBefore(offset: number): boolean {
    const character = characterBefore(this.text, offset)
    if (character === undefined) return false
    return BASE.test(character) || (MARK.test(character) && this.letterBefore(offset - character.length))
  }

  /** Whether `offset` lies inside one word, so `Non-Vim` is one word and `Vim` does not end inside it (§20.16.2). */
  public insideWord(offset: number): boolean {
    const text = this.text
    // An offset between the two halves of one character lies inside that character.
    if (isLowSurrogate(text.charCodeAt(offset)) && isHighSurrogate(text.charCodeAt(offset - 1))) return true
    const before = this.wordBefore(offset)
    const after = this.wordAt(offset)
    if (before && after) return true
    const next = characterAt(text, offset)
    if (next !== undefined && HYPHEN.test(next)) return before && this.wordAt(offset + next.length)
    const previous = characterBefore(text, offset)
    if (previous !== undefined && HYPHEN.test(previous)) return after && this.wordBefore(offset - previous.length)
    return false
  }

  /** Whether a keyword may start at `offset`: no word character, alone or before a joining hyphen, ends there. */
  public leadingBoundary(offset: number): boolean {
    if (this.wordBefore(offset)) return false
    const previous = characterBefore(this.text, offset)
    return previous === undefined || !HYPHEN.test(previous) || !this.wordBefore(offset - previous.length)
  }

  /** Whether the combining marks that end at `offset`, if any, follow a letter. */
  private letterBefore(offset: number): boolean {
    const walked: number[] = []
    let at = offset
    let letter = this.runs.get(at)
    while (letter === undefined) {
      walked.push(at)
      const previous = characterBefore(this.text, at)
      if (previous === undefined || !MARK.test(previous)) letter = previous !== undefined && LETTER.test(previous)
      else {
        at -= previous.length
        letter = this.runs.get(at)
      }
    }
    for (const visited of walked) this.runs.set(visited, letter)
    return letter
  }
}

/** Text as recognition reads it: its NFC form, and the offset in the text of each offset of that form. */
interface Composed {
  readonly subject: string
  readonly textOffset: (subjectOffset: number, end: boolean) => number
}

/**
 * Part of a changed stretch (`composedPieces`) in its NFC form, and where it starts in the stretch. A run of
 * unchanged pieces maps offset by offset; a changed piece, such as a letter composed with its marks, maps only
 * as a whole.
 */
interface Segment {
  readonly subjectStart: number
  readonly textStart: number
  readonly unchanged: boolean
}

const identityOffset = (offset: number): number => offset

/** The NFC form of a piece of text; a lone character below U+0300 is its own. */
const pieceForm = (piece: string): string =>
  piece.length === 1 && piece.charCodeAt(0) < 0x300 ? piece : piece.normalize('NFC')

/**
 * Whether `character`, which is no combining mark, composes with the end of the NFC `form` before it, as
 * conjoining Hangul jamo and Kirat Rai vowel signs do. Such a character composes only with the character just
 * before it, and none below U+0300 composes at all.
 */
function composesAfter(form: string, character: string): boolean {
  if (character.codePointAt(0)! < 0x300) return false
  const last = characterBefore(form, form.length)!
  return (last + character).normalize('NFC') !== last + character.normalize('NFC')
}

/** The index of the last entry, in order of `subjectStart`, that starts at or before `subjectOffset`. */
function entryAt(entries: readonly { readonly subjectStart: number }[], subjectOffset: number): number {
  let low = 0
  let high = entries.length - 1
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (entries[middle]!.subjectStart <= subjectOffset) low = middle
    else high = middle - 1
  }
  return low
}

/**
 * A stretch of the NFC form at the coarse level of `composed`. A changed stretch keeps its text, and the
 * mapping of its pieces once an offset falls inside it.
 */
interface Stretch {
  readonly subjectStart: number
  readonly textStart: number
  readonly changed: { readonly text: string; pieces?: Composed } | undefined
}

/**
 * Recognition matches the NFC form of a note, so every canonically equivalent spelling of a stored NFC
 * keyword matches without rewriting the note (§20.16.2). Text already in NFC, as nearly all is, is its own
 * form. Otherwise the text splits into stretches where nothing composes across: before a character below
 * U+0300, and before a character that is no combining mark after one below U+0300, so a word of a script
 * such as Cyrillic or Hangul is one stretch. A stretch only below U+0300 is NFC as it is; any other composes
 * on its own. An unchanged stretch maps offset by offset and a changed one by its ends, until an offset falls
 * inside it and its `pieces` map it character by character.
 */
function composed(text: string): Composed {
  if (text.normalize('NFC') === text) return { subject: text, textOffset: identityOffset }
  const stretches: Stretch[] = []
  let subject = ''
  let stretchStart = 0
  let composable = false
  const close = (end: number): void => {
    const stretch = text.slice(stretchStart, end)
    const form = composable ? stretch.normalize('NFC') : stretch
    const changed = form === stretch ? undefined : { text: stretch }
    const previous = stretches.at(-1)
    if (changed !== undefined || previous === undefined || previous.changed !== undefined) {
      stretches.push({ subjectStart: subject.length, textStart: stretchStart, changed })
    }
    subject += form
    stretchStart = end
    composable = false
  }
  for (let offset = 0; offset < text.length;) {
    const code = text.codePointAt(offset)!
    if (offset > 0 && code < 0x300) {
      // A run below U+0300 holds no mark, so it stays one stretch.
      if (composable) close(offset)
    } else if (offset > 0 && text.charCodeAt(offset - 1) < 0x300) {
      // Such a run ends before any other character; a mark takes the run's last character with it.
      if (!MARK.test(String.fromCodePoint(code))) close(offset)
      else if (offset - 1 > stretchStart) close(offset - 1)
    }
    if (code >= 0x300) composable = true
    offset += code > 0xffff ? 2 : 1
  }
  close(text.length)
  const textOffset = (subjectOffset: number, end: boolean): number => {
    const stretch = stretches[entryAt(stretches, subjectOffset)]!
    const inside = subjectOffset - stretch.subjectStart
    if (stretch.changed === undefined || inside === 0) return stretch.textStart + inside
    stretch.changed.pieces ??= composedPieces(stretch.changed.text)
    return stretch.textStart + stretch.changed.pieces.textOffset(inside, end)
  }
  return { subject, textOffset }
}

/**
 * The mapping of a changed stretch character by character: it splits before each character that is no
 * combining mark and does not compose with the one before it, and each piece composes on its own.
 */
function composedPieces(text: string): Composed {
  const segments: Segment[] = []
  let subject = ''
  let pieceStart = 0
  const close = (end: number, form: string): void => {
    const unchanged = form === text.slice(pieceStart, end)
    if (!unchanged || segments.at(-1)?.unchanged !== true) {
      segments.push({ subjectStart: subject.length, textStart: pieceStart, unchanged })
    }
    subject += form
    pieceStart = end
  }
  for (let offset = 0; offset < text.length;) {
    const character = characterAt(text, offset)!
    if (offset > 0 && !MARK.test(character)) {
      const form = pieceForm(text.slice(pieceStart, offset))
      if (!composesAfter(form, character)) close(offset, form)
    }
    offset += character.length
  }
  close(text.length, pieceForm(text.slice(pieceStart)))
  const textOffset = (subjectOffset: number, end: boolean): number => {
    const index = entryAt(segments, subjectOffset)
    const segment = segments[index]!
    if (segment.unchanged || subjectOffset === segment.subjectStart) {
      return segment.textStart + subjectOffset - segment.subjectStart
    }
    return end ? (segments[index + 1]?.textStart ?? text.length) : segment.textStart
  }
  return { subject, textOffset }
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

/** Text of printable ASCII characters, whose case classes lowercasing already represents. */
const PRINTABLE_ASCII = /^[ -~]*$/u

/** The representative of each character outside ASCII under `foldCharacter`, filled as characters occur. */
const foldedCharacters = new Map<string, string>()

/**
 * The representative of a character's class under Unicode simple case folding, which case-insensitive
 * recognition uses (§20.16.1): `S`, `s` and `ſ` share one, as do `Σ`, `σ` and `ς` or `µ` and `μ`, while `ß`
 * stays apart from `ss` and `ı` from `i`. The lowercase of the uppercase represents a class where recognition
 * matches it with the character; otherwise the lowercase does, or the character itself.
 */
function foldCharacter(character: string): string {
  let folded = foldedCharacters.get(character)
  if (folded === undefined) {
    const sameClass = new RegExp(`^${escapeRegExp(character)}$`, 'iu')
    const candidates = [character.toUpperCase().toLowerCase(), character.toLowerCase()]
    folded = candidates.find((candidate) => [...candidate].length === 1 && sameClass.test(candidate)) ?? character
    foldedCharacters.set(character, folded)
  }
  return folded
}

/**
 * Text as keywords compare it: Unicode NFC with each character folded as case-insensitive recognition folds
 * it, so identity, filtering and completion agree with which text recognition finds (§20.16.1).
 */
export function foldKeywordText(text: string): string {
  const composed = text.normalize('NFC')
  if (PRINTABLE_ASCII.test(composed)) return composed.toLowerCase()
  let folded = ''
  for (const character of composed) folded += foldCharacter(character)
  return folded
}

/**
 * Where each word of a Keyword List query occurs in a stored keyword, which is NFC, compared as the list
 * filters (`foldKeywordText`), as sorted and merged ranges of the keyword's own spelling (§20.16.3).
 */
export function keywordQueryMatches(keyword: string, query: string): readonly DateTextRange[] {
  const terms = foldKeywordText(query).split(/\s+/u).filter(Boolean)
  if (terms.length === 0) return []
  // Folding maps each character to one character, so a folded offset maps back character by character.
  let folded = ''
  const offsets: number[] = []
  for (let offset = 0; offset < keyword.length;) {
    const character = characterAt(keyword, offset)!
    const fold = foldCharacter(character)
    for (let unit = 0; unit < fold.length; unit += 1) offsets.push(offset)
    folded += fold
    offset += character.length
  }
  offsets.push(keyword.length)
  const found: DateTextRange[] = []
  for (const term of terms) {
    for (let at = folded.indexOf(term); at !== -1; at = folded.indexOf(term, at + term.length)) {
      found.push({ start: offsets[at]!, end: offsets[at + term.length]! })
    }
  }
  const merged: DateTextRange[] = []
  for (const range of found.toSorted((first, second) => first.start - second.start)) {
    const last = merged.at(-1)
    if (last === undefined || range.start > last.end) merged.push(range)
    else merged[merged.length - 1] = { ...last, end: Math.max(last.end, range.end) }
  }
  return merged
}

/** The case-insensitive identity of a phrase, so `Foo  Bar` and `foo bar` are one keyword. */
export function keywordKey(phrase: string): string {
  return foldKeywordText(normalizeKeyword(phrase) ?? '')
}

/** Normalizes a stored list and keeps the first spelling of each identity. */
export function normalizeKeywordList(phrases: readonly string[]): readonly string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const phrase of phrases) {
    const normalized = normalizeKeyword(phrase)
    if (normalized === undefined) continue
    const key = foldKeywordText(normalized)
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
  return documentKeywords(document).find((keyword) => foldKeywordText(keyword) === key)
}

/** Adds the phrase, or removes it when the document already has a keyword with the same identity. */
export function toggleKeyword(document: Document, phrase: string): Document {
  const normalized = normalizeKeyword(phrase)
  if (normalized === undefined) return document
  const key = foldKeywordText(normalized)
  const keywords = documentKeywords(document)
  const remaining = keywords.filter((keyword) => foldKeywordText(keyword) !== key)
  const next = remaining.length === keywords.length ? [...keywords, normalized] : remaining
  return next.length === 0 ? { roots: document.roots } : { roots: document.roots, keywords: next }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

/** The expression of a stored phrase, which is NFC, as the text recognition matches (`composed`) is. */
function phrasePattern(phrase: string): string {
  return phrase.split(' ').map(escapeRegExp).join('\\s+')
}

// The guards are `insideWord` as lookarounds: no word character, and no joining hyphen, at either end. A
// mark counts as a word character only after a letter and its other marks. Before a match that depends on the
// whole run of marks, which a lookbehind would scan again at every offset of the run, so the leading guard lets
// a match after a mark through and `find` checks its start with `leadingBoundary`. After a match, the scan
// stops within the phrase, which holds a letter or digit.
const LEADING_BOUNDARY = `(?<!${BASE_CLASS}|${BASE_CLASS}${HYPHEN_CLASS})`
const TRAILING_BOUNDARY = `(?!${BASE_CLASS}|${HYPHEN_CLASS}${BASE_CLASS}|(?=\\p{M})(?<=\\p{L}\\p{M}*))`

/**
 * A keyword match before overlaps are settled; `alternative` indexes the matcher's longest-first phrases.
 * `start` and `end` are offsets in the note text, `subjectStart` the start in its NFC form.
 */
interface Candidate {
  readonly start: number
  readonly end: number
  readonly alternative: number
  readonly subjectStart: number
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
  /** The length of each alternative in whole characters (`characterCount`), which ranks overlaps (§20.16.1). */
  private readonly lengths: readonly number[] = []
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
    // Alternation tries longer phrases first, so the longest keyword wins at each position. Of two with as
    // many characters, the one with more code units tries first, so `1̃` is tried before `1` where both match.
    const measured = keywords.map((phrase) => ({ phrase, length: characterCount(phrase) }))
    measured.sort((first, second) => second.length - first.length || second.phrase.length - first.phrase.length)
    this.phrases = measured.map(({ phrase }) => phrase)
    this.lengths = measured.map(({ length }) => length)
    this.keys = this.phrases.map(keywordKey)
    const alternatives = new Map(this.keys.map((key, index) => [key, index]))
    this.prefixes = this.keys.map((key) => {
      const words = new WordReader(key)
      const shorter: number[] = []
      for (let end = 1; end < key.length; end += 1) {
        const index = words.insideWord(end) ? undefined : alternatives.get(key.slice(0, end))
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
    const form = composed(text)
    let words: WordReader | undefined
    const candidates: Candidate[] = []
    for (const match of form.subject.matchAll(this.pattern)) {
      words ??= new WordReader(form.subject)
      if (!words.leadingBoundary(match.index)) continue
      const alternative = match.findIndex((group, index) => index > 0 && group !== undefined) - 1
      // An occurrence covers the marks after its last character, so it never splits a keycap such as `1️⃣`.
      const end = afterMarks(form.subject, match.index + match[alternative + 1]!.length)
      candidates.push({
        start: form.textOffset(match.index, false),
        end: form.textOffset(end, true),
        alternative,
        subjectStart: match.index,
      })
    }
    const linked = overlapsExcluded(candidates, excluded)
    // Sorted by start, candidates overlap exactly when two consecutive ones do.
    const separate = candidates.every(
      (candidate, index) => !linked[index] && (index === 0 || candidates[index - 1]!.end <= candidate.start),
    )
    const occurrences = separate ? candidates : this.settle(text.length, form, candidates, linked, excluded)
    return occurrences.map(({ start, end, alternative }) => ({ start, end, key: this.keys[alternative]! }))
  }

  /**
   * Settles overlapping candidates: the longest keyword wins wherever it starts, and of two of equal length
   * the earlier one. A candidate that loses or reaches into an excluded range leaves its text to the shorter
   * keywords that also match where it starts and fit beside the winners.
   */
  private settle(
    textLength: number,
    form: Composed,
    primary: readonly Candidate[],
    primaryLinked: readonly boolean[],
    excluded: readonly DateTextRange[],
  ): readonly Candidate[] {
    const candidates: Candidate[] = []
    for (const candidate of primary) {
      candidates.push(candidate)
      for (const alternative of this.prefixes[candidate.alternative]!) {
        const end = this.prefixEnd(form.subject, candidate.subjectStart, alternative)
        if (end !== undefined) candidates.push({ ...candidate, end: form.textOffset(end, true), alternative })
      }
    }
    // Shorter keywords share their start with the longer one, so the list stays in start order.
    const linked = candidates.length === primary.length ? primaryLinked : overlapsExcluded(candidates, excluded)
    const ranked = candidates
      .filter((_, index) => !linked[index])
      .sort(
        (first, second) =>
          this.lengths[second.alternative]! - this.lengths[first.alternative]! || first.start - second.start,
      )
    const covered = new Uint8Array(textLength)
    const occurrences: Candidate[] = []
    for (const candidate of ranked) {
      if (covered.subarray(candidate.start, candidate.end).includes(1)) continue
      covered.fill(1, candidate.start, candidate.end)
      occurrences.push(candidate)
    }
    return occurrences.sort((first, second) => first.start - second.start)
  }

  /** Where `alternative` and the marks after it end in the NFC `subject` when it matches at `start`, if it does. */
  private prefixEnd(subject: string, start: number, alternative: number): number | undefined {
    let pattern = this.prefixPatterns.get(alternative)
    if (pattern === undefined) {
      pattern = new RegExp(`(?:${phrasePattern(this.phrases[alternative]!)})${TRAILING_BOUNDARY}`, 'iuy')
      this.prefixPatterns.set(alternative, pattern)
    }
    pattern.lastIndex = start
    const match = pattern.exec(subject)
    return match === null ? undefined : afterMarks(subject, start + match[0].length)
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
  const words = new WordReader(text)
  let from = Math.max(0, Math.min(start, end))
  let to = Math.min(text.length, Math.max(start, end))
  if (from === to) {
    if (!words.wordAt(from) && !words.insideWord(from + 1)) {
      if (words.wordBefore(from)) from -= characterBefore(text, from)!.length
      else return undefined
    }
    to = from + (characterAt(text, from)?.length ?? 1)
  }
  while (from > 0 && words.insideWord(from)) from -= 1
  while (to < text.length && words.insideWord(to)) to += 1
  return normalizeKeyword(text.slice(from, to))
}

export interface KeywordCompletion {
  readonly start: number
  readonly end: number
  readonly suggestions: readonly string[]
}

const WHITESPACE = /\s/u

/**
 * Keywords that the text before the caret begins, ignoring case, Unicode composition and whitespace runs
 * (§20.16.5). The fragment starts at a word boundary, has at least two characters and ends a word at the
 * caret. It stays on the caret's line and after every hyperlink, so accepting a keyword never replaces a
 * line break or link text; of the fragments that remain, the longest that begins a keyword wins.
 */
export function suggestKeywords(
  keywords: readonly string[],
  text: string,
  caret: number,
  links: readonly LinkRange[] = [],
): KeywordCompletion | undefined {
  if (keywords.length === 0 || caret <= 0 || caret > text.length) return undefined
  const words = new WordReader(text)
  if (!words.wordBefore(caret) || words.insideWord(caret)) return undefined
  if (links.some((link) => link.start < caret && link.end >= caret)) return undefined
  const keys = keywords.map((keyword) => [keyword, foldKeywordText(keyword)] as const)
  const longest = Math.max(...keys.map(([, key]) => key.length))
  const floor = Math.max(
    text.lastIndexOf('\n', caret - 1) + 1,
    ...links.filter((link) => link.end <= caret).map((link) => link.end),
  )
  let best: KeywordCompletion | undefined
  // The fragment's length with each whitespace run counted once, as it compares with keywords. Composition
  // shrinks text at most fourfold, as an NFD `ᾄ` shows, so a fragment longer than four times the longest
  // keyword is longer than any keyword once normalized. Within that bound, the normalized fragment decides.
  let collapsed = 0
  for (let start = caret - 1; start >= floor; start -= 1) {
    const continuesRun = WHITESPACE.test(text[start]!) && start + 1 < caret && WHITESPACE.test(text[start + 1]!)
    if (!continuesRun) collapsed += 1
    if (collapsed > longest * 4) break
    if (!words.wordAt(start) || words.insideWord(start)) continue
    const fragment = foldKeywordText(text.slice(start, caret).replace(/\s+/gu, ' '))
    // A fragment that starts further back only grows.
    if (fragment.length > longest) break
    if (characterCount(fragment) < 2) continue
    const suggestions = keys
      .filter(([, key]) => key.startsWith(fragment) && key !== fragment)
      .map(([keyword]) => keyword)
      .toSorted((first, second) => first.localeCompare(second))
    if (suggestions.length > 0) best = { start, end: caret, suggestions }
  }
  return best
}
