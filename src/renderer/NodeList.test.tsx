// @vitest-environment jsdom

import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { StrictMode, type ReactNode } from 'react'
import type { TreeNode } from '../domain/document'
import './test/setup'
import { NodeList } from './NodeList'
import { EDGE_SCROLL_STEP, ROW_HEIGHT_ESTIMATE, WINDOWING_THRESHOLD } from './list-window'
import { HOLD_ACTIVATION_MS } from './node-drag'
import type { DropTarget } from '../application/drop-targets'
import { LocationBar } from './LocationBar'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const nodes: TreeNode[] = [
  { id: 'a', text: 'A', children: [] },
  { id: 'b', text: 'B', children: [] },
]

function buildNodes(count: number): TreeNode[] {
  return Array.from({ length: count }, (_, index) => ({ id: `n${index}`, text: `Text ${index}`, children: [] }))
}

function rect(top: number, height = ROW_HEIGHT_ESTIMATE): DOMRect {
  return {
    top,
    height,
    bottom: top + height,
    left: 0,
    right: 600,
    width: 600,
    x: 0,
    y: top,
    toJSON: () => ({}),
  } as DOMRect
}

function mockRowRects(originTop = 0, height = ROW_HEIGHT_ESTIMATE): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const index = this.dataset.nodeIndex
    if (index === undefined) return rect(originTop, height)
    return rect(originTop + Number(index) * height, height)
  })
}

// @requirement PRODUCT.md §20.1
it('measures mounted rows after every editor has attached its content', () => {
  const attached = new Set<string>()
  const incomplete: string[] = []
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('node-row') && attached.size !== nodes.length) incomplete.push(this.dataset.nodeId!)
    return rect(0)
  })

  renderRows({
    renderInput: (node, label) => (
      <textarea
        aria-label={label}
        readOnly
        value={node.text}
        ref={(element) => {
          if (element !== null) attached.add(node.id)
          else attached.delete(node.id)
        }}
      />
    ),
  })

  expect(incomplete).toEqual([])
})

class TestResizeObserver {
  static instances: TestResizeObserver[] = []

  constructor(private readonly callback: ResizeObserverCallback) {
    TestResizeObserver.instances.push(this)
  }

  observe = vi.fn<(target: Element) => void>()
  unobserve = vi.fn<(target: Element) => void>()
  disconnect = vi.fn<() => void>()

  trigger(entries: ResizeObserverEntry[]): void {
    act(() => this.callback(entries, this as unknown as ResizeObserver))
  }
}

function resizeEntry(target: Element, blockSize?: number): ResizeObserverEntry {
  return {
    target,
    borderBoxSize: blockSize === undefined ? [] : [{ blockSize, inlineSize: 600 }],
    contentBoxSize: [],
    devicePixelContentBoxSize: [],
    contentRect: rect(0),
  } as unknown as ResizeObserverEntry
}

interface RenderOptions {
  breadcrumbTargets?: ReadonlyMap<string | null, DropTarget>
  onBreadcrumbTarget?: (parentId: string | null | undefined) => void
  focusedNodeId?: string | undefined
  locked?: boolean
  list?: TreeNode[]
  renderInput?: (node: TreeNode, label: string) => ReactNode
  visualNodeSelection?: { anchorId: string; focusId: string } | undefined
  isExpanded?: (nodeId: string) => boolean
  onToggleExpansion?: (node: TreeNode) => void
}

// @requirement PRODUCT.md §20.2.23
it.each([false, true])(
  'highlights the final selected subtree through its last visible descendant (reverse: %s)',
  (reverse) => {
    const list: TreeNode[] = [
      { id: 'a', text: 'A', children: [] },
      {
        id: 'b',
        text: 'B',
        children: [{ id: 'child', text: 'Child', children: [{ id: 'last', text: 'Last', children: [] }] }],
      },
      { id: 'outside', text: 'Outside', children: [] },
    ]
    const { container } = renderRows({
      list,
      isExpanded: () => true,
      visualNodeSelection: { anchorId: reverse ? 'b' : 'a', focusId: reverse ? 'a' : 'b' },
    })

    expect(
      [...container.querySelectorAll('.node-row-visual-selected')].map((row) => (row as HTMLElement).dataset.nodeId),
    ).toEqual(['a', 'b', 'child', 'last'])
  },
)

type StubDragFreeze = {
  begin: Mock<(nodeId: string, pointerId: number) => void>
  end: Mock<(pointerId?: number) => void>
}

function stubDragFreeze(): StubDragFreeze {
  return {
    begin: vi.fn<(nodeId: string, pointerId: number) => void>(),
    end: vi.fn<(pointerId?: number) => void>(),
  }
}

function renderRows(
  options: RenderOptions = {},
  onMove = vi.fn(),
): ReturnType<typeof render> & { onMove: typeof onMove; dragFreeze: StubDragFreeze } {
  const list = options.list ?? nodes
  const dragFreeze = stubDragFreeze()
  const view = render(
    <NodeList
      breadcrumbTargets={options.breadcrumbTargets}
      onBreadcrumbTarget={options.onBreadcrumbTarget}
      dragFreeze={dragFreeze}
      focusedNodeId={options.focusedNodeId}
      isExpanded={options.isExpanded}
      locked={options.locked === true}
      nodes={list}
      renderInput={
        options.renderInput ??
        ((node, label) => <textarea aria-label={label} className="node-input" readOnly value={node.text} />)
      }
      onEnter={() => undefined}
      onDrop={onMove}
      onToggleExpansion={options.onToggleExpansion}
      visualNodeSelection={options.visualNodeSelection}
    />,
  )
  return { ...view, onMove, dragFreeze }
}

function pointerDownAt(target: Element, clientY: number, init: Partial<PointerEventInit> = {}): void {
  fireEvent.pointerDown(target, {
    pointerId: 1,
    button: 0,
    isPrimary: true,
    pointerType: 'mouse',
    clientX: 100,
    clientY,
    ...init,
  })
}

function activate(target: Element, clientY: number): void {
  pointerDownAt(target, clientY)
  act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS))
}

function pointerMoveAt(target: Element, clientY: number, clientX = 100): void {
  fireEvent.pointerMove(target, { pointerId: 1, clientX, clientY })
}

function pointerUpAt(target: Element, clientY: number, clientX = 100): void {
  fireEvent.pointerUp(target, { pointerId: 1, clientX, clientY })
}

function rowElements(container: HTMLElement): Element[] {
  return Array.from(container.querySelectorAll('.node-row'))
}

