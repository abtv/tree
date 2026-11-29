import type { MouseEvent, MouseEventHandler } from 'react'
import type { TreeNode } from '../domain/document'
import type { CaretMark } from './agenda-row-caret'
import { agendaDecorations } from './date-decorations'
import type { KeywordMatcher } from '../domain/keywords'
import { richTextHtml } from './editor-dom'
import { useSearchDecorations } from './search-decorations'
import { preventReadOnlyTextFocus } from './node-input-pointer-handlers'

export function AgendaSearchText({
  node,
  day,
  today,
  marks,
  query,
  currentMatch,
  context,
  onClick,
  isPrimary,
  keywords,
}: {
  node: TreeNode
  day: number
  today?: number | undefined
  marks: readonly CaretMark[]
  query: string
  currentMatch?: { start: number; end: number } | undefined
  context: boolean
  onClick: MouseEventHandler<HTMLElement>
  /** Whether a press holds the primary modifier, which makes a keyword occurrence open its keyword. */
  isPrimary: (event: MouseEvent<HTMLElement>) => boolean
  keywords?: KeywordMatcher | undefined
}): React.JSX.Element {
  const matches = useSearchDecorations(node.text, query)
  const decorations = [
    ...agendaDecorations(node, day, today, keywords),
    ...matches.map((match) =>
      currentMatch?.start === match.start && currentMatch.end === match.end
        ? { ...match, className: 'search-match search-match-current' }
        : match,
    ),
  ]
  return (
    <span
      className={`agenda-text${node.struckThrough ? ' agenda-text-struck' : ''}`}
      onClick={context ? undefined : onClick}
      onMouseDown={context ? undefined : (event) => preventReadOnlyTextFocus(event, isPrimary(event))}
      dangerouslySetInnerHTML={{ __html: richTextHtml(context ? { ...node, links: [] } : node, decorations, marks) }}
    />
  )
}
