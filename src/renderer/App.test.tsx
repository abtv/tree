// @vitest-environment jsdom

import { act, cleanup, fireEvent, render as renderReact, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { EditorStore, type ClipboardValue, type EditorServices } from '../application/editor-store'
import type { Document } from '../domain/document'
import { QUIT_WITHOUT_SAVING_PROMPT, SAVE_LOCKED_MESSAGE } from '../domain/product-messages'
import { attachmentImageCache } from '../infrastructure/renderer/electron-services'
import { createTreeApiStub } from '../shared/test/tree-api-stub'
import './test/setup'
import { App } from './App'
import { UpdateFeedback } from './update-feedback'
import { HOLD_ACTIVATION_MS } from './node-drag'
import { getSelectionEndpoints, setSelectionRange } from './editor-dom'

// jsdom lays out no text, so the character hit test is replaced: a pointer's `clientX` names the
// character under it, as in `use-node-input-bindings.test.tsx`.
vi.mock('./editor-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./editor-dom')>()),
  textCellAtPoint: (_element: HTMLElement, x: number) => Math.floor(x),
}))

const originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')

afterEach(() => {
  cleanup()
  if (originalScrollIntoView === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
  else Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const attachmentBytes = new Uint8Array([137, 80, 78, 71])
let notifyVimPreference: (enabled: boolean) => void = () => undefined
const changeVimEditingFromMenu = (enabled: boolean): void => act(() => notifyVimPreference(enabled))

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  // jsdom has no layout scrolling; real panel scrolling is exercised by Electron coverage.
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  attachmentImageCache.clear()
  // jsdom does not decode images.
  Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: async () => undefined })
  window.treeApi = createTreeApiStub({
    onVimEnabledChanged: (listener) => {
      notifyVimPreference = listener
      return () => {
        notifyVimPreference = () => undefined
      }
    },
    readAttachment: async () => attachmentBytes,
    getVimEnabled: async () => true,
  })
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => 'blob:test' })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined })
})

function createStore(
  clipboard: ClipboardValue = { kind: 'text', text: '' },
  writeClipboard?: EditorServices['writeClipboard'],
): EditorStore {
  const services: EditorServices = {
    load: async () => null,
    save: async () => undefined,
    readClipboard: async () => clipboard,
    writeAttachment: async () => undefined,
    cleanupAttachments: async () => undefined,
    ...(writeClipboard === undefined ? {} : { writeClipboard }),
  }
  let id = 0
  return new EditorStore(services, () => ['root', 'child', 'sibling'][id++] ?? `node-${id}`)
}

async function createSeededStore(
  document: unknown,
  location: unknown,
  save: EditorServices['save'] = async () => undefined,
  extra: Partial<EditorServices> = {},
): Promise<EditorStore> {
  const services: EditorServices = {
    load: async () => ({ version: 1, document, location }),
    save,
    readClipboard: async () => ({ kind: 'text', text: '' }),
    writeAttachment: async () => undefined,
    cleanupAttachments: async () => undefined,
    ...extra,
  }
  let id = 0
  const store = new EditorStore(services, () => `created-${id++}`)
  await act(async () => {
    await store.initialize()
  })
  return store
}

async function createLockedStore(): Promise<EditorStore> {
  const services: EditorServices = {
    load: async () => null,
    save: async () => {
      throw new Error('disk full')
    },
    readClipboard: async () => ({ kind: 'text', text: '' }),
    writeAttachment: async () => undefined,
    cleanupAttachments: async () => undefined,
  }
  const store = new EditorStore(services, () => 'root')
  await act(async () => {
    await store.initialize()
  })
  for (let index = 1; index <= 3; index += 1) {
    const text = Array.from({ length: index * 10 }, (_, word) => `w${word}`).join(' ')
    await act(async () => {
      store.editText('root', text)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
  return store
}

// @requirement PRODUCT.md §16.2
it('continues Visual motions after canceling quit confirmation', async () => {
  const store = await createLockedStore()
  renderReact(<App store={store} initialVimEnabled />)
  const editor = screen.getByRole('textbox', { name: 'Node 1' })
  act(() => editor.focus())
  act(() => setSelectionRange(editor, 1, 2))
  fireEvent.keyDown(editor, { key: 'v' })
  fireEvent.keyDown(editor, { key: 'l' })

  act(() => store.requestQuitWithoutSavingPrompt())
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  fireEvent.keyDown(editor, { key: 'l' })

  expect(editor).toHaveFocus()
  expect(getSelectionEndpoints(editor)).toEqual({ anchor: 1, focus: 4 })
})

// @requirement PRODUCT.md §15.1
it('shows the Archive image warning only for missing recognition results', async () => {
  const image = (id: string, searchText?: string) => ({
    id,
    text: id,
    children: [],
    attachment: { id, mimeType: 'image/png', width: 40, height: 24, searchText },
  })
  const store = await createSeededStore(
    {
      roots: [{ id: 'root', text: 'Live', children: [] }],
      trash: [image('pending'), image('blank', '')],
    },
    { currentParentId: null, selectedNodeId: 'root' },
  )
  renderReact(<App store={store} initialVimEnabled={false} />)

  act(() => store.openArchive(0))

  const [pending, blank] = await screen.findAllByRole('button', { name: 'Open image preview' })
  const warning = 'Image text recognition is not complete'
  expect(pending).toHaveAttribute('aria-description', warning)
  expect(pending).toHaveAttribute('title', warning)
  expect(pending).toHaveAttribute('data-recognition-incomplete', 'true')
  expect(blank).not.toHaveAttribute('aria-description')
  expect(blank).not.toHaveAttribute('title')
  expect(blank).not.toHaveAttribute('data-recognition-incomplete')
})

// @requirement PRODUCT.md §17.1
it('continues Visual motions after closing an image preview', async () => {
  const text = 'alpha\nbeta https://example.com'
  const store = await createSeededStore(
    {
      roots: [
        {
          id: 'one',
          text,
          attachment: { id: 'preview-image', mimeType: 'image/png' },
          children: [],
        },
      ],
    },
    { currentParentId: null, selectedNodeId: 'one' },
  )
  renderReact(<App store={store} initialVimEnabled />)
  const editor = screen.getByRole('textbox', { name: 'Node 1' })
  await screen.findByRole('button', { name: 'Open image preview' })
  act(() => editor.focus())
  act(() => setSelectionRange(editor, 7, 8))
  fireEvent.keyDown(editor, { key: 'v' })
  fireEvent.keyDown(editor, { key: 'l' })
  const before = getSelectionEndpoints(editor)

  fireEvent.keyDown(editor, { key: 'y', metaKey: true })

  expect(screen.getByRole('button', { name: 'Close image preview' })).toHaveFocus()

  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })

  expect(editor).toHaveFocus()
  expect(getSelectionEndpoints(editor)).toEqual(before)

  fireEvent.keyDown(editor, { key: 'l' })

  expect(getSelectionEndpoints(editor)).toEqual({ anchor: 7, focus: 10 })
})

// @requirement PRODUCT.md §20.14
it.each(['standard', 'insert', 'visual'].flatMap((mode) => [false, true].map((rich) => ({ mode, rich }))))(
  'restores the selection when Cmd+F Search is cancelled ($mode, rich=$rich)',
  async ({ mode, rich }) => {
    const text = 'alpha apple https://example.com'
    const store = await createSeededStore(
      {
        roots: [
          {
            id: 'one',
            text,
            children: [],
            ...(rich ? { links: [{ start: 12, end: text.length, url: 'https://example.com' }] } : {}),
          },
        ],
      },
      { currentParentId: null, selectedNodeId: 'one' },
    )
    renderReact(<App store={store} initialVimEnabled={mode !== 'standard'} />)
    const editor = screen.getByRole('textbox', { name: 'Node 1' })
    act(() => editor.focus())
    if (mode === 'insert') fireEvent.keyDown(editor, { key: 'i' })
    if (mode === 'visual') {
      act(() => setSelectionRange(editor, 1, 2))
      fireEvent.keyDown(editor, { key: 'v' })
      fireEvent.keyDown(editor, { key: 'l' })
    } else act(() => setSelectionRange(editor, 3, 1))
    const selection = getSelectionEndpoints(editor)

    fireEvent.keyDown(editor, { key: 'f', metaKey: true })
    const query = screen.getByRole('searchbox', { name: 'Search query' })
    expect(query).toHaveFocus()
    fireEvent.change(query, { target: { value: 'apple' } })
    fireEvent.keyDown(query, { key: 'Escape' })

    expect(screen.queryByRole('searchbox', { name: 'Search query' })).toBeNull()
    // Search leaves no highlight in the notes.
    expect(document.querySelector('.node-row mark, .node-row .node-search-match')).toBeNull()
    const restored = screen.getByRole('textbox', { name: 'Node 1' })
    expect(restored).toHaveFocus()
    expect(getSelectionEndpoints(restored)).toEqual(selection)
    if (mode === 'visual') {
      fireEvent.keyDown(restored, { key: 'l' })

      expect(getSelectionEndpoints(restored)).toEqual({ anchor: 1, focus: 4 })
    }
  },
)

// @requirement PRODUCT.md §20.14.7
it.each(['aZpha', 'absent'])(
  'commits Replace text for Search and continues Replace after cancelling %s',
  async (query) => {
    const store = await createSeededStore(
      { roots: [{ id: 'one', text: 'alpha apple', children: [] }] },
      { currentParentId: null, selectedNodeId: 'one' },
    )
    renderReact(<App store={store} initialVimEnabled />)
    const editor = screen.getByRole('textbox', { name: 'Node 1' })
    act(() => editor.focus())
    act(() => setSelectionRange(editor, 1, 2))
    fireEvent.keyDown(editor, { key: 'R' })
    fireEvent.keyDown(editor, { key: 'Z' })

    fireEvent.keyDown(editor, { key: 'f', metaKey: true })
    const prompt = screen.getByRole('searchbox', { name: 'Search query' })
    const text = () => {
      const state = store.getSnapshot()
      return state.status === 'ready' ? state.document.roots[0]!.text : undefined
    }

    // Search reads the store, so the replacement typed so far is already there.
    expect(text()).toBe('aZpha apple')

    fireEvent.change(prompt, { target: { value: query } })
    if (query === 'aZpha') expect(await screen.findByRole('option', { name: /aZpha apple/ })).toBeInTheDocument()
    fireEvent.keyDown(prompt, { key: 'Escape' })
    const restored = screen.getByRole('textbox', { name: 'Node 1' })
    fireEvent.keyDown(restored, { key: 'Q' })
    fireEvent.keyDown(restored, { key: 'Escape' })

    expect(text()).toBe('aZQha apple')

    // The commit before Search is its own undo step; typing after the cancel is the next one.
    act(() => store.undo())

    expect(text()).toBe('aZpha apple')

    act(() => store.undo())

    expect(text()).toBe('alpha apple')
  },
)

// @requirement PRODUCT.md §20.2.7
it('shows an operation failure in the status bar without taking editor focus', async () => {
  const store = await createSeededStore(
    { roots: [{ id: 'a', text: 'English project notes', children: [] }] },
    { currentParentId: null, selectedNodeId: 'a' },
  )
  renderReact(<App store={store} initialVimEnabled={true} />)
  const editor = screen.getByRole('textbox', { name: 'Node 1' })
  editor.focus()

  act(() => store.reportError(new Error('Synthetic operation failure')))

  expect(screen.getByText(/Synthetic operation failure/).closest('.status-bar')).not.toBeNull()
  expect(editor).toBe(document.activeElement)
})

it.each(['insert', 'replace'])('preserves %s editing when background OCR completes', async (mode) => {
  let finish!: (text: string[]) => void
  const store = await createSeededStore(
    {
      roots: [
        { id: 'image', text: 'Image', attachment: { id: 'png', mimeType: 'image/png' }, children: [] },
        { id: 'other', text: 'abcd', children: [] },
      ],
    },
    { currentParentId: null, selectedNodeId: 'image' },
    undefined,
    {
      imageToText: () =>
        new Promise((done) => {
          finish = done
        }),
    },
  )
  renderReact(<App store={store} initialVimEnabled />)
  act(() => {
    store.reindexAllImages()
    store.selectNode('other', 0)
  })
  const input = screen.getByRole('textbox', { name: 'Node 2' }) as HTMLTextAreaElement
  fireEvent.keyDown(input, { key: mode === 'replace' ? 'R' : 'i' })
  if (mode === 'replace') fireEvent.keyDown(input, { key: 'X' })
  else {
    fireEvent.change(input, { target: { value: 'Xabcd' } })
    input.setSelectionRange(1, 1)
  }

  await act(async () => {
    finish(['Recognized'])
  })

  expect(screen.getByLabelText('Vim mode')).toHaveTextContent(mode.toUpperCase())
  expect(input).toHaveValue(mode === 'replace' ? 'Xbcd' : 'Xabcd')
  fireEvent.keyDown(input, { key: 'Escape' })
  if (mode === 'insert') {
    fireEvent.keyDown(input, { key: '.' })
    expect(input).toHaveValue('XXabcd')
  }
})

it.each(['colon', 'palette'])(
  'retains persistent errors and mode when the panel opened by %s closes',
  async (action) => {
    const store = await createSeededStore(
      { roots: [{ id: 'root', text: 'Task', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    renderReact(<App store={store} initialVimEnabled={true} />)
    await act(async () => {})
    act(() => store.reportError(new Error('Persistent error')))

    fireEvent.keyDown(
      document.activeElement!,
      action === 'colon' ? { key: ':' } : { key: 'P', metaKey: true, shiftKey: true },
    )
    expect(screen.getByRole('combobox', { name: 'Command' })).toHaveFocus()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })

    expect(screen.getByRole('alert')).toHaveTextContent('Persistent error')
    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
  },
)

// @requirement PRODUCT.md §20.2.28
it.each([true, false])('shows the command palette prompt with Vim editing %s', async (vimEnabled) => {
  const store = await createSeededStore(
    { roots: [{ id: 'root', text: 'Task', children: [] }] },
    { currentParentId: null, selectedNodeId: 'root' },
  )
  renderReact(<App store={store} initialVimEnabled={vimEnabled} />)
  await act(async () => {})

  fireEvent.keyDown(document.activeElement!, { key: 'P', metaKey: true, shiftKey: true })

  const input = screen.getByRole('combobox', { name: 'Command' })
  expect(input).toHaveFocus()
  expect(input.closest('.command-input-line')).toHaveTextContent(/^$/)
  expect(input.getAttribute('placeholder')).toBe('Find an action…')
})

it('keeps update progress visible in the status bar', async () => {
  const store = await createSeededStore(
    { roots: [{ id: 'root', text: '', children: [] }] },
    {
      currentParentId: null,
      selectedNodeId: 'root',
    },
  )
  const feedback = new UpdateFeedback()
  feedback.update(42)

  renderReact(<App store={store} initialVimEnabled={true} updateFeedback={feedback} />)

  expect(await screen.findByText('Downloading update… 42%')).toBeInTheDocument()
})

// @requirement PRODUCT.md §26
it('shows the latest update after the last branch or Archive notice clears', async () => {
  const store = await createSeededStore(
    {
      roots: [
        { id: 'root', text: 'First', children: [] },
        { id: 'next', text: 'Next', children: [] },
      ],
    },
    { currentParentId: null, selectedNodeId: 'root' },
  )
  const feedback = new UpdateFeedback()
  feedback.update(42)
  vi.useFakeTimers()
  renderReact(<App store={store} updateFeedback={feedback} />)

  fireEvent.click(screen.getByRole('button', { name: 'Actions for First' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Delete branch' }))
  await act(async () => vi.advanceTimersByTimeAsync(1000))

  expect(screen.getByText('Branch deleted')).toBeInTheDocument()
  expect(screen.queryByText(/Downloading update/)).toBeNull()

  act(() => store.openArchive(0))
  fireEvent.keyDown(document.activeElement!, { key: 'a' })
  act(() => feedback.update(84))
  await act(async () => vi.advanceTimersByTimeAsync(4000))

  expect(screen.queryByText('Branch deleted')).toBeNull()
  expect(screen.getByText('Archived nodes are read-only')).toBeInTheDocument()
  expect(screen.queryByText(/Downloading update/)).toBeNull()

  await act(async () => vi.advanceTimersByTimeAsync(1000))

  expect(screen.getByText('Downloading update… 84%')).toBeInTheDocument()
})

function mockAppRowRects(originTop = 0, height = 24): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const index = this.dataset.nodeIndex
    const top = this.classList.contains('location-bar')
      ? originTop - height
      : index === undefined
        ? originTop
        : originTop + Number(index) * height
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
  })
}

function mockAppDragRects(): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const breadcrumb = this.dataset.breadcrumbId
    const left = breadcrumb === 'r' ? 40 : breadcrumb === 'p' ? 80 : 0
    const top =
      this.classList.contains('location-bar') || breadcrumb !== undefined
        ? 0
        : 48 + Number(this.dataset.nodeIndex ?? 0) * 24
    const width = breadcrumb !== undefined ? 40 : 600
    const height = this.classList.contains('scroll-viewport') ? 600 : 24
    return {
      x: left,
      y: top,
      left,
      top,
      right: left + width,
      bottom: top + height,
      width,
      height,
      toJSON: () => ({}),
    }
  })
  vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined)
}

