import type { Document, TreeNode } from '../domain/document'
import { mergeSearchMatches, prepareNodeSearch } from '../domain/node-search-query'
import {
  completionPath,
  label,
  nodePresentation,
  pathText,
  resultText,
  type NodeResult,
  type SearchImageExcerpt,
} from './node-result'
import { searchScheduler, type SearchScheduler } from './search-executor'
import { searchKeywords, withKeywordResults, type SearchResult } from './keyword-search'
import { prepareSearch, searchText, type SearchPattern, type SearchWork, type TextMatch } from '../domain/text-search'

interface ImageEvidence {
  readonly node: TreeNode
  readonly text: string
  readonly range: TextMatch
  excerpt?: Pick<SearchImageExcerpt, 'text' | 'matches'>
}

interface SearchFrame {
  readonly nodes: readonly TreeNode[]
  index: number
  readonly inherited: readonly number[]
  readonly inheritedImages?: readonly number[]
}

type ParentPresentation = Pick<NodeResult, 'path' | 'parentId' | 'pathStruckMatches'>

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

function parentPresentation(ancestors: readonly TreeNode[]): ParentPresentation {
  return {
    path: ancestors.length === 0 ? null : pathText(ancestors),
    ...completionPath(ancestors),
  }
}

/**
 * Whether the node's own text is the whole query: whitespace runs count as one space and the ends are trimmed,
 * with the smart case of the query. Image text and ancestors never make a full match.
 */
function* isFullMatch(text: string, phrase: SearchPattern): Generator<undefined, boolean> {
  // Matching compares code points one to one, and a code point takes at least one UTF-16 unit.
  if (text.length < phrase.codes.length) return false
  const normalized = text.trim().replace(/\s+/gu, ' ')
  const match = yield* firstMatch(searchText(normalized, phrase))
  return match !== undefined && match.start === 0 && match.end === normalized.length
}

export function* searchNodes(document: Document, query: string): Generator<undefined, readonly NodeResult[]> {
  const terms = yield* prepareNodeSearch(query)
  if (terms.length === 0) return []
  const phrase = yield* prepareSearch(query.trim().replace(/\s+/gu, ' '), { nativeShortText: true })
  const counts = terms.map(() => 0)
  const imageMatches = new Map<number, ImageEvidence[]>()
  let covered = 0
  // Full matches lead their own group: marked, starred and ordinary nodes keep that order.
  const markedFull: NodeResult[] = []
  const markedResults: NodeResult[] = []
  const starredFull: NodeResult[] = []
  const starredResults: NodeResult[] = []
  const fullResults: NodeResult[] = []
  const results: NodeResult[] = []
  const ancestors: TreeNode[] = []
  const days = document.agendaDays ?? []
  const dayIds = new Set(days.map((day) => day.id))
  const roots = days.length === 0 ? document.roots : [...document.roots, ...days]
  const stack: SearchFrame[] = [{ nodes: roots, index: 0, inherited: [] }]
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
    const recognizedText = node.attachment?.searchText
    for (let index = 0; index < terms.length; index++) {
      yield undefined
      const term = terms[index]!
      const visible = (yield* firstMatch(searchText(node.text, term))) !== undefined
      if (!visible) {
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
    if (own.length > 0 && covered === terms.length && !dayIds.has(node.id)) {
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
      const full = yield* isFullMatch(node.text, phrase)
      let matches = results
      if (node.marked) matches = full ? markedFull : markedResults
      else if (node.starred) matches = full ? starredFull : starredResults
      else if (full) matches = fullResults
      const excerpt = image === undefined ? undefined : yield* imageExcerpt(image, node, terms)
      matches.push({
        id: node.id,
        text: resultText(node),
        ...parent.presentation,
        ...nodePresentation(node),
        ...(excerpt === undefined ? {} : { imageExcerpt: excerpt }),
      })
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
  return markedFull.length === 0 &&
    markedResults.length === 0 &&
    starredFull.length === 0 &&
    starredResults.length === 0 &&
    fullResults.length === 0
    ? results
    : markedFull.concat(markedResults, starredFull, starredResults, fullResults, results)
}

/** Release obsolete snapshots immediately and yield between bounded batches of search work. */
export function runGlobalSearch(
  document: Document,
  query: string,
  publish: (results: readonly SearchResult[]) => void,
  scheduler: SearchScheduler = searchScheduler,
): () => void {
  function* search(): Generator<undefined, readonly SearchResult[]> {
    const nodes = yield* searchNodes(document, query)
    const keywords = yield* searchKeywords(document.keywords, query)
    return withKeywordResults(nodes, keywords)
  }
  let work: ReturnType<typeof search> | undefined = search()
  let cancel: (() => void) | undefined
  const run = (): void => {
    for (let step = 0; step < 8192 && work !== undefined; step++) {
      const result = work.next()
      if (result.done) {
        work = undefined
        publish(result.value)
        return
      }
    }
    if (work !== undefined) cancel = scheduler.schedule(run)
  }
  cancel = scheduler.schedule(run)
  return () => {
    cancel?.()
    work = undefined
  }
}
