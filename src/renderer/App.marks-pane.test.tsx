// @vitest-environment jsdom
import { act, fireEvent, screen, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { Document } from '../domain/document'
import { setSelectionRange } from './editor-dom'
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

const list = () => screen.getByRole('listbox', { name: 'Marked nodes' })
const cursorTitle = () => document.getElementById(list().getAttribute('aria-activedescendant') ?? '')?.textContent
const NEXT_PANE = { key: '}', code: 'BracketRight', metaKey: true, shiftKey: true }
const PREVIOUS_PANE = { key: 'Tab', code: 'Tab', ctrlKey: true, shiftKey: true }

// @requirement PRODUCT.md §27.4
it('moves focus to the pane and back, and the tree keeps its Vim mode, row and caret', async () => {
  const f = await createAppHarness({ vimEnabled: true, document: marked })
  const input = document.activeElement as HTMLElement
  await f.press(input, 'i')
  await f.focus(input, 2)
  const before = f.snapshot()

  await f.press(input, NEXT_PANE.key, NEXT_PANE)

  expect(list()).toHaveFocus()
  // Nothing is highlighted at the top level, so the cursor starts on the first item.
  expect(cursorTitle()).toBe('Plans')
  expect(vimModeBadge()).toHaveTextContent('INSERT')

  await f.press(list(), 'j')
  await f.press(list(), 'Escape')

  expect(list()).toHaveFocus()
  expect(cursorTitle()).toBe('Untitled')

  await f.press(list(), PREVIOUS_PANE.key, PREVIOUS_PANE)

  expect(document.activeElement).toBe(input)
  expect(f.selection(input)).toEqual({ start: 2, end: 2 })
  expect(vimModeBadge()).toHaveTextContent('INSERT')
  expect(f.snapshot().location).toEqual(before.location)
})

// @requirement PRODUCT.md §27.4
it.each([
  [true, 'G'],
  [false, 'End'],
])(
  'opens the item under the cursor with Enter and focuses the tree in Normal mode (Vim %s)',
  async (vimEnabled, last) => {
    const f = await createAppHarness({ vimEnabled, document: marked })
    const input = document.activeElement as HTMLElement
    if (vimEnabled) await f.press(input, 'i')
    await f.press(input, NEXT_PANE.key, NEXT_PANE)

    await f.press(list(), last, { shiftKey: last === 'G' })
    await f.press(list(), 'Enter')

    expect(f.snapshot().location).toEqual({ currentParentId: 'tickets', selectedNodeId: 'tickets' })
    expect(document.activeElement).toHaveClass('node-input', 'current-parent-input')
    if (vimEnabled) expect(vimModeBadge()).toHaveTextContent('NORMAL')
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Tickets')

    // Back in the pane, the cursor is on the open item; Enter there returns focus without a change of place.
    await f.press(document.activeElement as HTMLElement, NEXT_PANE.key, NEXT_PANE)

    expect(cursorTitle()).toBe('Tickets')

    await f.press(list(), 'Enter')

    expect(document.activeElement).toHaveClass('current-parent-input')
    expect(f.snapshot().location).toEqual({ currentParentId: 'tickets', selectedNodeId: 'tickets' })
  },
)

// @requirement PRODUCT.md §27.4
// @requirement PRODUCT.md §20.14
it('opens Search from the pane and returns focus to the pane when Search closes', async () => {
  const f = await createAppHarness({ vimEnabled: false, document: marked })
  await f.press(document.activeElement as HTMLElement, NEXT_PANE.key, NEXT_PANE)
  await f.press(list(), 'ArrowDown')

  await f.press(list(), '/')

  const query = screen.getByRole('searchbox', { name: 'Search query' })
  expect(query).toHaveFocus()

  await f.press(query, 'Escape')

  expect(list()).toHaveFocus()
  expect(cursorTitle()).toBe('Untitled')
})

// @requirement PRODUCT.md §27.4
// @requirement PRODUCT.md §20.2.28
it.each([
  ['Cmd+Shift+P', 'p', { metaKey: true, shiftKey: true }],
  [':', ':', {}],
])('opens the command panel from the pane with %s and returns focus to the pane', async (_, key, modifiers) => {
  const f = await createAppHarness({ vimEnabled: true, document: marked })
  const input = document.activeElement as HTMLElement
  // The tree's Insert mode stays while the pane has focus, so the pane itself reads `:`.
  await f.press(input, 'i')
  await f.press(input, NEXT_PANE.key, NEXT_PANE)

  await f.press(list(), key, modifiers)

  const command = screen.getByLabelText('Command')
  expect(command).toHaveFocus()

  await f.press(command, 'Escape')

  expect(list()).toHaveFocus()
})

// @requirement PRODUCT.md §27.4
// @requirement PRODUCT.md §20.14.7
it.each(['Top level', 'Archive'])('returns focus from the pane when Search reopens %s', async (place) => {
  const f = await createAppHarness({ vimEnabled: true, document: marked })
  if (place === 'Archive') {
    act(() => f.store.openArchive(0))
    await settleApp()
  } else {
    await f.press(document.activeElement as HTMLElement, 'i')
    await f.focus(document.activeElement as HTMLElement, 2)
  }
  const original = document.activeElement as HTMLElement
  await f.press(original, NEXT_PANE.key, NEXT_PANE)
  await f.press(list(), '/')
  const query = screen.getByRole('searchbox', { name: 'Search query' })
  if (place === 'Archive') {
    fireEvent.change(query, { target: { value: place } })
    await settleApp()
  }

  await f.press(query, 'Enter')

  expect(original).toHaveFocus()
  expect(f.store.isArchiveOpen()).toBe(place === 'Archive')
  if (place === 'Top level') {
    expect(vimModeBadge()).toHaveTextContent('INSERT')
    expect(f.selection(original)).toEqual({ start: 2, end: 2 })
  }
})

// @requirement PRODUCT.md §27.4
// @requirement PRODUCT.md §20.14.7
it('keeps the live text selection when Search returns from the pane via a toolbar button', async () => {
  const f = await createAppHarness({ vimEnabled: false, document: marked })
  const editor = document.activeElement as HTMLElement
  setSelectionRange(editor, 1, 3)
  const button = sidebarButton()
  await f.focus(button)
  const focus = f.snapshot().focus
  await f.press(button, NEXT_PANE.key, NEXT_PANE)
  await f.press(list(), '/')

  await f.press(screen.getByRole('searchbox', { name: 'Search query' }), 'Enter')

  expect(editor).toHaveFocus()
  expect(f.selection(editor)).toEqual({ start: 1, end: 3 })
  expect(f.snapshot().focus).toBe(focus)
})

// @requirement PRODUCT.md §27.4
// @requirement PRODUCT.md §20.14.7
it('focuses the empty Archive on re-entry from the pane when a toolbar button had focus', async () => {
  const f = await createAppHarness({ vimEnabled: false, document: { roots: marked.roots } })
  act(() => f.store.openArchive(0))
  await settleApp()
  const button = sidebarButton()
  await f.focus(button)
  await f.press(button, NEXT_PANE.key, NEXT_PANE)
  await f.press(list(), '/')
  const query = screen.getByRole('searchbox', { name: 'Search query' })
  fireEvent.change(query, { target: { value: 'Archive' } })
  await settleApp()

  await f.press(query, 'Enter')

  expect(screen.getByText('Archive is empty')).toHaveFocus()
})

// @requirement PRODUCT.md §27.4
// @requirement PRODUCT.md §20.14.7
it('opens a Search result from the pane in the main view and focuses the tree', async () => {
  const f = await createAppHarness({ vimEnabled: true, document: marked })
  await f.press(document.activeElement as HTMLElement, 'i')
  await f.press(document.activeElement as HTMLElement, NEXT_PANE.key, NEXT_PANE)
  await f.press(list(), 'f', { metaKey: true })
  const query = screen.getByRole('searchbox', { name: 'Search query' })

  fireEvent.change(query, { target: { value: 'Budget' } })
  await settleApp()
  await f.press(query, 'Enter')

  expect(f.snapshot().location.selectedNodeId).toBe('budget')
  expect(document.activeElement).toHaveClass('node-input')
  expect(document.activeElement).toHaveTextContent('Budget')
})

// @requirement PRODUCT.md §27.4
it('keeps Replace mode through the pane and lets its edit reach the notes', async () => {
  const f = await createAppHarness({ vimEnabled: true, document: marked })
  fireEvent.click(screen.getByRole('option', { name: 'Tickets' }))
  await settleApp()
  const input = document.activeElement as HTMLElement
  await f.press(input, 'R')
  await f.press(input, 'K')
  await f.input(input, 'Kickets', 1)

  await f.press(input, NEXT_PANE.key, NEXT_PANE)

  expect(list()).toHaveFocus()
  expect(vimModeBadge()).toHaveTextContent('REPLACE')
  expect(items()).toContain('Kickets')

  await f.press(list(), NEXT_PANE.key, NEXT_PANE)

  expect(document.activeElement).toBe(input)
  expect(vimModeBadge()).toHaveTextContent('REPLACE')
})

// @requirement PRODUCT.md §27.4
// @requirement PRODUCT.md §20.16.1
it.each([
  { text: 'One Alpha', start: 6, end: 6, keyword: 'Alpha' },
  { text: '2026-12-17 Alpha Beta', start: 12, end: 19, keyword: 'Alpha Beta' },
])('marks $keyword from the pane and preserves the tree selection', async ({ text, start, end, keyword }) => {
  const f = await createAppHarness({
    vimEnabled: false,
    document: {
      roots: [
        { id: 'a', text, children: [] },
        { id: 'b', text: 'Other', marked: true, children: [] },
      ],
    },
  })
  const input = document.activeElement as HTMLElement
  act(() => setSelectionRange(input, start, end))
  await f.press(input, NEXT_PANE.key, NEXT_PANE)
  await f.press(list(), 'p', { metaKey: true, shiftKey: true })
  const command = screen.getByLabelText('Command')

  fireEvent.change(command, { target: { value: 'toggle-keyword' } })
  await f.press(command, 'Enter')

  expect(f.snapshot().document.keywords).toEqual([keyword])
  expect(list()).toHaveFocus()

  await f.press(list(), PREVIOUS_PANE.key, PREVIOUS_PANE)

  expect(input).toHaveFocus()
  expect(f.selection(input)).toEqual({ start, end })
})

// @requirement PRODUCT.md §27.4
it('acts on the tree selection from the pane and returns focus when the last mark goes', async () => {
  const f = await createAppHarness({
    vimEnabled: false,
    document: { roots: [{ id: 'a', text: 'Alpha', marked: true, children: [] }] },
  })
  const input = document.activeElement as HTMLElement
  await f.focus(input, 3)
  await f.press(input, NEXT_PANE.key, NEXT_PANE)
  await f.press(list(), 'p', { metaKey: true, shiftKey: true })
  const command = screen.getByLabelText('Command')

  fireEvent.change(command, { target: { value: 'toggle-mark-node' } })
  await f.press(command, 'Enter')

  expect(pane()).toBeNull()
  expect(document.activeElement).toBe(input)
  expect(f.selection(input)).toEqual({ start: 3, end: 3 })
})

// @requirement PRODUCT.md §27.4
// @requirement PRODUCT.md §27.6
it('returns focus to the Archive row it borrowed from', async () => {
  const f = await createAppHarness({ vimEnabled: true, document: marked })
  act(() => f.store.openArchive(0))
  await settleApp()
  const row = document.activeElement as HTMLElement
  expect(row.closest('.read-only-outline')).not.toBeNull()

  await f.press(row, NEXT_PANE.key, NEXT_PANE)

  expect(list()).toHaveFocus()

  await f.press(list(), NEXT_PANE.key, NEXT_PANE)

  expect(document.activeElement).toBe(row)
  expect(f.store.isArchiveOpen()).toBe(true)
})

// @requirement PRODUCT.md §27.4
it('returns focus to the tree when the sidebar hides while the pane has focus', async () => {
  const f = await createAppHarness({ vimEnabled: true, document: marked })
  const input = document.activeElement as HTMLElement
  await f.press(input, NEXT_PANE.key, NEXT_PANE)

  await f.press(list(), 's', { metaKey: true, ctrlKey: true, code: 'KeyS' })

  expect(pane()).toBeNull()
  expect(document.activeElement).toBe(input)
})

// @requirement PRODUCT.md §27.4
it('does nothing for the focus keys while the pane is hidden or empty', async () => {
  const f = await createAppHarness({ vimEnabled: true, document: marked })
  const input = document.activeElement as HTMLElement
  fireEvent.click(sidebarButton())
  await settleApp()

  const event = fireEvent.keyDown(input, NEXT_PANE)
  await settleApp()

  expect(event).toBe(false)
  expect(document.activeElement).toBe(input)

  act(() => {
    for (const id of ['plans', 'blank', 'tickets']) f.store.toggleMarkNode(id)
  })
  fireEvent.click(sidebarButton())
  await settleApp()
  await f.press(input, NEXT_PANE.key, NEXT_PANE)

  expect(within(pane() as HTMLElement).getByText('No marked nodes')).toBeInTheDocument()
  expect(document.activeElement).toBe(input)
})

// @requirement PRODUCT.md §1.4
it('shows no sidebar in the browser', async () => {
  await createAppHarness({ vimEnabled: true, document: marked, browser: true })

  expect(pane()).toBeNull()
  expect(screen.queryByRole('button', { name: /Sidebar$/ })).toBeNull()
})
