import { memo, useCallback, useContext } from 'react'
import { BranchActions } from './standard-actions'
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import type { TreeNode } from '../domain/document'
import { nodeFlagsLabel } from './node-flags'

/** A node whose whole text is this string is drawn as a horizontal line. */
const HORIZONTAL_RULE_TEXT = '---'

/**
 * Clears a document selection that pressing a fold control would leave highlighted, but keeps the caret or
 * selection of the focused editor: a fold change that leaves that editor displayed must not move its caret.
 */
function clearSelectionOutsideFocusedEditor(): void {
  const selection = globalThis.getSelection()
  if (selection === null || selection.rangeCount === 0) return
  const active = document.activeElement
  if (
    active instanceof HTMLElement &&
    active.matches('.node-input') &&
    active.contains(selection.anchorNode) &&
    active.contains(selection.focusNode)
  )
    return
  selection.removeAllRanges()
}

interface NodeRowProps {
  readOnly?: boolean
  lineNumber?: number | undefined
  node: TreeNode
  index: number
  depth?: number
  colorDepth?: number
  /** Whether no later visible row belongs to this row's parent. */
  guideEnd?: boolean
  renderInput: (node: TreeNode, label: string, imageCaretActive?: boolean) => ReactNode
  imageCaretActive?: boolean
  onActivate?: (node: TreeNode) => void
  onEnter?: (node: TreeNode) => void
  onToggleExpansion?: (node: TreeNode) => void
  expanded?: boolean
  onPointerDown?: (node: TreeNode, index: number, event: ReactPointerEvent<HTMLDivElement>) => void
  onPointerLeave?: (nodeId: string, event: ReactPointerEvent<HTMLDivElement>) => void
  rowRef?: (nodeId: string, element: HTMLDivElement | null) => void
  dragging?: boolean
  dropBefore?: boolean
  dropAfter?: boolean
  dropOn?: boolean
  dropLevel?: number | undefined
  focused?: boolean
  visualSelected?: boolean
  pinned?: boolean
  pinnedOffset?: number
}

export const NodeRow = memo(function NodeRow({
  readOnly = false,
  lineNumber,
  node,
  index,
  depth = 0,
  colorDepth = depth,
  guideEnd = false,
  renderInput,
  imageCaretActive = false,
  onActivate,
  onEnter,
  onToggleExpansion,
  expanded = false,
  onPointerDown,
  onPointerLeave,
  rowRef,
  dragging,
  dropBefore,
  dropAfter,
  dropOn,
  dropLevel,
  focused,
  visualSelected = false,
  pinned = false,
  pinnedOffset = 0,
}: NodeRowProps): React.JSX.Element {
  const attach = useCallback((element: HTMLDivElement | null) => rowRef?.(node.id, element), [node.id, rowRef])

  const hasChildren = node.children.length > 0
  const actions = useContext(BranchActions)
  const horizontalRule = node.text === HORIZONTAL_RULE_TEXT && node.attachment === undefined
  const enterClass = `node-enter-control${hasChildren ? ' node-enter-control-has-children' : ''}`
  const className = [
    pinned ? 'node-row node-row-pinned' : 'node-row',
    node.text.length === 0 && node.attachment !== undefined ? 'node-row-image-only' : '',
    horizontalRule ? 'node-row-rule' : '',
    horizontalRule && focused === true ? 'node-row-rule-active' : '',
    dragging ? 'node-row-dragging' : '',
    dropBefore ? 'node-row-drop-before' : '',
    dropAfter ? 'node-row-drop-after' : '',
    dropOn ? 'node-row-drop-on' : '',
    visualSelected ? 'node-row-visual-selected' : '',
  ]
    .filter(Boolean)
    .join(' ')
  const style: CSSProperties = {
    ...(pinned ? { top: pinnedOffset } : {}),
    '--row-depth': depth,
    ...(dropLevel === undefined ? {} : { '--drop-level': dropLevel }),
  } as CSSProperties

  return (
    <div
      className={className}
      data-depth={depth}
      data-color-depth={colorDepth}
      data-guide-end={guideEnd || undefined}
      data-has-attachment={node.attachment !== undefined}
      data-node-id={node.id}
      data-node-index={index}
      onClick={(event) => {
        if (node.text.length !== 0 || node.attachment === undefined) return
        const target = event.target
        if (
          target instanceof Element &&
          target.closest('.node-input, .node-enter-control, .node-disclosure-triangle, .attachment-button, a, button')
        )
          return
        onActivate?.(node)
      }}
      onPointerDown={onPointerDown && ((event) => onPointerDown(node, index, event))}
      onPointerLeave={onPointerLeave && ((event) => onPointerLeave(node.id, event))}
      ref={rowRef === undefined ? undefined : attach}
      style={style}
    >
      {visualSelected ? <span aria-hidden="true" className="node-selection" /> : null}
      {horizontalRule ? (
        <span aria-hidden="true" className="node-rule">
          <span className="node-rule-text">{node.text}</span>
          <span className="node-rule-tail" />
        </span>
      ) : null}
      {lineNumber === undefined ? null : (
        <span aria-hidden="true" className="line-number">
          {lineNumber}
        </span>
      )}
      {hasChildren && expanded ? <span aria-hidden="true" className="node-guide" /> : null}
      {focused ? <span aria-hidden="true" className="node-focus-marker" /> : null}
      {actions && (
        <>
          {!readOnly && <span className="branch-grip" title="Drag to move branch" aria-hidden="true" />}
          <button
            className="branch-more"
            type="button"
            aria-haspopup="menu"
            aria-label={`Actions for ${node.text || 'Untitled'}`}
            title="Branch actions"
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => actions(node.id, event.currentTarget)}
          >
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
              {[3, 8, 13].map((x) => (
                <circle key={x} cx={x} cy="8" r="1.35" />
              ))}
            </svg>
          </button>
        </>
      )}
      {onEnter === undefined || (readOnly && !hasChildren) ? (
        <span aria-hidden="true" className={enterClass} data-starred={node.starred} />
      ) : (
        <button
          aria-label={`Enter node ${index + 1}`}
          data-starred={node.starred}
          title={actions ? 'Open branch' : nodeFlagsLabel(node)}
          onContextMenu={
            actions
              ? (event) => {
                  event.preventDefault()
                  actions(node.id, event.currentTarget)
                }
              : undefined
          }
          className={enterClass}
          onClick={() => onEnter(node)}
          onMouseDown={(event) => {
            event.preventDefault()
            if (actions && (event.button === 2 || event.ctrlKey)) clearSelectionOutsideFocusedEditor()
            else globalThis.getSelection()?.removeAllRanges()
          }}
          onPointerDown={(event) => {
            event.preventDefault()
            if (actions && (event.button === 2 || event.ctrlKey)) clearSelectionOutsideFocusedEditor()
            else globalThis.getSelection()?.removeAllRanges()
          }}
          type="button"
        />
      )}
      {hasChildren ? (
        <button
          aria-expanded={expanded}
          aria-label={`${expanded ? 'Collapse' : 'Expand'} node ${index + 1}`}
          className="node-disclosure-triangle"
          onClick={() => onToggleExpansion?.(node)}
          onMouseDown={(event) => {
            event.preventDefault()
            clearSelectionOutsideFocusedEditor()
          }}
          onPointerDown={(event) => {
            event.preventDefault()
            clearSelectionOutsideFocusedEditor()
          }}
          type="button"
        />
      ) : null}
      {renderInput(node, `Node ${index + 1}`, imageCaretActive)}
    </div>
  )
})
