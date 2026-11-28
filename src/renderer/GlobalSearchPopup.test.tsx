// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { GlobalSearchPopup, type SearchScope } from './GlobalSearchPopup'
import { createEditorStoreDouble } from './test/editor-store-double'
import { APPLE_SHORTCUTS } from './shortcut-profile'
import type { NodeResult } from '../application/node-result'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('retains empty feedback and shows only one delayed pending label', () => {
  vi.useFakeTimers()
  const { store } = setup(true)
  let publish: (results: readonly NodeResult[]) => void = () => undefined
  vi.mocked(store.searchNodes).mockImplementation((_query, callback) => {
    publish = callback
    return vi.fn()
  })
  const input = screen.getByRole('searchbox')

  fireEvent.change(input, { target: { value: 'x' } })
  act(() => vi.advanceTimersByTime(199))

  expect(screen.getByText('No marked or starred nodes')).toBeInTheDocument()
  expect(screen.queryByText('Searching…')).toBeNull()
  expect(screen.getByText('↑↓ Select ↵ Open Esc Close')).toBeInTheDocument()

  act(() => vi.advanceTimersByTime(1))

  expect(screen.getAllByText('Searching…')).toHaveLength(1)
  expect(screen.getByText('No marked or starred nodes')).toBeInTheDocument()

  act(() => publish([]))

  expect(screen.getByText('No results')).toBeInTheDocument()
  expect(screen.queryByText('Searching…')).toBeNull()

  fireEvent.change(input, { target: { value: 'xy' } })
  act(() => vi.advanceTimersByTime(100))

  expect(screen.getByText('No results')).toBeInTheDocument()
  expect(screen.queryByText('Searching…')).toBeNull()

  act(() => publish([{ id: 'found', text: 'Next result', path: null }]))
  act(() => vi.advanceTimersByTime(300))

  expect(screen.getByRole('option')).toHaveTextContent('Next result')
  expect(screen.queryByText('Searching…')).toBeNull()
})

it('cancels pending feedback on clear, close and reopen', () => {
  vi.useFakeTimers()
  const { store } = setup()
  vi.mocked(store.searchNodes).mockImplementation(() => vi.fn())
  const input = screen.getByRole('searchbox')

  fireEvent.change(input, { target: { value: 'needle' } })
  act(() => vi.advanceTimersByTime(100))
  fireEvent.change(input, { target: { value: '' } })
  act(() => vi.advanceTimersByTime(300))

  expect(screen.queryByText('Searching…')).toBeNull()
  expect(screen.getAllByRole('option')).toHaveLength(8)

  fireEvent.change(input, { target: { value: 'again' } })
  fireEvent.keyDown(input, { key: 'Escape' })

  expect(screen.queryByRole('dialog')).toBeNull()
  act(() => vi.advanceTimersByTime(300))

  fireEvent.keyDown(document, { key: ';', metaKey: true })
  act(() => vi.advanceTimersByTime(300))

  expect(screen.getByRole('searchbox')).toHaveValue('')
  expect(screen.queryByText('Searching…')).toBeNull()
})

// @requirement PRODUCT.md §20.14
it('retains rows during refinement without allowing stale activation, then replaces them together', () => {
  const { store } = setup()
  let publish: (results: readonly NodeResult[]) => void = () => undefined
  vi.mocked(store.searchNodes).mockImplementation((_query, callback) => {
    publish = callback
    return vi.fn()
  })
  const input = screen.getByRole('searchbox')
  fireEvent.change(input, { target: { value: 'n' } })
  act(() => publish([{ id: 'result', text: 'Node result', path: null }]))

  fireEvent.change(input, { target: { value: 'no' } })

  expect(screen.getByRole('option')).toHaveTextContent('Node result')
  expect(screen.getByRole('listbox')).toHaveAttribute('aria-busy', 'true')
  fireEvent.keyDown(input, { key: 'Enter' })
  fireEvent.click(screen.getByRole('option'))
  expect(store.openSearchResult).not.toHaveBeenCalled()

  act(() => publish([]))

  expect(screen.queryByRole('option')).toBeNull()
  expect(screen.getByText('No results')).toBeInTheDocument()
  expect(screen.getByRole('listbox')).toHaveAttribute('aria-busy', 'false')
})