function render(ui: Parameters<typeof renderReact>[0]): ReturnType<typeof renderReact> {
  const result = renderReact(ui)
  const input = screen.queryByRole('textbox', { name: 'Node 1' })
  if (input !== null) {
    fireEvent.keyDown(input, { key: 'i' })
    if (input instanceof HTMLTextAreaElement) input.setSelectionRange(input.selectionStart, input.selectionStart)
  }
  return result
}

// @requirement PRODUCT.md §2.2
// @requirement PRODUCT.md §10
// @requirement PRODUCT.md §11
describe('App breadcrumb move matrix', () => {
  for (const vim of [false, true]) {
    for (const destination of ['ancestor', 'root'] as const) {
      for (const expanded of [false, true]) {
        it(`${vim ? 'Vim' : 'Standard'} appends to ${destination} with ${expanded ? 'expanded' : 'collapsed'} ancestors and restores history focus`, async () => {
          const moved = { id: 'x', text: 'Moved', children: [{ id: 'leaf', text: 'Subtree', children: [] }] }
          const parent = { id: 'p', text: 'Parent', children: [moved] }
          const sibling = { id: 's', text: 'Sibling', children: [] }
          const tail = { id: 'tail', text: 'Last root', children: [] }
          const original = { roots: [{ id: 'r', text: 'Ancestor', children: [parent, sibling] }, tail] }
          const emptiedParent = { ...parent, children: [] }
          const expected = {
            roots: [
              {
                id: 'r',
                text: 'Ancestor',
                children: destination === 'ancestor' ? [emptiedParent, sibling, moved] : [emptiedParent, sibling],
              },
              tail,
              ...(destination === 'root' ? [moved] : []),
            ],
          }
          const store = new EditorStore(
            {
              load: async () => ({
                version: 3,
                document: original,
                location: { currentParentId: 'p', selectedNodeId: 'x' },
                view: { expandedIds: expanded ? ['r', 'p'] : [] },
              }),
              save: async () => undefined,
              readClipboard: async () => ({ kind: 'text', text: '' }),
              writeAttachment: async () => undefined,
              cleanupAttachments: async () => undefined,
            },
            () => {
              throw new Error('Moving a subtree must preserve node identities.')
            },
          )

          await act(async () => {
            await store.initialize()
          })
          renderReact(<App initialVimEnabled={vim} store={store} />)
          // jsdom supplies no layout or native pointer capture. Only geometry is substituted;
          // App, drag handlers, caret projection, keyboard dispatch and store history are real.
          mockAppDragRects()
          vi.useFakeTimers()
          const input = (): HTMLTextAreaElement => document.querySelector('.node-row[data-node-id="x"] textarea')!

          act(() => vi.advanceTimersByTime(32))
          act(() => {
            input().focus()
            input().setSelectionRange(0, 0)
          })
          fireEvent.select(input())
          fireEvent.pointerDown(input(), {
            pointerId: 1,
            button: 0,
            isPrimary: true,
            pointerType: 'mouse',
            clientX: 100,
            clientY: 60,
          })
          act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS))

          expect(document.body).toHaveClass('node-drag-active')
          expect(input()).not.toHaveFocus()

          const clientX = destination === 'root' ? 20 : 60

          fireEvent.pointerMove(input(), { pointerId: 1, clientX, clientY: 12 })

          expect(document.querySelector('.location-drop-target')).toHaveAttribute(
            'data-breadcrumb-id',
            destination === 'root' ? '' : 'r',
          )

          fireEvent.pointerUp(input(), { pointerId: 1, clientX, clientY: 12 })

          const assertState = (tree: typeof original, currentParentId: string | null, cursor: number): void => {
            act(() => vi.advanceTimersByTime(32))

            expect(store.getSnapshot()).toMatchObject({
              status: 'ready',
              location: { currentParentId, selectedNodeId: 'x' },
              focus: { nodeId: 'x', cursor: 0 },
            })

            const snapshot = store.getSnapshot()
            if (snapshot.status !== 'ready') throw new Error('The editor did not finish loading.')

            expect(snapshot.document).toEqual(tree)
            expect(input()).toHaveFocus()
            expect(input().selectionStart).toBe(cursor)
            expect(input().selectionEnd).toBe(vim && cursor === 0 ? 1 : cursor)
            expect(document.querySelector('.location-current')?.textContent ?? null).toBe(
              currentParentId === null ? null : currentParentId === 'r' ? 'Ancestor' : 'Parent',
            )
            if (vim) expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
          }
          const destinationId = destination === 'root' ? null : 'r'

          assertState(expected, destinationId, 0)
          expect(Array.from(document.querySelectorAll('.node-row')).at(-1)).toHaveAttribute('data-node-id', 'x')

          fireEvent.keyDown(input(), { key: 'z', metaKey: true })

          assertState(original, expanded ? destinationId : 'p', 0)
          expect(input().closest('.node-row')).toHaveAttribute(
            'data-depth',
            expanded ? (destination === 'root' ? '2' : '1') : '0',
          )

          fireEvent.keyDown(input(), { key: 'z', metaKey: true, shiftKey: true })

          assertState(expected, destinationId, 0)
          expect(document.body).not.toHaveClass('node-drag-active')
          expect(document.querySelector('.location-drop-target')).toBeNull()
        })
      }
    }
  }
})

describe('line number editing states', () => {
  // @requirement PRODUCT.md §2.1
  it.each(['standard', 'normal', 'insert', 'replace', 'visual', 'visual-node'] as const)(
    'preserves %s mode, caret and pending commands when toggling',
    async (mode) => {
      const store = await createSeededStore(
        { roots: [{ id: 'root', text: 'abcdef', children: [] }] },
        { currentParentId: null, selectedNodeId: 'root' },
      )
      renderReact(<App initialVimEnabled={mode !== 'standard'} store={store} />)
      const input = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement
      await act(async () => {
        input.focus()
      })
      if (mode === 'insert') fireEvent.keyDown(input, { key: 'i' })
      if (mode === 'replace') fireEvent.keyDown(input, { key: 'R' })
      if (mode === 'visual') fireEvent.keyDown(input, { key: 'v' })
      if (mode === 'visual-node') fireEvent.keyDown(input, { key: 'V' })
      if (mode === 'normal') fireEvent.keyDown(input, { key: '2' })
      const before = [input.selectionStart, input.selectionEnd]
      const snapshot = store.getSnapshot()
      const className = document.querySelector('main.tree-app')!.className

      await act(async () => {
        fireEvent.keyDown(input, { key: 'l', ctrlKey: true })
      })

      expect(document.querySelector('.line-number')).toHaveTextContent('1')
      expect(input).toHaveFocus()
      expect([input.selectionStart, input.selectionEnd]).toEqual(before)
      expect(document.querySelector('main.tree-app')!.className).toBe(className)
      expect(store.getSnapshot()).toBe(snapshot)

      if (mode === 'normal') {
        fireEvent.keyDown(input, { key: 'l' })

        expect(input.selectionStart).toBe(2)
      }
    },
  )
})

// @requirement PRODUCT.md §2.2
// @requirement PRODUCT.md §2.4
// @requirement PRODUCT.md §10
// @requirement PRODUCT.md §11
// @requirement PRODUCT.md §20.2.8
describe('App drag editing-state matrix', () => {
  for (const route of ['row', 'breadcrumb', 'gap'] as const) {
    const states =
      route === 'gap'
        ? (['visual-node'] as const)
        : (['standard', 'normal', 'insert', 'replace', 'visual', 'visual-node'] as const)
    for (const state of states) {
      it(`${state} preserves text, caret and history through a ${route} drop`, async () => {
        const source = { id: 'x', text: 'Bravo', children: [{ id: 'leaf', text: 'Subtree', children: [] }] }
        const receiver = {
          id: 't',
          text: 'Receiver',
          children: [{ id: 'existing', text: 'Existing child', children: [] }],
        }
        const parent = { id: 'p', text: 'Parent', children: [source, receiver] }
        const ancestor = { id: 'r', text: 'Ancestor', children: [parent] }
        const original = { roots: [ancestor, { id: 'tail', text: 'Last root', children: [] }] }
        const store = await createSeededStore(original, { currentParentId: 'p', selectedNodeId: 'x' })
        renderReact(<App initialVimEnabled={state !== 'standard'} store={store} />)
        // Only layout, scroll and external services are substituted. Keyboard/drag dispatch,
        // session finishing, selection projection and document/history use production owners.
        mockAppDragRects()
        vi.useFakeTimers()
        const input = (): HTMLTextAreaElement => document.querySelector('.node-row[data-node-id="x"] textarea')!
        const row = (): HTMLElement => input().closest('.node-row')!

        act(() => vi.advanceTimersByTime(32))
        act(() => input().focus())
        if (state === 'standard') act(() => input().setSelectionRange(2, 2))
        else {
          fireEvent.keyDown(input(), { key: 'l' })
          fireEvent.keyDown(input(), { key: 'l' })
        }
        if (state === 'insert') fireEvent.keyDown(input(), { key: 'i' })
        if (state === 'standard' || state === 'insert') {
          fireEvent.change(input(), { target: { value: 'BrXavo', selectionStart: 3, selectionEnd: 3 } })
        }
        if (state === 'replace') {
          fireEvent.keyDown(input(), { key: 'R' })
          fireEvent.keyDown(input(), { key: 'X' })

          expect(input()).toHaveValue('BrXvo')
          expect(store.getSnapshot()).toMatchObject({ document: original })
        }
        if (state === 'visual') {
          fireEvent.keyDown(input(), { key: 'v' })
          fireEvent.keyDown(input(), { key: 'l' })

          expect([input().selectionStart, input().selectionEnd]).toEqual([2, 4])
        }
        if (state === 'visual-node') {
          fireEvent.keyDown(input(), { key: 'V' })

          expect(row()).toHaveClass('node-row-visual-selected')
        }
        const edited = state === 'standard' || state === 'insert' || state === 'replace'
        const text = state === 'replace' ? 'BrXvo' : edited ? 'BrXavo' : 'Bravo'
        const moved = { ...source, text }
        const editedOriginal = {
          roots: [{ ...ancestor, children: [{ ...parent, children: [moved, receiver] }] }, original.roots[1]!],
        }
        const expected = {
          roots: [
            {
              ...ancestor,
              children: [
                {
                  ...parent,
                  children:
                    route === 'row'
                      ? [{ ...receiver, children: [...receiver.children, moved] }]
                      : route === 'gap'
                        ? [receiver, moved]
                        : [receiver],
                },
                ...(route === 'breadcrumb' ? [moved] : []),
              ],
            },
            original.roots[1]!,
          ],
        }

        fireEvent.pointerDown(input(), {
          pointerId: 1,
          button: 0,
          isPrimary: true,
          pointerType: 'mouse',
          clientX: 100,
          clientY: 60,
        })
        fireEvent.mouseDown(input(), { button: 0 })
        act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS))

        expect(document.body).toHaveClass('node-drag-active')
        expect(input()).not.toHaveFocus()

        const frozenCursor = edited ? 3 : 2

        expect(input().selectionStart).toBe(frozenCursor)

        const point =
          route === 'breadcrumb' ? { clientX: 60, clientY: 12 } : { clientX: 100, clientY: route === 'row' ? 84 : 100 }
        // Toolbar events deliberately originate outside the list, exercising the fallback listener.
        const releaseTarget =
          route === 'breadcrumb' ? document.querySelector('.location-segment[data-breadcrumb-id="r"]')! : input()

        fireEvent.pointerMove(releaseTarget, { pointerId: 1, ...point })

        if (route === 'breadcrumb') expect(releaseTarget).toHaveClass('location-drop-target')
        else
          expect(document.querySelector(route === 'row' ? '.node-row-drop-on' : '.node-row-drop-after')).not.toBeNull()

        fireEvent.pointerUp(releaseTarget, { pointerId: 1, ...point })
        fireEvent.mouseUp(releaseTarget, { button: 0 })
        act(() => vi.advanceTimersByTime(32))

        const assertDocument = (tree: Document, currentParentId: string): void => {
          const snapshot = store.getSnapshot()

          expect(snapshot).toMatchObject({ status: 'ready', location: { currentParentId, selectedNodeId: 'x' } })

          if (snapshot.status !== 'ready') throw new Error('The editor did not finish loading.')

          expect(snapshot.document).toEqual(tree)
          expect(input()).toHaveFocus()
        }
        const destination = route === 'breadcrumb' ? 'r' : 'p'

        assertDocument(expected, destination)
        expect(input()).toHaveValue(text)

        // The drag clears the text selection, so character Visual mode ends for Normal (PRODUCT §20.2.8).
        const normalCaret =
          state === 'normal' ||
          state === 'replace' ||
          state === 'visual' ||
          (state === 'visual-node' && route !== 'gap')

        expect([input().selectionStart, input().selectionEnd]).toEqual([
          frozenCursor,
          frozenCursor + (normalCaret ? 1 : 0),
        ])
        expect(row()).toHaveAttribute('data-depth', route === 'row' ? '1' : '0')

        const mode = state === 'insert' ? 'INSERT' : route === 'gap' ? 'VISUAL NODE' : 'NORMAL'

        if (state !== 'standard') expect(screen.getByLabelText('Vim mode')).toHaveTextContent(mode)
        expect(document.querySelectorAll('.node-row-visual-selected')).toHaveLength(route === 'gap' ? 1 : 0)
        expect(document.body).not.toHaveClass('node-drag-active')
        expect(document.querySelector('.location-drop-target, .node-row-drop-on, .node-row-drop-after')).toBeNull()

        const history = (shiftKey = false): void => {
          fireEvent.keyDown(input(), { key: 'z', metaKey: true, shiftKey })
          act(() => vi.advanceTimersByTime(32))
        }

        history()

        assertDocument(editedOriginal, 'p')
        expect(input().selectionStart).toBe(0)

        if (route === 'gap') {
          // Sibling reordering puts Undo/Redo on the first changed sibling (§10).
          history()

          assertDocument(original, 'p')

          history(true)
          const snapshot = store.getSnapshot()

          expect(snapshot).toMatchObject({
            location: { currentParentId: 'p', selectedNodeId: 't' },
            focus: { nodeId: 't', cursor: 0 },
          })

          if (snapshot.status !== 'ready') throw new Error('The editor did not finish loading.')

          expect(snapshot.document).toEqual(expected)
          expect(document.querySelector('.node-row[data-node-id="t"] textarea')).toHaveFocus()

          return
        }
        if (edited) {
          history()

          assertDocument(original, 'p')
          expect(input().selectionStart).toBe(2)

          history(true)

          assertDocument(editedOriginal, 'p')
          expect(input().selectionStart).toBe(2)
        } else {
          history()

          assertDocument(original, 'p')
        }

        history(true)

        assertDocument(expected, route === 'breadcrumb' ? 'r' : 'p')
        expect(input().selectionStart).toBe(0)
      })
    }
  }
})