describe('NodeList', () => {
  it.each(['release', 'cancel', 'invalid'])(
    'handles outside-list %s when native pointer capture is unavailable',
    (ending) => {
      vi.useFakeTimers()
      mockRowRects(40)
      render(<LocationBar path={[nodes[0]!]} currentParentId="a" onNavigate={() => undefined} />)
      const toolbar = document.querySelector<HTMLElement>('.location-bar')!
      vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(rect(0, 30))
      const root = screen.getByRole('button', { name: 'Top level' })
      vi.spyOn(root, 'getBoundingClientRect').mockReturnValue({ ...rect(0, 30), right: 150 } as DOMRect)
      const onBreadcrumbTarget = vi.fn()
      const { container, onMove } = renderRows({
        breadcrumbTargets: new Map(ending === 'invalid' ? [] : [[null, { parentId: null, index: 2 }]]),
        onBreadcrumbTarget,
      })

      activate(rowElements(container)[0]!, 50)
      pointerMoveAt(root, 15)

      expect(onBreadcrumbTarget).toHaveBeenLastCalledWith(ending === 'invalid' ? undefined : null)

      if (ending === 'cancel') fireEvent.pointerCancel(root, { pointerId: 1 })
      else pointerUpAt(root, 15)

      if (ending === 'release') expect(onMove).toHaveBeenCalledExactlyOnceWith('a', { parentId: null, index: 2 })
      else expect(onMove).not.toHaveBeenCalled()

      if (ending === 'release') {
        const click = createEvent.click(rowElements(container)[0]!)

        fireEvent(rowElements(container)[0]!, click)

        expect(click.defaultPrevented).toBe(false)
      }

      expect(onBreadcrumbTarget).toHaveBeenLastCalledWith(undefined)
    },
  )
  it.each(['release', 'escape', 'cancel', 'lost', 'blur', 'lock', 'missing'])(
    'clears a breadcrumb projection on %s',
    (ending) => {
      vi.useFakeTimers()
      mockRowRects(40)
      render(<LocationBar path={[nodes[0]!]} currentParentId="a" onNavigate={() => undefined} />)
      const toolbar = document.querySelector<HTMLElement>('.location-bar')!
      vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(rect(0, 30))
      const root = screen.getByRole('button', { name: 'Top level' })
      vi.spyOn(root, 'getBoundingClientRect').mockReturnValue({ ...rect(0, 30), right: 150 } as DOMRect)
      const onBreadcrumbTarget = vi.fn()
      const { container, onMove, rerender, dragFreeze } = renderRows({
        breadcrumbTargets: new Map([[null, { parentId: null, index: 2 }]]),
        onBreadcrumbTarget,
      })
      const row = rowElements(container)[0]!

      activate(row, 50)
      pointerMoveAt(row, 1)

      expect(onBreadcrumbTarget).toHaveBeenLastCalledWith(null)
      expect(container.querySelector('.node-row-drop-before, .node-row-drop-on')).toBeNull()

      if (ending === 'release') pointerUpAt(row, 1)
      if (ending === 'escape') fireEvent.keyDown(window, { key: 'Escape' })
      if (ending === 'cancel') fireEvent.pointerCancel(row, { pointerId: 1 })
      if (ending === 'lost') fireEvent.lostPointerCapture(row, { pointerId: 1 })
      if (ending === 'blur') fireEvent.blur(window)
      if (ending === 'lock' || ending === 'missing')
        rerender(
          <NodeList
            dragFreeze={dragFreeze}
            nodes={ending === 'missing' ? [] : nodes}
            locked={ending === 'lock'}
            renderInput={() => null}
            onDrop={onMove}
            onEnter={() => undefined}
            onBreadcrumbTarget={onBreadcrumbTarget}
          />,
        )

      expect(onBreadcrumbTarget).toHaveBeenLastCalledWith(undefined)
      if (ending === 'release') expect(onMove).toHaveBeenCalledWith('a', { parentId: null, index: 2 })
      else expect(onMove).not.toHaveBeenCalled()
    },
  )
  it('does not render a range when a Visual endpoint is no longer displayed', () => {
    const { container } = renderRows({ visualNodeSelection: { anchorId: 'missing', focusId: 'b' } })

    expect(container.querySelectorAll('.node-row-visual-selected')).toHaveLength(0)
  })

  it('renders edge drop targets at both list edges', () => {
    const { container } = renderRows()

    expect(container.querySelector('.drop-zone-start')).toHaveClass('drop-zone-edge')
    expect(container.querySelector('.drop-zone-end')).toHaveClass('drop-zone-edge')
  })

  it('enters a childless node when its circular indicator is clicked', () => {
    const onEnter = vi.fn()
    const { getByRole } = render(
      <NodeList
        dragFreeze={stubDragFreeze()}
        nodes={nodes}
        renderInput={(node, label) => <span>{`${label}:${node.text}`}</span>}
        onEnter={onEnter}
        onDrop={() => undefined}
      />,
    )

    fireEvent.click(getByRole('button', { name: 'Enter node 1' }))

    expect(onEnter).toHaveBeenCalledWith(nodes[0])
  })

  it('distinguishes leaf and child-bearing indicators while entering both', () => {
    const parentNode: TreeNode = { id: 'p', text: 'Parent', children: [{ id: 'c', text: 'Child', children: [] }] }
    const onEnter = vi.fn()
    const { getByRole } = render(
      <NodeList
        dragFreeze={stubDragFreeze()}
        nodes={[parentNode, ...nodes]}
        renderInput={(node, label) => <span>{`${label}:${node.text}`}</span>}
        onEnter={onEnter}
        onDrop={() => undefined}
      />,
    )

    const parentButton = getByRole('button', { name: 'Enter node 1' })
    const leafButton = getByRole('button', { name: 'Enter node 2' })

    expect(parentButton.className).toContain('node-enter-control-has-children')
    expect(leafButton.className).not.toContain('node-enter-control-has-children')

    fireEvent.mouseDown(parentButton)
    fireEvent.click(parentButton)

    expect(onEnter).toHaveBeenLastCalledWith(parentNode)

    fireEvent.click(leafButton)

    expect(onEnter).toHaveBeenLastCalledWith(nodes[0])
  })

  // @requirement PRODUCT.md §2.1
  it('marks only the row whose node contains the caret', () => {
    const parentNode: TreeNode = { id: 'p', text: 'Parent', children: [{ id: 'c', text: 'Child', children: [] }] }
    const list = [parentNode, ...nodes]
    const element = (focusedNodeId?: string): React.JSX.Element => (
      <NodeList
        dragFreeze={stubDragFreeze()}
        focusedNodeId={focusedNodeId}
        nodes={list}
        onEnter={() => undefined}
        onDrop={() => undefined}
        renderInput={(node, label) => <span>{`${label}:${node.text}`}</span>}
      />
    )

    const { container, rerender } = render(element('p'))

    expect(container.querySelectorAll('.node-focus-marker')).toHaveLength(1)
    expect(container.querySelector('.node-focus-marker')).toHaveAttribute('aria-hidden', 'true')
    expect(container.querySelector('[data-node-id="p"] .node-focus-marker')).not.toBeNull()
    expect(container.querySelector('[data-node-id="a"] .node-focus-marker')).toBeNull()

    rerender(element('b'))

    expect(container.querySelectorAll('.node-focus-marker')).toHaveLength(1)
    expect(container.querySelector('[data-node-id="b"] .node-focus-marker')).not.toBeNull()
    expect(container.querySelector('[data-node-id="p"] .node-focus-marker')).toBeNull()

    rerender(element(undefined))

    expect(container.querySelectorAll('.node-focus-marker')).toHaveLength(0)
  })

  // @requirement PRODUCT.md §2.8
  it('draws a horizontal line only for a row whose whole text is ---, showing the text while it is current', () => {
    const list: TreeNode[] = [
      { id: 'rule', text: '---', children: [] },
      { id: 'longer', text: '----', children: [] },
      { id: 'spaced', text: '--- ', children: [] },
    ]
    const element = (focusedNodeId?: string): React.JSX.Element => (
      <NodeList
        dragFreeze={stubDragFreeze()}
        focusedNodeId={focusedNodeId}
        nodes={list}
        onEnter={() => undefined}
        onDrop={() => undefined}
        renderInput={(node, label) => <span>{`${label}:${node.text}`}</span>}
      />
    )
    const rule = (container: HTMLElement): Element => container.querySelector('[data-node-id="rule"]')!

    const { container, rerender } = render(element())

    expect(rule(container)).toHaveClass('node-row-rule')
    expect(rule(container)).not.toHaveClass('node-row-rule-active')
    expect(rule(container).querySelector('.node-rule')).toHaveAttribute('aria-hidden', 'true')
    expect(container.querySelectorAll('.node-rule')).toHaveLength(1)
    expect(container.querySelector('[data-node-id="longer"]')).not.toHaveClass('node-row-rule')
    expect(container.querySelector('[data-node-id="spaced"]')).not.toHaveClass('node-row-rule')

    rerender(element('rule'))

    expect(rule(container)).toHaveClass('node-row-rule-active')
  })
})