// @requirement PRODUCT.md §20.14
it('names the list parts once per result list instead of rescanning it while the selection moves', () => {
  HTMLElement.prototype.scrollIntoView = vi.fn()
  let markReads = 0
  const starred = Array.from({ length: 2000 }, (_, index): NodeResult => ({
    id: `star-${index}`,
    text: `Star ${index}`,
    path: null,
    starred: true,
    get marked(): true {
      markReads += 1
      return undefined as unknown as true
    },
  }))
  const store = createEditorStoreDouble({ snapshot: { status: 'ready' } })
  vi.mocked(store.initialSearchResults).mockReturnValue(starred)
  render(
    <>
      <textarea className="node-input" defaultValue="alpha" aria-label="Editor" />
      <GlobalSearchPopup
        store={store}
        shortcuts={APPLE_SHORTCUTS}
        blocked={false}
        isEditorComposing={() => false}
        beforeOpen={vi.fn()}
        beforeVisit={vi.fn()}
      />
    </>,
  )
  const editor = screen.getByLabelText('Editor')
  editor.focus()
  fireEvent.keyDown(editor, { key: ';', metaKey: true })

  expect(screen.getByText('Starred')).toBeInTheDocument()

  markReads = 0
  const input = screen.getByRole('searchbox')
  for (let step = 0; step < 5; step += 1) fireEvent.keyDown(input, { key: 'ArrowDown' })

  expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Star 5')
  // Mounted rows still read their own mark; a rescan per move would read all 2000 items five times.
  expect(markReads).toBeLessThan(starred.length)
})

// @requirement PRODUCT.md §20.14.6
it('lists and filters only the nodes with the requested flag', () => {
  HTMLElement.prototype.scrollIntoView = vi.fn()
  const store = createEditorStoreDouble({ snapshot: { status: 'ready' } })
  const both: NodeResult = { id: 'both', text: 'Both flags', path: null, marked: true, starred: true }
  const marked: NodeResult = { id: 'marked', text: 'Marked only', path: null, marked: true }
  const starred: NodeResult = { id: 'starred', text: 'Starred only', path: null, starred: true }
  const plain: NodeResult = { id: 'plain', text: 'Plain match', path: null }
  vi.mocked(store.initialSearchResults).mockReturnValue([both, marked, starred])
  let publish: (results: readonly NodeResult[]) => void = () => undefined
  vi.mocked(store.searchNodes).mockImplementation((_query, callback) => {
    publish = callback
    return vi.fn()
  })
  const open: { current: ((scope?: SearchScope) => void) | undefined } = { current: undefined }
  render(
    <>
      <textarea className="node-input" defaultValue="alpha" aria-label="Editor" />
      <GlobalSearchPopup
        store={store}
        shortcuts={APPLE_SHORTCUTS}
        blocked={false}
        isEditorComposing={() => false}
        beforeOpen={vi.fn()}
        beforeVisit={vi.fn()}
        openRef={open}
      />
    </>,
  )
  const editor = screen.getByLabelText('Editor')
  editor.focus()
  const titles = () =>
    screen.queryAllByRole('option').map((option) => option.querySelector('.recent-node-text')?.textContent)

  act(() => open.current!('marked'))

  const dialog = screen.getByRole('dialog', { name: 'Marked nodes' })
  const input = screen.getByRole('searchbox')
  expect(input).toHaveFocus()
  expect(input).toHaveAttribute('placeholder', 'Filter marked nodes')
  expect(dialog.querySelector('.node-search-results-heading > span')).toHaveTextContent('Marked')
  expect(titles()).toEqual(['Both flags', 'Marked only'])

  fireEvent.change(input, { target: { value: 'only' } })
  act(() => publish([marked, starred, plain]))

  expect(store.searchNodes).toHaveBeenLastCalledWith('only', expect.any(Function))
  expect(dialog.querySelector('.node-search-results-heading > span')).toHaveTextContent('Marked')
  expect(titles()).toEqual(['Marked only'])

  fireEvent.change(input, { target: { value: 'missing' } })
  act(() => publish([plain]))

  expect(screen.getByText('No results')).toBeInTheDocument()

  fireEvent.keyDown(input, { key: 'Escape' })
  expect(editor).toHaveFocus()
  act(() => open.current!('starred'))

  expect(screen.getByRole('dialog', { name: 'Starred nodes' })).toBeInTheDocument()
  expect(screen.getByRole('searchbox')).toHaveValue('')
  expect(titles()).toEqual(['Both flags', 'Starred only'])

  fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' })
  vi.mocked(store.initialSearchResults).mockReturnValue([starred])
  act(() => open.current!('marked'))

  expect(screen.getByText('No marked nodes')).toBeInTheDocument()

  fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' })
  fireEvent.keyDown(editor, { key: ';', metaKey: true })

  expect(screen.getByRole('dialog', { name: 'Search' })).toBeInTheDocument()
  expect(titles()).toEqual(['Starred only'])
})

