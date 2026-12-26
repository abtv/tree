import type { TreeNode } from '../domain/document'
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
  readonly pathStruckMatches?: readonly TextMatch[]
  readonly imageExcerpt?: SearchImageExcerpt
  /** Where the earliest query match starts in the node's own text; absent when only other text matched. */
  readonly firstMatch?: number
  /** The node's image, so Search can show a thumbnail; its natural size reserves the thumbnail box. */
  readonly attachment?: { readonly id: string; readonly width?: number; readonly height?: number }
}

const LABEL_LENGTH = 160
const PATH_SEPARATOR = ' › '

export function label(node: TreeNode): string {
  const text = node.text.slice(0, LABEL_LENGTH).replace(/\s+/g, ' ').trim()
  return text || (node.attachment === undefined ? 'Empty node' : 'Image')
}

export function resultText(node: TreeNode): string {
  return node.text || label(node)
}

export type ParentPresentation = Pick<NodeResult, 'path' | 'parentId' | 'pathStruckMatches'>

/** Build the path and its completion ranges from the same compact labels. */
export function parentPresentation(ancestors: readonly TreeNode[]): ParentPresentation {
  const parent = ancestors.at(-1)
  if (parent === undefined) return { path: null }

  let path = ''
  const pathStruckMatches: TextMatch[] = []
  for (const ancestor of ancestors) {
    if (path) path += PATH_SEPARATOR
    const start = path.length
    path += label(ancestor)
    if (ancestor.struckThrough) pathStruckMatches.push({ start, end: path.length })
  }
  return {
    path,
    parentId: parent.id,
    ...(pathStruckMatches.length > 0 ? { pathStruckMatches } : {}),
  }
}

export function nodePresentation(node: TreeNode): Pick<NodeResult, 'struckThrough' | 'starred' | 'attachment'> {
  return {
    ...(node.struckThrough ? { struckThrough: true as const } : {}),
    ...(node.starred ? { starred: true as const } : {}),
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