describe('NodeList inline expansion', () => {
  it('renders no disclosure triangle for a leaf row', () => {
    renderRows()

    expect(screen.queryByRole('button', { name: /Expand node|Collapse node/ })).not.toBeInTheDocument()
  })

  it('renders a collapsed disclosure triangle for a node with children and reports it accessibly', () => {
    const parentNode: TreeNode = { id: 'p', text: 'Parent', children: [{ id: 'c', text: 'Child', children: [] }] }
    renderRows({ list: [parentNode, ...nodes] })

    const triangle = screen.getByRole('button', { name: 'Expand node 1' })

    expect(triangle).toHaveAttribute('aria-expanded', 'false')
  })

  it('prevents caret placement and clears the document selection on disclosure mouse down', () => {
    const parentNode: TreeNode = { id: 'p', text: 'Parent', children: [{ id: 'c', text: 'Child', children: [] }] }
    const { container } = renderRows({ list: [parentNode, ...nodes], renderInput: (node) => <span>{node.text}</span> })
    const parentText = container.querySelector('[data-node-id="p"] span')

    expect(parentText).not.toBeNull()

    const range = document.createRange()

    range.selectNodeContents(parentText!)
    const selection = globalThis.getSelection()

    selection?.addRange(range)

    expect(selection?.rangeCount).toBe(1)

    const triangle = screen.getByRole('button', { name: 'Expand node 1' })
    const event = createEvent.mouseDown(triangle)

    fireEvent(triangle, event)

    expect(event.defaultPrevented).toBe(true)
    expect(selection?.rangeCount).toBe(0)
  })

  // @requirement PRODUCT.md §2.4
  it('keeps the caret of the focused editor when a disclosure triangle is pressed', () => {
    const parentNode: TreeNode = { id: 'p', text: 'Parent', children: [{ id: 'c', text: 'Child', children: [] }] }
    const { container } = renderRows({
      list: [parentNode, { id: 'a', text: 'Alpha', children: [] }],
      renderInput: (node) => (
        <div className="node-input" contentEditable suppressContentEditableWarning tabIndex={0}>
          {node.text}
        </div>
      ),
    })
    const editor = container.querySelector<HTMLElement>('[data-node-id="a"] .node-input')!
    editor.focus()
    const selection = globalThis.getSelection()!
    selection.collapse(editor.firstChild, 2)
    const triangle = screen.getByRole('button', { name: 'Expand node 1' })

    fireEvent.pointerDown(triangle)
    fireEvent.mouseDown(triangle)

    expect(selection.rangeCount).toBe(1)
    expect(selection.anchorNode).toBe(editor.firstChild)
    expect(selection.anchorOffset).toBe(2)
  })

  it('flattens an expanded node’s children inline, in preorder, without windowing them separately', () => {
    const parentNode: TreeNode = { id: 'p', text: 'Parent', children: [{ id: 'c', text: 'Child', children: [] }] }
    const { container } = renderRows({ list: [parentNode, ...nodes], isExpanded: (id) => id === 'p' })

    const rows = rowElements(container)

    expect(rows.map((row) => row.getAttribute('data-node-id'))).toEqual(['p', 'c', 'a', 'b'])
    expect(screen.getByRole('button', { name: 'Collapse node 1' })).toHaveAttribute('aria-expanded', 'true')
  })

  it('calls back with the node when its own disclosure triangle is clicked, without entering or selecting it', () => {
    const parentNode: TreeNode = { id: 'p', text: 'Parent', children: [{ id: 'c', text: 'Child', children: [] }] }
    const onToggleExpansion = vi.fn()
    const onEnter = vi.fn()
    render(
      <NodeList
        dragFreeze={stubDragFreeze()}
        nodes={[parentNode, ...nodes]}
        renderInput={(node, label) => <span>{`${label}:${node.text}`}</span>}
        onEnter={onEnter}
        onDrop={() => undefined}
        onToggleExpansion={onToggleExpansion}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Expand node 1' }))

    expect(onToggleExpansion).toHaveBeenCalledWith(parentNode)
    expect(onEnter).not.toHaveBeenCalled()
  })

  it('prohibits a drop into the dragged node’s own visible block', () => {
    vi.useFakeTimers()
    mockRowRects()
    // p1 has its own child p1a; p2 is p1's next real sibling. Flattened: a, p1, p1a, p2, b. The
    // The position between p1 and p1a is inside the dragged block and must be visibly prohibited.
    const parentNode: TreeNode = {
      id: 'a',
      text: 'A',
      children: [
        { id: 'p1', text: 'P1', children: [{ id: 'p1a', text: 'P1a', children: [] }] },
        { id: 'p2', text: 'P2', children: [] },
      ],
    }
    const { container, onMove } = renderRows({
      list: [parentNode, { id: 'b', text: 'B', children: [] }],
      isExpanded: (id) => id === 'a' || id === 'p1',
    })

    const rows = rowElements(container)

    expect(rows.map((row) => row.getAttribute('data-node-id'))).toEqual(['a', 'p1', 'p1a', 'p2', 'b'])

    activate(rows[1]!, ROW_HEIGHT_ESTIMATE + 12)
    pointerMoveAt(rows[1]!, ROW_HEIGHT_ESTIMATE * 2 + 5)

    expect(document.body).toHaveClass('node-drag-invalid')
    expect(container.querySelector('.node-row-drop-before, .node-row-drop-after')).toBeNull()

    pointerUpAt(rows[1]!, ROW_HEIGHT_ESTIMATE * 2 + 5)

    expect(onMove).not.toHaveBeenCalled()
  })

  it('commits a drag among a descendant’s own real siblings to the position after them', () => {
    vi.useFakeTimers()
    mockRowRects()
    const parentNode: TreeNode = {
      id: 'a',
      text: 'A',
      children: [
        { id: 'p1', text: 'P1', children: [] },
        { id: 'p2', text: 'P2', children: [] },
      ],
    }
    const { container, onMove } = renderRows({
      list: [parentNode, { id: 'b', text: 'B', children: [] }],
      isExpanded: (id) => id === 'a',
    })

    const rows = rowElements(container)

    expect(rows.map((row) => row.getAttribute('data-node-id'))).toEqual(['a', 'p1', 'p2', 'b'])

    activate(rows[1]!, ROW_HEIGHT_ESTIMATE + 12)
    pointerMoveAt(rows[1]!, ROW_HEIGHT_ESTIMATE * 3 - 3)

    expect(rows[3]).toHaveClass('node-row-drop-before')

    pointerUpAt(rows[1]!, ROW_HEIGHT_ESTIMATE * 3 - 3)

    expect(onMove).toHaveBeenCalledWith('p1', { parentId: 'a', index: 1 })
  })

  it('does not start a drag from the disclosure triangle', () => {
    vi.useFakeTimers()
    mockRowRects()
    const parentNode: TreeNode = { id: 'p', text: 'Parent', children: [{ id: 'c', text: 'Child', children: [] }] }
    const { container } = renderRows({ list: [parentNode, ...nodes] })
    const triangle = screen.getByRole('button', { name: 'Expand node 1' })

    pointerDownAt(triangle, 13)
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS * 2))

    expect(container.querySelector('.node-row-dragging')).toBeNull()
  })
})

