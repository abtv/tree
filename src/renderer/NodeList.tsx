import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { ComponentPropsWithRef, CSSProperties, ReactNode } from 'react'
import type { TreeNode } from '../domain/document'
import {
  buildVisibleRows,
  findVisibleRowIndex,
  selectedSubtreeRowRange,
  type VisibleRow,
} from '../application/visible-rows'
import { NodeRow } from './NodeRow'
import { NOTE_SIZE_COMMAND, noteRowHeight } from './note-size'
import type { NodeDragCaretFreeze } from './drag-caret-freeze'
import { computeListWindow, shouldWindow, WINDOW_OVERSCAN, type ListWindow } from './list-window'
import {
  buildLayout,
  collectWindowIndices,
  EMPTY_HEIGHTS,
  EMPTY_LAYOUT,
  measureElement,
  measuredScrollDelta,
  pruneHeights,
  type LayoutState,
} from './node-list-layout'
import { DROP_LEVEL_STEP_PX, dropMarkerFor } from './node-drag'
import type { DropTarget } from '../application/drop-targets'
import {
  notifyViewportLayout,
  onViewportScroll,
  scrollViewportAfterMeasurement,
  SYNC_LIST_WINDOW,
  viewportBounds,
} from './scroll-viewport'
import { useNodeListDrag } from './use-node-list-drag'

interface EditableNodeListProps {
  readOnly?: false
  nodes: readonly TreeNode[]
  visibleRows?: readonly VisibleRow[]
  colorDepthOffset?: number
  renderInput: (node: TreeNode, label: string, imageCaretActive?: boolean) => ReactNode
  onActivate?: (node: TreeNode) => void
  onEnter: (node: TreeNode) => void
  onDrop: (nodeId: string, target: DropTarget) => void
  isExpanded?: ((nodeId: string) => boolean) | undefined
  onToggleExpansion?: ((node: TreeNode) => void) | undefined
  dragFreeze: NodeDragCaretFreeze
  focusedNodeId?: string | undefined
  /** The row whose attached image holds the Vim Normal caret. Only that row receives the state. */
  activeImageNodeId?: string | undefined
  structuralVersion?: number
  visualNodeSelection?: { anchorId: string; focusId: string } | undefined
  /** Whether no row drag may start, while persistence is locked. */
  locked?: boolean
  breadcrumbTargets?: ReadonlyMap<string | null, DropTarget> | undefined
  onBreadcrumbTarget?: ((parentId: string | null | undefined) => void) | undefined
}

interface ReadOnlyNodeListProps {
  readOnly: true
  visualNodeSelection?: EditableNodeListProps['visualNodeSelection']
  nodes: readonly TreeNode[]
  colorDepthOffset?: number
  isExpanded: (nodeId: string) => boolean
  onToggleExpansion: (node: TreeNode) => void
  onEnter: (node: TreeNode) => void
  focusedNodeId?: string | undefined
  renderText?: (node: TreeNode) => ReactNode
  windowIn?: () => HTMLElement | undefined
  visibleRows?: readonly VisibleRow[]
  structuralVersion?: number
}

const NEVER_EXPANDED = (): boolean => false
const renderReadOnlyText = (node: TreeNode): ReactNode => <span className="node-text">{node.text}</span>
const ignoreDrag = (): void => {}
const readOnlyDrag: NodeDragCaretFreeze = { begin: ignoreDrag, end: ignoreDrag }

/** Whether the parent's guide has no row to continue to below this one. */
function endsGuide(rows: readonly VisibleRow[], index: number): boolean {
  return (rows[index + 1]?.depth ?? 0) < rows[index]!.depth
}

export function NodeList(props: EditableNodeListProps | ReadOnlyNodeListProps): React.JSX.Element {
  if (!props.readOnly) return <WindowedNodeList {...props} />
  if (props.windowIn !== undefined) {
    return (
      <WindowedNodeList
        {...props}
        renderInput={(node) => (props.renderText ?? renderReadOnlyText)(node)}
        onDrop={ignoreDrag}
        dragFreeze={readOnlyDrag}
        locked
      />
    )
  }

  const {
    nodes,
    isExpanded,
    onToggleExpansion,
    onEnter,
    colorDepthOffset = 0,
    focusedNodeId,
    renderText = renderReadOnlyText,
  } = props
  const visibleRows = buildVisibleRows(nodes, isExpanded)

  return (
    <NodeListFrame>
      {visibleRows.map(({ node, depth }, index) => (
        <NodeRow
          readOnly
          key={node.id}
          node={node}
          index={index}
          depth={depth}
          guideEnd={endsGuide(visibleRows, index)}
          colorDepth={depth + colorDepthOffset}
          focused={node.id === focusedNodeId}
          expanded={isExpanded(node.id)}
          onEnter={onEnter}
          onToggleExpansion={onToggleExpansion}
          renderInput={(node) => renderText(node)}
        />
      ))}
    </NodeListFrame>
  )
}

