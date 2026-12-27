import type { Document, TreeNode } from '../domain/document'
import { mergeSearchMatches, prepareNodeSearch } from '../domain/node-search-query'
import {
  label,
  nodePresentation,
  parentPresentation,
  resultText,
  type NodeResult,
  type ParentPresentation,
  type SearchImageExcerpt,
} from './node-result'
import { searchScheduler, type SearchScheduler } from './search-scheduler'
import {
  nextOccurrence,
  occurrenceEnd,
  prepareSearch,
  scansNatively,
  searchText,
  type SearchPattern,
  type SearchWork,
  type TextMatch,
} from '../domain/text-search'

interface ImageEvidence {
  readonly node: TreeNode
  readonly text: string
  readonly range: TextMatch
  excerpt?: Pick<SearchImageExcerpt, 'text' | 'matches'>
}

/**
 * How a result matches, best first (PRODUCT.md §20.14.3): 1 its own text is the whole query, 2 the query occurs at a
 * word start, 3 every term occurs at a word start, 4 every term occurs in its own text, 5 a term matches only recognized
 * image text or an ancestor. Levels from 4 on are weak.
 */
type MatchLevel = 1 | 2 | 3 | 4 | 5
const firstWeakLevel = 4

interface RankedResult {
  readonly level: MatchLevel
  /** The length of the trimmed own text: a shorter text ranks first within a level. */
  readonly length: number
  readonly result: NodeResult
}

/** The results that share a parent within one section; the run takes the place of its best member. */
interface ResultRun {
  best: RankedResult
  readonly members: RankedResult[]
}

/** Sections: strong starred, weak starred, strong ordinary and weak ordinary results. */
const sectionCount = 4

function compareRank(left: RankedResult, right: RankedResult): number {
  return left.level - right.level || left.length - right.length
}

interface SearchFrame {
  readonly nodes: readonly TreeNode[]
  index: number
  readonly inherited: readonly number[]
  readonly inheritedImages?: readonly number[]
  /** The runs of this frame's nodes, by section, created with their first result. */
  runs?: (ResultRun | undefined)[]
}

function* firstMatch(work: SearchWork<TextMatch>): Generator<undefined, TextMatch | undefined> {
  for (const match of work) {
    if (match !== undefined) return match
    yield undefined
  }
}

function characterBoundary(text: string, offset: number): number {
  const low = text.charCodeAt(offset)
  const high = text.charCodeAt(offset - 1)
  return low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff ? offset - 1 : offset
}

function* imageExcerpt(
  image: ImageEvidence,
  node: TreeNode,
  terms: readonly SearchPattern[],
): Generator<undefined, SearchImageExcerpt> {
  const { text, range } = image
  if (image.excerpt === undefined) {
    const start = characterBoundary(text, Math.max(0, range.start - 24))
    const end = characterBoundary(text, Math.min(text.length, start + 96))
    const excerpt = text.slice(start, end)
    const leading = start > 0 ? '…' : ''
    let matches: TextMatch[] = [
      { start: range.start - start + leading.length, end: Math.min(range.end, end) - start + leading.length },
    ]
    for (const term of terms) {
      yield undefined
      const found: TextMatch[] = []
      for (const match of searchText(excerpt, term)) {
        yield undefined
        if (match !== undefined) {
          found.push({ start: match.start + leading.length, end: match.end + leading.length })
        }
      }
      if (found.length > 0) matches = yield* mergeSearchMatches(matches, found)
    }
    image.excerpt = {
      text: `${leading}${excerpt}${end < text.length ? '…' : ''}`,
      matches,
    }
  }
  return {
    ...image.excerpt,
    ...(image.node !== node ? { ancestor: label(image.node) } : node.text === '' ? { replacesTitle: true } : {}),
  }
}

const wordCharacter = /[\p{L}\p{N}\p{M}]/u
const lowercaseLetter = /\p{Ll}/u
const uppercaseLetter = /\p{Lu}/u

const separatorKind = 1
const uppercaseKind = 2
const lowercaseKind = 3
const otherWordKind = 4