describe('NodeList drag interaction', () => {
  it.each(['leaf', 'collapsed', 'expanded'] as const)(
    'appends onto a %s row and switches between row and gap feedback',
    (kind) => {
      vi.useFakeTimers()
      mockRowRects()
      const children = kind === 'leaf' ? [] : [{ id: 'child', text: 'Child', children: [] }]
      const { container, onMove } = renderRows({
        list: [
          { id: 'parent', text: 'Parent', children },
          { id: 'source', text: 'Source', children: [] },
        ],
        isExpanded: () => kind === 'expanded',
      })

      const rows = rowElements(container)
      const source = rows.at(-1)!

      activate(source, (rows.length - 1) * ROW_HEIGHT_ESTIMATE + 13)

      expect(document.body).toHaveClass('node-drag-invalid')

      pointerMoveAt(source, 13)

      expect(rows[0]).toHaveClass('node-row-drop-on')
      expect(document.body).not.toHaveClass('node-drag-invalid')
      expect(container.querySelectorAll('.node-row-drop-on')).toHaveLength(1)
      expect(container.querySelector('.node-row-drop-before, .node-row-drop-after')).toBeNull()

      pointerMoveAt(source, 2)

      expect(rows[0]).toHaveClass('node-row-drop-before')
      expect(container.querySelector('.node-row-drop-on')).toBeNull()

      pointerMoveAt(source, 13)
      pointerUpAt(source, 13)

      expect(onMove).toHaveBeenCalledExactlyOnceWith('source', { parentId: 'parent', index: children.length })
      expect(container.querySelector('.node-row-drop-on')).toBeNull()
    },
  )

  it('prohibits row targets in the source block and does not commit a last-child row no-op', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container, onMove } = renderRows({
      list: [{ id: 'a', text: 'A', children: [{ id: 'child', text: 'Child', children: [] }] }],
      isExpanded: () => true,
    })

    const rows = rowElements(container)
    activate(rows[0]!, 13)
    pointerMoveAt(rows[0]!, ROW_HEIGHT_ESTIMATE + 13)

    expect(document.body).toHaveClass('node-drag-invalid')
    expect(container.querySelector('.node-row-drop-on')).toBeNull()

    pointerUpAt(rows[0]!, ROW_HEIGHT_ESTIMATE + 13)

    expect(onMove).not.toHaveBeenCalled()

    activate(rows[1]!, ROW_HEIGHT_ESTIMATE + 13)
    pointerMoveAt(rows[1]!, 13)

    expect(rows[0]).toHaveClass('node-row-drop-on')

    pointerUpAt(rows[1]!, 13)

    expect(onMove).not.toHaveBeenCalled()
  })

  it.each(['locked', 'hidden'] as const)('clears an accepting row when the source becomes %s', (reason) => {
    vi.useFakeTimers()
    mockRowRects()
    const view = renderRows()

    const rows = rowElements(view.container)
    activate(rows[0]!, 13)
    pointerMoveAt(rows[0]!, ROW_HEIGHT_ESTIMATE + 13)

    expect(rows[1]).toHaveClass('node-row-drop-on')

    view.rerender(
      <NodeList
        dragFreeze={view.dragFreeze}
        locked={reason === 'locked'}
        nodes={reason === 'hidden' ? nodes.slice(1) : nodes}
        renderInput={(node, label) => <textarea aria-label={label} readOnly value={node.text} />}
        onEnter={() => undefined}
        onDrop={view.onMove}
      />,
    )

    expect(view.container.querySelector('.node-row-drop-on')).toBeNull()
    expect(document.body).not.toHaveClass('node-drag-active', 'node-drag-invalid')

    pointerUpAt(view.container.querySelector('.node-list')!, ROW_HEIGHT_ESTIMATE + 13)

    expect(view.onMove).not.toHaveBeenCalled()
  })

  it('moves a root node into an expanded branch at the pointer-selected level', () => {
    vi.useFakeTimers()
    mockRowRects()
    const parent: TreeNode = {
      id: 'a',
      text: 'A',
      children: [{ id: 'a1', text: 'A child', children: [] }],
    }
    const { container, onMove } = renderRows({
      list: [parent, { id: 'b', text: 'B', children: [] }],
      isExpanded: (id) => id === 'a',
    })

    const rows = rowElements(container)

    pointerDownAt(rows[2]!, 65)
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS))
    pointerMoveAt(rows[2]!, ROW_HEIGHT_ESTIMATE * 2 - 1, 120)

    expect(rows[2]).toHaveClass('node-row-drop-before')
    expect(rows[2]).toHaveStyle({ '--drop-level': '1' })

    pointerUpAt(rows[2]!, ROW_HEIGHT_ESTIMATE * 2 - 1, 120)

    expect(onMove).toHaveBeenCalledWith('b', { parentId: 'a', index: 1 })
  })

  it('outdents a child through its expanded branch at the pointer-selected level', () => {
    vi.useFakeTimers()
    mockRowRects()
    const parent: TreeNode = {
      id: 'a',
      text: 'A',
      children: [{ id: 'a1', text: 'A child', children: [] }],
    }
    const { container, onMove } = renderRows({
      list: [parent, { id: 'b', text: 'B', children: [] }],
      isExpanded: (id) => id === 'a',
    })

    const rows = rowElements(container)

    pointerDownAt(rows[1]!, ROW_HEIGHT_ESTIMATE + 12)
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS))
    pointerMoveAt(rows[1]!, ROW_HEIGHT_ESTIMATE * 3 - 1, 80)

    expect(rows[2]).toHaveClass('node-row-drop-after')
    expect(rows[2]).toHaveStyle({ '--drop-level': '0' })

    pointerUpAt(rows[1]!, ROW_HEIGHT_ESTIMATE * 3 - 1, 80)

    expect(onMove).toHaveBeenCalledWith('a1', { parentId: null, index: 2 })
  })

  it('only marks the source row once the hold threshold elapses', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container } = renderRows()

    const rows = rowElements(container)

    pointerDownAt(rows[0]!, 13)
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS - 1))

    expect(rows[0]).not.toHaveClass('node-row-dragging')
    expect(document.body).not.toHaveClass('node-drag-active')

    act(() => vi.advanceTimersByTime(1))

    expect(rows[0]).toHaveClass('node-row-dragging')
    expect(rows[1]).not.toHaveClass('node-row-dragging')
    expect(container.querySelector('.node-row-drop-before, .node-row-drop-after')).toBeNull()
    expect(document.body).toHaveClass('node-drag-active')

    pointerUpAt(rows[0]!, 13)

    expect(rows[0]).not.toHaveClass('node-row-dragging')
    expect(document.body).not.toHaveClass('node-drag-active')
  })

  it('never arms a drag for excluded pointer downs', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container, getByRole } = renderRows()

    const rows = rowElements(container)

    pointerDownAt(rows[0]!, 13, { button: 2 })
    pointerDownAt(rows[0]!, 13, { isPrimary: false })
    pointerDownAt(rows[0]!, 13, { pointerType: 'touch' })
    pointerDownAt(getByRole('button', { name: 'Enter node 1' }), 13)
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS * 2))

    expect(container.querySelector('.node-row-dragging')).toBeNull()
    expect(document.body).not.toHaveClass('node-drag-active')
  })

  it('prevents the secondary pointer down from selecting text across rows', () => {
    const { container } = renderRows()

    const rows = rowElements(container)

    expect(
      fireEvent.pointerDown(rows[1]!, {
        cancelable: true,
        pointerId: 1,
        button: 2,
        isPrimary: true,
        pointerType: 'mouse',
      }),
    ).toBe(false)
  })

  it('clears the document selection and prevents the default on a secondary enter-control press', () => {
    const { container, getByRole } = renderRows()
    const enter = getByRole('button', { name: 'Enter node 2' })
    const selection = globalThis.getSelection()!

    for (const press of ['mouseDown', 'pointerDown'] as const) {
      const range = document.createRange()
      range.selectNodeContents(rowElements(container)[1]!)
      selection.addRange(range)

      expect(selection.rangeCount).toBe(1)

      const event = createEvent[press](enter, { button: 2 })
      fireEvent(enter, event)

      expect(event.defaultPrevented).toBe(true)
      expect(selection.rangeCount).toBe(0)
    }
  })

  it('ignores a duplicate press while a gesture is already pending', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container, onMove } = renderRows()

    const rows = rowElements(container)

    pointerDownAt(rows[0]!, 13)
    pointerDownAt(rows[1]!, 40, { pointerId: 2 })
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS))
    pointerMoveAt(rows[0]!, 47)
    pointerUpAt(rows[0]!, 47)

    expect(onMove).toHaveBeenCalledTimes(1)
    expect(onMove).toHaveBeenCalledWith('a', { parentId: null, index: 1 })
  })

  it('does not enter drag mode on a release before the threshold', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container, onMove } = renderRows()

    const rows = rowElements(container)

    pointerDownAt(rows[0]!, 13)
    act(() => vi.advanceTimersByTime(100))
    pointerUpAt(rows[0]!, 13)
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS * 2))

    expect(container.querySelector('.node-row-dragging')).toBeNull()
    expect(document.body).not.toHaveClass('node-drag-active')
    expect(onMove).not.toHaveBeenCalled()
  })

  it('keeps an eligible hold within the move tolerance and cancels it when the pointer leaves the row', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container } = renderRows()

    const rows = rowElements(container)

    pointerDownAt(rows[0]!, 10)
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS / 2))
    pointerMoveAt(rows[0]!, 12)
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS))

    expect(rows[0]).toHaveClass('node-row-dragging')

    pointerUpAt(rows[0]!, 12)
    pointerDownAt(rows[0]!, 10)
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS / 2))
    pointerMoveAt(rows[0]!, 40)
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS * 2))

    expect(container.querySelector('.node-row-dragging')).toBeNull()
  })

  it('cancels the pending hold when the pointer moves beyond the tolerance', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container, onMove } = renderRows()

    const rows = rowElements(container)

    pointerDownAt(rows[0]!, 10)
    pointerMoveAt(rows[0]!, 15)
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS * 2))
    pointerUpAt(rows[0]!, 15)

    expect(container.querySelector('.node-row-dragging')).toBeNull()
    expect(document.body).not.toHaveClass('node-drag-active')
    expect(onMove).not.toHaveBeenCalled()
  })

  it('cancels a pending hold when the pointer leaves the row within the move tolerance', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container, onMove } = renderRows()

    const rows = rowElements(container)

    // The press lands 2px below the row's top edge and the pointer moves 3px up: within the 4px
    // hold tolerance but outside the row, which cancels the pending hold (`docs/PRODUCT.md` §11).
    pointerDownAt(rows[0]!, 2)
    pointerMoveAt(rows[0]!, -1)
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS * 2))
    pointerUpAt(rows[0]!, -1)

    expect(container.querySelector('.node-row-dragging')).toBeNull()
    expect(document.body).not.toHaveClass('node-drag-active')
    expect(onMove).not.toHaveBeenCalled()
  })

  it('keeps a pending hold when a hover reset reports no pressed buttons', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container } = renderRows()

    const rows = rowElements(container)

    pointerDownAt(rows[0]!, 10)
    fireEvent.pointerOut(rows[0]!, {
      pointerId: 1,
      clientX: 700,
      clientY: 200,
      buttons: 0,
      relatedTarget: document.body,
    })
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS))

    expect(rows[0]).toHaveClass('node-row-dragging')
  })

  it('cancels a pending hold when the held pointer leaves the row', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container } = renderRows()

    const rows = rowElements(container)

    pointerDownAt(rows[0]!, 10)
    fireEvent.pointerOut(rows[0]!, {
      pointerId: 1,
      clientX: 700,
      clientY: 200,
      buttons: 1,
      relatedTarget: document.body,
    })
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS))

    expect(container.querySelector('.node-row-dragging')).toBeNull()
    expect(document.body).not.toHaveClass('node-drag-active')
  })

  it('prevents native image or selection dragging only while the node drag is active', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container } = renderRows()
    const row = rowElements(container)[0]!

    expect(fireEvent.dragStart(row)).toBe(true)

    activate(row, 13)

    expect(fireEvent.dragStart(row)).toBe(false)

    pointerUpAt(row, 13)

    expect(fireEvent.dragStart(row)).toBe(true)
  })

  it('hands the caret freeze to its owner when drag mode activates and releases it with the pointer', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container, dragFreeze } = renderRows()

    const rows = rowElements(container)

    pointerDownAt(rows[0]!, 13)

    expect(dragFreeze.end).toHaveBeenCalledWith()

    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS - 1))

    expect(dragFreeze.begin).not.toHaveBeenCalled()

    act(() => vi.advanceTimersByTime(1))

    expect(dragFreeze.begin).toHaveBeenCalledWith('a', 1)

    pointerUpAt(rows[0]!, 13)

    expect(dragFreeze.end).toHaveBeenCalledWith(1)
  })

  it('keeps the caret freeze until the pointer is released after a cancelled drag', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container, dragFreeze } = renderRows()

    const rows = rowElements(container)

    activate(rows[0]!, 13)
    const releasesBeforeCancel = dragFreeze.end.mock.calls.length

    fireEvent.keyDown(window, { key: 'Escape' })

    expect(dragFreeze.end).toHaveBeenCalledTimes(releasesBeforeCancel)

    pointerUpAt(rows[0]!, 40)

    expect(dragFreeze.end).toHaveBeenLastCalledWith(1)
  })

  it.each([
    { phase: 'pending hold', start: (row: Element) => pointerDownAt(row, 13), reaches: true },
    { phase: 'active drag', start: (row: Element) => activate(row, 13), reaches: false },
  ])('cancels a $phase on Escape and passes the key on only before the drag activates', ({ start, reaches }) => {
    vi.useFakeTimers()
    mockRowRects()
    const { container } = renderRows()
    const row = rowElements(container)[0]!
    const documentOwner = vi.fn()
    document.addEventListener('keydown', documentOwner, true)
    start(row)

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    act(() => {
      row.dispatchEvent(escape)
    })
    document.removeEventListener('keydown', documentOwner, true)

    expect(documentOwner).toHaveBeenCalledTimes(reaches ? 1 : 0)
    expect(escape.defaultPrevented).toBe(!reaches)
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS))
    expect(container.querySelector('.node-row-dragging')).toBeNull()
  })

  // @requirement PRODUCT.md §11
  it.each([
    { key: 'x', outcome: 'cancels', drags: false },
    { key: 'Shift', outcome: 'keeps', drags: true },
  ])('$outcome a pending hold when $key is typed and passes the key on', ({ key, drags }) => {
    vi.useFakeTimers()
    mockRowRects()
    const { container } = renderRows()
    const row = rowElements(container)[0]!
    const documentOwner = vi.fn()
    document.addEventListener('keydown', documentOwner, true)
    pointerDownAt(row, 13)

    const typed = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    act(() => {
      row.dispatchEvent(typed)
    })
    document.removeEventListener('keydown', documentOwner, true)

    expect(documentOwner).toHaveBeenCalledTimes(1)
    expect(typed.defaultPrevented).toBe(false)

    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS))

    expect(container.querySelector('.node-row-dragging') !== null).toBe(drags)
  })

  it('ends the visual freeze without releasing the caret when the source row disappears', () => {
    vi.useFakeTimers()
    mockRowRects()
    const view = renderRows({ list: buildNodes(2) })
    const row = rowElements(view.container)[0]!

    activate(row, 13)

    expect(document.body).toHaveClass('node-drag-active')

    view.rerender(
      <NodeList
        dragFreeze={view.dragFreeze}
        nodes={buildNodes(2).slice(1)}
        renderInput={(node, label) => <textarea aria-label={label} className="node-input" readOnly value={node.text} />}
        onEnter={() => undefined}
        onDrop={view.onMove}
      />,
    )

    expect(view.container.querySelector('.node-row-dragging')).toBeNull()
    expect(document.body).not.toHaveClass('node-drag-active')
    expect(view.dragFreeze.end).toHaveBeenCalledTimes(1)
    expect(view.dragFreeze.begin).toHaveBeenCalledTimes(1)
  })

  it('commits a move to the boundary chosen by the release position', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container, onMove } = renderRows()

    const rows = rowElements(container)

    activate(rows[0]!, 13)
    pointerMoveAt(rows[0]!, 47)

    expect(rows[1]).toHaveClass('node-row-drop-after')
    expect(container.querySelectorAll('.node-row-drop-before, .node-row-drop-after')).toHaveLength(1)

    pointerUpAt(rows[0]!, 47)

    expect(onMove).toHaveBeenCalledTimes(1)
    expect(onMove).toHaveBeenCalledWith('a', { parentId: null, index: 1 })
    expect(container.querySelector('.node-row-drop-before, .node-row-drop-after')).toBeNull()
  })

  it('commits a move before a row when the pointer is in its top half', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container, onMove } = renderRows()

    const rows = rowElements(container)

    activate(rows[1]!, 40)
    pointerMoveAt(rows[1]!, 5)

    expect(rows[0]).toHaveClass('node-row-drop-before')

    pointerUpAt(rows[1]!, 5)

    expect(onMove).toHaveBeenCalledWith('b', { parentId: null, index: 0 })
  })

  it('releases without a position change and commits nothing', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container, onMove } = renderRows()

    const rows = rowElements(container)

    activate(rows[0]!, 20)
    pointerUpAt(rows[0]!, 20)

    expect(onMove).not.toHaveBeenCalled()

    activate(rows[0]!, 13)
    pointerMoveAt(rows[0]!, 5)
    pointerUpAt(rows[0]!, 5)

    expect(onMove).not.toHaveBeenCalled()
  })

  it('does not reuse the previous gesture target when a new drag activates', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container } = renderRows()

    const rows = rowElements(container)

    activate(rows[0]!, 13)
    pointerMoveAt(rows[0]!, 47)

    expect(rows[1]).toHaveClass('node-row-drop-after')

    pointerUpAt(rows[0]!, 47)

    activate(rows[0]!, 13)

    expect(container.querySelector('.node-row-drop-before, .node-row-drop-after')).toBeNull()

    pointerUpAt(rows[0]!, 13)
  })

  it.each([
    { targetY: 47, marker: '.node-row-drop-after' },
    { targetY: 38, marker: '.node-row-drop-on' },
  ])(
    'cancels an active drag with $marker on Escape, pointer cancellation, lost capture, and window blur',
    ({ targetY, marker }) => {
      vi.useFakeTimers()
      mockRowRects()

      const cases: Array<{ label: string; cancel: (row: Element, container: HTMLElement) => void }> = [
        {
          label: 'Escape',
          cancel: () => fireEvent.keyDown(window, { key: 'Escape' }),
        },
        {
          label: 'pointercancel',
          cancel: (row) => fireEvent.pointerCancel(row, { pointerId: 1 }),
        },
        {
          label: 'lostpointercapture',
          cancel: (_row, container) =>
            fireEvent.lostPointerCapture(container.querySelector('.node-list')!, {
              pointerId: 1,
            }),
        },
        {
          label: 'blur',
          cancel: () => fireEvent.blur(window),
        },
      ]

      for (const { label, cancel } of cases) {
        const { container, onMove, unmount } = renderRows()
        const row = rowElements(container)[0]!

        activate(row, 13)
        pointerMoveAt(row, targetY)

        expect(container.querySelector(marker), label).not.toBeNull()

        cancel(row, container)

        expect(container.querySelector('.node-row-dragging'), label).toBeNull()
        expect(
          container.querySelector('.node-row-drop-before, .node-row-drop-after, .node-row-drop-on'),
          label,
        ).toBeNull()
        expect(document.body, label).not.toHaveClass('node-drag-active')

        pointerUpAt(row, targetY)

        expect(onMove, label).not.toHaveBeenCalled()

        unmount()
      }
    },
  )

  it('keeps an active drag through events that do not belong to the gesture', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container, onMove } = renderRows()

    const rows = rowElements(container)
    const list = container.querySelector('.node-list')!

    activate(rows[0]!, 13)
    pointerMoveAt(rows[0]!, 47)

    expect(rows[1]).toHaveClass('node-row-drop-after')

    // A release from another pointer, another pointer's lost capture, the source row's hover
    // reset, and an ordinary key must not end the gesture; only the owning pointer and Escape do.
    fireEvent.pointerUp(window, { pointerId: 2, clientX: 100, clientY: 47 })
    fireEvent.lostPointerCapture(list, { pointerId: 2 })
    fireEvent.pointerOut(rows[0]!, {
      pointerId: 1,
      clientX: 100,
      clientY: 200,
      buttons: 1,
      relatedTarget: document.body,
    })
    fireEvent.keyDown(window, { key: 'x' })

    expect(rows[0]).toHaveClass('node-row-dragging')
    expect(rows[1]).toHaveClass('node-row-drop-after')

    pointerUpAt(rows[0]!, 47)

    expect(onMove).toHaveBeenCalledTimes(1)
    expect(onMove).toHaveBeenCalledWith('a', { parentId: null, index: 1 })
    expect(container.querySelector('.node-row-dragging')).toBeNull()
  })

  it('cancels a pending hold when the rows become locked or the source row disappears', () => {
    vi.useFakeTimers()
    mockRowRects()
    const first = renderRows()
    const row = rowElements(first.container)[0]!

    pointerDownAt(row, 13)
    first.rerender(
      <NodeList
        dragFreeze={stubDragFreeze()}
        locked
        nodes={nodes}
        renderInput={(node, label) => <textarea aria-label={label} readOnly value={node.text} />}
        onEnter={() => undefined}
        onDrop={first.onMove}
      />,
    )
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS * 2))

    expect(first.container.querySelector('.node-row-dragging')).toBeNull()

    first.unmount()

    const second = renderRows({ list: buildNodes(4) })
    const secondRow = rowElements(second.container)[0]!

    pointerDownAt(secondRow, 13)
    second.rerender(
      <NodeList
        dragFreeze={stubDragFreeze()}
        nodes={buildNodes(4).slice(1)}
        renderInput={(node, label) => <textarea aria-label={label} readOnly value={node.text} />}
        onEnter={() => undefined}
        onDrop={second.onMove}
      />,
    )
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS * 2))

    expect(second.container.querySelector('.node-row-dragging')).toBeNull()
  })

  it('suppresses the click that follows a drag while an ordinary click is delivered', () => {
    vi.useFakeTimers()
    mockRowRects()
    const onClick = vi.fn()
    const { container } = renderRows({
      renderInput: (node, label) => <textarea aria-label={label} readOnly value={node.text} onClick={onClick} />,
    })
    const row = rowElements(container)[0]!
    const input = row.querySelector('textarea')!

    fireEvent.click(input)

    expect(onClick).toHaveBeenCalledTimes(1)

    activate(row, 13)
    pointerMoveAt(row, 47)
    pointerUpAt(row, 47)
    fireEvent.click(input)

    expect(onClick).toHaveBeenCalledTimes(1)

    pointerDownAt(row, 13)
    pointerUpAt(row, 13)
    fireEvent.click(input)

    expect(onClick).toHaveBeenCalledTimes(2)
  })

  // @requirement PRODUCT.md §11
  it('delivers the click of a later press on a row control when the drag release produced no click', () => {
    vi.useFakeTimers()
    mockRowRects()
    const onEnter = vi.fn()
    const { container, getByRole } = render(
      <NodeList
        dragFreeze={stubDragFreeze()}
        nodes={nodes}
        renderInput={(node, label) => <textarea aria-label={label} readOnly value={node.text} />}
        onEnter={onEnter}
        onDrop={() => undefined}
      />,
    )
    const row = rowElements(container)[0]!
    const control = getByRole('button', { name: 'Enter node 2' })

    activate(row, 13)
    pointerMoveAt(row, 47)
    pointerUpAt(row, 47)
    pointerDownAt(control, 47, { pointerId: 2 })
    fireEvent.click(control)

    expect(onEnter).toHaveBeenCalledTimes(1)
  })
})