function setup(empty = false) {
  HTMLElement.prototype.scrollIntoView = vi.fn()
  const store = createEditorStoreDouble({ snapshot: { status: 'ready' } })
  const starred = Array.from({ length: 8 }, (_, id): NodeResult => ({
    id: String(id),
    text: `Node ${id}`,
    path: null,
    starred: true,
  }))
  vi.mocked(store.initialSearchResults).mockReturnValue(empty ? [] : starred)
  const beforeVisit = vi.fn()
  render(
    <>
      <textarea className="node-input" defaultValue="alpha beta" aria-label="Editor" />
      <GlobalSearchPopup
        store={store}
        shortcuts={APPLE_SHORTCUTS}
        blocked={false}
        isEditorComposing={() => false}
        beforeOpen={vi.fn()}
        beforeVisit={beforeVisit}
      />
    </>,
  )
  const input = screen.getByLabelText('Editor') as HTMLTextAreaElement
  input.focus()
  input.setSelectionRange(2, 7, 'backward')
  fireEvent.keyDown(input, { key: ';', metaKey: true })
  return { store, input, beforeVisit }
}

// @requirement PRODUCT.md §20.14.2
it('navigates group headings in display order and visits the selected parent by ID', () => {
  const { store } = setup()
  const results = [
    { id: 'a', text: 'First needle\nFull second line', path: 'Project', parentId: 'p' },
    { id: 'b', text: 'Second needle', path: 'Project', parentId: 'p' },
    { id: 'c', text: 'Third needle', path: 'Other', parentId: 'other' },
    { id: 'd', text: 'Fourth needle', path: 'Project', parentId: 'p' },
    { id: 'root', text: 'Root needle', path: null },
  ]
  vi.mocked(store.searchNodes).mockImplementation((_query, publish) => {
    publish(results)
    return vi.fn()
  })

  const input = screen.getByRole('searchbox')
  fireEvent.change(input, { target: { value: 'needle' } })

  expect(screen.getAllByText('Project')).toHaveLength(2)
  expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
    'Project',
    results[0]!.text,
    results[1]!.text,
    'Other',
    results[2]!.text,
    'Project',
    results[3]!.text,
    'Root needle',
  ])
  expect(screen.getAllByRole('option')[1]).toHaveAccessibleDescription('Project')
  expect(screen.getAllByRole('option')[6]).toHaveAccessibleDescription('Project')

  fireEvent.keyDown(input, { key: 'ArrowDown' })
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  fireEvent.keyDown(input, { key: 'Enter' })

  expect(store.openSearchResult).toHaveBeenCalledWith('other')
})

// @requirement PRODUCT.md §20.14
it('borrows focus, wraps eight results and restores a directional selection without visiting', () => {
  const { input, store } = setup()
  expect(screen.getAllByRole('option')).toHaveLength(8)
  expect(screen.getByRole('searchbox', { name: 'Search query' })).toHaveFocus()
  fireEvent.keyDown(document, { key: 'ArrowUp' })
  expect(screen.getAllByRole('option')[7]).toHaveAttribute('aria-selected', 'true')
  fireEvent.keyDown(document, { key: 'Tab' })
  expect(screen.getByRole('searchbox', { name: 'Search query' })).toHaveFocus()
  fireEvent.keyDown(document, { key: 'Escape' })

  expect(screen.queryByRole('dialog')).toBeNull()
  expect(input).toHaveFocus()
  expect([input.selectionStart, input.selectionEnd, input.selectionDirection]).toEqual([2, 7, 'backward'])
  expect(store.openSearchResult).not.toHaveBeenCalled()
})

