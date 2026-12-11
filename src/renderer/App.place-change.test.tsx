// @vitest-environment jsdom
import { act, fireEvent, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { Document } from '../domain/document'
import { createAppHarness, settleApp } from './test/app-harness'

// Every change of place prepares the editor, Find and Search the same way before it happens (`docs/PRODUCT.md`
// §20.7): a workspace tab change, a Search result and the Search destination `Top level` on desktop, and the
// in-place Search result of the browser. Find belongs to the place it searched (§27.3). A desktop tab change returns
// to Normal mode (§27.2); in-place navigation keeps Insert mode, as it does when
// the user enters or leaves a node (§20.2.5).

type Harness = Awaited<ReturnType<typeof createAppHarness>>

const document_: Document = {
  roots: [
    {
      id: 'project',
      text: 'Project',
      children: [
        { id: 'one', text: 'apple one', children: [] },
        { id: 'two', text: 'apple two', children: [] },
      ],
    },
    { id: 'other', text: 'Other', children: [] },
  ],
}

type Platform = 'desktop' | 'desktop starred' | 'browser'
type Entry = 'tab shortcut' | 'Search result' | 'Search Top level'

const entries: [Platform, Entry][] = [
  ['desktop', 'tab shortcut'],
  ['desktop', 'Search result'],
  ['desktop', 'Search Top level'],
  ['desktop starred', 'Search result'],
  ['desktop starred', 'Search Top level'],
  ['browser', 'Search result'],
]

const editor = (id: string) => document.querySelector<HTMLElement>(`.node-row[data-node-id="${id}"] .node-input`)!
const findPanel = () => document.querySelector('.local-search-panel, .search-input-line')
const vimMode = () => screen.getByLabelText('Vim mode').textContent

async function setUp(platform: Platform, vimEnabled: boolean): Promise<Harness> {
  const f = await createAppHarness({
    vimEnabled,
    browser: platform === 'browser',
    document:
      platform === 'desktop starred'
        ? { roots: document_.roots.map((node) => (node.id === 'project' ? { ...node, starred: true } : node)) }
        : document_,
    location: { currentParentId: 'project', selectedNodeId: 'one' },
  })
  await f.focus(editor('one'), 0)
  return f
}

async function changePlace(f: Harness, entry: Entry): Promise<void> {
  const from = document.activeElement as HTMLElement
  if (entry === 'tab shortcut') await f.press(from, '1', { metaKey: true, code: 'Digit1' })
  else {
    await f.press(from, ';', { metaKey: true })
    const query = screen.getByRole('searchbox', { name: 'Search query' })
    fireEvent.change(query, { target: { value: entry === 'Search result' ? 'other' : 'top lev' } })
    await settleApp()
    await f.press(query, 'Enter')
  }
}

function expectPlaceChanged(f: Harness, entry: Entry): void {
  if (entry === 'tab shortcut') expect(f.store.getWorkspaceTabs().active).toBe(0)
  else expect(f.snapshot().location.currentParentId).toBeNull()
}

// @requirement PRODUCT.md §20.7
// @requirement PRODUCT.md §27.3
// @requirement PRODUCT.md §20.2.26
it.each(entries)('closes a focused Find and gives focus to the new place: %s %s', async (platform, entry) => {
  const f = await setUp(platform, false)
  if (entry === 'tab shortcut') {
    act(() => f.store.openWorkspaceTab(0))
    await f.focus(editor('one'), 0)
  }
  await f.press(editor('one'), 'f', { metaKey: true })
  const prompt = screen.getByRole('textbox', { name: 'Search' })
  fireEvent.change(prompt, { target: { value: 'apple' } })
  await f.press(prompt, 'Enter')
  expect(document.querySelector('.search-count')).toHaveTextContent('/ 2')
  expect(prompt).toHaveFocus()
  // The place being left keeps the caret at the Find match, wherever the preparation reads it.
  const matchCaret = f.snapshot().focus.cursor
  const recorders = {
    tab: vi.spyOn(f.store, 'switchWorkspaceTab'),
    rootTab: vi.spyOn(f.store, 'showRootTab'),
    result: vi.spyOn(f.store, 'openSearchResult'),
  }

  await changePlace(f, entry)

  expectPlaceChanged(f, entry)
  expect(findPanel()).toBeNull()
  expect(f.store.search.session.getSnapshot().visible).toBe(false)
  expect(document.activeElement?.closest('.node-input')).not.toBeNull()
  const recorded =
    entry === 'tab shortcut'
      ? recorders.tab.mock.calls[0]?.[1]
      : entry === 'Search result'
        ? recorders.result.mock.calls[0]?.[1]
        : recorders.rootTab.mock.calls[0]?.[0]
  // An omitted caret means the store's focus caret.
  expect(recorded ?? matchCaret).toBe(matchCaret)
})

// @requirement PRODUCT.md §20.7
// @requirement PRODUCT.md §20.2.5
// @requirement PRODUCT.md §27.2
it.each(
  entries.flatMap(([platform, entry]) =>
    (['INSERT', 'REPLACE', 'VISUAL'] as const).map((mode) => [platform, entry, mode]),
  ),
)('finishes the Vim session on %s %s from %s before the change', async (platform, entry, mode) => {
  const f = await setUp(platform as Platform, true)
  if (entry === 'tab shortcut') {
    act(() => f.store.openWorkspaceTab(0))
    await f.focus(editor('one'), 0)
  }
  const input = editor('one')
  if (mode === 'INSERT') {
    await f.press(input, 'i')
    await f.input(input, 'Xapple one', 1)
  } else if (mode === 'REPLACE') await f.press(input, 'R')
  else {
    await f.press(input, 'v')
    await f.press(input, 'l')
  }
  expect(vimMode()).toBe(mode)

  await changePlace(f, entry as Entry)

  expectPlaceChanged(f, entry as Entry)
  const switchesTabs = entry === 'tab shortcut' || platform === 'desktop starred'
  expect(vimMode()).toBe(mode === 'INSERT' && !switchesTabs ? 'INSERT' : 'NORMAL')
  if (mode === 'INSERT') expect(f.node('one').text).toBe('Xapple one')
})

// @requirement PRODUCT.md §20.2.32
// @requirement PRODUCT.md §20.2.26
it.each(['desktop', 'browser'] as const)(
  'closes visible Find before Leader goes to the root on %s',
  async (platform) => {
    const f = await setUp(platform, true)
    await f.press(editor('one'), '/')
    const prompt = screen.getByRole('textbox', { name: 'Search' })
    fireEvent.change(prompt, { target: { value: 'apple' } })
    await f.press(prompt, 'Enter')
    const match = document.activeElement as HTMLElement
    expect(f.store.search.session.getSnapshot().visible).toBe(true)
    expect(match).toHaveClass('node-input')

    for (const key of [' ', 'r']) await f.press(match, key)

    expect(f.snapshot().location.currentParentId).toBeNull()
    expect(f.store.search.session.getSnapshot().visible).toBe(false)
    expect(vimMode()).toBe('NORMAL')
    expect(document.activeElement?.closest('.node-input')).not.toBeNull()
  },
)

// @requirement PRODUCT.md §20.2.31
it('closes a branch that Find opened when Leader goes to the root, as Escape would', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: [
        {
          id: 'project',
          text: 'Project',
          children: [
            { id: 'branch', text: 'Branch', children: [{ id: 'deep', text: 'apple deep', children: [] }] },
            { id: 'one', text: 'apple one', children: [] },
          ],
        },
      ],
    },
    location: { currentParentId: 'project', selectedNodeId: 'one' },
  })
  await f.focus(editor('one'), 0)
  await f.press(editor('one'), '/')
  const prompt = screen.getByRole('textbox', { name: 'Search' })
  fireEvent.change(prompt, { target: { value: 'apple' } })
  await f.press(prompt, 'Enter')
  expect(f.snapshot().location.selectedNodeId).toBe('deep')
  expect(f.snapshot().expansion.expandedIds.has('branch')).toBe(true)
  await f.press(document.activeElement as HTMLElement, 'n')
  const match = document.activeElement as HTMLElement
  expect(f.snapshot().location.selectedNodeId).toBe('one')

  for (const key of [' ', 'r']) await f.press(match, key)

  expect(f.snapshot().location.currentParentId).toBeNull()
  expect(f.snapshot().expansion.expandedIds.has('branch')).toBe(false)
})

// @requirement PRODUCT.md §20.2.32
it('leaves the shortcut reference over the root list and ends character Visual there', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: document_,
    location: { currentParentId: null, selectedNodeId: 'other' },
  })
  const input = editor('other')
  await f.focus(input, 0)
  await f.press(input, 'v')
  await f.press(input, 'l')
  for (const key of [' ', 'h', 'h']) await f.press(input, key)
  const help = screen.getByRole('heading', { name: 'Vim shortcuts' })
  expect(help).toHaveFocus()

  for (const key of [' ', 'r']) await f.press(help, key)

  expect(screen.queryByRole('heading', { name: 'Vim shortcuts' })).toBeNull()
  expect(f.snapshot().location).toEqual({ currentParentId: null, selectedNodeId: 'other' })
  expect(vimMode()).toBe('NORMAL')
  expect(editor('other')).toHaveFocus()
})