// @requirement PRODUCT.md §2.5
describe('App strikethrough', () => {
  const tasks = {
    roots: [
      { id: 'a', text: 'Alpha', children: [{ id: 'a1', text: 'Alpha step', children: [] }] },
      { id: 'b', text: 'Bravo', struckThrough: true, children: [] },
    ],
  }

  it('renders a struck-through node and toggles it with Cmd+Enter without moving the caret', async () => {
    const store = await createSeededStore(tasks, { currentParentId: null, selectedNodeId: 'a' })
    renderReact(<App initialVimEnabled store={store} />)
    const alpha = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement
    const bravo = screen.getByRole('textbox', { name: 'Node 2' })

    expect(alpha).not.toHaveClass('node-input-struck')
    expect(bravo).toHaveClass('node-input-struck')

    act(() => alpha.setSelectionRange(2, 2))

    fireEvent.keyDown(alpha, { key: 'Enter', metaKey: true })

    expect(screen.getByRole('textbox', { name: 'Node 1' })).toHaveClass('node-input-struck')
    expect(alpha.value).toBe('Alpha')
    expect(alpha.selectionStart).toBe(2)
    expect(document.activeElement).toBe(alpha)

    fireEvent.keyDown(alpha, { key: 'Enter', metaKey: true })

    expect(screen.getByRole('textbox', { name: 'Node 1' })).not.toHaveClass('node-input-struck')
  })

  it('strikes only the editable current-parent heading', async () => {
    const store = await createSeededStore(tasks, { currentParentId: 'a', selectedNodeId: 'a' })
    renderReact(<App initialVimEnabled store={store} />)
    const heading = screen.getByRole('textbox', { name: 'Current parent' })

    fireEvent.keyDown(heading, { key: 'Enter', metaKey: true })

    expect(screen.getByRole('textbox', { name: 'Current parent' })).toHaveClass('node-input-struck')
    expect(screen.getByRole('textbox', { name: 'Node 1' })).not.toHaveClass('node-input-struck')
  })

  it('toggles a whole-node Visual range and returns to Normal mode', async () => {
    const store = await createSeededStore(tasks, { currentParentId: null, selectedNodeId: 'a' })
    renderReact(<App initialVimEnabled store={store} />)
    const alpha = screen.getByRole('textbox', { name: 'Node 1' })

    fireEvent.keyDown(alpha, { key: 'V' })
    fireEvent.keyDown(alpha, { key: 'j' })
    const bravo = screen.getByRole('textbox', { name: 'Node 2' })

    fireEvent.keyDown(bravo, { key: 'Enter', metaKey: true })

    expect(screen.getByRole('textbox', { name: 'Node 1' })).toHaveClass('node-input-struck')
    expect(screen.getByRole('textbox', { name: 'Node 2' })).toHaveClass('node-input-struck')
    expect(screen.getByText('NORMAL')).toBeInTheDocument()
  })
})

