// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Document, TreeNode } from '../domain/document'
import { ReturnPositions } from '../application/return-positions'
import { moveWorkspaceTab, type WorkspaceTabs } from '../application/workspace-tabs'
import { APPLE_SHORTCUTS } from './shortcut-profile'
import { WorkspaceTabBar } from './WorkspaceTabBar'

const node = (id: string, text: string, children: TreeNode[] = []): TreeNode => ({ id, text, children })
const document: Document = { roots: [node('a', 'Projects', [node('b', 'Launch')])], agendaDays: [] }

function place(currentParentId: string | null, agenda = false) {
  return {
    location: { currentParentId, selectedNodeId: currentParentId ?? 'a' },
    cursor: 0,
    returnPositions: new ReturnPositions(),
    ...(agenda ? { agendaNotebook: {} as never } : {}),
  }
}

const tabs: WorkspaceTabs = {
  tabs: [{ id: 10, place: place(null) }, { id: 11 }, { id: 12, place: place('b', true) }],
  active: 1,
}

function renderBar(state: WorkspaceTabs = tabs, canChange = true) {
  const handlers = { onSelect: vi.fn(), onClose: vi.fn(), onOpen: vi.fn(), onMove: vi.fn() }
  let live = state
  handlers.onMove.mockImplementation((from: number, to: number) => {
    live = moveWorkspaceTab(live, from, to)
  })
  render(
    <WorkspaceTabBar
      document={document}
      tabs={state}
      active={{ currentParentId: 'a', agenda: false }}
      shortcuts={APPLE_SHORTCUTS}
      getTabs={() => live}
      canChange={() => canChange}
      {...handlers}
    />,
  )
  return handlers
}

beforeEach(() => {
  HTMLElement.prototype.setPointerCapture = vi.fn()
})
afterEach(cleanup)

// @requirement PRODUCT.md §27.4
it('titles each tab by its place, marks the active tab and shows the shortcut hints', () => {
  renderBar()

  const shown = screen.getAllByRole('tab')

  expect(shown.map((tab) => tab.getAttribute('aria-label'))).toEqual(['Top level', 'Projects', 'Agenda'])
  expect(shown.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false'])
  expect(shown.map((tab) => tab.querySelector('.workspace-tab-shortcut')?.textContent)).toEqual(['⌘1', '⌘2', '⌘3'])
  expect(shown[0]!.querySelector('.workspace-tab-root svg')).not.toBeNull()
})

it('selects on press, closes on middle press or the close button, and opens from the new-tab button', () => {
  const handlers = renderBar()
  const [first, , last] = screen.getAllByRole('tab')

  fireEvent.pointerDown(first!, { button: 0, pointerId: 1, clientX: 10 })
  fireEvent.pointerUp(first!, { pointerId: 1 })
  fireEvent.pointerDown(last!, { button: 1, pointerId: 2 })
  fireEvent.mouseDown(screen.getAllByRole('button', { name: 'Close tab' })[1]!)
  fireEvent.mouseDown(screen.getByRole('button', { name: 'New tab' }))

  expect(handlers.onSelect.mock.calls).toEqual([[0]])
  expect(handlers.onClose.mock.calls).toEqual([[2], [1]])
  expect(handlers.onOpen).toHaveBeenCalledOnce()
})

// @requirement PRODUCT.md §27.5
it('shows a pin in place of the close button on a pinned tab and does not close it on a middle press', () => {
  const handlers = renderBar({
    ...tabs,
    tabs: tabs.tabs.map((tab) => (tab.id === 12 ? { ...tab, pinned: true } : tab)),
  })
  const [first, second, last] = screen.getAllByRole('tab')

  fireEvent.pointerDown(last!, { button: 1, pointerId: 1 })
  fireEvent.pointerDown(last!, { button: 0, pointerId: 2, clientX: 10 })
  fireEvent.pointerUp(last!, { pointerId: 2 })
  fireEvent.pointerDown(first!, { button: 1, pointerId: 3 })

  expect(last!.querySelector('.workspace-tab-pin svg')).not.toBeNull()
  expect(last!.querySelector('.workspace-tab-pin')).toHaveAttribute('title', 'Pinned tab')
  expect(last).toHaveAccessibleName('Agenda, pinned')
  expect(last!.querySelector('.workspace-tab-close')).toBeNull()
  expect(first!.querySelector('.workspace-tab-pin')).toBeNull()
  expect(second!.querySelector('.workspace-tab-close')).not.toBeNull()
  expect(screen.getAllByRole('button', { name: 'Close tab' })).toHaveLength(2)
  expect(handlers.onSelect.mock.calls).toEqual([[2]])
  expect(handlers.onClose.mock.calls).toEqual([[0]])
})

it('keeps editor focus when the strip is pressed', () => {
  renderBar()

  const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
  screen.getAllByRole('tab')[0]!.dispatchEvent(event)

  expect(event.defaultPrevented).toBe(true)
})

// @requirement PRODUCT.md §27.4
it('reorders a dragged tab past half of its neighbor and follows the live order', () => {
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 100 } as DOMRect)
  const handlers = renderBar()
  const [first] = screen.getAllByRole('tab')
  const strip = screen.getByRole('tablist')

  fireEvent.pointerDown(first!, { button: 0, pointerId: 1, clientX: 50 })
  fireEvent.pointerMove(strip, { pointerId: 1, clientX: 52 })

  expect(handlers.onMove).not.toHaveBeenCalled()

  fireEvent.pointerMove(strip, { pointerId: 1, clientX: 110 })
  fireEvent.pointerMove(strip, { pointerId: 1, clientX: 215 })
  fireEvent.pointerUp(strip, { pointerId: 1 })

  expect(handlers.onMove.mock.calls).toEqual([
    [0, 1],
    [1, 2],
  ])
  rect.mockRestore()
})

// @requirement PRODUCT.md §27
it('selects, closes, opens and drags nothing while tabs cannot change', () => {
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 100 } as DOMRect)
  const handlers = renderBar(tabs, false)
  const [first, , last] = screen.getAllByRole('tab')
  const strip = screen.getByRole('tablist')

  fireEvent.pointerDown(first!, { button: 0, pointerId: 1, clientX: 50 })
  fireEvent.pointerMove(strip, { pointerId: 1, clientX: 215 })
  fireEvent.pointerUp(strip, { pointerId: 1 })
  fireEvent.pointerDown(last!, { button: 1, pointerId: 2 })
  fireEvent.mouseDown(screen.getAllByRole('button', { name: 'Close tab' })[0]!)
  fireEvent.mouseDown(screen.getByRole('button', { name: 'New tab' }))

  expect(Object.values(handlers).every((handler) => handler.mock.calls.length === 0)).toBe(true)
  rect.mockRestore()
})