function WindowedNodeList({
  readOnly = false,
  windowIn,
  nodes,
  visibleRows: suppliedVisibleRows,
  colorDepthOffset = 0,
  renderInput,
  onActivate,
  onEnter,
  onDrop,
  isExpanded = NEVER_EXPANDED,
  onToggleExpansion,
  dragFreeze,
  focusedNodeId,
  activeImageNodeId,
  structuralVersion = 0,
  visualNodeSelection,
  locked = false,
  breadcrumbTargets,
  onBreadcrumbTarget,
}: Omit<EditableNodeListProps, 'readOnly'> & {
  readOnly?: boolean
  windowIn?: () => HTMLElement | undefined
}): React.JSX.Element {
  const listRef = useRef<HTMLElement | null>(null)
  const heightsRef = useRef(new Map<string, number>())
  const observedElementsRef = useRef(new Map<string, HTMLElement>())
  const pendingMeasurementsRef = useRef(new Set<string>())
  const observerRef = useRef<ResizeObserver | undefined>(undefined)
  const widthRef = useRef(typeof globalThis.innerWidth === 'number' ? globalThis.innerWidth : 0)
  const [measureRevision, setMeasureRevision] = useState(0)
  const [estimatedHeight, setEstimatedHeight] = useState(noteRowHeight)
  const [measuredHeights, setMeasuredHeights] = useState<ReadonlyMap<string, number>>(EMPTY_HEIGHTS)
  const [measurementWindow, setMeasurementWindow] = useState<{ scrollTop: number; indices: readonly number[] }>({
    scrollTop: 0,
    indices: [],
  })
  const committedStructuralVersion = useRef(structuralVersion)
  const appliedCorrection = useRef<LayoutState['correction']>(undefined)
  const [viewport, setViewport] = useState({ start: 0, end: 0 })
  // The rendered, windowed, and measured row list is the flattened projection of `nodes` and every
  // expanded node's descendants (docs/PRODUCT.md §2.4), not `nodes` itself; a collapsed subtree still
  // costs exactly one row here regardless of its own size (`buildVisibleRows`).
  const visibleRows = suppliedVisibleRows ?? buildVisibleRows(nodes, isExpanded)
  const [layoutState, setLayoutState] = useState<LayoutState>(() => ({
    key: `initial:${visibleRows.length}`,
    layout: shouldWindow(visibleRows.length) ? buildLayout(visibleRows, EMPTY_HEIGHTS, estimatedHeight) : EMPTY_LAYOUT,
    structuralVersion,
    correction: undefined,
  }))
  const windowed = shouldWindow(visibleRows.length)

  useLayoutEffect(() => {
    const correction = layoutState.correction
    if (correction === undefined || appliedCorrection.current === correction) return
    appliedCorrection.current = correction
    scrollViewportAfterMeasurement(correction.delta, correction.beforeTop, windowIn?.())
    setLayoutState((current) => (current.correction === correction ? { ...current, correction: undefined } : current))
  }, [layoutState.correction, windowIn])

  const publishMeasurements = useCallback(() => {
    // External measurement publication is synchronous; layout effects also finish before input.
    setMeasurementWindow({
      scrollTop:
        windowIn?.()?.scrollTop ?? listRef.current?.closest('.scroll-viewport')?.scrollTop ?? globalThis.scrollY,
      indices: Array.from(observedElementsRef.current.values(), (element) => Number(element.dataset.nodeIndex)),
    })
    setMeasuredHeights(new Map(heightsRef.current))
    setMeasureRevision((revision) => revision + 1)
  }, [windowIn])

  const measureRow = useCallback((nodeId: string, element: HTMLElement | null) => {
    if (element === null) {
      const observed = observedElementsRef.current.get(nodeId)
      if (observed !== undefined) {
        observedElementsRef.current.delete(nodeId)
        pendingMeasurementsRef.current.delete(nodeId)
        observerRef.current?.unobserve(observed)
      }
      return
    }
    observedElementsRef.current.set(nodeId, element)
    pendingMeasurementsRef.current.add(nodeId)
    observerRef.current?.observe(element)
  }, [])

  // Editor refs project rich content while React attaches siblings. Read geometry only after
  // that stage, so each subsequent editor does not invalidate the previous row's layout read.
  // Run after every commit: draining pending refs cannot enqueue another measurement itself.
  useLayoutEffect(() => {
    let changed = false
    for (const nodeId of pendingMeasurementsRef.current) {
      const element = observedElementsRef.current.get(nodeId)
      if (element !== undefined)
        measureElement(
          nodeId,
          element,
          heightsRef.current,
          () => {
            changed = true
          },
          estimatedHeight,
        )
    }
    pendingMeasurementsRef.current.clear()
    if (changed) publishMeasurements()
  })

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver((entries) => {
      let changed = false
      for (const entry of entries) {
        const element = entry.target as HTMLElement
        const nodeId = element.dataset.nodeId
        if (nodeId === undefined) continue
        const borderBox = entry.borderBoxSize?.[0]
        const height = borderBox === undefined ? element.getBoundingClientRect().height : borderBox.blockSize
        if (height > 0 && heightsRef.current.get(nodeId) !== height) {
          heightsRef.current.set(nodeId, height)
          changed = true
        }
      }
      // Content growth must expand the scroll range before reveal observers run in this frame.
      if (changed) flushSync(publishMeasurements)
    })
    observerRef.current = observer
    observedElementsRef.current.forEach((element) => observer.observe(element))
    return () => {
      observer.disconnect()
      observerRef.current = undefined
    }
  }, [publishMeasurements])

  useEffect(() => {
    const onResize = (event: Event): void => {
      const width = globalThis.innerWidth
      if (widthRef.current === width && !(event instanceof CustomEvent && event.detail === true)) return
      widthRef.current = width
      heightsRef.current.clear()
      for (const id of observedElementsRef.current.keys()) pendingMeasurementsRef.current.add(id)
      flushSync(() => {
        setEstimatedHeight(noteRowHeight())
        publishMeasurements()
      })
    }
    globalThis.addEventListener('resize', onResize)
    globalThis.addEventListener(NOTE_SIZE_COMMAND, onResize)
    return () => {
      globalThis.removeEventListener('resize', onResize)
      globalThis.removeEventListener(NOTE_SIZE_COMMAND, onResize)
    }
  }, [publishMeasurements])

  const focusedIndex =
    windowed && focusedNodeId !== undefined && focusedNodeId !== visibleRows[0]?.parentId
      ? findVisibleRowIndex(visibleRows, focusedNodeId)
      : -1

  // Resolve the new offsets before committing its window. An effect would first commit a
  // window based on the previous (possibly empty) layout and remount still-visible editors.
  const layoutKey = `${structuralVersion}:${measureRevision}:${visibleRows.length}`
  if (layoutState.key !== layoutKey) {
    const layout = windowed
      ? buildLayout(visibleRows, measuredHeights, estimatedHeight, focusedIndex, measurementWindow.indices)
      : EMPTY_LAYOUT
    const compatible =
      windowed && layoutState.structuralVersion === structuralVersion && layoutState.layout.count === layout.count
    const pending = layoutState.correction?.delta ?? 0
    const delta = compatible ? measuredScrollDelta(layoutState.layout, layout, viewport.start) : -pending
    const correction = compatible ? pending + delta : 0
    if (delta !== 0) setViewport({ start: viewport.start + delta, end: viewport.end + delta })
    setLayoutState({
      key: layoutKey,
      layout,
      structuralVersion,
      correction:
        correction === 0
          ? undefined
          : {
              delta: correction,
              beforeTop: layoutState.correction?.beforeTop ?? measurementWindow.scrollTop,
            },
    })
  }

  useLayoutEffect(() => {
    if (committedStructuralVersion.current === structuralVersion) return
    pruneHeights(heightsRef.current, visibleRows)
    setMeasuredHeights((previous) => {
      if (previous.size === 0) return previous
      const next = new Map(previous)
      pruneHeights(next, visibleRows)
      return next.size === previous.size ? previous : next
    })
    committedStructuralVersion.current = structuralVersion
  }, [structuralVersion, visibleRows])

  const updateViewport = useCallback(() => {
    const element = listRef.current
    if (element === null) return
    const { top } = element.getBoundingClientRect()
    const bounds = viewportBounds(windowIn?.())
    const start = Math.max(0, bounds.top - top)
    const end = Math.max(0, bounds.bottom - top)
    setViewport((previous) => (previous.start === start && previous.end === end ? previous : { start, end }))
  }, [windowIn])

  useLayoutEffect(() => {
    if (!readOnly) notifyViewportLayout()
  }, [layoutState.key, measureRevision, readOnly, structuralVersion, windowed])

  // Native typing can move the viewport twice before the first scroll event. On a text
  // edit, align the sticky rows with the current scroll before Chromium reveals the caret.
  const editableWindow = windowed && !readOnly ? visibleRows : undefined
  useLayoutEffect(() => {
    // Revealing a grown row can scroll synchronously; anchor to that resulting position.
    // Keep the ordinary list ready for its first transition to a window too.
    updateViewport()
  }, [editableWindow, layoutState.key, measureRevision, readOnly, structuralVersion, updateViewport, windowed])

  useEffect(() => {
    // Commit the rows and their anchored offset together when native scroll is delivered.
    const list = listRef.current
    const sync = () => flushSync(updateViewport)
    const unsubscribe = onViewportScroll(sync, windowIn)
    list?.addEventListener(SYNC_LIST_WINDOW, sync)
    globalThis.addEventListener('resize', updateViewport)
    return () => {
      unsubscribe()
      list?.removeEventListener(SYNC_LIST_WINDOW, sync)
      globalThis.removeEventListener('resize', updateViewport)
    }
  }, [updateViewport, windowIn])

  const {
    freeze,
    dropIndex,
    dropLevel,
    dropRow,
    invalidDrop,
    onRowPointerDown,
    onRowPointerLeave,
    onListPointerMove,
    onListPointerUp,
    onListPointerCancel,
    onLostPointerCapture,
    onListClick,
    recomputeDropIndex,
  } = useNodeListDrag({
    rows: visibleRows,
    locked,
    listRef,
    observedElementsRef,
    onDrop,
    dragFreeze,
    breadcrumbTargets,
    onBreadcrumbTarget,
  })

  useLayoutEffect(() => {
    recomputeDropIndex()
  }, [recomputeDropIndex, layoutState.key, measureRevision, viewport])

  const layout = layoutState.layout
  const listWindow = windowed
    ? computeListWindow({
        count: visibleRows.length,
        offsets: layout.offsets,
        viewportStart: viewport.start,
        viewportEnd: viewport.end,
        overscan: WINDOW_OVERSCAN,
        focusedIndex: focusedIndex >= 0 ? focusedIndex : undefined,
      })
    : undefined
  const sourceIndex = freeze === undefined ? -1 : visibleRows.findIndex((row) => row.node.id === freeze.nodeId)
  const pinnedSourceIndex =
    listWindow !== undefined &&
    sourceIndex >= 0 &&
    sourceIndex !== listWindow.pinnedIndex &&
    (sourceIndex < listWindow.start || sourceIndex >= listWindow.end)
      ? sourceIndex
      : undefined
  const visualRange = selectedSubtreeRowRange(visibleRows, visualNodeSelection)
  const windowOffset = listWindow === undefined ? 0 : (layout.offsets[listWindow.start] ?? 0)
  const dropMarker = dropMarkerFor(
    freeze === undefined ? undefined : dropIndex,
    visibleRows.length,
    listWindow === undefined
      ? undefined
      : [...collectWindowIndices(listWindow), ...(pinnedSourceIndex === undefined ? [] : [pinnedSourceIndex])],
  )

  const renderRow = (
    node: TreeNode,
    depth: number,
    index: number,
    pinned = false,
    pinnedOffset = 0,
  ): React.JSX.Element => (
    <NodeRow
      readOnly={readOnly}
      depth={depth}
      guideEnd={endsGuide(visibleRows, index)}
      colorDepth={depth + colorDepthOffset}
      dragging={freeze?.nodeId === node.id}
      dropAfter={dropMarker?.index === index && !dropMarker.before}
      dropBefore={dropMarker?.index === index && dropMarker.before}
      dropLevel={dropMarker?.index === index ? dropLevel : undefined}
      dropOn={dropRow === index}
      expanded={isExpanded(node.id)}
      focused={focusedNodeId !== undefined && node.id === focusedNodeId}
      imageCaretActive={activeImageNodeId !== undefined && node.id === activeImageNodeId}
      visualSelected={visualRange !== undefined && index >= visualRange.start && index <= visualRange.end}
      index={index}
      key={node.id}
      node={node}
      {...(onActivate === undefined ? {} : { onActivate })}
      onEnter={onEnter}
      {...(onToggleExpansion === undefined ? {} : { onToggleExpansion })}
      {...(readOnly ? {} : { onPointerDown: onRowPointerDown, onPointerLeave: onRowPointerLeave })}
      pinned={pinned}
      pinnedOffset={pinnedOffset}
      renderInput={renderInput}
      rowRef={measureRow}
    />
  )

  return (
    <NodeListFrame
      windowed={listWindow !== undefined}
      invalidDrop={invalidDrop}
      data-window-start={listWindow === undefined ? undefined : viewport.start}
      onClickCapture={onListClick}
      onLostPointerCapture={onLostPointerCapture}
      onPointerCancel={onListPointerCancel}
      onPointerMove={onListPointerMove}
      onPointerUp={onListPointerUp}
      ref={listRef}
      style={listWindow === undefined ? undefined : { height: layout.total }}
    >
      <div
        style={{ position: 'relative', ...(listWindow === undefined ? {} : { top: windowOffset - viewport.start }) }}
      >
        {!readOnly && <DropZone index={0} start />}
        {listWindow === undefined
          ? visibleRows.map((row, index) => renderRow(row.node, row.depth, index))
          : renderWindowed(listWindow)}
        {!readOnly && <DropZone end index={visibleRows.length} />}
      </div>
    </NodeListFrame>
  )

  function renderWindowed(windowRange: ListWindow): ReactNode {
    const pinnedIndex = windowRange.pinnedIndex
    const pinnedRow = pinnedIndex === undefined ? undefined : visibleRows[pinnedIndex]
    const children: ReactNode[] = []
    for (let index = windowRange.start; index < windowRange.end; index += 1) {
      const row = visibleRows[index]
      if (row !== undefined) children.push(renderRow(row.node, row.depth, index))
    }
    if (pinnedIndex !== undefined && pinnedRow !== undefined) {
      children.push(
        renderRow(
          pinnedRow.node,
          pinnedRow.depth,
          pinnedIndex,
          true,
          (layout.offsets[pinnedIndex] ?? 0) - windowOffset,
        ),
      )
    }
    if (pinnedSourceIndex !== undefined) {
      const sourceRow = visibleRows[pinnedSourceIndex]!
      children.push(
        renderRow(
          sourceRow.node,
          sourceRow.depth,
          pinnedSourceIndex,
          true,
          (layout.offsets[pinnedSourceIndex] ?? 0) - windowOffset,
        ),
      )
    }
    return children
  }
}

function NodeListFrame({
  windowed = false,
  invalidDrop = false,
  style,
  children,
  ...sectionProps
}: ComponentPropsWithRef<'section'> & {
  windowed?: boolean
  invalidDrop?: boolean
}): React.JSX.Element {
  return (
    <section
      {...sectionProps}
      aria-label="Nodes"
      className={`node-list${windowed ? ' node-list-windowed' : ''}${invalidDrop ? ' node-list-drop-invalid' : ''}`}
      style={
        {
          ...style,
          '--row-indent': `var(--compact-row-indent, ${DROP_LEVEL_STEP_PX}px)`,
        } as CSSProperties
      }
    >
      <div className={`outline-content${windowed ? ' node-list-window-anchor' : ''}`}>{children}</div>
    </section>
  )
}

function DropZone({
  end = false,
  index,
  start = false,
}: {
  end?: boolean
  index: number
  start?: boolean
}): React.JSX.Element {
  return (
    <div
      aria-label={`Drop position ${index + 1}`}
      className={`drop-zone${start ? ' drop-zone-start' : ''}${end ? ' drop-zone-end' : ''}${start || end ? ' drop-zone-edge' : ''}`}
    />
  )
}
