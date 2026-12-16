// @vitest-environment jsdom
import { act, fireEvent, screen, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { Document } from '../domain/document'
import { createAppHarness, settleApp } from './test/app-harness'

const vimModeBadge = () => document.querySelector('.status-controls .vim-mode')
const pane = () => document.querySelector('.marks-pane')
const items = () => screen.getAllByRole('option').map((item) => item.textContent)
const sidebarButton = () => screen.getByRole('button', { name: /Sidebar$/ })

// Plans (marked) > Budget, Untitled (marked, empty); Ideas; Trip > Tickets (marked). Archive holds a marked branch.
const marked: Document = {
  roots: [
    {
      id: 'plans',
      text: 'Plans',
      marked: true,
      children: [
        { id: 'budget', text: 'Budget', children: [] },
        { id: 'blank', text: '  ', marked: true, children: [] },
      ],
    },
    { id: 'ideas', text: 'Ideas', children: [] },
    { id: 'trip', text: 'Trip', children: [{ id: 'tickets', text: 'Tickets', marked: true, children: [] }] },
  ],
  trash: [{ id: 'gone', text: 'Archived plan', marked: true, children: [] }],
}

// @requirement PRODUCT.md §27.4
it('lists the marked live nodes in document order and highlights the one open in the main view', async () => {
  await createAppHarness({ vimEnabled: true, document: marked })

  expect(pane()).not.toBeNull()
  expect(screen.getByRole('listbox', { name: 'Marked nodes' })).toBeInTheDocument()
  expect(items()).toEqual(['Plans', 'Untitled', 'Tickets'])
  expect(screen.queryByRole('option', { selected: true })).toBeNull()
  expect(sidebarButton()).toHaveAccessibleName('Hide Sidebar')
  expect(document.querySelector('.tree-app')).toHaveClass('tree-app-sidebar')
})

// @requirement PRODUCT.md §27.4
it('opens a chosen item as the current parent with the heading focused, and ends Vim Insert', async () => {
  const f = await createAppHarness({ vimEnabled: true, document: marked })
  const input = document.activeElement as HTMLElement
  await f.press(input, 'i')
  expect(vimModeBadge()).toHaveTextContent('INSERT')
  const tickets = screen.getByRole('option', { name: 'Tickets' })

  const pressed = fireEvent.mouseDown(tickets)
  fireEvent.click(tickets)
  await settleApp()

  expect(pressed).toBe(false)
  expect(f.snapshot().location).toEqual({ currentParentId: 'tickets', selectedNodeId: 'tickets' })
  expect(document.activeElement).toHaveClass('node-input', 'current-parent-input')
  expect(document.activeElement).toHaveTextContent('Tickets')
  expect(vimModeBadge()).toHaveTextContent('NORMAL')
  expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Tickets')
})

// @requirement PRODUCT.md §27.4
it('changes nothing for the item already open, and keeps Vim Insert', async () => {
  const f = await createAppHarness({ vimEnabled: true, document: marked })
  fireEvent.click(screen.getByRole('option', { name: 'Plans' }))
  await settleApp()
  const input = document.activeElement as HTMLElement
  await f.press(input, 'i')
  const before = f.snapshot()

  fireEvent.click(screen.getByRole('option', { name: 'Plans' }))
  await settleApp()

  expect(f.snapshot().location).toEqual(before.location)
  expect(document.activeElement).toBe(input)
  expect(vimModeBadge()).toHaveTextContent('INSERT')
})

// @requirement PRODUCT.md §27.4
// @requirement PRODUCT.md §27.6
it('leaves Archive for a chosen item and highlights no item while Archive is shown', async () => {
  const f = await createAppHarness({ vimEnabled: true, document: marked })
  fireEvent.click(screen.getByRole('option', { name: 'Plans' }))
  await settleApp()
  act(() => f.store.openArchive(0))
  await settleApp()

  expect(screen.queryByRole('option', { selected: true })).toBeNull()
  expect(items()).toEqual(['Plans', 'Untitled', 'Tickets'])

  fireEvent.click(screen.getByRole('option', { name: 'Untitled' }))
  await settleApp()

  expect(f.store.isArchiveOpen()).toBe(false)
  expect(f.snapshot().location).toEqual({ currentParentId: 'blank', selectedNodeId: 'blank' })
  expect(document.activeElement).toHaveClass('node-input', 'current-parent-input')
})

// @requirement PRODUCT.md §27.4
it('hides itself while nothing is marked, and the sidebar controls show the empty pane for the session', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: { roots: [{ id: 'a', text: 'Alpha', children: [] }] },
  })
  const input = document.activeElement as HTMLElement
  await f.press(input, 'i')

  expect(pane()).toBeNull()
  expect(sidebarButton()).toHaveAccessibleName('Show Sidebar')

  await f.press(input, 's', { metaKey: true, ctrlKey: true, code: 'KeyS' })

  expect(within(pane() as HTMLElement).getByText('No marked nodes')).toBeInTheDocument()
  expect(f.store.isTabColumnHidden()).toBe(false)
  expect(document.activeElement).toBe(input)
  expect(vimModeBadge()).toHaveTextContent('INSERT')

  fireEvent.click(sidebarButton())
  await settleApp()

  expect(pane()).toBeNull()
  expect(f.store.isTabColumnHidden()).toBe(true)
})

// @requirement PRODUCT.md §27.4
it('returns when a node is marked unless the user hid it, and hides when the last mark goes', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: { roots: [{ id: 'a', text: 'Alpha', children: [] }] },
  })

  act(() => void f.store.toggleMarkNode('a'))
  await settleApp()

  expect(items()).toEqual(['Alpha'])

  act(() => void f.store.toggleMarkNode('a'))
  await settleApp()

  expect(pane()).toBeNull()

  act(() => void f.store.toggleMarkNode('a'))
  await settleApp()
  fireEvent.click(sidebarButton())
  await settleApp()
  act(() => void f.store.toggleMarkNode('a'))
  act(() => void f.store.toggleMarkNode('a'))
  await settleApp()

  expect(pane()).toBeNull()
  expect(sidebarButton()).toHaveAccessibleName('Show Sidebar')
})

// @requirement PRODUCT.md §1.4
it('shows no sidebar in the browser', async () => {
  await createAppHarness({ vimEnabled: true, document: marked, browser: true })

  expect(pane()).toBeNull()
  expect(screen.queryByRole('button', { name: /Sidebar$/ })).toBeNull()
})