// @requirement PRODUCT.md §20.1
describe('NodeList windowing', () => {
  function renderList(count: number, focusedNodeId?: string): ReturnType<typeof render> {
    return renderRows({ focusedNodeId, list: buildNodes(count) })
  }

  it('compensates measured growth and shrink once in StrictMode without replacing the focused editor', () => {
    vi.stubGlobal('ResizeObserver', TestResizeObserver)
    TestResizeObserver.instances = []
    let scrollTop = 500
    let rowHeight = ROW_HEIGHT_ESTIMATE
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('node-list')) return rect(-scrollTop, 5000)
      return rect(0, this.dataset.nodeId === 'n8' ? rowHeight : ROW_HEIGHT_ESTIMATE)
    })
    const scrollBy = vi.fn((_x: number, delta: number) => {
      scrollTop += delta
    })
    vi.stubGlobal('scrollBy', scrollBy)
    const list = buildNodes(200)
    const props = {
      dragFreeze: stubDragFreeze(),
      onEnter: () => undefined,
      onDrop: () => undefined,
      renderInput: (node: TreeNode, label: string) => <textarea aria-label={label} readOnly value={node.text} />,
    }
    const { container, rerender } = render(
      <StrictMode>
        <NodeList {...props} nodes={list} focusedNodeId="n20" structuralVersion={0} />
      </StrictMode>,
    )
    const editor = container.querySelector<HTMLTextAreaElement>('[data-node-id="n20"] textarea')!
    editor.focus()
    editor.setSelectionRange(2, 4)
    const row = container.querySelector<HTMLElement>('[data-node-id="n8"]')!
    const observer = TestResizeObserver.instances.at(-1)!

    rowHeight = 80
    observer.trigger([resizeEntry(row, rowHeight)])
    observer.trigger([resizeEntry(row, rowHeight)])

    expect(scrollBy.mock.calls).toEqual([[0, 55]])
    expect(scrollTop).toBe(555)
    expect(container.querySelector('[data-node-id="n20"] textarea')).toBe(editor)
    expect(editor).toHaveFocus()
    expect([editor.selectionStart, editor.selectionEnd]).toEqual([2, 4])

    rowHeight = ROW_HEIGHT_ESTIMATE
    observer.trigger([resizeEntry(row, rowHeight)])

    expect(scrollBy.mock.calls).toEqual([
      [0, 55],
      [0, -55],
    ])
    expect(scrollTop).toBe(500)

    rerender(
      <StrictMode>
        <NodeList {...props} nodes={list.toReversed()} focusedNodeId="n20" structuralVersion={1} />
      </StrictMode>,
    )

    expect(scrollBy).toHaveBeenCalledTimes(2)
    expect(editor).toHaveFocus()
  })

  it('renders every row without a fixed-height window at the threshold', () => {
    mockRows(0)
    const { container } = renderList(WINDOWING_THRESHOLD)

    expect(container.querySelectorAll('.node-row')).toHaveLength(WINDOWING_THRESHOLD)
    expect(container.querySelector<HTMLElement>('.node-list')!.style.height).toBe('')
  })

  it('mounts a bounded window while preserving the full list height above the threshold', () => {
    mockRows(0)
    const { container } = renderList(200)
    const rows = container.querySelectorAll('.node-row')

    expect(rows.length).toBeGreaterThan(0)
    expect(rows.length).toBeLessThan(100)

    expect(Number.parseFloat(container.querySelector<HTMLElement>('.node-list')!.style.height)).toBe(
      200 * ROW_HEIGHT_ESTIMATE,
    )
  })

  it.each([false, true])('keeps viewport rows mounted across the threshold after scrolling: %s', (scroll) => {
    mockRows(0)
    const list = buildNodes(WINDOWING_THRESHOLD + 1)
    const props = {
      dragFreeze: stubDragFreeze(),
      onEnter: () => undefined,
      onDrop: () => undefined,
      renderInput: (node: TreeNode, label: string) => <textarea aria-label={label} readOnly value={node.text} />,
    }
    const { container, rerender } = render(<NodeList {...props} nodes={list.slice(0, -1)} structuralVersion={0} />)
    if (scroll) {
      mockRows(-40 * ROW_HEIGHT_ESTIMATE)
      fireEvent.scroll(window)
    }
    const selector = `[data-node-id="n${scroll ? 60 : 20}"]`
    const row = container.querySelector(selector)!

    rerender(<NodeList {...props} nodes={list} structuralVersion={1} />)

    expect(container.querySelector(selector)).toBe(row)
    expect(container.querySelectorAll('.node-row').length).toBeLessThan(list.length)

    rerender(<NodeList {...props} nodes={list.slice(0, -1)} structuralVersion={2} />)
    rerender(<NodeList {...props} nodes={list} structuralVersion={3} />)

    expect(container.querySelector(selector)).toBe(row)
  })

  it('keeps unchanged row observations while text and focus update', () => {
    vi.stubGlobal('ResizeObserver', TestResizeObserver)
    TestResizeObserver.instances = []
    mockRows(0)
    const props = {
      dragFreeze: stubDragFreeze(),
      onEnter: () => undefined,
      onDrop: () => undefined,
      renderInput: (node: TreeNode, label: string) => <textarea aria-label={label} readOnly value={node.text} />,
    }
    const { rerender } = render(<NodeList {...props} nodes={nodes} focusedNodeId="a" />)
    const observer = TestResizeObserver.instances[0]!
    observer.observe.mockClear()
    observer.unobserve.mockClear()

    rerender(<NodeList {...props} nodes={[{ ...nodes[0]!, text: 'Changed' }, nodes[1]!]} focusedNodeId="b" />)

    expect(observer.observe).not.toHaveBeenCalled()
    expect(observer.unobserve).not.toHaveBeenCalled()
  })

  it('discards a removed row measurement before the same identity returns at the estimated height', () => {
    mockRows(0)
    const list = buildNodes(200)
    let tall = true
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return rect(0, tall && this.dataset.nodeId === 'n20' ? ROW_HEIGHT_ESTIMATE * 2 : ROW_HEIGHT_ESTIMATE)
    })
    const props = {
      dragFreeze: stubDragFreeze(),
      onEnter: () => undefined,
      onDrop: () => undefined,
      renderInput: (node: TreeNode, label: string) => <textarea aria-label={label} readOnly value={node.text} />,
    }
    const { container, rerender } = render(<NodeList {...props} nodes={list} structuralVersion={0} />)
    const height = () => Number.parseFloat(container.querySelector<HTMLElement>('.node-list')!.style.height)
    expect(height()).toBe(201 * ROW_HEIGHT_ESTIMATE)

    rerender(<NodeList {...props} nodes={list.filter((node) => node.id !== 'n20')} structuralVersion={1} />)
    tall = false
    rerender(<NodeList {...props} nodes={list} structuralVersion={2} />)

    expect(height()).toBe(200 * ROW_HEIGHT_ESTIMATE)
  })

  it('updates measured height from a ResizeObserver border box and re-lays out', () => {
    vi.stubGlobal('ResizeObserver', TestResizeObserver)
    TestResizeObserver.instances = []
    mockRows(0)
    const { container } = renderRows({ focusedNodeId: 'n550', list: buildNodes(600) })
    const observer = TestResizeObserver.instances[0]!
    const list = container.querySelector<HTMLElement>('.node-list')!

    const initialHeight = Number.parseFloat(list.style.height)
    const firstRow = container.querySelector<HTMLElement>('[data-node-id="n550"]')!
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return rect(0, this.dataset.nodeId === 'n550' ? ROW_HEIGHT_ESTIMATE * 2 : ROW_HEIGHT_ESTIMATE)
    })

    observer.trigger([resizeEntry(firstRow, ROW_HEIGHT_ESTIMATE * 2)])

    expect(Number.parseFloat(list.style.height)).toBe(initialHeight + ROW_HEIGHT_ESTIMATE)
  })

  it('falls back to the row bounding-box height when a ResizeObserver entry has no border box', () => {
    vi.stubGlobal('ResizeObserver', TestResizeObserver)
    TestResizeObserver.instances = []
    mockRows(0)
    const { container } = renderRows({ focusedNodeId: 'n550', list: buildNodes(600) })
    const observer = TestResizeObserver.instances[0]!
    const list = container.querySelector<HTMLElement>('.node-list')!

    const initialHeight = Number.parseFloat(list.style.height)
    const firstRow = container.querySelector<HTMLElement>('[data-node-id="n550"]')!
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return rect(0, this.dataset.nodeId === 'n550' ? ROW_HEIGHT_ESTIMATE + 30 : ROW_HEIGHT_ESTIMATE)
    })

    observer.trigger([resizeEntry(firstRow)])

    expect(Number.parseFloat(list.style.height)).toBe(initialHeight + 30)
  })

  it('keeps a known height when ResizeObserver reports zero', () => {
    vi.stubGlobal('ResizeObserver', TestResizeObserver)
    TestResizeObserver.instances = []
    mockRows(0)
    const { container } = renderRows({ focusedNodeId: 'n550', list: buildNodes(600) })
    const observer = TestResizeObserver.instances[0]!
    const list = container.querySelector<HTMLElement>('.node-list')!

    const initialHeight = Number.parseFloat(list.style.height)
    const firstRow = container.querySelector<HTMLElement>('[data-node-id="n550"]')!
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return rect(0, this.dataset.nodeId === 'n550' ? ROW_HEIGHT_ESTIMATE * 2 : ROW_HEIGHT_ESTIMATE)
    })

    observer.trigger([resizeEntry(firstRow, ROW_HEIGHT_ESTIMATE * 2)])
    const measuredHeight = Number.parseFloat(list.style.height)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return rect(0, this.dataset.nodeId === 'n550' ? 0 : ROW_HEIGHT_ESTIMATE)
    })

    observer.trigger([resizeEntry(firstRow, 0)])

    expect(measuredHeight).toBe(initialHeight + ROW_HEIGHT_ESTIMATE)
    expect(Number.parseFloat(list.style.height)).toBe(measuredHeight)
  })

  it('remeasures mounted rows after width changes without waiting for a resize entry', () => {
    vi.stubGlobal('ResizeObserver', TestResizeObserver)
    TestResizeObserver.instances = []
    mockRows(0)
    const { container } = renderRows({ focusedNodeId: 'n550', list: buildNodes(600) })
    const observer = TestResizeObserver.instances[0]!
    const list = container.querySelector<HTMLElement>('.node-list')!
    const initialHeight = Number.parseFloat(list.style.height)
    const row = container.querySelector<HTMLElement>('[data-node-id="n550"]')!
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return rect(0, this.dataset.nodeId === 'n550' ? ROW_HEIGHT_ESTIMATE * 2 : ROW_HEIGHT_ESTIMATE)
    })
    observer.trigger([resizeEntry(row, ROW_HEIGHT_ESTIMATE * 2)])

    vi.stubGlobal('innerWidth', globalThis.innerWidth + 1)
    fireEvent.resize(window)

    expect(Number.parseFloat(list.style.height)).toBe(initialHeight + ROW_HEIGHT_ESTIMATE)
  })

  it('clears and remeasures heights only when the window width changes', () => {
    vi.stubGlobal('ResizeObserver', TestResizeObserver)
    TestResizeObserver.instances = []
    mockRows(0)
    const originalWidth = globalThis.innerWidth
    const { container } = renderRows({ focusedNodeId: 'n550', list: buildNodes(600) })
    const observer = TestResizeObserver.instances[0]!
    const list = container.querySelector<HTMLElement>('.node-list')!

    const initialHeight = Number.parseFloat(list.style.height)
    const firstRow = container.querySelector<HTMLElement>('[data-node-id="n550"]')!

    observer.trigger([resizeEntry(firstRow, ROW_HEIGHT_ESTIMATE * 2)])
    const measuredHeight = Number.parseFloat(list.style.height)

    act(() => globalThis.dispatchEvent(new Event('resize')))

    expect(Number.parseFloat(list.style.height)).toBe(measuredHeight)

    Object.defineProperty(globalThis, 'innerWidth', { configurable: true, value: originalWidth + 1 })

    expect(globalThis.innerWidth).toBe(originalWidth + 1)
    expect(window.innerWidth).toBe(originalWidth + 1)

    fireEvent.resize(window)
    act(() => globalThis.dispatchEvent(new Event('resize')))

    expect(Number.parseFloat(list.style.height)).toBe(initialHeight)

    observer.trigger([resizeEntry(firstRow, ROW_HEIGHT_ESTIMATE * 3)])

    expect(Number.parseFloat(list.style.height)).toBe(initialHeight + ROW_HEIGHT_ESTIMATE * 2)
  })

  it('mounts the focused row even when it is outside the window', () => {
    mockRows(0)
    renderList(600, 'n550')

    expect(screen.getByRole('textbox', { name: 'Node 551' })).toBeInTheDocument()
  })

  it('moves the window when the page scrolls', () => {
    mockRows(0)
    renderList(600)

    expect(screen.getByRole('textbox', { name: 'Node 1' })).toBeInTheDocument()

    mockRows(-ROW_HEIGHT_ESTIMATE * 200)

    fireEvent.scroll(window)

    expect(screen.queryByRole('textbox', { name: 'Node 1' })).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Node 201' })).toBeInTheDocument()
  })

  it('keeps the same input mounted when the window catches up with the focused row', () => {
    mockRows(0)
    renderList(600, 'n550')
    const input = screen.getByRole('textbox', { name: 'Node 551' })
    input.focus()
    mockRows(-ROW_HEIGHT_ESTIMATE * 540)

    fireEvent.scroll(window)
    const later = screen.getByRole('textbox', { name: 'Node 551' })

    expect(later).toBe(input)
    expect(later).toHaveFocus()
  })

  it('targets the gaps outside the mounted rows', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container, onMove } = renderRows({ list: buildNodes(600) })

    const rows = rowElements(container)
    const mountedCount = rows.length

    activate(rows[1]!, ROW_HEIGHT_ESTIMATE + 12)
    pointerMoveAt(rows[1]!, -10)

    expect(rows[0]).toHaveClass('node-row-drop-before')

    pointerUpAt(rows[1]!, -10)

    expect(onMove).toHaveBeenLastCalledWith('n1', { parentId: null, index: 0 })

    activate(rows[1]!, ROW_HEIGHT_ESTIMATE + 12)
    pointerMoveAt(rows[1]!, ROW_HEIGHT_ESTIMATE * mountedCount + 10)

    expect(rows[mountedCount - 1]).toHaveClass('node-row-drop-after')

    pointerUpAt(rows[1]!, ROW_HEIGHT_ESTIMATE * mountedCount + 10)

    expect(onMove).toHaveBeenLastCalledWith('n1', { parentId: null, index: mountedCount - 1 })
  })

  it('keeps the caret marker on the pinned row while the caret row is outside the window', () => {
    mockRows(0)
    const { container } = renderList(600, 'n550')

    expect(container.querySelectorAll('.node-focus-marker')).toHaveLength(1)
    expect(container.querySelector('.node-row-pinned .node-focus-marker')).not.toBeNull()

    mockRows(-ROW_HEIGHT_ESTIMATE * 540)

    fireEvent.scroll(window)

    expect(container.querySelectorAll('.node-focus-marker')).toHaveLength(1)
    expect(container.querySelector('.node-row-pinned')).toBeNull()
    expect(container.querySelector('[data-node-id="n550"] .node-focus-marker')).not.toBeNull()
  })

  it('keeps an unfocused drag source mounted across window changes and releases its extra pin on cancel', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container, onMove } = renderRows({ list: buildNodes(600), focusedNodeId: 'n550' })
    const source = container.querySelector('[data-node-id="n0"]')!

    activate(source, 13)

    mockRows(-ROW_HEIGHT_ESTIMATE * 300)

    fireEvent.scroll(window)

    expect(container.querySelector('[data-node-id="n0"]')).toBe(source)
    expect(source).toHaveClass('node-row-dragging', 'node-row-pinned')
    expect(container.querySelector('[data-node-id="n550"] .node-focus-marker')).not.toBeNull()
    expect(container.querySelectorAll('[data-node-id="n0"]')).toHaveLength(1)
    expect(container.querySelectorAll('.node-row').length).toBeLessThan(100)

    fireEvent.keyDown(window, { key: 'Escape' })

    expect(container.querySelector('[data-node-id="n0"]')).toBeNull()
    expect(onMove).not.toHaveBeenCalled()
  })

  it('targets the pinned focused row without duplicating the marker', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container, onMove } = renderRows({ list: buildNodes(600), focusedNodeId: 'n550' })

    const rows = rowElements(container)
    const pinned = container.querySelector('.node-row-pinned')
    if (pinned === null) throw new Error('The pinned row was not rendered.')

    activate(rows[0]!, 13)
    pointerMoveAt(rows[0]!, 550 * ROW_HEIGHT_ESTIMATE + ROW_HEIGHT_ESTIMATE - 1)

    const markers = container.querySelectorAll('.node-row-drop-before, .node-row-drop-after')

    expect(markers).toHaveLength(1)
    expect(pinned).toHaveClass('node-row-drop-after')

    pointerUpAt(rows[0]!, 550 * ROW_HEIGHT_ESTIMATE + ROW_HEIGHT_ESTIMATE - 1)

    expect(onMove).toHaveBeenCalledWith('n0', { parentId: null, index: 550 })
  })

  it('auto-scrolls only while dragging and stops on release', () => {
    vi.useFakeTimers()
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback)
      return frames.length
    })
    const cancelAnimationFrame = vi.fn()
    vi.stubGlobal('cancelAnimationFrame', cancelAnimationFrame)
    const scrollBy = vi.fn()
    vi.stubGlobal('scrollBy', scrollBy)
    mockRowRects()
    const { container } = renderRows({ list: buildNodes(600) })
    const row = rowElements(container)[0]!

    pointerMoveAt(row, globalThis.innerHeight - 1)

    expect(frames).toHaveLength(0)

    activate(row, 13)
    pointerMoveAt(row, globalThis.innerHeight - 1)

    expect(frames).toHaveLength(1)

    frames[0]!(0)

    expect(scrollBy).toHaveBeenCalledWith(0, EDGE_SCROLL_STEP)

    pointerUpAt(row, globalThis.innerHeight - 1)

    expect(cancelAnimationFrame).toHaveBeenCalledTimes(1)
  })

  it.each(['locked', 'hidden'] as const)('stops auto-scrolling when the source becomes %s', (reason) => {
    vi.useFakeTimers()
    const frames = new Map<number, FrameRequestCallback>()
    let frameId = 0
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++frameId, callback)
      return frameId
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
    const scrollBy = vi.fn()
    vi.stubGlobal('scrollBy', scrollBy)
    mockRowRects()
    const view = renderRows()
    const row = rowElements(view.container)[0]!
    const renderList = (canceled: boolean): ReactNode => (
      <NodeList
        dragFreeze={view.dragFreeze}
        locked={canceled && reason === 'locked'}
        nodes={canceled && reason === 'hidden' ? nodes.slice(1) : nodes}
        renderInput={(node, label) => <textarea aria-label={label} readOnly value={node.text} />}
        onEnter={() => undefined}
        onDrop={view.onMove}
      />
    )

    activate(row, 13)
    pointerMoveAt(row, globalThis.innerHeight - 1)

    expect(frames.size).toBe(1)
    const frame = frames.values().next().value!
    frames.clear()
    act(() => frame(0))

    expect(scrollBy).toHaveBeenCalledWith(0, EDGE_SCROLL_STEP)
    expect(frames.size).toBe(1)

    view.rerender(renderList(true))

    expect(document.body).not.toHaveClass('node-drag-active')
    expect(frames.size).toBe(0)
    // Cancellation leaves caret release to the pointer-release owner.
    expect(view.dragFreeze.end).toHaveBeenCalledTimes(1)

    view.rerender(renderList(false))
    pointerMoveAt(view.container.querySelector('.node-list')!, globalThis.innerHeight - 1)

    expect(frames.size).toBe(0)
    expect(scrollBy).toHaveBeenCalledTimes(1)
    expect(view.onMove).not.toHaveBeenCalled()

    const nextSource = rowElements(view.container)[0]!
    activate(nextSource, 13)

    expect(frames.size).toBe(0)
    expect(view.container.querySelector('.node-row-drop-on, .node-row-drop-before, .node-row-drop-after')).toBeNull()

    pointerMoveAt(nextSource, globalThis.innerHeight - 1)

    expect(frames.size).toBe(1)

    pointerUpAt(nextSource, globalThis.innerHeight - 1)

    expect(frames.size).toBe(0)
    expect(view.onMove).toHaveBeenCalledWith('a', { parentId: null, index: 1 })
  })

  it('stops auto-scrolling while the pointer is over the toolbar', () => {
    vi.useFakeTimers()
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback)
      return frames.length
    })
    const cancelAnimationFrame = vi.fn()
    vi.stubGlobal('cancelAnimationFrame', cancelAnimationFrame)
    vi.stubGlobal('scrollBy', vi.fn())
    mockRowRects(40)
    render(<LocationBar path={[nodes[0]!]} currentParentId="a" onNavigate={() => undefined} />)
    const toolbar = document.querySelector<HTMLElement>('.location-bar')!
    vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(rect(0, 30))
    const root = screen.getByRole('button', { name: 'Top level' })
    const { container } = renderRows({ list: buildNodes(10) })
    const row = rowElements(container)[0]!

    activate(row, 50)
    // Inside the top edge margin of the content area, away from the toolbar: scrolling starts.
    pointerMoveAt(row, 50)

    expect(frames).toHaveLength(1)

    pointerMoveAt(root, 15)

    expect(cancelAnimationFrame).toHaveBeenCalledTimes(1)
    expect(frames).toHaveLength(1)

    // Leaving the toolbar for the content area resumes scrolling.
    pointerMoveAt(row, 50)

    expect(frames).toHaveLength(2)
  })

  it('recomputes the drop target after auto-scrolling changes the mounted rows', () => {
    vi.useFakeTimers()
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback)
      return frames.length
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    vi.stubGlobal('scrollBy', vi.fn())
    mockRowRects()
    const { container, onMove } = renderRows({ list: buildNodes(600) })
    const row = rowElements(container)[0]!

    activate(row, 13)
    pointerMoveAt(row, globalThis.innerHeight - 1)

    expect(frames).toHaveLength(1)

    mockRowRects(-ROW_HEIGHT_ESTIMATE * 400 - 8)

    fireEvent.scroll(window)

    const list = container.querySelector('.node-list')
    if (list === null) throw new Error('The node list was not rendered.')
    const marker = container.querySelector('.node-row-drop-before, .node-row-drop-after')

    expect(marker).not.toBeNull()

    pointerUpAt(list, globalThis.innerHeight - 1)

    expect(onMove).toHaveBeenCalledWith('n0', { parentId: null, index: 430 })
  })

  it('auto-scrolls an unwindowed list and follows the rows moving under a stationary pointer', () => {
    vi.useFakeTimers()
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback)
      return frames.length
    })
    const cancelAnimationFrame = vi.fn()
    vi.stubGlobal('cancelAnimationFrame', cancelAnimationFrame)
    const scrollBy = vi.fn()
    vi.stubGlobal('scrollBy', scrollBy)
    mockRowRects()
    const { container, onMove } = renderRows({ list: buildNodes(10) })

    const rows = rowElements(container)

    activate(rows[5]!, 13)
    pointerMoveAt(rows[5]!, 2)

    expect(frames).toHaveLength(1)

    frames[0]!(0)

    expect(scrollBy).toHaveBeenCalledWith(0, -EDGE_SCROLL_STEP)
    expect(rows[0]).toHaveClass('node-row-drop-before')

    mockRowRects(-2 * ROW_HEIGHT_ESTIMATE)

    fireEvent.scroll(window)

    expect(rows[0]).not.toHaveClass('node-row-drop-before')
    expect(rows[2]).toHaveClass('node-row-drop-before')

    pointerUpAt(rows[5]!, 2)

    expect(onMove).toHaveBeenCalledWith('n5', { parentId: null, index: 2 })
    expect(cancelAnimationFrame).toHaveBeenCalled()
  })

  it('never arms or keeps a pending hold when windowing unmounts the pressed row', () => {
    vi.useFakeTimers()
    mockRowRects()
    const { container, dragFreeze } = renderRows({ list: buildNodes(600) })
    const list = container.querySelector('.node-list')!
    const pressedRow = rowElements(container)[0]!

    pointerDownAt(pressedRow, 13)
    // Scrolling far enough unmounts the pressed row while its hold is still pending. The hold
    // timer must not arm against the missing element, and a later pointer move must cancel the
    // pending hold instead of reading bounds from it.
    mockRowRects(-ROW_HEIGHT_ESTIMATE * 300)

    fireEvent.scroll(window)

    expect(container.contains(pressedRow)).toBe(false)

    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS * 2))

    expect(container.querySelector('.node-row-dragging')).toBeNull()
    expect(document.body).not.toHaveClass('node-drag-active')
    expect(dragFreeze.begin).not.toHaveBeenCalled()

    pointerMoveAt(list, 13)
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS * 2))

    expect(container.querySelector('.node-row-dragging')).toBeNull()
    expect(document.body).not.toHaveClass('node-drag-active')
    expect(dragFreeze.begin).not.toHaveBeenCalled()
  })
})

function mockRows(rectTop: number, height = ROW_HEIGHT_ESTIMATE): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    top: rectTop,
    height,
    bottom: rectTop + height,
    left: 0,
    right: 0,
    width: 0,
    x: 0,
    y: rectTop,
    toJSON: () => ({}),
  } as DOMRect)
}
