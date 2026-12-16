// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { Document } from '../domain/document'
import { createAppHarness, settleApp } from './test/app-harness'

// Every change of place prepares the editor the same way before it happens (`docs/PRODUCT.md` §20.7): opening
// Archive, a Search result and the Search destination `Top level` on desktop, and the in-place Search result of the
// browser. Opening Archive changes the view and returns to Normal mode (§27.6); in-place navigation keeps Insert
// mode, as it does when the user enters or leaves a node (§20.2.5).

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
  trash: [{ id: 'deleted', text: 'Deleted', children: [] }],
}

type Platform = 'desktop' | 'browser'
type Entry = 'Search Archive' | 'Search result' | 'Search Top level'

const entries: [Platform, Entry][] = [
  ['desktop', 'Search Archive'],
  ['desktop', 'Search result'],
  ['desktop', 'Search Top level'],
  ['browser', 'Search result'],
]

const QUERIES: Readonly<Record<Entry, string>> = {
  'Search Archive': 'archive',
  'Search result': 'other',
  'Search Top level': 'top lev',
}

const editor = (id: string) => document.querySelector<HTMLElement>(`.node-row[data-node-id="${id}"] .node-input`)!
// Archive shows its own mode badge, so the status bar is read by class rather than by the notes badge's label.
const vimMode = () => document.querySelector('.status-controls .vim-mode')?.textContent

async function setUp(platform: Platform, vimEnabled: boolean): Promise<Harness> {
  const f = await createAppHarness({
    vimEnabled,
    browser: platform === 'browser',
    document: document_,
    location: { currentParentId: 'project', selectedNodeId: 'one' },
  })
  await f.focus(editor('one'), 0)
  return f
}

async function changePlace(f: Harness, entry: Entry): Promise<void> {
  const from = document.activeElement as HTMLElement
  await f.press(from, 'f', { metaKey: true })
  const query = screen.getByRole('searchbox', { name: 'Search query' })
  fireEvent.change(query, { target: { value: QUERIES[entry] } })
  await settleApp()
  await f.press(query, 'Enter')
}

function expectPlaceChanged(f: Harness, entry: Entry): void {
  if (entry === 'Search Archive') {
    expect(f.store.isArchiveOpen()).toBe(true)
    expect(screen.getByRole('region', { name: 'Archive' })).toContainElement(document.activeElement as HTMLElement)
  } else {
    expect(f.snapshot().location.currentParentId).toBeNull()
    expect(document.activeElement?.closest('.node-input')).not.toBeNull()
  }
}

// @requirement PRODUCT.md §20.7
it.each(entries)('records the caret being left and gives focus to the new place: %s %s', async (platform, entry) => {
  const f = await setUp(platform, false)
  await f.focus(editor('one'), 4)
  const recorders = {
    archive: vi.spyOn(f.store, 'openArchive'),
    root: vi.spyOn(f.store, 'showNotesRoot'),
    result: vi.spyOn(f.store, 'openSearchResult'),
  }

  await changePlace(f, entry)

  expectPlaceChanged(f, entry)
  const recorded =
    entry === 'Search Archive'
      ? recorders.archive.mock.calls[0]?.[0]
      : entry === 'Search result'
        ? recorders.result.mock.calls[0]?.[1]
        : recorders.root.mock.calls[0]?.[0]
  expect(recorded).toBe(4)
})

// @requirement PRODUCT.md §20.7
// @requirement PRODUCT.md §20.2.5
// @requirement PRODUCT.md §27.6
it.each(
  entries.flatMap(([platform, entry]) =>
    (['INSERT', 'REPLACE', 'VISUAL'] as const).map((mode) => [platform, entry, mode]),
  ),
)('finishes the Vim session on %s %s from %s before the change', async (platform, entry, mode) => {
  const f = await setUp(platform as Platform, true)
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
  const changesView = entry === 'Search Archive'
  expect(vimMode()).toBe(mode === 'INSERT' && !changesView ? 'INSERT' : 'NORMAL')
  if (mode === 'INSERT') expect(f.node('one').text).toBe('Xapple one')
})