// The kind of each character met so far, 0 while unknown. A broad query asks for it at almost every match, and the
// Unicode expressions took longer than the match itself. The table is 64 KiB and holds no document text.
const characterKinds = new Uint8Array(0x10000)

function characterKind(code: number): number {
  const known = code < characterKinds.length ? characterKinds[code]! : 0
  if (known !== 0) return known
  const character = String.fromCodePoint(code)
  const kind = lowercaseLetter.test(character)
    ? lowercaseKind
    : uppercaseLetter.test(character)
      ? uppercaseKind
      : wordCharacter.test(character)
        ? otherWordKind
        : separatorKind
  if (code < characterKinds.length) characterKinds[code] = kind
  return kind
}

function codePointBefore(text: string, offset: number): number {
  const low = text.charCodeAt(offset - 1)
  const high = low >= 0xdc00 && low <= 0xdfff && offset > 1 ? text.charCodeAt(offset - 2) : 0
  return high >= 0xd800 && high <= 0xdbff ? text.codePointAt(offset - 2)! : low
}

/**
 * A word starts the text, follows a character that is not a letter, digit or combining mark, or is an uppercase letter
 * after a lowercase one.
 */
function startsWord(text: string, offset: number): boolean {
  if (offset === 0) return true
  const before = codePointBefore(text, offset)
  const kind = characterKind(before)
  if (kind !== lowercaseKind) return kind === separatorKind
  return characterKind(text.codePointAt(offset)!) === uppercaseKind
}

/**
 * The ranking scans visit every occurrence: one at a word start may begin inside an earlier one, as `0.0` does in
 * `10.0.0.1`. In long texts they yield after each occurrence that does not settle the level, and in short ones they
 * count it, so dense matches inside words cannot fill a slice.
 */
const everyOccurrence = { overlapping: true }

/**
 * Work units of the traversal that one yielded number carries. Resuming the generator for every node and occurrence
 * cost more than matching them. The scheduler counts the units, so a slice stays as bounded as with single steps.
 */
const unitsPerStep = 64

/** The units of one native scan. It covers up to 512 characters without a checkpoint. */
function scanUnits(text: string): number {
  return 1 + (text.length >> 6)
}

/** The occurrence after the one at `start`, which may begin inside it. */
function followingOccurrence(text: string, term: SearchPattern, start: number): number {
  return nextOccurrence(text, term, start + (text.codePointAt(start)! > 0xffff ? 2 : 1))
}

/** Units done since the last yield. Native scans add to it, because a dense text can hold hundreds of occurrences. */
interface SearchEffort {
  units: number
}

/** The first occurrence at or after `start` that begins a word, or -1. `start` is an occurrence or -1. */
function wordStartFrom(text: string, term: SearchPattern, start: number, effort: SearchEffort): number {
  let at = start
  while (at >= 0 && !startsWord(text, at)) {
    effort.units++
    at = followingOccurrence(text, term, at)
  }
  return at
}

// A single term contains no spaces. Folding whitespace cannot affect a match or its
// word boundary. Keep the first offset for opening even if a later overlap ranks better.
function* longTextMatch(
  text: string,
  term: SearchPattern,
): Generator<undefined, { start: number; level: MatchLevel } | undefined> {
  let first: number | undefined
  for (const match of searchText(text, term, everyOccurrence)) {
    if (match !== undefined) {
      first ??= match.start
      if (startsWord(text, match.start)) {
        return { start: first, level: match.end - match.start === text.trim().length ? 1 : 2 }
      }
    }
    yield undefined
  }
  if (first !== undefined) return { start: first, level: 4 }
}

function* hasWordStartMatch(text: string, term: SearchPattern): Generator<undefined, boolean> {
  for (const match of searchText(text, term, everyOccurrence)) {
    if (match !== undefined && startsWord(text, match.start)) return true
    yield undefined
  }
  return false
}

/**
 * Level 1 when the node's own text is the whole query, 2 when the query occurs in it at a word start. Whitespace runs
 * count as one space and the ends are trimmed, with the smart case of the whole query. Image text and ancestors never
 * contribute.
 */