describe('App', () => {
  it('starts in Normal mode with an empty caret position', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    renderReact(<App initialVimEnabled store={store} />)

    expect(screen.getByText('NORMAL')).toBeInTheDocument()

    const root = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    expect(root.selectionStart).toBe(0)
    expect(root.selectionEnd).toBe(0)
    expect(root).toHaveClass('node-input-empty')
  })

  // @requirement PRODUCT.md §3
  // @requirement PRODUCT.md §20
  it('renders the initial editable root and splits it with Enter', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)
    const root = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    fireEvent.change(root, { target: { value: 'Current' } })
    root.setSelectionRange(3, 3)

    fireEvent.keyDown(root, { key: 'Enter' })

    expect(screen.getByRole('textbox', { name: 'Node 1' })).toHaveValue('Cur')
    expect(screen.getByRole('textbox', { name: 'Node 2' })).toHaveValue('rent')
  })

  // @requirement PRODUCT.md §5.1
  // @requirement PRODUCT.md §10
  it.each([false, true])(
    'Enter at the beginning preserves the complete subtree, restores focus and replays history (Vim %s)',
    async (vim) => {
      const original: Document = {
        roots: [
          {
            id: 'current',
            text: 'Current',
            attachment: { id: 'image', mimeType: 'image/png' },
            children: [
              {
                id: 'child',
                text: 'https://example.com',
                links: [{ start: 0, end: 19, url: 'https://example.com' }],
                children: [{ id: 'grandchild', text: 'Nested', children: [] }],
              },
              { id: 'other-child', text: 'Other child', children: [] },
            ],
          },
          { id: 'tail', text: 'Last root', children: [] },
        ],
      }
      const store = await createSeededStore(original, { currentParentId: null, selectedNodeId: 'current' })
      vi.useFakeTimers()
      renderReact(<App initialVimEnabled={vim} store={store} />)

      act(() => vi.advanceTimersByTime(32))
      const current = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement
      if (vim) fireEvent.keyDown(current, { key: 'i' })

      act(() => {
        current.focus()
        current.setSelectionRange(0, 0)
      })
      fireEvent.select(current)

      const assertState = (expected: Document, selectedNodeId: string): void => {
        act(() => vi.advanceTimersByTime(32))
        const snapshot = store.getSnapshot()
        if (snapshot.status !== 'ready') throw new Error('The editor did not finish loading.')

        expect(snapshot.document).toEqual(expected)
        expect(snapshot.location).toEqual({ currentParentId: null, selectedNodeId })
        expect(snapshot.focus).toMatchObject({ nodeId: selectedNodeId, cursor: 0 })

        const input = document.querySelector<HTMLTextAreaElement>(
          `.node-row[data-node-id="${selectedNodeId}"] textarea`,
        )!

        expect(input).toHaveFocus()
        expect([input.selectionStart, input.selectionEnd]).toEqual([0, 0])
        if (vim) expect(screen.getByLabelText('Vim mode')).toHaveTextContent('INSERT')
      }

      assertState(original, 'current')

      fireEvent.keyDown(current, { key: 'Enter' })

      const inserted: Document = { roots: [{ id: 'created-0', text: '', children: [] }, ...original.roots] }

      assertState(inserted, 'current')
      expect(screen.getByRole('textbox', { name: 'Node 2' })).toHaveValue('Current')

      fireEvent.keyDown(document.activeElement!, { key: 'z', metaKey: true })

      assertState(original, 'current')

      fireEvent.keyDown(document.activeElement!, { key: 'z', metaKey: true, shiftKey: true })

      assertState(inserted, 'created-0')
    },
  )

  it('deletes an empty node and focuses the previous node on Backspace', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)
    const first = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    fireEvent.change(first, { target: { value: 'A' } })
    fireEvent.keyDown(first, { key: 'Enter' })
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Node 2' }), { key: 'Backspace' })

    expect(screen.queryByRole('textbox', { name: 'Node 2' })).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Node 1' })).toHaveValue('A')
    expect(screen.getByRole('textbox', { name: 'Node 1' })).toHaveFocus()
  })

  it('keeps consecutive text edits in one undo session when the caret advances', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)
    const root = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    fireEvent.change(root, { target: { value: 'F' } })
    await act(async () => undefined)
    fireEvent.select(root)
    fireEvent.change(root, { target: { value: 'Fi' } })
    fireEvent.change(root, { target: { value: 'Fir' } })

    fireEvent.keyDown(root, { key: 'z', metaKey: true })

    expect(root).toHaveValue('')
  })

  it('ends the text session when the user selects text within the node', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)
    const root = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    fireEvent.change(root, { target: { value: 'Fir' } })
    await act(async () => undefined)
    root.setSelectionRange(0, 3)

    fireEvent.select(root)
    fireEvent.change(root, { target: { value: 'First' } })

    fireEvent.keyDown(root, { key: 'z', metaKey: true })

    expect(root).toHaveValue('Fir')
  })

  // @requirement PRODUCT.md §17.1
  it('opens the image preview with Cmd+Y and closes it on Escape, restoring focus', async () => {
    const store = createStore({ kind: 'image', png: attachmentBytes })

    await act(async () => {
      await store.initialize()
    })
    await act(async () => {
      await store.paste('root', 0)
    })
    render(<App initialVimEnabled store={store} />)
    const node = screen.getByRole('textbox', { name: 'Node 1' })
    await screen.findByRole('button', { name: 'Open image preview' })

    fireEvent.keyDown(node, { key: 'y', metaKey: true })

    expect(screen.getByRole('dialog', { name: 'Image preview' })).toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'Escape' })

    expect(screen.queryByRole('dialog', { name: 'Image preview' })).not.toBeInTheDocument()
    expect(node).toHaveFocus()
  })

  it('collapses the empty text row for an image node while keeping it editable', async () => {
    const store = createStore({ kind: 'image', png: attachmentBytes })

    await act(async () => {
      await store.initialize()
      await store.paste('root', 0)
    })
    render(<App initialVimEnabled store={store} />)

    const input = screen.getByRole('textbox', { name: 'Node 1' })

    expect(input).toHaveClass('node-input-empty', 'node-input-image-only')
    expect(input.closest('.node-row')).toHaveClass('node-row-image-only')

    fireEvent.click(input.closest('.node-row')!)

    expect(input).toHaveFocus()

    fireEvent.keyDown(input, { key: 'i' })

    expect(screen.getByText('INSERT')).toBeInTheDocument()

    fireEvent.change(input, { target: { value: 'caption' } })

    expect(input).toHaveValue('caption')
    expect(input).not.toHaveClass('node-input-image-only')
    expect(input.closest('.node-row')).not.toHaveClass('node-row-image-only')

    const snapshot = store.getSnapshot()
    if (snapshot.status !== 'ready') throw new Error('The editor did not finish loading.')

    expect(snapshot.document.roots[0]?.attachment?.mimeType).toBe('image/png')
  })

  it('opens the image preview by clicking the image and closes it with the close button', async () => {
    const store = createStore({ kind: 'image', png: attachmentBytes })

    await act(async () => {
      await store.initialize()
    })
    await act(async () => {
      await store.paste('root', 0)
    })
    render(<App initialVimEnabled store={store} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Open image preview' }))

    expect(screen.getByRole('dialog', { name: 'Image preview' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Close image preview' }))

    expect(screen.queryByRole('dialog', { name: 'Image preview' })).not.toBeInTheDocument()
  })

  it('reuses cached attachment bytes when the preview opens after the inline image', async () => {
    const readAttachment = vi.fn(async () => attachmentBytes)
    window.treeApi.readAttachment = readAttachment
    const store = createStore({ kind: 'image', png: attachmentBytes })

    await act(async () => {
      await store.initialize()
    })
    await act(async () => {
      await store.paste('root', 0)
    })
    render(<App initialVimEnabled store={store} />)
    const node = screen.getByRole('textbox', { name: 'Node 1' })
    await screen.findByRole('button', { name: 'Open image preview' })

    fireEvent.keyDown(node, { key: 'y', metaKey: true })
    await screen.findByAltText('Attached image preview')

    expect(readAttachment).toHaveBeenCalledTimes(1)
  })

  it('opens the image preview from the current parent with Cmd+Y', async () => {
    const store = createStore({ kind: 'image', png: attachmentBytes })

    await act(async () => {
      await store.initialize()
    })
    await act(async () => {
      await store.paste('root', 0)
    })
    render(<App initialVimEnabled store={store} />)

    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Node 1' }), { key: '.', metaKey: true })
    const parent = screen.getByRole('textbox', { name: 'Current parent' })
    await screen.findByRole('button', { name: 'Open image preview' })

    fireEvent.keyDown(parent, { key: 'y', metaKey: true })

    expect(screen.getByRole('dialog', { name: 'Image preview' })).toBeInTheDocument()
  })

  it('does nothing on Cmd+Y when the node has no image', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)

    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Node 1' }), { key: 'y', metaKey: true })

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('renders a pasted HTTP URL as a clickable styled link', async () => {
    const store = createStore({ kind: 'text', text: 'https://example.com' })

    await act(async () => {
      await store.initialize()
      await store.paste('root', 0)
    })
    render(<App initialVimEnabled store={store} />)

    const link = screen.getByRole('link', { name: 'https://example.com' })

    expect(link).toHaveAttribute('href', 'https://example.com')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveStyle({ textDecoration: 'underline' })
  })

  it('keeps linked text visibly selected after copying all text', async () => {
    const store = createStore({ kind: 'text', text: 'https://example.com' })

    await act(async () => {
      await store.initialize()
      await store.paste('root', 0)
    })
    render(<App initialVimEnabled store={store} />)

    const editor = screen.getByRole('textbox', { name: 'Node 1' })

    await act(async () => {
      fireEvent.keyDown(editor, { key: 'a', metaKey: true })
      await Promise.resolve()
    })

    expect(editor).toHaveClass('select-all')

    fireEvent.keyDown(editor, { key: 'c', metaKey: true })

    expect(editor).toHaveClass('select-all')
  })

  it('visually marks hyperlinks when node content is selected', async () => {
    const store = createStore({ kind: 'text', text: 'https://example.com' })

    await act(async () => {
      await store.initialize()
      await store.paste('root', 0)
    })
    render(<App initialVimEnabled store={store} />)
    const editor = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLDivElement
    const link = screen.getByRole('link', { name: 'https://example.com' })

    const selection = window.getSelection()!
    const range = document.createRange()

    range.selectNodeContents(editor)
    selection.removeAllRanges()
    selection.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))

    expect(link).toHaveClass('link-selected')
  })

  it('preserves the caret after typing in a linked node', async () => {
    const store = createStore({ kind: 'text', text: 'https://example.com' })

    await act(async () => {
      await store.initialize()
      await store.paste('root', 0)
    })
    render(<App initialVimEnabled store={store} />)

    const editor = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLDivElement
    const addedText = document.createTextNode('x')

    editor.append(addedText)
    const selection = window.getSelection()!
    const range = document.createRange()

    range.setStart(addedText, 1)
    range.collapse(true)
    selection.removeAllRanges()
    selection.addRange(range)
    fireEvent.input(editor)

    await act(async () => undefined)
    const caret = window.getSelection()!.getRangeAt(0)

    expect(caret.startContainer.textContent).toBe('https://example.comx')
    expect(caret.startOffset).toBeGreaterThan(0)
  })

  it('updates linked content through the contenteditable boundary and ends a selected edit session', async () => {
    const store = createStore({ kind: 'text', text: 'https://example.com' })

    await act(async () => {
      await store.initialize()
      await store.paste('root', 0)
    })
    render(<App initialVimEnabled store={store} />)
    const editor = screen.getByRole('textbox', { name: 'Node 1' })

    fireEvent.focus(editor)

    fireEvent.mouseDown(editor)
    editor.textContent = 'edited text'
    fireEvent.input(editor)

    fireEvent.change(editor)
    const selection = window.getSelection()!
    const range = document.createRange()

    range.selectNodeContents(editor)
    selection.removeAllRanges()
    selection.addRange(range)
    fireEvent.select(editor)
    fireEvent.blur(editor)

    expect(store.getSnapshot()).toMatchObject({
      status: 'ready',
      document: { roots: [{ text: 'edited text' }] },
    })
  })

  it('places a linked caret at the requested character', async () => {
    const store = createStore({ kind: 'text', text: 'https://example.com' })

    await act(async () => {
      await store.initialize()
      await store.paste('root', 0)
    })
    render(<App initialVimEnabled store={store} />)
    const editor = screen.getByRole('textbox', { name: 'Node 1' })

    await act(async () => {
      store.selectNode('root', 9)
    })

    expect(window.getSelection()!.getRangeAt(0).startContainer).toBe(editor.querySelector('a')?.firstChild)
    expect(window.getSelection()!.getRangeAt(0).startOffset).toBe(9)

    await act(async () => {
      store.selectNode('root', 10)
    })

    expect(window.getSelection()!.getRangeAt(0).startContainer).toBe(editor.querySelector('a')?.firstChild)
    expect(window.getSelection()!.getRangeAt(0).startOffset).toBe(10)
  })

  it('moves the caret to a new sibling after Enter at the end of linked text', async () => {
    const store = createStore({ kind: 'text', text: 'https://example.com' })

    await act(async () => {
      await store.initialize()
      await store.paste('root', 0)
    })
    render(<App initialVimEnabled store={store} />)
    const editor = screen.getByRole('textbox', { name: 'Node 1' })

    await act(async () => {
      store.selectNode('root', 19)
    })
    fireEvent.keyDown(editor, { key: 'Enter' })

    expect(screen.getByRole('link', { name: 'https://example.com' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Node 2' })).toHaveValue('')

    const newEditor = screen.getByRole('textbox', { name: 'Node 2' })

    expect(newEditor).toHaveFocus()
    expect((newEditor as HTMLTextAreaElement).selectionStart).toBe(0)
  })

  // @requirement PRODUCT.md §2
  it('renders and edits the current parent after entering an empty node', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)

    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Node 1' }), { key: '.', metaKey: true })

    const parent = screen.getByRole('textbox', { name: 'Current parent' })

    fireEvent.change(parent, { target: { value: 'Projects' } })

    expect(parent).toHaveValue('Projects')
    expect(screen.getByLabelText('Current location')).toHaveTextContent('›Projects')
  })

  it('renders an enter control for a childless node and enters it without changing the document', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)
    const before = store.getSnapshot()
    if (before.status !== 'ready') throw new Error('The editor is not ready.')
    const button = screen.getByRole('button', { name: 'Enter node 1' })

    expect(button.className).not.toContain('node-enter-control-has-children')

    fireEvent.mouseDown(button)
    fireEvent.click(button)

    const after = store.getSnapshot()
    if (after.status !== 'ready') throw new Error('The editor is not ready.')

    expect(screen.getByRole('textbox', { name: 'Current parent' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Node 1' })).not.toBeInTheDocument()
    expect(after.location).toEqual({ currentParentId: 'root', selectedNodeId: 'root' })
    expect(after.document).toBe(before.document)
  })

  it('shows a child-bearing indicator and enters the node when clicked', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)

    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Node 1' }), { key: '.', metaKey: true })
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Current parent' }), { key: 'Enter' })
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Node 1' }), { key: ',', metaKey: true })
    const disclosure = screen.getByRole('button', { name: 'Enter node 1' })

    expect(disclosure.className).toContain('node-enter-control-has-children')

    fireEvent.mouseDown(disclosure)
    fireEvent.click(disclosure)

    expect(screen.getByRole('textbox', { name: 'Current parent' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Node 1' })).toBeInTheDocument()
  })

  describe('scroll position', () => {
    it('aligns the selected row after the initial focus and saves its live position after user input', async () => {
      const save = vi.fn<EditorServices['save']>(async () => undefined)
      const store = new EditorStore(
        {
          load: async () => ({
            version: 3,
            document: { roots: [{ id: 'root', text: 'Root', children: [] }] },
            location: { currentParentId: null, selectedNodeId: 'root' },
            view: { expandedIds: [], selectedRowTop: 180 },
          }),
          save,
          readClipboard: async () => ({ kind: 'text', text: '' }),
          writeAttachment: async () => undefined,
          cleanupAttachments: async () => undefined,
        },
        () => 'unused',
      )

      await act(async () => {
        await store.initialize()
      })
      let rowTop = 40
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains('scroll-viewport'))
          return { top: 0, bottom: window.innerHeight, height: window.innerHeight } as DOMRect
        const top = this.dataset.nodeId === 'root' ? rowTop : 0
        return { top, bottom: top + 20, height: 20, left: 0, right: 0, width: 0, x: 0, y: top } as DOMRect
      })
      const calls: string[] = []
      const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation((...args: unknown[]) => {
        calls.push(`scrollBy:${String(args[1])}`)
      })
      const focus = HTMLElement.prototype.focus
      vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, options) {
        calls.push('focus')
        focus.call(this, options)
      })
      const noteViewportChange = vi.spyOn(store, 'noteViewportChange')

      renderReact(<App initialVimEnabled store={store} />)

      // The row sits 40px from the top after focus; it moves down to its saved 180px.
      expect(calls.indexOf('focus')).toBeGreaterThanOrEqual(0)
      expect(calls.indexOf('scrollBy:-140')).toBeGreaterThan(calls.indexOf('focus'))
      expect(scrollBy).toHaveBeenCalledOnce()

      // Programmatic scrolling before any user input is not a change, and a save keeps the saved value.
      fireEvent.scroll(window)

      expect(noteViewportChange).not.toHaveBeenCalled()

      fireEvent.change(screen.getByRole('textbox', { name: 'Node 1' }), { target: { value: 'Root edited' } })
      await act(async () => {
        await store.flushPersistence()
      })

      expect(save.mock.calls.at(-1)?.[0]).toMatchObject({ view: { selectedRowTop: 180 } })

      // After user input, scrolling is a change and a save measures the row where it now is.
      fireEvent.wheel(window)
      rowTop = 75

      fireEvent.scroll(window)

      expect(noteViewportChange).toHaveBeenCalledOnce()

      await act(async () => {
        await store.flushPersistence()
      })

      expect(save.mock.calls.at(-1)?.[0]).toMatchObject({ view: { selectedRowTop: 75 } })
      expect(scrollBy).toHaveBeenCalledOnce()
    })

    it('clamps a saved position to a shorter window so the selected row stays visible', async () => {
      const save = vi.fn<EditorServices['save']>(async () => undefined)
      const store = new EditorStore(
        {
          load: async () => ({
            version: 3,
            document: { roots: [{ id: 'root', text: 'Root', children: [] }] },
            location: { currentParentId: null, selectedNodeId: 'root' },
            view: { expandedIds: [], selectedRowTop: 5_000 },
          }),
          save,
          readClipboard: async () => ({ kind: 'text', text: '' }),
          writeAttachment: async () => undefined,
          cleanupAttachments: async () => undefined,
        },
        () => 'unused',
      )

      await act(async () => {
        await store.initialize()
      })
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains('scroll-viewport'))
          return { top: 0, bottom: window.innerHeight, height: window.innerHeight } as DOMRect
        const top = this.dataset.nodeId === 'root' ? 40 : 0
        return { top, bottom: top + 20, height: 20, left: 0, right: 0, width: 0, x: 0, y: top } as DOMRect
      })
      const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined)

      renderReact(<App initialVimEnabled store={store} />)
      const lowest = window.innerHeight - 20

      expect(scrollBy).toHaveBeenCalledWith(0, 40 - lowest)

      fireEvent.change(screen.getByRole('textbox', { name: 'Node 1' }), { target: { value: 'Root edited' } })
      await act(async () => {
        await store.flushPersistence()
      })

      expect(save.mock.calls.at(-1)?.[0]).toMatchObject({ view: { selectedRowTop: lowest } })
    })

    it('does not scroll when no position was saved', async () => {
      const store = await createSeededStore(
        { roots: [{ id: 'root', text: 'Root', children: [] }] },
        { currentParentId: null, selectedNodeId: 'root' },
      )
      // The row is well inside the content area, so neither a restore nor a reveal has to scroll.
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains('scroll-viewport'))
          return { top: 0, bottom: window.innerHeight, height: window.innerHeight } as DOMRect
        return { top: 100, bottom: 120, height: 20, left: 0, right: 0, width: 0, x: 0, y: 100 } as DOMRect
      })
      const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined)

      renderReact(<App initialVimEnabled store={store} />)

      expect(scrollBy).not.toHaveBeenCalled()
    })
  })

  describe('inline node expansion', () => {
    async function buildRootWithChild(): Promise<EditorStore> {
      const store = createStore()
      await act(async () => {
        await store.initialize()
      })
      render(<App initialVimEnabled store={store} />)
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Node 1' }), { key: '.', metaKey: true })
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Current parent' }), { key: 'Enter' })
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Node 1' }), { key: ',', metaKey: true })
      return store
    }

    function readySnapshot(store: EditorStore): {
      location: { currentParentId: string | null; selectedNodeId: string }
    } {
      const snapshot = store.getSnapshot()
      if (snapshot.status !== 'ready') throw new Error('The editor is not ready.')
      return snapshot
    }

    it('expands a node’s children inline without changing the current location or the caret', async () => {
      const store = await buildRootWithChild()

      expect(screen.queryByRole('textbox', { name: 'Node 2' })).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Expand node 1' }))

      expect(screen.getByRole('textbox', { name: 'Node 2' })).toBeInTheDocument()
      expect(screen.queryByRole('textbox', { name: 'Current parent' })).not.toBeInTheDocument()
      expect(readySnapshot(store).location).toEqual({ currentParentId: null, selectedNodeId: 'root' })
    })

    // @requirement PRODUCT.md §2.4
    it('restores nested expansion choices when re-expanding', async () => {
      const store = await createSeededStore(
        {
          roots: [
            {
              id: 'a',
              text: 'Alpha',
              children: [
                {
                  id: 'a1',
                  text: 'Alpha child one',
                  children: [{ id: 'a1a', text: 'Alpha grandchild', children: [] }],
                },
                { id: 'a2', text: 'Alpha child two', children: [] },
              ],
            },
            { id: 'b', text: 'Bravo', children: [] },
          ],
        },
        { currentParentId: null, selectedNodeId: 'a' },
      )
      renderReact(<App initialVimEnabled store={store} />)
      const texts = (): string[] =>
        screen.getAllByRole('textbox', { name: /^Node \d+$/u }).map((input) => (input as HTMLTextAreaElement).value)
      const expandedTexts = ['Alpha', 'Alpha child one', 'Alpha grandchild', 'Alpha child two', 'Bravo']

      expect(screen.getByText('NORMAL')).toBeInTheDocument()
      expect(texts()).toEqual(['Alpha', 'Bravo'])

      fireEvent.click(screen.getByRole('button', { name: 'Expand node 1' }))
      fireEvent.click(screen.getByRole('button', { name: 'Expand node 2' }))

      expect(texts()).toEqual(expandedTexts)
      expect(readySnapshot(store).location.currentParentId).toBeNull()
      expect(screen.queryByRole('textbox', { name: 'Current parent' })).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Collapse node 1' }))

      expect(texts()).toEqual(['Alpha', 'Bravo'])
      expect(readySnapshot(store).location.currentParentId).toBeNull()
      expect(screen.queryByRole('textbox', { name: 'Current parent' })).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Expand node 1' }))

      expect(texts()).toEqual(expandedTexts)
      expect(readySnapshot(store).location.currentParentId).toBeNull()
      expect(screen.queryByRole('textbox', { name: 'Current parent' })).not.toBeInTheDocument()
    })

    it('collapses a node’s children again from the same disclosure control', async () => {
      await buildRootWithChild()
      fireEvent.click(screen.getByRole('button', { name: 'Expand node 1' }))

      expect(screen.getByRole('textbox', { name: 'Node 2' })).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Collapse node 1' }))

      expect(screen.queryByRole('textbox', { name: 'Node 2' })).not.toBeInTheDocument()
    })

    it('selects the collapsing node with the caret at the start when collapse hides the caret', async () => {
      const store = await buildRootWithChild()
      fireEvent.click(screen.getByRole('button', { name: 'Expand node 1' }))
      const child = screen.getByRole('textbox', { name: 'Node 2' })

      act(() => child.focus())

      expect(readySnapshot(store).location.selectedNodeId).toBe('child')

      fireEvent.click(screen.getByRole('button', { name: 'Collapse node 1' }))

      const snapshot = store.getSnapshot()
      if (snapshot.status !== 'ready') throw new Error('The editor is not ready.')

      expect(snapshot.location.selectedNodeId).toBe('root')
      expect(snapshot.focus?.cursor).toBe(0)
    })

    it('leaves selection unchanged when the caret is on the collapsing node itself', async () => {
      const store = await buildRootWithChild()
      fireEvent.click(screen.getByRole('button', { name: 'Expand node 1' }))

      expect(readySnapshot(store).location.selectedNodeId).toBe('root')

      const focusBefore = store.getSnapshot().status === 'ready' ? store.getSnapshot() : undefined

      fireEvent.click(screen.getByRole('button', { name: 'Collapse node 1' }))

      expect(readySnapshot(store).location.selectedNodeId).toBe('root')
      expect(focusBefore).toBeDefined()
    })

    it('ends whole-node Visual mode when collapse hides its anchor and focus', async () => {
      const store = await buildRootWithChild()
      fireEvent.click(screen.getByRole('button', { name: 'Expand node 1' }))
      const child = screen.getByRole('textbox', { name: 'Node 2' })

      act(() => child.focus())
      fireEvent.keyDown(child, { key: 'Escape' })
      fireEvent.keyDown(child, { key: 'V' })

      expect(screen.getByText('VISUAL NODE')).toBeInTheDocument()
      expect(readySnapshot(store).location.selectedNodeId).toBe('child')

      fireEvent.click(screen.getByRole('button', { name: 'Collapse node 1' }))

      expect(screen.queryByText('VISUAL NODE')).not.toBeInTheDocument()
      expect(screen.getByText('NORMAL')).toBeInTheDocument()

      const snapshot = store.getSnapshot()
      if (snapshot.status !== 'ready') throw new Error('The editor is not ready.')

      expect(snapshot.location.selectedNodeId).toBe('root')
      expect(snapshot.focus?.cursor).toBe(0)
    })

    it('leaves an unrelated whole-node Visual selection active when collapsing a different branch', async () => {
      const store = await buildRootWithChild()
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Node 1' }), { key: 'Escape' })
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Node 1' }), { key: 'V' })

      expect(screen.getByText('VISUAL NODE')).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Expand node 1' }))
      fireEvent.click(screen.getByRole('button', { name: 'Collapse node 1' }))

      expect(screen.getByText('VISUAL NODE')).toBeInTheDocument()
      expect(readySnapshot(store).location.selectedNodeId).toBe('root')
    })

    it('keeps a node expanded after entering it and leaving again', async () => {
      await buildRootWithChild()
      fireEvent.click(screen.getByRole('button', { name: 'Expand node 1' }))

      expect(screen.getByRole('textbox', { name: 'Node 2' })).toBeInTheDocument()

      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Node 1' }), { key: '.', metaKey: true })
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Node 1' }), { key: ',', metaKey: true })

      expect(screen.getByRole('textbox', { name: 'Node 2' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Collapse node 1' })).toBeInTheDocument()
    })
  })

  describe('Vim fold commands over inline expansion', () => {
    const nestedDocument = {
      roots: [
        {
          id: 'root',
          text: 'Alpha',
          children: [
            {
              id: 'child',
              text: 'Alpha child',
              children: [{ id: 'grandchild', text: 'Alpha grandchild', children: [] }],
            },
            { id: 'leaf', text: 'Alpha leaf', children: [] },
          ],
        },
        { id: 'sibling', text: 'Bravo', children: [] },
      ],
    }

    async function renderNested(): Promise<EditorStore> {
      const store = await createSeededStore(nestedDocument, { currentParentId: null, selectedNodeId: 'root' })
      renderReact(<App initialVimEnabled store={store} />)
      return store
    }

    function readySnapshot(store: EditorStore): {
      document: Document
      location: { currentParentId: string | null; selectedNodeId: string }
      focus?: { nodeId: string; cursor: number; token: number }
    } {
      const snapshot = store.getSnapshot()
      if (snapshot.status !== 'ready') throw new Error('The editor is not ready.')
      return snapshot
    }

    function press(input: HTMLElement, key: string): void {
      fireEvent.keyDown(input, { key })
    }

    function fold(input: HTMLElement, key: string): void {
      press(input, 'z')
      press(input, key)
    }

    function texts(): string[] {
      return screen
        .getAllByRole('textbox')
        .filter((input) => !/Current parent/u.test(input.getAttribute('aria-label') ?? ''))
        .map((input) => (input as HTMLTextAreaElement).value)
    }

    it('closes, opens, and toggles the selected node’s own fold without moving the caret', async () => {
      const store = await renderNested()
      const alpha = screen.getByRole('textbox', { name: 'Node 1' })

      expect(texts()).toEqual(['Alpha', 'Bravo'])

      fold(alpha, 'a')

      expect(texts()).toEqual(['Alpha', 'Alpha child', 'Alpha leaf', 'Bravo'])
      expect(readySnapshot(store).location.selectedNodeId).toBe('root')

      fold(alpha, 'c')

      expect(texts()).toEqual(['Alpha', 'Bravo'])

      fold(alpha, 'o')

      expect(texts()).toEqual(['Alpha', 'Alpha child', 'Alpha leaf', 'Bravo'])
      expect(readySnapshot(store).location.selectedNodeId).toBe('root')
    })

    it('clears nested choices with zC and opens the whole subtree with zO', async () => {
      await renderNested()
      const alpha = screen.getByRole('textbox', { name: 'Node 1' })

      fold(alpha, 'a')
      const child = screen.getByRole('textbox', { name: 'Node 2' })

      act(() => child.focus())
      fold(child, 'a')

      expect(texts()).toEqual(['Alpha', 'Alpha child', 'Alpha grandchild', 'Alpha leaf', 'Bravo'])

      act(() => alpha.focus())
      fold(alpha, 'C')

      expect(texts()).toEqual(['Alpha', 'Bravo'])

      // zC discarded the nested choice, so reopening the root shows only its direct children.
      fold(alpha, 'o')

      expect(texts()).toEqual(['Alpha', 'Alpha child', 'Alpha leaf', 'Bravo'])

      fold(alpha, 'O')

      expect(texts()).toEqual(['Alpha', 'Alpha child', 'Alpha grandchild', 'Alpha leaf', 'Bravo'])
    })

    it('closes every fold with zM and selects the displayed ancestor of a hidden caret', async () => {
      const store = await renderNested()
      const alpha = screen.getByRole('textbox', { name: 'Node 1' })

      fold(alpha, 'a')
      const child = screen.getByRole('textbox', { name: 'Node 2' })

      act(() => child.focus())
      fold(child, 'a')
      const grandchild = screen.getByRole('textbox', { name: 'Node 3' })

      act(() => grandchild.focus())

      expect(readySnapshot(store).location.selectedNodeId).toBe('grandchild')

      fold(grandchild, 'M')

      expect(texts()).toEqual(['Alpha', 'Bravo'])

      const snapshot = readySnapshot(store)

      expect(snapshot.location.selectedNodeId).toBe('root')
      expect(snapshot.focus?.cursor).toBe(0)
      expect(screen.getByRole('textbox', { name: 'Node 1' })).toHaveFocus()
    })

    it('clears a stale image caret when zM hides the node holding it', async () => {
      const store = await createSeededStore(
        {
          roots: [
            {
              id: 'root',
              text: 'Alpha',
              children: [
                { id: 'child', text: '', attachment: { id: 'child-image', mimeType: 'image/png' }, children: [] },
              ],
            },
          ],
        },
        { currentParentId: null, selectedNodeId: 'root' },
      )
      renderReact(<App initialVimEnabled store={store} />)
      const alpha = screen.getByRole('textbox', { name: 'Node 1' })

      fold(alpha, 'a')
      const child = screen.getByRole('textbox', { name: 'Node 2' })

      act(() => child.focus())

      expect(child).toHaveClass('node-input-image-caret')

      fold(child, 'M')

      const destination = screen.getByRole('textbox', { name: 'Node 1' })

      expect(destination).toHaveFocus()
      expect(destination).not.toHaveClass('node-input-image-caret')
      expect(readySnapshot(store).focus?.cursor).toBe(0)
    })

    it('opens every fold with zR while the caret stays on the focused descendant', async () => {
      const store = await renderNested()
      const alpha = screen.getByRole('textbox', { name: 'Node 1' })

      fold(alpha, 'a')
      const child = screen.getByRole('textbox', { name: 'Node 2' })

      act(() => child.focus())

      fold(child, 'R')

      expect(texts()).toEqual(['Alpha', 'Alpha child', 'Alpha grandchild', 'Alpha leaf', 'Bravo'])

      const snapshot = readySnapshot(store)

      expect(snapshot.location.selectedNodeId).toBe('child')
      expect(screen.getByRole('textbox', { name: 'Node 2' })).toHaveFocus()
    })

    it('does nothing for fold commands on a leaf', async () => {
      await renderNested()
      const alpha = screen.getByRole('textbox', { name: 'Node 1' })

      fold(alpha, 'a')
      const leaf = screen.getByRole('textbox', { name: 'Node 3' })

      act(() => leaf.focus())

      for (const key of ['c', 'o', 'a', 'C', 'O']) {
        fold(leaf, key)

        expect(texts()).toEqual(['Alpha', 'Alpha child', 'Alpha leaf', 'Bravo'])
      }

      expect(leaf).toHaveFocus()
    })

    it('does nothing for per-node fold commands on the editable current-parent heading', async () => {
      const store = await renderNested()
      const alpha = screen.getByRole('textbox', { name: 'Node 1' })

      fireEvent.keyDown(alpha, { key: '.', metaKey: true })
      const heading = screen.getByRole('textbox', { name: 'Current parent' })

      act(() => heading.focus())

      expect(readySnapshot(store).location.selectedNodeId).toBe('root')

      for (const key of ['c', 'o', 'a', 'C', 'O']) fold(heading, key)

      expect(texts()).toEqual(['Alpha child', 'Alpha leaf'])
      expect(heading).toHaveFocus()
    })

    it('creates no undo entry or document edit when expanding inline, and saves the expansion', async () => {
      const save = vi.fn<EditorServices['save']>(async () => undefined)
      const store = await createSeededStore(nestedDocument, { currentParentId: null, selectedNodeId: 'root' }, save)
      renderReact(<App initialVimEnabled store={store} />)
      const alpha = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement
      const beforeEdit = readySnapshot(store)

      fireEvent.change(alpha, { target: { value: 'Alpha edited' } })
      await act(async () => {
        await store.flushPersistence()
      })
      const edited = readySnapshot(store).document
      const savesAfterEdit = save.mock.calls.length

      // The edit itself persists; the assertions below attribute any further save to expansion.
      expect(savesAfterEdit).toBeGreaterThan(0)

      // docs/PRODUCT.md §2.4: expansion is view state. The disclosure triangle, `za`, and `zR` must
      // not edit the document or add an undo entry; the choices are saved with the document.
      fireEvent.click(screen.getByRole('button', { name: 'Expand node 1' }))

      expect(texts()).toEqual(['Alpha edited', 'Alpha child', 'Alpha leaf', 'Bravo'])

      fireEvent.click(screen.getByRole('button', { name: 'Collapse node 1' }))
      fold(alpha, 'a')

      expect(texts()).toEqual(['Alpha edited', 'Alpha child', 'Alpha leaf', 'Bravo'])

      fold(alpha, 'R')

      expect(texts()).toEqual(['Alpha edited', 'Alpha child', 'Alpha grandchild', 'Alpha leaf', 'Bravo'])

      expect(readySnapshot(store).document).toEqual(edited)

      await act(async () => {
        await store.flushPersistence()
      })

      expect(save).toHaveBeenCalledTimes(savesAfterEdit + 1)
      expect(save.mock.calls.at(-1)?.[0]).toMatchObject({
        document: edited,
        view: { expandedIds: ['root', 'child'] },
      })

      // One undo removes exactly the text edit, so expansion added no history entry; a second undo
      // has nothing left to remove.
      press(alpha, 'u')
      const undone = readySnapshot(store)

      expect(undone.document).toEqual(beforeEdit.document)
      expect(undone.location).toEqual({ currentParentId: null, selectedNodeId: 'root' })

      press(alpha, 'u')

      expect(readySnapshot(store).document).toEqual(beforeEdit.document)
    })
  })

  it('marks the node containing the caret and never the current-parent heading', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)

    fireEvent.change(screen.getByRole('textbox', { name: 'Node 1' }), { target: { value: 'Projects' } })
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Node 1' }), { key: '.', metaKey: true })

    expect(document.querySelectorAll('.node-focus-marker')).toHaveLength(0)
    expect(document.querySelector('.current-parent .node-focus-marker')).toBeNull()

    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Current parent' }), { key: 'Enter' })
    const child = screen.getByRole('textbox', { name: 'Node 1' })

    expect(document.querySelectorAll('.node-focus-marker')).toHaveLength(1)
    expect(child.closest('.node-row')?.querySelector('.node-focus-marker')).not.toBeNull()
    expect(document.querySelector('.current-parent .node-focus-marker')).toBeNull()

    fireEvent.keyDown(child, { key: 'ArrowUp' })

    expect(document.querySelectorAll('.node-focus-marker')).toHaveLength(0)

    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Current parent' }), { key: 'ArrowDown' })

    expect(document.querySelectorAll('.node-focus-marker')).toHaveLength(1)
  })

  it('navigates through the location path and selects the child on the previous path', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)
    const root = screen.getByRole('textbox', { name: 'Node 1' })

    fireEvent.change(root, { target: { value: 'Root' } })
    fireEvent.keyDown(root, { key: '.', metaKey: true })
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Current parent' }), { key: 'Enter' })
    const child = screen.getByRole('textbox', { name: 'Node 1' })

    fireEvent.change(child, { target: { value: 'Child' } })
    fireEvent.keyDown(child, { key: '.', metaKey: true })
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Current parent' }), { key: 'Enter' })

    fireEvent.click(screen.getByRole('button', { name: 'Root' }))

    expect(screen.getByRole('textbox', { name: 'Current parent' })).toHaveValue('Root')
    expect(screen.getByRole('textbox', { name: 'Node 1' })).toHaveValue('Child')
    expect(screen.getByRole('textbox', { name: 'Node 1' })).toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: 'Top level' }))

    expect(screen.getByRole('textbox', { name: 'Node 1' })).toHaveValue('Root')
    expect(screen.getByRole('textbox', { name: 'Node 1' })).toHaveFocus()
  })

  it('keeps the text select-all after Cmd+A exits whole-node Visual mode', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    renderReact(<App initialVimEnabled store={store} />)
    const input = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    fireEvent.change(input, { target: { value: 'Project' } })
    input.focus()

    fireEvent.keyDown(input, { key: 'V' })

    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('VISUAL NODE')

    fireEvent.keyDown(input, { key: 'a', metaKey: true })

    expect(screen.getByLabelText('Vim mode')).toHaveTextContent(/^VISUAL$/)
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(input.value.length)

    fireEvent.keyDown(input, { key: 'd' })

    expect(input).toHaveValue('')
    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
  })

  it('commits a pending Replace edit before Cmd+V pastes at the typed end', async () => {
    const store = createStore({ kind: 'text', text: 'PASTED' })

    await act(async () => {
      await store.initialize()
    })
    renderReact(<App initialVimEnabled store={store} />)
    const input = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    fireEvent.change(input, { target: { value: 'abcd' } })
    input.setSelectionRange(2, 2)

    fireEvent.keyDown(input, { key: 'R' })
    fireEvent.keyDown(input, { key: 'X' })

    expect(input).toHaveValue('abXd')

    fireEvent.keyDown(input, { key: 'v', metaKey: true })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(input).toHaveValue('abXPASTEDd')
    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
  })

  it('commits a pending Replace edit before Cmd+A and Cmd+X cut the visible selection', async () => {
    const writeClipboard = vi.fn(async () => undefined)
    const store = createStore({ kind: 'text', text: '' }, writeClipboard)

    await act(async () => {
      await store.initialize()
    })
    renderReact(<App initialVimEnabled store={store} />)
    const input = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    fireEvent.change(input, { target: { value: 'abcd' } })
    input.setSelectionRange(2, 2)

    fireEvent.keyDown(input, { key: 'R' })
    fireEvent.keyDown(input, { key: 'X' })
    fireEvent.keyDown(input, { key: 'a', metaKey: true })

    expect(screen.getByLabelText('Vim mode')).toHaveTextContent(/^VISUAL$/)

    fireEvent.keyDown(input, { key: 'x', metaKey: true })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(writeClipboard).toHaveBeenCalledWith({ text: 'abXd', html: 'abXd' })
    expect(input).toHaveValue('')
    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
  })

  it('commits a pending Replace edit before the native paste fallback', async () => {
    const store = createStore({ kind: 'text', text: 'PASTED' })

    await act(async () => {
      await store.initialize()
    })
    renderReact(<App initialVimEnabled store={store} />)
    const input = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    fireEvent.change(input, { target: { value: 'abcd' } })
    input.setSelectionRange(2, 2)

    fireEvent.keyDown(input, { key: 'R' })
    fireEvent.keyDown(input, { key: 'X' })

    fireEvent.paste(input)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(input).toHaveValue('abXPASTEDd')
    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
  })

  // @requirement PRODUCT.md §20.2.6
  it('ends character Visual mode for Normal mode after Cmd+V pastes', async () => {
    const store = createStore({ kind: 'text', text: 'PASTED' })

    await act(async () => {
      await store.initialize()
    })
    renderReact(<App initialVimEnabled store={store} />)
    const input = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    fireEvent.change(input, { target: { value: 'abcd' } })
    input.setSelectionRange(0, 0)

    fireEvent.keyDown(input, { key: 'v' })
    fireEvent.keyDown(input, { key: 'l' })
    fireEvent.keyDown(input, { key: 'l' })

    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(3)

    fireEvent.keyDown(input, { key: 'v', metaKey: true })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(input).toHaveValue('PASTEDabcd')
    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')

    // The next `l` is a Normal motion of the one-character block, not a Visual extension.
    fireEvent.keyDown(input, { key: 'l' })

    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
    expect(input.selectionEnd - input.selectionStart).toBe(1)
  })

  it('keeps whole-node Visual mode and its range after Cmd+V', async () => {
    const store = createStore({ kind: 'text', text: 'X' })

    await act(async () => {
      await store.initialize()
    })
    renderReact(<App initialVimEnabled store={store} />)
    const root = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    fireEvent.change(root, { target: { value: 'A' } })
    root.focus()

    fireEvent.keyDown(root, { key: 'V' })

    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('VISUAL NODE')
    expect(document.querySelectorAll('.node-row-visual-selected')).toHaveLength(1)

    fireEvent.keyDown(root, { key: 'v', metaKey: true })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('VISUAL NODE')
    expect(document.querySelectorAll('.node-row-visual-selected')).toHaveLength(1)
    expect(root).toHaveValue('AX')
  })

  it('exits whole-node Visual mode when the enter control enters the node', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    renderReact(<App initialVimEnabled store={store} />)
    const input = screen.getByRole('textbox', { name: 'Node 1' })

    fireEvent.change(input, { target: { value: 'Root' } })
    input.focus()

    fireEvent.keyDown(input, { key: 'V' })

    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('VISUAL NODE')
    expect(document.querySelectorAll('.node-row-visual-selected')).toHaveLength(1)

    const button = screen.getByRole('button', { name: 'Enter node 1' })

    fireEvent.mouseDown(button)
    fireEvent.click(button)

    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
    expect(document.querySelectorAll('.node-row-visual-selected')).toHaveLength(0)
  })

  it('exits whole-node Visual mode when a breadcrumb click changes the level', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)
    const root = screen.getByRole('textbox', { name: 'Node 1' })

    fireEvent.change(root, { target: { value: 'Root' } })
    fireEvent.keyDown(root, { key: '.', metaKey: true })
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Current parent' }), { key: 'Enter' })
    const child = screen.getByRole('textbox', { name: 'Node 1' })

    fireEvent.change(child, { target: { value: 'Child' } })
    fireEvent.keyDown(child, { key: '.', metaKey: true })
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Current parent' }), { key: 'Enter' })
    const leaf = screen.getByRole('textbox', { name: 'Node 1' })

    fireEvent.keyDown(leaf, { key: 'Escape' })

    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')

    fireEvent.keyDown(leaf, { key: 'V' })

    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('VISUAL NODE')
    expect(document.querySelectorAll('.node-row-visual-selected')).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'Root' }))

    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
    expect(document.querySelectorAll('.node-row-visual-selected')).toHaveLength(0)
  })

  it('toggles the always-on-top setting from the toolbar', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    const setAlwaysOnTop = vi.spyOn(window.treeApi, 'setAlwaysOnTop')
    render(<App initialVimEnabled store={store} />)

    const toggle = await screen.findByRole('button', { name: 'Pin window on top' })

    expect(toggle.parentElement?.querySelector('.status-tooltip')).toHaveTextContent('Pin window on top')
    expect(toggle.closest('.window-pin')).not.toBeNull()
    expect(toggle.closest('footer.status-bar')).toBeNull()
    expect(screen.getByLabelText('Vim mode').nextElementSibling).toBeNull()

    fireEvent.click(toggle)

    expect(setAlwaysOnTop).toHaveBeenCalledWith(true)

    const unpin = await screen.findByRole('button', { name: 'Unpin window from top' })

    expect(unpin.parentElement?.querySelector('.status-tooltip')).toHaveTextContent('Unpin window from top')
  })

  // @requirement PRODUCT.md §2.2
  it('keeps editor focus, the caret, and the Vim mode when the pin toggle is clicked', async () => {
    const store = await createSeededStore(
      { roots: [{ id: 'root', text: 'abc', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const setAlwaysOnTop = vi.spyOn(window.treeApi, 'setAlwaysOnTop')
    renderReact(<App initialVimEnabled store={store} />)
    const root = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement
    root.focus()
    root.setSelectionRange(1, 2)

    const toggle = screen.getByRole('button', { name: 'Pin window on top' })

    // Preventing the default mouse-down keeps the browser from moving focus to the button.
    expect(fireEvent.mouseDown(toggle)).toBe(false)

    fireEvent.click(toggle)

    expect(setAlwaysOnTop).toHaveBeenCalledWith(true)
    expect(document.activeElement).toBe(root)
    expect([root.selectionStart, root.selectionEnd]).toEqual([1, 2])
    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
  })

  describe('application menu changes', () => {
    function captureMenuListeners(): {
      alwaysOnTop: (value: boolean) => void
      vimEnabled: (value: boolean) => void
      removed: () => number
    } {
      let alwaysOnTop: (value: boolean) => void = () => undefined
      let vimEnabled: (value: boolean) => void = () => undefined
      let removals = 0
      window.treeApi.onAlwaysOnTopChanged = (listener) => {
        alwaysOnTop = listener
        return () => void removals++
      }
      window.treeApi.onVimEnabledChanged = (listener) => {
        vimEnabled = listener
        return () => void removals++
      }
      return {
        alwaysOnTop: (value) => act(() => alwaysOnTop(value)),
        vimEnabled: (value) => act(() => vimEnabled(value)),
        removed: () => removals,
      }
    }

    // @requirement PRODUCT.md §9.3
    it('follows the menu for Float on Top without writing the preference again', async () => {
      const store = await createSeededStore(
        { roots: [{ id: 'root', text: 'abc', children: [] }] },
        { currentParentId: null, selectedNodeId: 'root' },
      )
      const menu = captureMenuListeners()
      const setAlwaysOnTop = vi.spyOn(window.treeApi, 'setAlwaysOnTop')
      renderReact(<App initialVimEnabled store={store} />)

      menu.alwaysOnTop(true)

      expect(screen.getByRole('button', { name: 'Unpin window from top' })).toHaveAttribute('aria-pressed', 'true')

      menu.alwaysOnTop(false)

      expect(screen.getByRole('button', { name: 'Pin window on top' })).toHaveAttribute('aria-pressed', 'false')
      expect(setAlwaysOnTop).not.toHaveBeenCalled()
    })

    // @requirement PRODUCT.md §9.3
    it('follows the menu for Vim editing without writing the preference again', async () => {
      const store = await createSeededStore(
        { roots: [{ id: 'root', text: 'abc', children: [] }] },
        { currentParentId: null, selectedNodeId: 'root' },
      )
      const menu = captureMenuListeners()
      const setVimEnabled = vi.spyOn(window.treeApi, 'setVimEnabled')
      renderReact(<App initialVimEnabled={false} store={store} />)
      const root = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement
      root.focus()

      expect(screen.queryByLabelText('Vim mode')).toBeNull()

      menu.vimEnabled(true)

      expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
      expect(screen.queryByRole('button', { name: /Vim editing/ })).toBeNull()

      menu.vimEnabled(false)

      expect(screen.queryByLabelText('Vim mode')).toBeNull()
      expect(screen.queryByRole('button', { name: /Vim editing/ })).toBeNull()
      expect(setVimEnabled).not.toHaveBeenCalled()
    })

    // @requirement PRODUCT.md §9.3
    it('stops listening to the menu when unmounted', async () => {
      const store = await createSeededStore(
        { roots: [{ id: 'root', text: 'abc', children: [] }] },
        { currentParentId: null, selectedNodeId: 'root' },
      )
      const menu = captureMenuListeners()
      const view = renderReact(<App initialVimEnabled store={store} />)

      view.unmount()

      expect(menu.removed()).toBe(2)
    })
  })

  describe('Vim editing toggle', () => {
    async function seededRoot(text: string): Promise<EditorStore> {
      return createSeededStore(
        { roots: [{ id: 'root', text, children: [] }] },
        { currentParentId: null, selectedNodeId: 'root' },
      )
    }

    function rootText(store: EditorStore): string | undefined {
      const state = store.getSnapshot()
      return state.status === 'ready' ? state.document.roots[0]?.text : undefined
    }

    // @requirement PRODUCT.md §20.2.1
    // @requirement PRODUCT.md §20.2.2
    it('starts as a standard editor without the Vim mode indicator when Vim editing is disabled', async () => {
      const store = await seededRoot('abc')
      renderReact(<App initialVimEnabled={false} store={store} />)
      const root = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

      expect(screen.queryByRole('button', { name: /Vim editing/ })).toBeNull()
      expect(screen.queryByLabelText('Vim mode')).toBeNull()

      root.focus()
      root.setSelectionRange(1, 1)

      // Vim keys and Escape reach native text entry instead of running Vim commands.
      expect(fireEvent.keyDown(root, { key: 'x' })).toBe(true)
      expect(fireEvent.keyDown(root, { key: 'Escape' })).toBe(true)
      expect(fireEvent.keyDown(root, { key: 'd', ctrlKey: true })).toBe(true)
      expect(rootText(store)).toBe('abc')
      expect(screen.queryByLabelText('Vim mode')).toBeNull()

      fireEvent.keyDown(root, { key: 'Enter' })

      expect(screen.getByRole('textbox', { name: 'Node 1' })).toHaveValue('a')
      expect(screen.getByRole('textbox', { name: 'Node 2' })).toHaveValue('bc')
    })

    // @requirement PRODUCT.md §20.2.1
    // @requirement PRODUCT.md §20.2.3
    it('enables Vim editing from the menu in Normal mode and keeps editor focus without a duplicate write', async () => {
      const store = await seededRoot('abc')
      const setVimEnabled = vi.spyOn(window.treeApi, 'setVimEnabled')
      renderReact(<App initialVimEnabled={false} store={store} />)
      const root = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement
      root.focus()
      root.setSelectionRange(1, 1)

      changeVimEditingFromMenu(true)

      expect(setVimEnabled).not.toHaveBeenCalled()
      expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
      expect(screen.queryByRole('button', { name: /Vim editing/ })).toBeNull()
      expect(document.activeElement).toBe(root)
      expect([root.selectionStart, root.selectionEnd]).toEqual([1, 2])

      fireEvent.keyDown(root, { key: 'x' })

      expect(rootText(store)).toBe('ac')
    })

    // @requirement PRODUCT.md §20.2.3
    it('commits a pending replacement as one edit when Vim editing is disabled', async () => {
      const store = await seededRoot('abc')
      const setVimEnabled = vi.spyOn(window.treeApi, 'setVimEnabled')
      renderReact(<App initialVimEnabled store={store} />)
      const root = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement
      root.focus()
      root.setSelectionRange(0, 1)

      fireEvent.keyDown(root, { key: 'R' })

      expect(screen.getByLabelText('Vim mode')).toHaveTextContent('REPLACE')

      fireEvent.keyDown(root, { key: 'X' })

      expect(rootText(store)).toBe('abc')

      changeVimEditingFromMenu(false)

      expect(setVimEnabled).not.toHaveBeenCalled()
      expect(rootText(store)).toBe('Xbc')
      expect(root).toHaveValue('Xbc')
      expect(screen.queryByLabelText('Vim mode')).toBeNull()

      act(() => store.undo())

      expect(rootText(store)).toBe('abc')
    })

    // @requirement PRODUCT.md §20.2.3
    it('drops a whole-node Visual range and an unfinished command when Vim editing is disabled', async () => {
      const store = await seededRoot('abc')
      renderReact(<App initialVimEnabled store={store} />)
      const root = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement
      root.focus()

      fireEvent.keyDown(root, { key: 'V' })

      expect(screen.getByLabelText('Vim mode')).toHaveTextContent('VISUAL NODE')
      expect(document.querySelector('.node-row-visual-selected')).not.toBeNull()

      changeVimEditingFromMenu(false)

      expect(document.querySelector('.node-row-visual-selected')).toBeNull()

      changeVimEditingFromMenu(true)

      expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')

      fireEvent.keyDown(root, { key: 'd' })
      changeVimEditingFromMenu(false)
      changeVimEditingFromMenu(true)
      // A `d` left pending before the switch would turn this `d` into `dd` and delete the node.
      fireEvent.keyDown(root, { key: 'd' })

      expect(rootText(store)).toBe('abc')
    })

    // @requirement PRODUCT.md §2.1
    // @requirement PRODUCT.md §20.2.3
    it('moves between the image caret and the Insert presentation when Vim editing switches', async () => {
      const store = await createSeededStore(
        { roots: [{ id: 'root', text: '', attachment: { id: 'root-image', mimeType: 'image/png' }, children: [] }] },
        { currentParentId: null, selectedNodeId: 'root' },
      )
      renderReact(<App initialVimEnabled={false} store={store} />)
      const root = screen.getByRole('textbox', { name: 'Node 1' })

      act(() => root.focus())

      expect(root).not.toHaveClass('node-input-image-caret')
      expect(document.querySelector('main.tree-app')).toHaveClass('vim-state-insert')

      changeVimEditingFromMenu(true)

      expect(screen.getByRole('textbox', { name: 'Node 1' })).toHaveClass('node-input-image-caret')

      changeVimEditingFromMenu(false)

      expect(screen.getByRole('textbox', { name: 'Node 1' })).not.toHaveClass('node-input-image-caret')
      expect(document.querySelector('main.tree-app')).toHaveClass('vim-state-insert')
    })

    it('keeps the switched mode and reports an error when saving the choice fails', async () => {
      const store = await seededRoot('abc')
      const reportError = vi.spyOn(store, 'reportError')
      vi.spyOn(window.treeApi, 'setVimEnabled').mockRejectedValue(new Error('write failed'))
      renderReact(<App initialVimEnabled store={store} />)
      const root = screen.getByRole('textbox', { name: 'Node 1' })

      await act(async () => {
        root.focus()
        await Promise.resolve()
      })
      await act(async () => {
        fireEvent.keyDown(root, { key: ':' })
      })
      await act(async () => {
        fireEvent.change(screen.getByRole('combobox', { name: 'Command' }), { target: { value: 'toggle-vim-editing' } })
        fireEvent.keyDown(screen.getByRole('combobox', { name: 'Command' }), { key: 'Enter' })
        await Promise.resolve()
      })

      expect(reportError).toHaveBeenCalledWith(new Error('write failed'))
      expect(screen.queryByLabelText('Vim mode')).toBeNull()
    })
  })

  // Standard editing is Vim Insert without the Vim key handler, so it shares Insert's key routes
  // but not the Vim-only pre-resolution. These counterparts cover the divergences a jsdom render can
  // observe; pointer and rendered-caret differences (D4, D5) and the status-bar layout (D6, covered
  // by the toggle block above) are exercised by the both-mode end-to-end specs.
  describe('standard editing counterparts', () => {
    // @requirement PRODUCT.md §20.2.2
    it('starts in Insert mode with the caret when Vim editing is disabled', async () => {
      const store = createStore()

      await act(async () => {
        await store.initialize()
      })
      renderReact(<App initialVimEnabled={false} store={store} />)

      expect(document.querySelector('main.tree-app')).toHaveClass('vim-state-insert')
      expect(screen.queryByLabelText('Vim mode')).toBeNull()

      const root = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement
      root.focus()

      expect(root.selectionStart).toBe(0)
      expect(root.selectionEnd).toBe(0)
    })

    // @requirement PRODUCT.md §20.2.2
    it('leaves the text and undo grouping unchanged on Escape when Vim editing is disabled', async () => {
      const store = createStore()

      await act(async () => {
        await store.initialize()
      })
      renderReact(<App initialVimEnabled={false} store={store} />)
      const root = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

      fireEvent.change(root, { target: { value: 'F' } })
      await act(async () => undefined)
      fireEvent.select(root)
      fireEvent.change(root, { target: { value: 'Fi' } })
      fireEvent.change(root, { target: { value: 'Fir' } })

      // Vim leaves Insert on Escape and ends the text session; standard editing leaves the native
      // key alone, so the session survives and the next Cmd+Z still undoes the whole run.
      expect(fireEvent.keyDown(root, { key: 'Escape' })).toBe(true)

      fireEvent.keyDown(root, { key: 'z', metaKey: true })

      expect(root).toHaveValue('')
    })

    // @requirement PRODUCT.md §17.1
    it('opens and closes the image preview from a text caret when Vim editing is disabled', async () => {
      const store = createStore({ kind: 'image', png: attachmentBytes })

      await act(async () => {
        await store.initialize()
      })
      await act(async () => {
        await store.paste('root', 0)
      })
      renderReact(<App initialVimEnabled={false} store={store} />)
      const node = screen.getByRole('textbox', { name: 'Node 1' })
      await screen.findByRole('button', { name: 'Open image preview' })

      fireEvent.keyDown(node, { key: 'y', metaKey: true })

      expect(screen.getByRole('dialog', { name: 'Image preview' })).toBeInTheDocument()

      fireEvent.keyDown(window, { key: 'Escape' })

      expect(screen.queryByRole('dialog', { name: 'Image preview' })).not.toBeInTheDocument()
      expect(node).toHaveFocus()
    })
  })

  it('reorders siblings through a press-and-hold drag into a between-row gap', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)
    const first = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    fireEvent.change(first, { target: { value: 'A' } })
    fireEvent.keyDown(first, { key: 'Enter' })
    const second = screen.getByRole('textbox', { name: 'Node 2' }) as HTMLTextAreaElement

    fireEvent.change(second, { target: { value: 'B' } })
    fireEvent.keyDown(second, { key: 'Enter' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Node 3' }), { target: { value: 'C' } })

    mockAppRowRects()
    vi.useFakeTimers()
    const rows = document.querySelectorAll('.node-row')
    const third = rows[2]
    if (third === undefined) throw new Error('The third row was not rendered.')

    fireEvent.pointerDown(third, {
      pointerId: 1,
      button: 0,
      isPrimary: true,
      pointerType: 'mouse',
      clientX: 100,
      clientY: 60,
    })
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS))

    expect(third).toHaveClass('node-row-dragging')

    fireEvent.pointerMove(third, { pointerId: 1, clientX: 100, clientY: 4 })
    fireEvent.pointerUp(third, { pointerId: 1, clientX: 100, clientY: 4 })

    expect(screen.getByRole('textbox', { name: 'Node 1' })).toHaveValue('C')
    expect(screen.getByRole('textbox', { name: 'Node 2' })).toHaveValue('A')
    expect(screen.getByRole('textbox', { name: 'Node 3' })).toHaveValue('B')
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', location: { selectedNodeId: 'sibling' } })
  })

  it('does not arm a drag while the editor is persistence-locked', async () => {
    const store = await createLockedStore()
    render(<App initialVimEnabled store={store} />)
    mockAppRowRects()
    vi.useFakeTimers()
    const row = document.querySelector('.node-row')
    if (row === null) throw new Error('The node row was not rendered.')

    fireEvent.pointerDown(row, {
      pointerId: 1,
      button: 0,
      isPrimary: true,
      pointerType: 'mouse',
      clientX: 100,
      clientY: 13,
    })
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS * 2))
    fireEvent.pointerMove(row, { pointerId: 1, clientX: 100, clientY: 13 })
    fireEvent.pointerUp(row, { pointerId: 1, clientX: 100, clientY: 13 })

    expect(row).not.toHaveClass('node-row-dragging')
    expect(document.body).not.toHaveClass('node-drag-active')
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', persistenceLocked: true })
  })

  it('keeps the caret and mode through a cancelled drag', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)
    const first = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    fireEvent.change(first, { target: { value: 'Alpha' } })
    fireEvent.keyDown(first, { key: 'Enter' })
    const second = screen.getByRole('textbox', { name: 'Node 2' }) as HTMLTextAreaElement

    fireEvent.change(second, { target: { value: 'Bravo' } })
    fireEvent.keyDown(second, { key: 'Enter' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Node 3' }), { target: { value: 'Charlie' } })

    mockAppRowRects()
    vi.useFakeTimers()
    const rows = document.querySelectorAll('.node-row')
    const source = rows[2]
    if (source === undefined) throw new Error('The third row was not rendered.')
    const input = source.querySelector('textarea')
    if (input === null) throw new Error('The third input was not rendered.')

    act(() => {
      input.focus()
      input.setSelectionRange(2, 2)
    })

    fireEvent.pointerDown(source, {
      pointerId: 1,
      button: 0,
      isPrimary: true,
      pointerType: 'mouse',
      clientX: 100,
      clientY: 60,
    })
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS))

    expect(source).toHaveClass('node-row-dragging')

    const frozen = [input.selectionStart, input.selectionEnd]

    expect(document.activeElement).not.toBe(input)

    fireEvent.keyDown(window, { key: 'Escape' })

    expect(document.activeElement).not.toBe(input)

    fireEvent.pointerUp(window, { pointerId: 1, clientX: 100, clientY: 60 })

    expect(document.activeElement).toBe(input)
    expect([input.selectionStart, input.selectionEnd]).toEqual(frozen)
    expect(screen.getByText('INSERT')).toBeInTheDocument()
    expect(source).not.toHaveClass('node-row-dragging')
  })

  it('keeps the source input blurred after a cancelled drag until the pointer is released', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)
    const first = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    fireEvent.change(first, { target: { value: 'Alpha' } })
    fireEvent.keyDown(first, { key: 'Enter' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Node 2' }), { target: { value: 'Bravo' } })

    mockAppRowRects()
    vi.useFakeTimers()
    const rows = document.querySelectorAll('.node-row')
    const source = rows[0]
    if (source === undefined) throw new Error('The first row was not rendered.')
    const input = source.querySelector('textarea')
    if (input === null) throw new Error('The first input was not rendered.')

    act(() => input.focus())
    act(() => input.setSelectionRange(2, 2))

    fireEvent.pointerDown(source, {
      pointerId: 1,
      button: 0,
      isPrimary: true,
      pointerType: 'mouse',
      clientX: 100,
      clientY: 13,
    })
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS))
    fireEvent.keyDown(window, { key: 'Escape' })

    expect(document.activeElement).not.toBe(input)

    fireEvent.pointerUp(window, { pointerId: 1, clientX: 100, clientY: 13 })

    expect(document.activeElement).toBe(input)
    expect(input.selectionStart).toBe(2)
    expect(input.selectionEnd).toBe(2)
  })

  it('keeps the mode and restores the caret when a drag starts on an unfocused row', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)
    const first = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    fireEvent.change(first, { target: { value: 'Alpha' } })
    fireEvent.keyDown(first, { key: 'Enter' })
    const second = screen.getByRole('textbox', { name: 'Node 2' }) as HTMLTextAreaElement

    fireEvent.change(second, { target: { value: 'Bravo' } })
    fireEvent.keyDown(second, { key: 'Enter' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Node 3' }), { target: { value: 'Charlie' } })
    const firstInput = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    act(() => firstInput.focus())

    mockAppRowRects()
    vi.useFakeTimers()
    const rows = document.querySelectorAll('.node-row')
    const source = rows[2]
    if (source === undefined) throw new Error('The third row was not rendered.')
    const input = source.querySelector('textarea')
    if (input === null) throw new Error('The third input was not rendered.')

    expect(document.activeElement).not.toBe(input)

    // A real press first arms the pending hold, then the browser's default mousedown focuses the
    // input; jsdom does not synthesize that default focus, so the test performs it explicitly.
    fireEvent.pointerDown(source, {
      pointerId: 1,
      button: 0,
      isPrimary: true,
      pointerType: 'mouse',
      clientX: 100,
      clientY: 60,
    })
    fireEvent.mouseDown(input, { button: 0 })
    act(() => input.focus())
    act(() => input.setSelectionRange(4, 4))
    act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS))

    expect(source).toHaveClass('node-row-dragging')
    expect(document.activeElement).not.toBe(input)

    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 100, clientY: 60 })

    expect(document.activeElement).toBe(input)
    expect(input.selectionStart).toBe(4)
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', location: { selectedNodeId: 'sibling' } })
    expect(screen.getByText('INSERT')).toBeInTheDocument()
  })

  // @requirement PRODUCT.md §11
  it.each([false, true])(
    'cancels an active drag with Escape and leaves the outline unchanged (Vim %s)',
    async (vim) => {
      const original = { roots: ['apple', 'B', 'C', 'D'].map((text) => ({ id: text, text, children: [] })) }
      const store = await createSeededStore(original, { currentParentId: null, selectedNodeId: 'D' })
      renderReact(<App initialVimEnabled={vim} store={store} />)
      // jsdom lays out nothing, so only geometry is substituted. The drag's window-level Escape claim and the
      // store are real.
      mockAppDragRects()
      Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
        configurable: true,
        value: () => new DOMRect(0, 0, 0, 0),
      })
      onTestFinished(() => {
        Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
      })
      vi.useFakeTimers()
      const settle = (): void => {
        act(() => vi.advanceTimersByTime(32))
      }
      const source = (): HTMLTextAreaElement => document.querySelector('.node-row[data-node-id="D"] textarea')!

      settle()
      act(() => source().focus())

      // Rows start at y=48 and are 24 pixels tall: press D and move into the upper band of B.
      fireEvent.pointerDown(source(), {
        pointerId: 1,
        button: 0,
        isPrimary: true,
        pointerType: 'mouse',
        clientX: 100,
        clientY: 132,
      })
      fireEvent.mouseDown(source(), { button: 0 })
      act(() => vi.advanceTimersByTime(HOLD_ACTIVATION_MS))
      fireEvent.pointerMove(source(), { pointerId: 1, clientX: 100, clientY: 74 })

      expect(document.body).toHaveClass('node-drag-active')
      expect(document.querySelectorAll('.node-row-drop-before, .node-row-drop-after')).toHaveLength(1)

      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })

      expect(document.querySelector('.node-row-dragging')).toBeNull()
      expect(document.querySelector('.node-row-drop-before, .node-row-drop-after')).toBeNull()

      fireEvent.pointerUp(window, { pointerId: 1, clientX: 100, clientY: 74 })
      settle()

      expect(store.getSnapshot()).toMatchObject({ status: 'ready', document: original })
    },
  )

  it('keeps the loading state out of the initial presentation until the editor is mounted', async () => {
    const store = createStore()
    const ready = vi.fn(() => document.querySelector('.node-input'))
    render(<App initialVimEnabled store={store} onContentReady={ready} />)

    expect(screen.getByText('Loading document…')).toBeInTheDocument()
    expect(ready).not.toHaveBeenCalled()

    await act(() => store.initialize())

    expect(ready).toHaveReturnedWith(document.querySelector('.node-input'))
    expect(document.querySelector('.node-input')).toBeInTheDocument()
  })

  it('keeps the load failure visible when a later installer error supplies recovery instructions', async () => {
    const services: EditorServices = {
      load: async () => {
        throw new Error('boom')
      },
      save: async () => undefined,
      readClipboard: async () => ({ kind: 'text', text: '' }),
      writeAttachment: async () => undefined,
      cleanupAttachments: async () => undefined,
    }
    const store = new EditorStore(services, () => 'root')

    await act(async () => {
      await store.initialize()
    })

    const ready = vi.fn(() => screen.getByRole('alert').textContent)
    render(<App initialVimEnabled store={store} onContentReady={ready} />)

    expect(ready).toHaveReturnedWith(expect.stringContaining('boom'))
    expect(screen.getByRole('alert')).toHaveTextContent('boom')

    act(() => store.reportError(new Error('Retry Restart and Install, or quit and reopen Tree.')))

    expect(screen.getByText('boom')).toBeVisible()
    expect(screen.getByText(/Retry Restart and Install, or quit and reopen Tree/)).toBeVisible()
  })

  // @requirement PRODUCT.md §20.15
  it('shows operation failures in the visible red error message', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })

    store.reportError(new Error('attachment cleanup failed'))
    render(<App initialVimEnabled store={store} />)

    expect(screen.getByRole('alert')).toHaveTextContent('Operation failed: attachment cleanup failed')
  })

  it('shows a save error when persistence fails', async () => {
    const services: EditorServices = {
      load: async () => null,
      save: async () => {
        throw new Error('disk full')
      },
      readClipboard: async () => ({ kind: 'text', text: '' }),
      writeAttachment: async () => undefined,
      cleanupAttachments: async () => undefined,
    }
    const store = new EditorStore(services, () => 'root')

    await act(async () => {
      await store.initialize()
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    render(<App initialVimEnabled store={store} />)

    expect(screen.getByRole('status')).toHaveTextContent('Changes could not be saved: disk full')
  })

  it('disables editing and shows the lock message after three failed saves', async () => {
    const store = await createLockedStore()
    render(<App initialVimEnabled store={store} />)
    const input = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    expect(store.getSnapshot()).toMatchObject({ status: 'ready', persistenceLocked: true })
    expect(screen.getByText(SAVE_LOCKED_MESSAGE)).toBeInTheDocument()
    expect(input.readOnly).toBe(true)

    const before = store.getSnapshot()

    fireEvent.change(input, { target: { value: 'changed' } })
    const after = store.getSnapshot()
    if (before.status !== 'ready' || after.status !== 'ready') throw new Error('The editor is not ready.')

    expect(after.document).toBe(before.document)
  })

  it('traps focus, cancels with Escape, and confirms quitting without saving while locked', async () => {
    const store = await createLockedStore()
    render(<App initialVimEnabled store={store} />)
    const quitWithoutSaving = vi.spyOn(window.treeApi, 'quitWithoutSaving')
    const input = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement
    input.focus()

    act(() => store.requestQuitWithoutSavingPrompt())

    expect(screen.getByText(QUIT_WITHOUT_SAVING_PROMPT)).toBeInTheDocument()

    const cancel = screen.getByRole('button', { name: 'Cancel' })
    const quit = screen.getByRole('button', { name: 'Quit without saving' })

    expect(cancel).toHaveFocus()

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })

    expect(quit).toHaveFocus()

    fireEvent.keyDown(document, { key: 'Tab' })

    expect(cancel).toHaveFocus()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.queryByText(QUIT_WITHOUT_SAVING_PROMPT)).not.toBeInTheDocument()
    expect(quitWithoutSaving).not.toHaveBeenCalled()
    expect(input).toHaveFocus()

    act(() => store.requestQuitWithoutSavingPrompt())
    fireEvent.click(screen.getByRole('button', { name: 'Quit without saving' }))

    expect(quitWithoutSaving).toHaveBeenCalledOnce()
  })

  it('selects a node when its input receives focus', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)
    const first = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    fireEvent.change(first, { target: { value: 'A' } })
    fireEvent.keyDown(first, { key: 'Enter' })

    expect(store.getSnapshot()).toMatchObject({ status: 'ready', location: { selectedNodeId: 'child' } })

    fireEvent.focus(screen.getByRole('textbox', { name: 'Node 1' }))

    expect(store.getSnapshot()).toMatchObject({ status: 'ready', location: { selectedNodeId: 'root' } })
  })

  it('ignores keys during composition', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)
    const node = screen.getByRole('textbox', { name: 'Node 1' })

    fireEvent.compositionStart(node)
    fireEvent.keyDown(node, { key: 'Enter' })

    expect(screen.queryByRole('textbox', { name: 'Node 2' })).not.toBeInTheDocument()

    fireEvent.compositionEnd(node)
    fireEvent.keyDown(node, { key: 'Enter' })

    expect(screen.getByRole('textbox', { name: 'Node 2' })).toBeInTheDocument()
  })

  // @requirement PRODUCT.md §20.2.27
  it.each([
    ['Vim', true],
    ['standard', false],
  ] as const)('rejects the native edits of a node editor that %s editing does not own', async (_editing, vim) => {
    const nativeEdit = (target: Element, inputType: string): boolean => {
      const event = new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType })
      target.dispatchEvent(event)
      return event.defaultPrevented
    }
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled={vim} store={store} />)
    const node = screen.getByRole('textbox', { name: 'Node 1' })

    if (vim) {
      fireEvent.keyDown(node, { key: 'Escape' })

      expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
      expect(nativeEdit(node, 'deleteWordBackward')).toBe(true)

      fireEvent.keyDown(node, { key: 'i' })

      expect(screen.getByLabelText('Vim mode')).toHaveTextContent('INSERT')
    }

    expect(nativeEdit(node, 'deleteWordBackward')).toBe(false)
    expect(nativeEdit(node, 'formatBold')).toBe(true)
  })

  it('handles cut as a standalone text edit', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)
    const node = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    fireEvent.change(node, { target: { value: 'a' } })
    // A cut with nothing selected is no boundary, so the cut needs a selection.
    node.setSelectionRange(0, 1)
    fireEvent.cut(node)
    fireEvent.change(node, { target: { value: 'ab' } })
    fireEvent.keyDown(node, { key: 'z', metaKey: true })

    expect(node).toHaveValue('a')
  })

  it('pastes at the cursor', async () => {
    const store = createStore({ kind: 'text', text: 'XY' })

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)
    const first = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    fireEvent.change(first, { target: { value: 'ab' } })
    first.setSelectionRange(1, 1)

    await act(async () => {
      fireEvent.paste(first)
    })

    expect(first).toHaveValue('aXYb')
  })

  it('dispatches navigation keys', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)
    const first = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    fireEvent.change(first, { target: { value: 'A' } })
    fireEvent.keyDown(first, { key: 'Enter' })
    const second = screen.getByRole('textbox', { name: 'Node 2' })

    fireEvent.keyDown(second, { key: 'ArrowUp' })

    expect(store.getSnapshot()).toMatchObject({ status: 'ready', location: { selectedNodeId: 'root' } })

    fireEvent.keyDown(first, { key: 'ArrowDown' })

    expect(store.getSnapshot()).toMatchObject({ status: 'ready', location: { selectedNodeId: 'child' } })

    fireEvent.keyDown(first, { key: 'ArrowLeft' })
  })

  it('dispatches undo and redo keys', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)
    const first = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    fireEvent.change(first, { target: { value: 'A' } })
    fireEvent.keyDown(first, { key: 'z', metaKey: true })

    expect(first).toHaveValue('')

    fireEvent.keyDown(first, { key: 'z', metaKey: true, shiftKey: true })

    expect(first).toHaveValue('A')
  })

  it('commits a pending Replace edit when the store flushes persistence for quit', async () => {
    const save = vi.fn(async () => undefined)
    const services: EditorServices = {
      load: async () => null,
      save,
      readClipboard: async () => ({ kind: 'text', text: '' }),
      writeAttachment: async () => undefined,
      cleanupAttachments: async () => undefined,
    }
    const store = new EditorStore(services, () => 'root')

    await act(async () => {
      await store.initialize()
    })
    renderReact(<App initialVimEnabled store={store} />)
    const root = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    fireEvent.change(root, { target: { value: 'abcd' } })
    root.setSelectionRange(2, 2)

    fireEvent.keyDown(root, { key: 'R' })
    fireEvent.keyDown(root, { key: 'X' })

    expect(root).toHaveValue('abXd')

    await act(async () => {
      await store.flushPersistence()
    })

    const state = store.getSnapshot()

    expect(state.status === 'ready' && state.document.roots[0]!.text).toBe('abXd')
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({ document: { roots: [{ id: 'root', text: 'abXd', children: [] }] } }),
    )
    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
  })

  it('quits the application when Cmd+Q is pressed in an editable node', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)
    const quit = vi.spyOn(window.treeApi, 'quit')

    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Node 1' }), { key: 'q', metaKey: true })

    await act(async () => undefined)

    expect(quit).toHaveBeenCalledOnce()
  })

  it('deletes the selected node with Cmd+Backspace', async () => {
    const store = createStore()

    await act(async () => {
      await store.initialize()
    })
    render(<App initialVimEnabled store={store} />)
    const first = screen.getByRole('textbox', { name: 'Node 1' }) as HTMLTextAreaElement

    fireEvent.change(first, { target: { value: 'A' } })
    fireEvent.keyDown(first, { key: 'Enter' })

    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Node 2' }), { key: 'Backspace', metaKey: true })

    expect(screen.queryByRole('textbox', { name: 'Node 2' })).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Node 1' })).toHaveValue('A')
  })
})
