import type { TreeNode } from '../domain/document'
import type { KeywordMatcher, KeywordRange } from '../domain/keywords'
import type { TextMatch } from '../domain/text-search'

export interface SearchImageExcerpt {
  readonly text: string
  readonly matches: readonly TextMatch[]
  readonly ancestor?: string
  readonly replacesTitle?: true
}

/** One node as Search lists it: its text, parent path and presentation flags. */
export interface NodeResult {
  readonly id: string
  readonly text: string
  readonly path: string | null
  readonly parentId?: string
  readonly struckThrough?: true
  readonly starred?: true
  readonly marked?: true
  readonly pathStruckMatches?: readonly TextMatch[]
  readonly imageExcerpt?: SearchImageExcerpt
  /** The node's image, so Search can show a thumbnail; its natural size reserves the thumbnail box. */
  readonly attachment?: { readonly id: string; readonly width?: number; readonly height?: number }
}

const LABEL_LENGTH = 160
const PATH_SEPARATOR = ' › '

export function label(node: TreeNode): string {
  const text = node.text.slice(0, LABEL_LENGTH).replace(/\s+/g, ' ').trim()
  return text || (node.attachment === undefined ? 'Empty node' : 'Image')
}

/** The path text of these ancestors: their compact labels in order, as Search, Agenda and a keyword view show it. */
export function pathText(ancestors: readonly TreeNode[]): string {
  return ancestors.map(label).join(PATH_SEPARATOR)
}

/** The position in the compact label of each offset in the node text that the label shows. */
function labelOffsets(text: string): readonly number[] {
  const shown = text.slice(0, LABEL_LENGTH)
  // The trimmed leading whitespace run would have collapsed to one character.
  const leading = /^\s/.test(shown) ? 1 : 0
  const offsets: number[] = []
  let position = 0
  let previousSpace = false
  // UTF-16 offsets, like keyword ranges; whitespace is never half of a surrogate pair.
  for (let index = 0; index < shown.length; index += 1) {
    offsets.push(Math.max(0, position - leading))
    const space = /\s/.test(shown[index]!)
    if (!space || !previousSpace) position += 1
    previousSpace = space
  }
  offsets.push(position - leading)
  return offsets
}

export function resultText(node: TreeNode): string {
  return node.text || label(node)
}

/** Completion ranges use the same compact labels and separators as search paths. */
export function completionPath(ancestors: readonly TreeNode[]): Pick<NodeResult, 'parentId' | 'pathStruckMatches'> {
  const pathStruckMatches: TextMatch[] = []
  let offset = 0
  for (const ancestor of ancestors) {
    const length = label(ancestor).length
    if (ancestor.struckThrough) pathStruckMatches.push({ start: offset, end: offset + length })
    offset += length + PATH_SEPARATOR.length
  }
  return {
    ...(ancestors.length > 0 ? { parentId: ancestors[ancestors.length - 1]!.id } : {}),
    ...(pathStruckMatches.length > 0 ? { pathStruckMatches } : {}),
  }
}

/**
 * Keyword occurrences in a path built from these ancestors. Each ancestor contributes the occurrences
 * it shows itself, outside its hyperlinks, placed at its compact label; one the label cuts off is left out.
 * The occurrences are the ones the node shows in Tree, cached per node by the matcher.
 */
export function pathKeywords(ancestors: readonly TreeNode[], matcher: KeywordMatcher): readonly KeywordRange[] {
  const ranges: KeywordRange[] = []
  let offset = 0
  for (const ancestor of ancestors) {
    const occurrences = matcher.nodeKeywords(ancestor)
    // Occurrences are in text order, so the first one the label cuts off ends the walk.
    const shown = occurrences.findIndex(({ end }) => end > LABEL_LENGTH)
    if (shown !== 0 && occurrences.length > 0) {
      const offsets = labelOffsets(ancestor.text)
      for (const { start, end, key } of shown < 0 ? occurrences : occurrences.slice(0, shown)) {
        ranges.push({ start: offset + offsets[start]!, end: offset + offsets[end]!, key })
      }
    }
    offset += label(ancestor).length + PATH_SEPARATOR.length
  }
  return ranges
}

export function nodePresentation(
  node: TreeNode,
): Pick<NodeResult, 'struckThrough' | 'starred' | 'marked' | 'attachment'> {
  return {
    ...(node.struckThrough ? { struckThrough: true as const } : {}),
    ...(node.starred ? { starred: true as const } : {}),
    ...(node.marked ? { marked: true as const } : {}),
    ...(node.attachment === undefined
      ? {}
      : {
          attachment: {
            id: node.attachment.id,
            ...(node.attachment.width === undefined ? {} : { width: node.attachment.width }),
            ...(node.attachment.height === undefined ? {} : { height: node.attachment.height }),
          },
        }),
  }
}

export function completionPresentation(node: TreeNode, ancestors: readonly TreeNode[]): Partial<NodeResult> {
  return { ...completionPath(ancestors), ...nodePresentation(node) }
}