function* phraseLevel(text: string, phrase: SearchPattern): Generator<undefined, MatchLevel | undefined> {
  // Matching compares code points one to one, and a code point takes at least one UTF-16 unit.
  if (text.length < phrase.codes.length) return undefined
  const normalized = foldWhitespace(text)
  for (const match of searchText(normalized, phrase, everyOccurrence)) {
    if (match !== undefined) {
      if (match.start === 0 && match.end === normalized.length) return 1
      if (startsWord(normalized, match.start)) return 2
    }
    yield undefined
  }
  return undefined
}

/** Whitespace runs as one space and no whitespace at the ends. Most notes already read so and are not copied. */
function foldWhitespace(text: string): string {
  const trimmed = text.trim()
  return /\s\s|[^\S ]/u.test(trimmed) ? trimmed.replace(/\s+/gu, ' ') : trimmed
}

/** `matchLevel` for a text and a phrase that native scans cover; then they cover each of its shorter terms too. */
function shortTextLevel(
  text: string,
  terms: readonly SearchPattern[],
  phrase: SearchPattern,
  visibleTerms: number,
  insideWordTerms: readonly number[] | undefined,
  effort: SearchEffort,
): MatchLevel {
  if (visibleTerms < terms.length) return 5
  if (text.length >= phrase.codes.length) {
    const normalized = foldWhitespace(text)
    effort.units += scanUnits(normalized)
    const first = nextOccurrence(normalized, phrase, 0)
    if (first === 0 && occurrenceEnd(normalized, phrase, 0) === normalized.length) return 1
    if (wordStartFrom(normalized, phrase, first, effort) >= 0) return 2
  }
  for (const index of insideWordTerms ?? []) {
    const term = terms[index]!
    effort.units += scanUnits(text)
    if (wordStartFrom(text, term, nextOccurrence(text, term, 0), effort) < 0) return 4
  }
  return 3
}

/** `insideWordTerms` lists the terms whose first match in the own text starts inside a word. */
function* matchLevel(
  text: string,
  terms: readonly SearchPattern[],
  phrase: SearchPattern,
  visibleTerms: number,
  insideWordTerms: readonly number[] | undefined,
): Generator<undefined, MatchLevel> {
  if (visibleTerms < terms.length) return 5
  const level = yield* phraseLevel(text, phrase)
  if (level !== undefined) return level
  for (const index of insideWordTerms ?? []) {
    if (!(yield* hasWordStartMatch(text, terms[index]!))) return 4
  }
  return 3
}

/** A broad query builds one of these per note. Assigning the few fields present costs less than spreading them. */
function searchResult(
  node: TreeNode,
  { path, parentId, pathStruckMatches }: ParentPresentation,
  imageExcerpt: SearchImageExcerpt | undefined,
  firstMatch: number | undefined,
): NodeResult {
  const result: { -readonly [Key in keyof NodeResult]: NodeResult[Key] } = { id: node.id, text: resultText(node), path }
  if (parentId !== undefined) result.parentId = parentId
  if (pathStruckMatches !== undefined) result.pathStruckMatches = pathStruckMatches
  if (node.struckThrough || node.starred || node.attachment) Object.assign(result, nodePresentation(node))
  if (imageExcerpt !== undefined) result.imageExcerpt = imageExcerpt
  if (firstMatch !== undefined) result.firstMatch = firstMatch
  return result
}

/** Work done since the previous step: one unit, a number of units, or a whole ranking batch, which ends a slice. */
type SearchStep = undefined | number | 'pause'