it('keeps title and scrollbar interaction inside the popup and reveals arrow-selected rows', () => {
  setup()
  const last = screen.getAllByRole('option')[7]!
  const list = screen.getByRole('listbox')
  vi.spyOn(last, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 200 - list.scrollTop, 200, 52))
  vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 100))
  Object.defineProperty(list, 'clientHeight', { configurable: true, value: 100 })
  fireEvent.pointerDown(screen.getByRole('dialog'))
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  fireEvent.keyDown(document, { key: 'ArrowUp' })

  expect(list.scrollTop).toBeGreaterThan(0)
})

it('mounts newly visible results before the resize notification returns', () => {
  let notify: () => void
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly callback: () => void) {}
      observe(element: Element) {
        if (element.classList.contains('recent-node-entry')) notify = this.callback
      }
      disconnect() {}
    },
  )
  try {
    const { store } = setup()
    const results = Array.from({ length: 100 }, (_, i) => ({ id: String(i), text: `Result ${i}`, path: null }))
    vi.mocked(store.searchNodes).mockImplementation((_query, publish) => {
      publish(results)
      return vi.fn()
    })
    const list = screen.getByRole('listbox')
    let height = 100
    Object.defineProperty(list, 'clientHeight', { get: () => height })
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Result' } })
    expect(list.querySelector('[data-result-id="10"]')).toBeNull()

    act(() => {
      height = 500
      notify()

      expect(list.querySelector('[data-result-id="10"]')).toBeInTheDocument()
    })
  } finally {
    vi.unstubAllGlobals()
  }
})

it('reveals an already highlighted selection without scheduling a second layout update', () => {
  const { store } = setup()
  vi.mocked(store.searchNodes).mockImplementation((_query, publish) => {
    publish(Array.from({ length: 8 }, (_, i) => ({ id: String(i), text: `Node ${i}`, path: null })))
    return vi.fn()
  })
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Node' } })
  const next = screen.getAllByRole('option')[1]!
  const geometry = vi.spyOn(next, 'getBoundingClientRect')

  fireEvent.keyDown(document, { key: 'ArrowDown' })

  expect(next).toHaveAttribute('aria-selected', 'true')
  expect(geometry).toHaveBeenCalledTimes(1)
})

// @requirement PRODUCT.md §20.14
it('trims spare entries before dropping a visible heading or the offscreen selection', () => {
  const { store } = setup()
  const list = screen.getByRole('listbox')
  Object.defineProperty(list, 'clientHeight', { value: 875 })
  vi.mocked(store.searchNodes).mockImplementation((_query, publish) => {
    publish(
      Array.from({ length: 100 }, (_, index) => ({
        id: String(index),
        text: `Needle ${index}`,
        path: `Parent ${index}`,
        parentId: `parent${index}`,
      })),
    )
    return vi.fn()
  })
  const input = screen.getByRole('searchbox')
  fireEvent.change(input, { target: { value: 'Needle' } })

  list.scrollTop = 326
  fireEvent.scroll(list)

  expect(list.querySelectorAll('[role="option"]').length).toBeLessThanOrEqual(40)
  expect(list.querySelector('[aria-selected="true"]')).toHaveTextContent('Needle 0')
  for (let index = 6; index <= 24; index++) {
    const entry = list.querySelector(`[data-result-id="${index}"]`)
    expect(entry?.querySelector('.recent-node-group-path')).toHaveTextContent(`Parent ${index}`)
    expect(entry?.querySelector('.recent-node-row')).toHaveTextContent(`Needle ${index}`)
  }
  expect(input).toHaveFocus()
})

