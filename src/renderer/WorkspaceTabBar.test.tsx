// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Document, TreeNode } from '../domain/document'
import { ReturnPositions } from '../application/return-positions'
import { moveWorkspaceTab, type WorkspaceTabs } from '../application/workspace-tabs'
import { TAB_COLUMN_WIDTH_PROPERTY, WorkspaceTabBar } from './WorkspaceTabBar'

const node = (id: string, text: string, children: TreeNode[] = []): TreeNode => ({ id, text, children })
const document: Document = { roots: [node('a', 'Projects', [node('b', 'Launch')])] }

function place(currentParentId: string | null) {
  return {
    location: { currentParentId, selectedNodeId: currentParentId ?? 'a' },
    cursor: 0,
    returnPositions: new ReturnPositions(),
  }
}

const tabs: WorkspaceTabs = {
  tabs: [{ id: 10, place: place(null) }, { id: 11 }, { id: 12, place: place('b') }],
  active: 1,
}
const movable: WorkspaceTabs = { tabs: [{ id: 10, place: place('b') }, ...tabs.tabs.slice(1)], active: 1 }

function renderBar(state: WorkspaceTabs = tabs, canChange = true) {
  const handlers = { onSelect: vi.fn(), onClose: vi.fn(), onMove: vi.fn(), onResize: vi.fn() }
  let live = state
  handlers.onSelect.mockImplementation((index: number) => {
    live = { ...live, active: index }
  })
  handlers.onMove.mockImplementation((from: number, to: number) => {
    live = moveWorkspaceTab(live, from, to)
  })
  const { container } = render(
    <main className="tree-app">
      <WorkspaceTabBar
        document={document}
        tabs={state}
        active={{ currentParentId: 'a' }}
        getTabs={() => live}
        onActivation={() => () => undefined}
        canChange={() => canChange}
        {...handlers}
      />
    </main>,
  )
  return { handlers, root: container.querySelector<HTMLElement>('.tree-app')! }
}

beforeEach(() => {
  HTMLElement.prototype.setPointerCapture = vi.fn()
})
afterEach(cleanup)

// @requirement PRODUCT.md §27.4
it('titles each tab by its place, pins Top level and shows no shortcut hints', () => {
  renderBar()

  const shown = screen.getAllByRole('tab')

  expect(screen.getByRole('tablist')).toHaveAttribute('aria-orientation', 'vertical')
  expect(shown.map((tab) => tab.getAttribute('aria-label'))).toEqual(['Top level', 'Projects', 'Launch'])
  expect(shown.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false'])
  expect(shown.map((tab) => tab.querySelector('.workspace-tab-text')?.textContent)).toEqual([
    'Top level',
    'Projects',
    'Launch',
  ])
  expect(shown[0]).toHaveClass('workspace-tab-root')
  expect(shown[1]).not.toHaveClass('workspace-tab-root')
  expect(shown.map((tab) => tab.textContent)).toEqual(['Top level', 'Projects', 'Launch'])
})

// @requirement PRODUCT.md §27.4
it('keeps the root mounted outside the visible slice without changing its number or moving it on drag', () => {
  const many = Array.from({ length: 500 }, (_, id) => ({ id, place: place('b') }))
  const { handlers } = renderBar({ tabs: [{ id: 501 }, ...many, { id: 502, place: place(null) }], active: 0 })
  const root = screen.getByRole('tab', { name: 'Top level' })
  const list = screen.getByRole('tablist')

  expect(screen.getAllByRole('tab').length).toBeLessThan(100)
  expect(root).toHaveAttribute('aria-posinset', '502')

  fireEvent.pointerDown(root, { button: 0, pointerId: 1, clientY: 15 })
  fireEvent.pointerMove(list, { pointerId: 1, clientY: 100 })
  fireEvent.pointerUp(list, { pointerId: 1 })

  expect(handlers.onSelect).toHaveBeenCalledWith(501)
  expect(handlers.onMove).not.toHaveBeenCalled()
  expect(root).not.toHaveClass('workspace-tab-dragging')
})

it('selects on press and closes on middle press or the close button', () => {
  const { handlers } = renderBar()
  const [first, , last] = screen.getAllByRole('tab')

  fireEvent.pointerDown(first!, { button: 0, pointerId: 1, clientY: 10 })
  fireEvent.pointerUp(first!, { pointerId: 1 })
  fireEvent.pointerDown(last!, { button: 1, pointerId: 2 })
  fireEvent.mouseDown(screen.getAllByRole('button', { name: 'Close tab' })[1]!)

  expect(handlers.onSelect.mock.calls).toEqual([[0]])
  expect(handlers.onClose.mock.calls).toEqual([[2], [1]])
})

// @requirement PRODUCT.md §27.5
it('shows a mark in place of the close button on a marked tab and does not close it on a middle press', () => {
  const { handlers } = renderBar({
    ...tabs,
    tabs: tabs.tabs.map((tab) => (tab.id === 12 ? { ...tab, flag: 'marked' } : tab)),
  })
  const [first, second, last] = screen.getAllByRole('tab')

  fireEvent.pointerDown(last!, { button: 1, pointerId: 1 })
  fireEvent.pointerDown(last!, { button: 0, pointerId: 2, clientY: 10 })
  fireEvent.pointerUp(last!, { pointerId: 2 })
  fireEvent.pointerDown(first!, { button: 1, pointerId: 3 })

  expect(last!.querySelector('.node-mark')).toBeVisible()
  expect(last).toHaveAccessibleName('Launch, marked')
  expect(last!.querySelector('.workspace-tab-close')).toBeNull()
  expect(first!.querySelector('.workspace-tab-pin')).toBeNull()
  expect(second!.querySelector('.workspace-tab-close')).not.toBeNull()
  expect(screen.getAllByRole('button', { name: 'Close tab' })).toHaveLength(2)
  expect(handlers.onSelect.mock.calls).toEqual([[2]])
  expect(handlers.onClose.mock.calls).toEqual([[0]])
})

it('keeps editor focus when a tab, the column or its edge is pressed', () => {
  renderBar()
  const targets = [
    screen.getAllByRole('tab')[0]!,
    screen.getByRole('tablist').parentElement!,
    screen.getByRole('separator', { name: 'Resize tab column' }),
  ]

  const prevented = targets.map((target) => {
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    target.dispatchEvent(event)
    return event.defaultPrevented
  })

  expect(prevented).toEqual([true, true, true])
})

// @requirement PRODUCT.md §27.4
it('reorders a dragged tab past half of its neighbor and follows the live order', () => {
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: 30 } as DOMRect)
  const { handlers } = renderBar(movable)
  const [first] = screen.getAllByRole('tab')
  const list = screen.getByRole('tablist')

  fireEvent.pointerDown(first!, { button: 0, pointerId: 1, clientX: 400, clientY: 15 })
  fireEvent.pointerMove(list, { pointerId: 1, clientX: 400, clientY: 17 })

  expect(handlers.onMove).not.toHaveBeenCalled()

  // A horizontal movement does not reorder the column.
  fireEvent.pointerMove(list, { pointerId: 1, clientX: 900, clientY: 17 })

  expect(handlers.onMove).not.toHaveBeenCalled()

  fireEvent.pointerMove(list, { pointerId: 1, clientX: 400, clientY: 33 })
  fireEvent.pointerMove(list, { pointerId: 1, clientX: 400, clientY: 64 })
  fireEvent.pointerUp(list, { pointerId: 1 })

  expect(handlers.onMove.mock.calls).toEqual([
    [0, 1],
    [1, 2],
  ])
  rect.mockRestore()
})

