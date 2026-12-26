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
import { prepareSearch, searchText, type SearchPattern, type SearchWork, type TextMatch } from '../domain/text-search'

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

function codePointBefore(text: string, offset: number): string {
  const low = text.charCodeAt(offset - 1)
  const high = offset > 1 ? text.charCodeAt(offset - 2) : 0
  return low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff
    ? text.slice(offset - 2, offset)
    : text.charAt(offset - 1)
}

/**
 * A word starts the text, follows a character that is not a letter, digit or combining mark, or is an uppercase letter
 * after a lowercase one.
 */
function startsWord(text: string, offset: number): boolean {
  if (offset === 0) return true
  const before = codePointBefore(text, offset)
  if (!wordCharacter.test(before)) return true
  return lowercaseLetter.test(before) && uppercaseLetter.test(String.fromCodePoint(text.codePointAt(offset)!))
}

/**
 * The ranking scans visit every occurrence: one at a word start may begin inside an earlier one, as `0.0` does in
 * `10.0.0.1`. They yield after each occurrence that does not settle the level, so dense matches inside words cannot
 * fill a slice.
 */
const everyOccurrence = { overlapping: true }

// A single term contains no spaces. Folding whitespace cannot affect a match or its
// word boundary. Keep the first offset for opening even if a later overlap ranks better.
function* singleTermMatch(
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
  const normalized = text.trim().replace(/\s+/gu, ' ')
  for (const match of searchText(normalized, phrase, everyOccurrence)) {
    if (match !== undefined) {
      if (match.start === 0 && match.end === normalized.length) return 1
      if (startsWord(normalized, match.start)) return 2
    }
    yield undefined
  }
  return undefined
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

// A scan step counts toward the scheduler's budget. A whole ranking batch ends a slice.
export function* searchNodes(document: Document, query: string): Generator<undefined | 'pause', readonly NodeResult[]> {
  const terms = yield* prepareNodeSearch(query)
  if (terms.length === 0) return []
  const normalized = query.trim().replace(/\s+/gu, ' ')
  const phrase = normalized.includes(' ') ? yield* prepareSearch(normalized, { nativeShortText: true }) : undefined
  const counts = terms.map(() => 0)
  const imageMatches = new Map<number, ImageEvidence[]>()
  let covered = 0
  const sections: ResultRun[][] = Array.from({ length: sectionCount }, () => [])
  const ancestors: TreeNode[] = []
  const stack: SearchFrame[] = [{ nodes: document.roots, index: 0, inherited: [] }]
  let parent: { frame: SearchFrame; presentation: ParentPresentation } | undefined
  function* removeImageMatches(indices: readonly number[]): Generator<undefined> {
    for (const index of indices) {
      yield undefined
      const matches = imageMatches.get(index)!
      matches.pop()
      if (matches.length === 0) imageMatches.delete(index)
    }
  }
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!
    const node = frame.nodes[frame.index++]
    if (node === undefined) {
      stack.pop()
      ancestors.pop()
      if (frame.inheritedImages !== undefined) yield* removeImageMatches(frame.inheritedImages)
      for (const index of frame.inherited) {
        if (--counts[index]! === 0) covered--
        yield undefined
      }
      continue
    }
    yield undefined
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
      yield undefined
      const term = terms[index]!
      const visible =
        phrase === undefined ? yield* singleTermMatch(node.text, term) : yield* firstMatch(searchText(node.text, term))
      if (visible !== undefined) {
        if (firstVisible === undefined || visible.start < firstVisible) firstVisible = visible.start
        visibleTerms++
        if ('level' in visible) singleLevel = visible.level
        else if (!startsWord(node.text, visible.start)) (insideWordTerms ??= []).push(index)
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
      const level =
        phrase === undefined ? singleLevel : yield* matchLevel(node.text, terms, phrase, visibleTerms, insideWordTerms)
      const excerpt = image === undefined ? undefined : yield* imageExcerpt(image, node, terms)
      const result: NodeResult = {
        id: node.id,
        text: resultText(node),
        ...parent.presentation,
        ...nodePresentation(node),
        ...(excerpt === undefined ? {} : { imageExcerpt: excerpt }),
        ...(firstVisible === undefined ? {} : { firstMatch: firstVisible }),
      }
      const section = (node.starred ? 0 : 2) + (level < firstWeakLevel ? 0 : 1)
      addToRun(frame, sections[section]!, section, { level, length: node.text.trim().length, result })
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
        yield undefined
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
    for (let step = 0; step < 8192 && work !== undefined; step++) {
      const result = work.next()
      if (result.done) {
        work = undefined
        publish(result.value)
        return
      }
      if (result.value === 'pause') break
    }
    if (work !== undefined) cancel = scheduler.schedule(run)
  }
  cancel = scheduler.schedule(run)
  return () => {
    cancel?.()
    work = undefined
  }
}