it('reveals a distant match when its highlights finish after the initial selection', () => {
  vi.useFakeTimers()
  const { store } = setup()
  const list = screen.getByRole('listbox')
  Object.defineProperty(list, 'clientHeight', { configurable: true, value: 100 })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this === list) return new DOMRect(0, 0, 200, 100)
    if (this.classList.contains('recent-node-row')) return new DOMRect(0, -list.scrollTop, 200, 1000)
    if (this.classList.contains('node-search-match')) return new DOMRect(0, 900 - list.scrollTop, 200, 20)
    return new DOMRect()
  })
  vi.mocked(store.searchNodes).mockImplementation((_query, publish) => {
    publish([{ id: 'long', text: `${'context '.repeat(5000)}Needle`, path: null }])
    return vi.fn()
  })

  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Needle' } })

  expect(list.querySelector('.node-search-match')).toBeNull()
  expect(list.scrollTop).toBe(0)

  act(() => vi.runAllTimers())

  expect(list.querySelector('.node-search-match')).toHaveTextContent('Needle')
  expect(list.scrollTop).toBeGreaterThan(800)
  expect(screen.getByRole('searchbox')).toHaveFocus()
})

it('visits only on confirmation and permits dismissing an empty history', () => {
  const { store, beforeVisit } = setup()
  fireEvent.keyDown(document, { key: 'ArrowDown' })
  fireEvent.keyDown(document, { key: 'Enter' })

  expect(beforeVisit).toHaveBeenCalledOnce()
  expect(store.openSearchResult).toHaveBeenCalledWith('1')
  expect(screen.queryByRole('dialog')).toBeNull()

  cleanup()
  const empty = setup(true)
  fireEvent.keyDown(document, { key: 'Enter' })
  expect(screen.getByText('No marked or starred nodes')).toBeInTheDocument()
  expect(empty.store.openSearchResult).not.toHaveBeenCalled()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(empty.input).toHaveFocus()
})

it('cancels obsolete searches, restores the initial list on clear and starts empty with Cmd+;', () => {
  const { store } = setup()
  const cancel = vi.fn()
  vi.mocked(store.searchNodes).mockImplementation((_query, publish) => {
    publish([{ id: 'result', text: 'Found', path: null }])
    return cancel
  })
  const input = screen.getByRole('searchbox')
  fireEvent.change(input, { target: { value: 'needle' } })
  expect(screen.getByText('Found')).toBeInTheDocument()
  fireEvent.change(input, { target: { value: '' } })
  expect(cancel).toHaveBeenCalledOnce()
  expect(screen.getAllByRole('option')).toHaveLength(8)
  fireEvent.change(input, { target: { value: 'next' } })
  fireEvent.keyDown(input, { key: 'Escape' })
  fireEvent.keyDown(document, { key: ';', metaKey: true })

  expect(screen.getByRole('searchbox')).toHaveValue('')
  expect(screen.getByRole('searchbox')).toHaveFocus()
})

it.each(['#', '#work'])('closes Search on the first Escape with %s tag suggestions and restores selection', (query) => {
  const { store, input: editor, beforeVisit } = setup()
  const cancel = vi.fn()
  vi.mocked(store.searchNodeSuggestions).mockReturnValue(['work', 'worker'])
  vi.mocked(store.searchNodes).mockReturnValue(cancel)
  const input = screen.getByRole('searchbox')
  fireEvent.change(input, { target: { value: query } })
  expect(screen.getByRole('listbox', { name: 'Tags' })).toBeInTheDocument()

  fireEvent.keyDown(input, { key: 'Escape' })

  expect(screen.queryByRole('dialog')).toBeNull()
  expect(editor).toHaveFocus()
  expect([editor.selectionStart, editor.selectionEnd, editor.selectionDirection]).toEqual([2, 7, 'backward'])
  expect(cancel).toHaveBeenCalledOnce()
  expect(store.openSearchResult).not.toHaveBeenCalled()
  expect(beforeVisit).not.toHaveBeenCalled()

  fireEvent.keyDown(editor, { key: ';', metaKey: true })

  expect(screen.getByRole('searchbox')).toHaveValue('')
  expect(screen.queryByRole('listbox', { name: 'Tags' })).toBeNull()
})

