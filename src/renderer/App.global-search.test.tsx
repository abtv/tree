// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { Document } from '../domain/document'
import type { ReadySnapshot } from '../application/editor-runtime-state'
import { createAppHarness, settleApp } from './test/app-harness'

// Global Search through the real App, popup and store. node-search-context.test.ts and node-search-query.test.ts own
// the matching and highlight rules; these cases check that the popup draws them in grouped paths and titles and that
// a confirmed result opens its editor. e2e/electron/global-search.spec.ts keeps the window geometry,
// scrolling frames and the focus return after Escape.
const ready = (f: { store: { getSnapshot(): unknown } }): ReadySnapshot => f.store.getSnapshot() as ReadySnapshot

const texts = (elements: Iterable<Element>): string[] => [...elements].map((element) => element.textContent ?? '')

async function openSearch(f: Awaited<ReturnType<typeof createAppHarness>>) {
  await f.press(document.activeElement as HTMLElement, 'f', { metaKey: true })
  const input = screen.getByRole('searchbox', { name: 'Search query' })
  const query = async (value: string): Promise<void> => {
    fireEvent.change(input, { target: { value } })
    await settleApp()
  }
  return { input, query, results: () => screen.getByRole('listbox', { name: 'Search results' }) }
}

// @requirement PRODUCT.md §20.14.7
it.each(['Tree root list', 'nested location'] as const)(
  'shows the root from the %s through Top level only when the root list is not shown',
  async (place) => {
    const f = await createAppHarness({
      vimEnabled: false,
      document: {
        roots: [
          { id: 'project', text: 'Project', children: [{ id: 'task', text: 'Ask Alex', children: [] }] },
          { id: 'other', text: 'Alex note', children: [] },
        ],
      },
      location:
        place === 'nested location'
          ? { currentParentId: 'project', selectedNodeId: 'task' }
          : { currentParentId: null, selectedNodeId: 'project' },
    })
    await settleApp()
    const showNotesRoot = vi.spyOn(f.store, 'showNotesRoot')
    const { input, query } = await openSearch(f)
    await query('top lev')

    await f.press(input, 'Enter')

    expect(showNotesRoot).toHaveBeenCalledTimes(place === 'Tree root list' ? 0 : 1)
    expect(ready(f).location.currentParentId).toBeNull()
  },
)