export function* searchNodes(document: Document, query: string): Generator<SearchStep, readonly NodeResult[]> {
  const terms = yield* prepareNodeSearch(query)
  if (terms.length === 0) return []
  const normalized = foldWhitespace(query)
  const phrase = normalized.includes(' ') ? yield* prepareSearch(normalized, { nativeShortText: true }) : undefined
  const counts = terms.map(() => 0)
  const imageMatches = new Map<number, ImageEvidence[]>()
  let covered = 0
  const sections: ResultRun[][] = Array.from({ length: sectionCount }, () => [])
  const ancestors: TreeNode[] = []
  const stack: SearchFrame[] = [{ nodes: document.roots, index: 0, inherited: [] }]
  let parent: { frame: SearchFrame; presentation: ParentPresentation } | undefined
  const effort: SearchEffort = { units: 0 }
  function* removeImageMatches(indices: readonly number[]): Generator<undefined> {
    for (const index of indices) {
      yield undefined
      const matches = imageMatches.get(index)!
      matches.pop()
      if (matches.length === 0) imageMatches.delete(index)
    }
  }
  while (stack.length > 0) {
    effort.units++
    const frame = stack[stack.length - 1]!
    const node = frame.nodes[frame.index++]
    if (node === undefined) {
      stack.pop()
      ancestors.pop()
      if (frame.inheritedImages !== undefined) yield* removeImageMatches(frame.inheritedImages)
      for (const index of frame.inherited) {
        if (--counts[index]! === 0) covered--
        effort.units++
      }
      continue
    }
    const { text } = node
    const own: number[] = []
    let ownImages: number[] | undefined
    let ownImage: ImageEvidence | undefined
    // The earliest match of any term in the node's own text: where opening the result places the caret.
    let firstVisible: number | undefined
    let singleLevel: MatchLevel = 5
    let visibleTerms = 0
    let insideWordTerms: number[] | undefined
    const recognizedText = node.attachment?.searchText
    for (let index = 0; index < terms.length; index++) {
      // Checked per term, not per note: a pasted query can hold thousands, so one note alone may need several steps.
      if (effort.units >= unitsPerStep) {
        yield effort.units
        effort.units = 0
      }
      const term = terms[index]!
      const native = scansNatively(text, term)
      // A long term may finish a very short text before its first checkpoint, so it counts here too.
      effort.units += native ? scanUnits(text) : 1
      let start = -1
      if (native) {
        start = nextOccurrence(text, term, 0)
        if (start >= 0 && phrase === undefined) {
          const word = wordStartFrom(text, term, start, effort)
          singleLevel = word < 0 ? 4 : occurrenceEnd(text, term, word) - word === text.trim().length ? 1 : 2
        }
      } else if (phrase === undefined) {
        const match = yield* longTextMatch(text, term)
        if (match !== undefined) {
          start = match.start
          singleLevel = match.level
        }
      } else start = (yield* firstMatch(searchText(text, term)))?.start ?? -1
      if (start >= 0) {
        if (firstVisible === undefined || start < firstVisible) firstVisible = start
        visibleTerms++
        if (phrase !== undefined && !startsWord(text, start)) (insideWordTerms ??= []).push(index)
      } else {
        if (!recognizedText) continue
        const range = yield* firstMatch(searchText(recognizedText, term))
        if (range === undefined) continue
        const evidence = { node, text: recognizedText, range }
        const inherited = imageMatches.get(index)
        if (inherited === undefined) imageMatches.set(index, [evidence])
        else inherited.push(evidence)
        ownImages ??= []
        ownImages.push(index)
        ownImage ??= evidence
      }
      own.push(index)
      if (counts[index]!++ === 0) covered++
    }
    if (own.length > 0 && covered === terms.length) {
      let image = ownImage
      if (image === undefined) {
        for (const [index, evidence] of imageMatches) {
          yield undefined
          if (counts[index] !== evidence.length) continue
          image = evidence.at(-1)
          break
        }
      }
      // Consecutive hits under the same parent share the path.
      // Keep one projection, without retaining paths for unrelated branches or other queries.
      if (parent?.frame !== frame) parent = { frame, presentation: parentPresentation(ancestors) }
      let level = singleLevel
      if (phrase !== undefined) {
        level = scansNatively(text, phrase)
          ? shortTextLevel(text, terms, phrase, visibleTerms, insideWordTerms, effort)
          : yield* matchLevel(text, terms, phrase, visibleTerms, insideWordTerms)
      }
      const excerpt = image === undefined ? undefined : yield* imageExcerpt(image, node, terms)
      const result = searchResult(node, parent.presentation, excerpt, firstVisible)
      effort.units++
      const section = (node.starred ? 0 : 2) + (level < firstWeakLevel ? 0 : 1)
      addToRun(frame, sections[section]!, section, { level, length: text.trim().length, result })
    }
    if (node.children.length > 0) {
      ancestors.push(node)
      stack.push({
        nodes: node.children,
        index: 0,
        inherited: own,
        ...(ownImages === undefined ? {} : { inheritedImages: ownImages }),
      })
    } else {
      if (ownImages !== undefined) yield* removeImageMatches(ownImages)
      for (const index of own) {
        if (--counts[index]! === 0) covered--
        effort.units++
      }
    }
  }
  return yield* rankedResults(sections)
}