it.each(['Enter', 'Tab', 'pointer'])(
  'completes the term under the caret via %s without discarding the suffix',
  (key) => {
    const { store } = setup()
    vi.mocked(store.searchNodeSuggestions).mockReturnValue(['alex', 'alexander'])
    const input = screen.getByRole<HTMLInputElement>('searchbox')
    fireEvent.change(input, { target: { value: 'task @al later' } })
    input.setSelectionRange(7, 7)

    fireEvent.select(input)

    const people = screen.getByRole('listbox', { name: 'People' })
    expect(people).toHaveTextContent('@alex')
    if (key === 'pointer') fireEvent.click(screen.getByRole('option', { name: '@alex' }))
    else fireEvent.keyDown(input, { key })

    expect(input).toHaveValue('task @alex later')
    expect(input).toHaveFocus()
    expect([input.selectionStart, input.selectionEnd]).toEqual([10, 10])
    expect(screen.queryByRole('listbox', { name: 'People' })).toBeNull()
    expect(store.openSearchResult).not.toHaveBeenCalled()
  },
)

it('accepts tag suggestions with ordinary completion keys and respects IME', () => {
  const { store } = setup()
  vi.mocked(store.searchNodeSuggestions).mockReturnValue(['work', 'worker'])
  const input = screen.getByRole('searchbox')
  fireEvent.change(input, { target: { value: '#w' } })
  fireEvent.keyDown(input, { key: 'n', ctrlKey: true })
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(input).toHaveValue('#worker')
  expect(store.openSearchResult).not.toHaveBeenCalled()
  expect(screen.queryByRole('listbox', { name: 'Tags' })).toBeNull()
  fireEvent.change(input, { target: { value: '#work' } })
  fireEvent.compositionStart(input)
  fireEvent.change(input, { target: { value: '#作' } })
  expect(fireEvent.keyDown(input, { key: 'Tab', isComposing: true })).toBe(false)
  fireEvent.keyDown(input, { key: 'Escape', isComposing: false })
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  expect(input).toHaveFocus()
  expect(screen.queryByRole('listbox', { name: 'Tags' })).toBeNull()
  expect(input).toHaveValue('#作')
  fireEvent.compositionEnd(input)
  expect(screen.getByRole('listbox', { name: 'Tags' })).toBeInTheDocument()
})

it('resumes Search shortcuts after the native clear input ends composition without compositionend', () => {
  setup()
  const input = screen.getByRole('searchbox')
  fireEvent.compositionStart(input)
  fireEvent.input(input, { target: { value: '日本' }, inputType: 'insertCompositionText', isComposing: true })

  fireEvent.input(input, { target: { value: '' } })
  fireEvent.keyDown(input, { key: 'Escape', isComposing: false })

  expect(screen.queryByRole('searchbox')).toBeNull()
  expect(screen.getByLabelText('Editor')).toHaveFocus()
})

it.each(['keyboard', 'pointer'])(
  'refreshes on document replacement but does not reopen when %s visit finishes a buffered edit',
  (path) => {
    const { store, beforeVisit } = setup()
    let notify: () => void = () => undefined
    vi.mocked(store.subscribe).mockImplementation((listener) => {
      notify = listener
      return () => undefined
    })
    const snapshot = store.getSnapshot()
    if (snapshot.status !== 'ready') throw new Error('Expected ready store')
    vi.mocked(store.getSnapshot).mockReturnValue({ ...snapshot, document: { roots: [] } })
    const input = screen.getByRole('searchbox')
    fireEvent.change(input, { target: { value: 'needle' } })
    vi.mocked(store.searchNodes).mockClear()
    vi.mocked(store.getSnapshot).mockReturnValue({ ...snapshot, document: { roots: [] } })

    act(() => notify())
    expect(store.searchNodes).toHaveBeenCalledOnce()

    fireEvent.change(input, { target: { value: '' } })
    beforeVisit.mockImplementation(() => {
      vi.mocked(store.getSnapshot).mockReturnValue({ ...snapshot, document: { roots: [] } })
      notify()
    })
    if (path === 'keyboard') fireEvent.keyDown(input, { key: 'Enter' })
    else fireEvent.click(screen.getAllByRole('option')[0]!)

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(store.openSearchResult).toHaveBeenCalledWith('0')
  },
)
