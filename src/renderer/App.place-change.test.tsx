// @vitest-environment jsdom
import { act, fireEvent, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { Document } from '../domain/document'
import { createAppHarness, settleApp } from './test/app-harness'

// Every change of place prepares the editor the same way before it happens (`docs/PRODUCT.md` §20.7): a workspace
// tab change, a Search result and the Search destination `Top level` on desktop, and the in-place Search result of
// the browser. A desktop tab change returns to Normal mode (§27.2); in-place navigation keeps Insert mode, as it
// does when the user enters or leaves a node (§20.2.5).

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
    await f.press(from, 'f', { metaKey: true })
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
it.each(entries)('records the caret being left and gives focus to the new place: %s %s', async (platform, entry) => {
  const f = await setUp(platform, false)
  if (entry === 'tab shortcut') act(() => f.store.openWorkspaceTab(0))
  await f.focus(editor('one'), 4)
  const recorders = {
    tab: vi.spyOn(f.store, 'switchWorkspaceTab'),
    rootTab: vi.spyOn(f.store, 'showRootTab'),
    result: vi.spyOn(f.store, 'openSearchResult'),
  }

  await changePlace(f, entry)

  expectPlaceChanged(f, entry)
  expect(document.activeElement?.closest('.node-input')).not.toBeNull()
  const recorded =
    entry === 'tab shortcut'
      ? recorders.tab.mock.calls[0]?.[1]
      : entry === 'Search result'
        ? recorders.result.mock.calls[0]?.[1]
        : recorders.rootTab.mock.calls[0]?.[0]
  expect(recorded).toBe(4)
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