/** Runs and their members arrive in document order, so a stable sort keeps that order for equal ranks. */
function addToRun(frame: SearchFrame, runs: ResultRun[], section: number, ranked: RankedResult): void {
  frame.runs ??= []
  const run = frame.runs[section]
  if (run === undefined) {
    const created = { best: ranked, members: [ranked] }
    frame.runs[section] = created
    runs.push(created)
    return
  }
  if (compareRank(ranked, run.best) < 0) run.best = ranked
  run.members.push(ranked)
}

const unitsPerSlice = 8192
const nativeSortLimit = 1024
const rankingBatch = 8192

// Large sibling lists and parent groups usually contain many identical ranks.
// Sort only the distinct lengths at each level. Append ties in document order.
function* orderLargeGroup<T>(items: T[], rank: (item: T) => RankedResult): Generator<'pause', void> {
  const levels: Map<number, T[]>[] = []
  for (let index = 0; index < items.length; index++) {
    const item = items[index]!
    const { level, length } = rank(item)
    const lengths = (levels[level] ??= new Map<number, T[]>())
    const ties = lengths.get(length)
    if (ties === undefined) lengths.set(length, [item])
    else ties.push(item)
    if ((index + 1) % rankingBatch === 0) yield 'pause'
  }

  let index = 0
  for (const lengths of levels) {
    if (lengths === undefined) continue
    for (const length of [...lengths.keys()].sort((left, right) => left - right)) {
      for (const item of lengths.get(length)!) {
        items[index++] = item
        if (index % rankingBatch === 0) yield 'pause'
      }
    }
  }
}

function* rankedResults(sections: readonly ResultRun[][]): Generator<'pause', readonly NodeResult[]> {
  const ordered: NodeResult[] = []
  for (const runs of sections) {
    if (runs.length > nativeSortLimit) yield* orderLargeGroup(runs, (run) => run.best)
    else runs.sort((left, right) => compareRank(left.best, right.best))

    for (const run of runs) {
      if (run.members.length > nativeSortLimit) yield* orderLargeGroup(run.members, (member) => member)
      else if (run.members.length > 1) run.members.sort(compareRank)

      for (const member of run.members) {
        ordered.push(member.result)
        if (ordered.length % rankingBatch === 0) yield 'pause'
      }
    }
  }
  return ordered
}

/** Release obsolete snapshots immediately and yield between bounded batches of search work. */
export function runGlobalSearch(
  document: Document,
  query: string,
  publish: (results: readonly NodeResult[]) => void,
  scheduler: SearchScheduler = searchScheduler,
): () => void {
  let work: ReturnType<typeof searchNodes> | undefined = searchNodes(document, query)
  let cancel: (() => void) | undefined
  const run = (): void => {
    let units = 0
    while (units < unitsPerSlice && work !== undefined) {
      const result = work.next()
      if (result.done) {
        work = undefined
        publish(result.value)
        return
      }
      if (result.value === 'pause') break
      units += result.value ?? 1
    }
    if (work !== undefined) cancel = scheduler.schedule(run)
  }
  cancel = scheduler.schedule(run)
  return () => {
    cancel?.()
    work = undefined
  }
}