// @requirement PRODUCT.md §27.4
it('counts the gap between tabs in a slot, so the dragged tab stays under the pointer after a swap', () => {
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: 30 } as DOMRect)
  const computedStyle = globalThis.getComputedStyle
  const style = vi
    .spyOn(globalThis, 'getComputedStyle')
    .mockImplementation((element, pseudo) =>
      element.getAttribute('role') === 'tablist'
        ? ({ rowGap: '2px' } as CSSStyleDeclaration)
        : computedStyle(element, pseudo),
    )
  const { handlers } = renderBar(movable)
  const [first] = screen.getAllByRole('tab')
  const list = screen.getByRole('tablist')

  fireEvent.pointerDown(first!, { button: 0, pointerId: 1, clientY: 15 })
  fireEvent.pointerMove(list, { pointerId: 1, clientY: 32 })

  // Past half of a 32px slot the tab swaps, and sits 15px above its new slot, where the pointer is.
  expect(handlers.onMove.mock.calls).toEqual([[0, 1]])
  expect(first!.style.transform).toBe('translateY(-15px)')

  fireEvent.pointerUp(list, { pointerId: 1 })
  style.mockRestore()
  rect.mockRestore()
})

// @requirement PRODUCT.md §27
it('selects, closes and drags nothing while tabs cannot change', () => {
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: 30 } as DOMRect)
  const { handlers } = renderBar(tabs, false)
  const [first, , last] = screen.getAllByRole('tab')
  const list = screen.getByRole('tablist')

  fireEvent.pointerDown(first!, { button: 0, pointerId: 1, clientY: 15 })
  fireEvent.pointerMove(list, { pointerId: 1, clientY: 90 })
  fireEvent.pointerUp(list, { pointerId: 1 })
  fireEvent.pointerDown(last!, { button: 1, pointerId: 2 })
  fireEvent.mouseDown(screen.getAllByRole('button', { name: 'Close tab' })[0]!)

  expect(Object.values(handlers).every((handler) => handler.mock.calls.length === 0)).toBe(true)
  rect.mockRestore()
})

/**
 * Lays the column out as the stylesheet does: the requested width, 200 by default, no wider than the window
 * allows.
 */