// @requirement PRODUCT.md §20.14.7
it.each([false, true])('places the caret on the first match of the opened result (Vim %s)', async (vimEnabled) => {
  const f = await createAppHarness({
    vimEnabled,
    document: {
      roots: [
        { id: 'first', text: 'Start', children: [] },
        { id: 'target', text: 'Plan the garden roses', children: [] },
        { id: 'branch', text: 'Seeds', children: [{ id: 'inherited', text: 'Order', children: [] }] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'first' },
  })
  await settleApp()
  const first = await openSearch(f)
  // `garden` starts before `roses` in the text, whatever the order of the terms.
  await first.query('roses garden')

  await f.press(first.input, 'Enter')
  await settleApp()

  const editor = document.activeElement as HTMLTextAreaElement
  expect(editor).toHaveAccessibleName('Node 2')
  expect(editor.selectionStart).toBe(9)

  // The node matches `order`; `seeds` matches only its ancestor, and the caret follows the node's own text.
  const second = await openSearch(f)
  await second.query('seeds der')
  await f.press(second.input, 'ArrowDown')
  await f.press(second.input, 'Enter')
  await settleApp()

  expect(ready(f).location).toEqual({ currentParentId: 'branch', selectedNodeId: 'inherited' })
  expect((document.activeElement as HTMLTextAreaElement).selectionStart).toBe(2)
})

// @requirement PRODUCT.md §17.1
// @requirement PRODUCT.md §20.14.7
it('shares the chosen image request on a branch change and leaves failed images in the same view alone', async () => {
  const read = vi.spyOn(window.treeApi, 'readAttachment').mockRejectedValue(new Error('Read failed'))
  const children = ['first', 'second'].map((id) => ({
    id,
    text: `Picture ${id}`,
    children: [],
    attachment: { id, mimeType: 'image/png' as const, width: 400, height: 400 },
  }))
  const f = await createAppHarness({
    vimEnabled: false,
    document: { roots: [{ id: 'folder', text: 'Folder', children }] },
  })
  const search = await openSearch(f)
  await search.query('Picture')
  expect(read).toHaveBeenCalledTimes(2)
  read.mockClear()

  fireEvent.click(screen.getByRole('option', { name: /Picture second/ }))
  await settleApp()

  expect(read.mock.calls).toEqual([['second'], ['first']])
  expect(ready(f).location).toEqual({ currentParentId: 'folder', selectedNodeId: 'second' })
  expect(screen.getAllByText('Image could not be loaded.')).toHaveLength(2)

  const sameBranch = await openSearch(f)
  await sameBranch.query('Picture')
  read.mockClear()

  await f.press(sameBranch.input, 'Enter')

  expect(ready(f).location.selectedNodeId).toBe('first')
  expect(read).not.toHaveBeenCalled()
})

// @requirement PRODUCT.md §17.1
// @requirement PRODUCT.md §20.14.7
it('does not restart a failed image when Search keeps its row from an expanded branch', async () => {
  const read = vi.spyOn(window.treeApi, 'readAttachment').mockRejectedValue(new Error('Read failed'))
  const image = {
    id: 'leaf',
    text: 'Picture',
    children: [],
    attachment: { id: 'picture', mimeType: 'image/png' as const, width: 400, height: 400 },
  }
  const f = await createAppHarness({
    vimEnabled: false,
    document: { roots: [{ id: 'folder', text: 'Folder', children: [image] }] },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Expand node 1' }))
  await settleApp()
  const error = screen.getByText('Image could not be loaded.')
  const search = await openSearch(f)
  await search.query('Picture')
  expect(read).toHaveBeenCalledTimes(2)
  read.mockClear()

  await f.press(search.input, 'Enter')

  expect(ready(f).location).toEqual({ currentParentId: 'folder', selectedNodeId: 'leaf' })
  expect(screen.getByText('Image could not be loaded.')).toBe(error)
  expect(read).not.toHaveBeenCalled()
})

// @requirement PRODUCT.md §17.1
// @requirement PRODUCT.md §20.14.7
it('does not restart a failed image shared by the old and new headings', async () => {
  const read = vi.spyOn(window.treeApi, 'readAttachment').mockRejectedValue(new Error('Read failed'))
  const roots = ['Original', 'Duplicate'].map((id) => ({
    id,
    text: id,
    children: [{ id: `${id}-child`, text: 'Note', children: [] }],
    attachment: { id: 'shared', mimeType: 'image/png' as const, width: 400, height: 400 },
  }))
  const f = await createAppHarness({
    vimEnabled: false,
    document: { roots },
    location: { currentParentId: 'Original', selectedNodeId: 'Original-child' },
  })
  await settleApp()
  const error = screen.getByText('Image could not be loaded.')
  const search = await openSearch(f)
  await search.query('Duplicate')
  expect(read).toHaveBeenCalledTimes(2)
  read.mockClear()

  await f.press(search.input, 'Enter')

  expect(ready(f).location).toEqual({ currentParentId: 'Duplicate', selectedNodeId: 'Duplicate' })
  expect(screen.getByText('Image could not be loaded.')).toBe(error)
  expect(read).not.toHaveBeenCalled()
})

// @requirement PRODUCT.md §20.14
// @requirement PRODUCT.md §20.14.3
it('combines literal terms through ancestors and highlights them in each result path and title', async () => {
  const document_: Document = {
    roots: [
      {
        id: 'root',
        text: '@Alex Infrastructure',
        children: [
          {
            id: 'second',
            text: '#K8s',
            children: [
              {
                id: 'third',
                text: '&Meeting',
                children: [
                  {
                    id: 'fourth',
                    text: 'Tasks',
                    children: [
                      { id: 'leaf', text: 'opensearch-dashboards', children: [] },
                      { id: 'sibling', text: 'postgres', children: [] },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      { id: 'outside', text: 'opensearch', children: [] },
      { id: 'direct', text: '@Alex #K8s &Meeting Infrastructure opensearch', children: [] },
      { id: 'longer-name', text: '@Alexander', children: [] },
      {
        id: 'images',
        text: 'Image recognition',
        children: [
          {
            id: 'description',
            text: 'Analyze image and video content using object detection, text recognition, and image segmentation.',
            children: [],
          },
          { id: 'barcodes', text: 'Detecting barcodes and QR codes', children: [] },
        ],
      },
    ],
  }
  const f = await createAppHarness({
    vimEnabled: false,
    document: document_,
    location: { currentParentId: null, selectedNodeId: 'root' },
  })
  await f.focus(screen.getByRole('textbox', { name: 'Node 1' }), 0)
  const { input, query, results } = await openSearch(f)
  const rows = () => results().querySelectorAll('.recent-node-row')
  const rowMatches = (index: number) => texts(rows()[index]!.querySelectorAll('.recent-node-text .node-search-match'))

  await query('@alex   #k8s &meeting infrastructure opensearch')

  // The node whose text is the whole query leads the ordinary results (§20.14.3).
  expect(texts(results().querySelectorAll('.recent-node-text'))).toEqual([
    '@Alex #K8s &Meeting Infrastructure opensearch',
    'opensearch-dashboards',
  ])
  expect(texts(results().querySelectorAll('.recent-node-path .node-search-match'))).toEqual([
    '@Alex',
    'Infrastructure',
    '#K8s',
    '&Meeting',
  ])
  expect(rowMatches(0)).toEqual(['@Alex', '#K8s', '&Meeting', 'Infrastructure', 'opensearch'])

  await query('tect image')

  expect(texts(results().querySelectorAll('.recent-node-path .node-search-match'))).toEqual(['Image', 'Image'])
  expect(rowMatches(0)).toEqual(['image', 'tect', 'image'])
  expect(rowMatches(1)).toEqual(['tect'])

  // Moving the selection keeps the highlights of the row it leaves.
  await f.press(input, 'ArrowDown')

  expect(rows()[1]).toHaveAttribute('aria-selected', 'true')
  expect(rowMatches(0)).toHaveLength(3)

  await query('opensearch infrastructure @Alex #k8s &meeting')

  expect(rows()).toHaveLength(2)

  // Each term is smart-case on its own: an uppercase term matches only its exact case.
  await query('@ALEX #k8s opensearch')

  expect(screen.getByText('No results', { exact: true })).toBeInTheDocument()

  await query('@alex #k8s opensearch')

  // The leaf matches two terms only through its ancestors, so it follows the direct match (§20.14.3).
  expect(texts(results().querySelectorAll('.recent-node-text'))).toEqual([
    '@Alex #K8s &Meeting Infrastructure opensearch',
    'opensearch-dashboards',
  ])

  await f.press(input, 'ArrowDown')
  await f.press(input, 'Enter')

  expect(screen.queryByRole('dialog', { name: 'Search' })).toBeNull()
  expect(f.store.isArchiveOpen()).toBe(false)
  expect(ready(f).location).toEqual({ currentParentId: 'fourth', selectedNodeId: 'leaf' })
  expect(document.activeElement).toBe(document.querySelector('[data-node-id="leaf"] .node-input'))
})
