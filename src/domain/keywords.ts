import type { Document, LinkRange } from './document-types'
import { characterBoundaries } from './text-characters'

/**
 * A letter, digit or underscore. A word is a run of them, each letter with the combining marks that follow it
 * (§20.16.1); a mark after anything else, such as the variation selector of an emoji or the keycap mark of
 * `1️⃣`, is no part of a word.
 */
const BASE = /[\p{L}\p{N}_]/u
const LETTER = /\p{L}/u
const MARK = /\p{M}/u
/** A hyphen-minus or U+2010 HYPHEN. Between two word characters it joins them into one word. */
const HYPHEN = /[-‐]/u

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

  /** Whether `offset` lies inside one word, so `Non-Vim` is one word (§20.16.1). */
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

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

/**
 * The representative of a character's class under Unicode simple case folding, which keywords compare by
 * (§20.16.1): `S`, `s` and `ſ` share one, as do `Σ`, `σ` and `ς` or `µ` and `μ`, while `ß` stays apart
 * from `ss` and `ı` from `i`. The lowercase of the uppercase represents a class where a case-insensitive
 * regular expression matches it with the character; otherwise the lowercase does, or the character itself.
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
 * Text as keywords compare it: Unicode NFC with each character case-folded, so identity and completion
 * agree (§20.16.1).
 */
export function foldKeywordText(text: string): string {
  const composed = text.normalize('NFC')
  if (PRINTABLE_ASCII.test(composed)) return composed.toLowerCase()
  let folded = ''
  for (const character of composed) folded += foldCharacter(character)
  return folded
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

/** The result of toggling a phrase: the changed document and the keyword added or removed, as stored. */
export interface KeywordToggle {
  readonly document: Document
  readonly keyword: string
  readonly added: boolean
}

/**
 * Adds the phrase, or removes the document's keyword with the same identity (§20.16.1). Returns undefined
 * when the phrase holds no letter or digit.
 */
export function toggleKeyword(document: Document, phrase: string): KeywordToggle | undefined {
  const normalized = normalizeKeyword(phrase)
  if (normalized === undefined) return undefined
  const key = foldKeywordText(normalized)
  const keywords = documentKeywords(document)
  const removed = keywords.find((keyword) => foldKeywordText(keyword) === key)
  if (removed === undefined) {
    return { document: { ...document, keywords: [...keywords, normalized] }, keyword: normalized, added: true }
  }

  const remaining = keywords.filter((keyword) => keyword !== removed)
  if (remaining.length > 0) return { document: { ...document, keywords: remaining }, keyword: removed, added: false }
  const rest = { ...document }
  delete rest.keywords
  return { document: rest, keyword: removed, added: false }
}

/**
 * The phrase that marking acts on (§20.16.1): a selection extended to whole words, or the word at a
 * collapsed caret, also one directly after a word.
 */
export function keywordPhraseAt(text: string, start: number, end: number): string | undefined {
  const words = new WordReader(text)
  let from = Math.max(0, Math.min(start, end))
  let to = Math.min(text.length, Math.max(start, end))
  if (from === to) {
    // Step over the whole character at the caret: one code unit would land inside a surrogate pair.
    if (!words.wordAt(from) && !words.insideWord(from + (characterAt(text, from)?.length ?? 1))) {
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