function layOutColumn(windowLimit: number) {
  return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const requested = this.closest<HTMLElement>('.tree-app')?.style.getPropertyValue(TAB_COLUMN_WIDTH_PROPERTY)
    return { width: Math.min(Number.parseFloat(requested ?? '') || 200, windowLimit) } as DOMRect
  })
}

// @requirement PRODUCT.md §27.4
it('follows the pointer with the column width within its range and reports the width once the drag ends', () => {
  const rect = layOutColumn(1000)
  const { handlers, root } = renderBar()
  const edge = screen.getByRole('separator', { name: 'Resize tab column' })
  const width = () => root.style.getPropertyValue(TAB_COLUMN_WIDTH_PROPERTY)

  fireEvent.pointerDown(edge, { button: 0, pointerId: 1, clientX: 200 })
  fireEvent.pointerMove(edge, { pointerId: 1, clientX: 260.4 })

  expect(width()).toBe('260px')
  expect(handlers.onResize).not.toHaveBeenCalled()

  fireEvent.pointerMove(edge, { pointerId: 1, clientX: 20 })

  expect(width()).toBe('120px')

  fireEvent.pointerMove(edge, { pointerId: 1, clientX: 900 })

  expect(width()).toBe('480px')

  fireEvent.pointerMove(edge, { pointerId: 1, clientX: 300 })
  fireEvent.pointerUp(edge, { pointerId: 1 })
  fireEvent.pointerMove(edge, { pointerId: 1, clientX: 350 })

  expect(handlers.onResize.mock.calls).toEqual([[300]])
  expect(width()).toBe('300px')

  // A press without movement, or with another button, changes no width.
  fireEvent.pointerDown(edge, { button: 0, pointerId: 2, clientX: 200 })
  fireEvent.pointerUp(edge, { pointerId: 2 })
  fireEvent.pointerDown(edge, { button: 2, pointerId: 3, clientX: 200 })
  fireEvent.pointerMove(edge, { pointerId: 3, clientX: 400 })
  fireEvent.pointerUp(edge, { pointerId: 3 })

  expect(handlers.onResize.mock.calls).toEqual([[300]])
  expect(width()).toBe('300px')
  rect.mockRestore()
})

// @requirement PRODUCT.md §27.4
it('in a narrow window keeps the saved width for a drag that shows no change and saves the width shown', () => {
  const rect = layOutColumn(340)
  const { handlers, root } = renderBar()
  root.style.setProperty(TAB_COLUMN_WIDTH_PROPERTY, '400px')
  const edge = screen.getByRole('separator', { name: 'Resize tab column' })
  const width = () => root.style.getPropertyValue(TAB_COLUMN_WIDTH_PROPERTY)

  // The column shows 340 of the saved 400; the drag past it and back, or a slip outward, shows no change.
  fireEvent.pointerDown(edge, { button: 0, pointerId: 1, clientX: 340 })
  fireEvent.pointerMove(edge, { pointerId: 1, clientX: 380 })
  fireEvent.pointerMove(edge, { pointerId: 1, clientX: 342 })
  fireEvent.pointerUp(edge, { pointerId: 1 })

  expect(handlers.onResize).not.toHaveBeenCalled()
  expect(width()).toBe('400px')

  fireEvent.pointerDown(edge, { button: 0, pointerId: 2, clientX: 340 })
  fireEvent.pointerMove(edge, { pointerId: 2, clientX: 330 })
  fireEvent.pointerUp(edge, { pointerId: 2 })

  expect(handlers.onResize.mock.calls).toEqual([[330]])
  expect(width()).toBe('330px')

  // Dragged past what the window shows, the column keeps the width it shows.
  fireEvent.pointerDown(edge, { button: 0, pointerId: 3, clientX: 330 })
  fireEvent.pointerMove(edge, { pointerId: 3, clientX: 500 })
  fireEvent.pointerUp(edge, { pointerId: 3 })

  expect(handlers.onResize.mock.calls).toEqual([[330], [340]])
  expect(width()).toBe('340px')
  rect.mockRestore()
})

// @requirement PRODUCT.md §27.4
it('changes no width when the column closes during a drag of its edge', () => {
  const rect = layOutColumn(1000)
  const { handlers, root } = renderBar()
  const edge = screen.getByRole('separator', { name: 'Resize tab column' })

  fireEvent.pointerDown(edge, { button: 0, pointerId: 1, clientX: 200 })
  fireEvent.pointerMove(edge, { pointerId: 1, clientX: 300 })

  expect(root.style.getPropertyValue(TAB_COLUMN_WIDTH_PROPERTY)).toBe('300px')

  cleanup()

  expect(root.style.getPropertyValue(TAB_COLUMN_WIDTH_PROPERTY)).toBe('')
  expect(handlers.onResize).not.toHaveBeenCalled()
  rect.mockRestore()
})
