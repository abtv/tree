// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { GlobalSearchPopup } from './GlobalSearchPopup'
import { ResultTextPieces } from './search-result-pieces'
import { createEditorStoreDouble } from './test/editor-store-double'
import { APPLE_SHORTCUTS } from './shortcut-profile'
import { createVimCommandState } from './vim-command-state'
import type { VimMode } from './vim-editing'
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
  vi.mocked(store.searchAll).mockImplementation((_query, callback) => {
    publish = callback
    return vi.fn()
  })
  const input = screen.getByRole('searchbox')

  const optionTexts = () => screen.getAllByRole('option').map((option) => option.textContent)
  fireEvent.change(input, { target: { value: 'x' } })
  act(() => vi.advanceTimersByTime(199))

  // The destinations of the initial list stay until the search completes.
  expect(optionTexts()).toEqual(['Top level', 'Archive'])
  expect(screen.queryByText('Searching…')).toBeNull()
  expect(screen.getByText('↑↓ Select ↵ Open Esc Close')).toBeInTheDocument()

  act(() => vi.advanceTimersByTime(1))

  expect(screen.getAllByText('Searching…')).toHaveLength(1)
  expect(optionTexts()).toEqual(['Top level', 'Archive'])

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
  vi.mocked(store.searchAll).mockImplementation(() => vi.fn())
  const input = screen.getByRole('searchbox')

  fireEvent.change(input, { target: { value: 'needle' } })
  act(() => vi.advanceTimersByTime(100))
  fireEvent.change(input, { target: { value: '' } })
  act(() => vi.advanceTimersByTime(300))

  expect(screen.queryByText('Searching…')).toBeNull()
  // Two destinations lead the eight starred nodes.
  expect(screen.getAllByRole('option')).toHaveLength(10)

  fireEvent.change(input, { target: { value: 'again' } })
  fireEvent.keyDown(input, { key: 'Escape' })

  expect(screen.queryByRole('dialog')).toBeNull()
  act(() => vi.advanceTimersByTime(300))

  fireEvent.keyDown(document, { key: 'f', metaKey: true })
  act(() => vi.advanceTimersByTime(300))

  expect(screen.getByRole('searchbox')).toHaveValue('')
  expect(screen.queryByText('Searching…')).toBeNull()
})

// @requirement PRODUCT.md §20.14
it('retains rows during refinement without allowing stale activation, then replaces them together', () => {
  const { store } = setup()
  let publish: (results: readonly NodeResult[]) => void = () => undefined
  vi.mocked(store.searchAll).mockImplementation((_query, callback) => {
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

// @requirement PRODUCT.md §20.14.5
it.each([
  { starred: [], options: ['Top level', 'Archive'] },
  {
    starred: [{ id: 'star', text: 'Star', path: null, starred: true } satisfies NodeResult],
    options: ['Top level', 'Archive', '★Star'],
  },
])('heads the starred part of the empty-query list Starred ($options)', ({ starred, options }) => {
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
  fireEvent.keyDown(editor, { key: 'f', metaKey: true })

  expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(options)
  expect(screen.getByText('Destinations')).toBeInTheDocument()
  expect(screen.queryAllByText('Starred')).toHaveLength(starred.length)
})

// @requirement PRODUCT.md §20.14
it('moves the selection through a long starred list', () => {
  HTMLElement.prototype.scrollIntoView = vi.fn()
  const starred = Array.from({ length: 2000 }, (_, index): NodeResult => ({
    id: `star-${index}`,
    text: `Star ${index}`,
    path: null,
    starred: true,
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
  fireEvent.keyDown(editor, { key: 'f', metaKey: true })

  expect(screen.getByText('Starred')).toBeInTheDocument()

  const input = screen.getByRole('searchbox')
  // Past the two destinations to the sixth starred node.
  for (let step = 0; step < 7; step += 1) fireEvent.keyDown(input, { key: 'ArrowDown' })

  expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Star 5')
})

// @requirement PRODUCT.md §20.14.7
it('opens a node with the live caret', () => {
  const store = createEditorStoreDouble({ snapshot: { status: 'ready' } })
  vi.mocked(store.initialSearchResults).mockReturnValue([{ id: 'note', text: 'Note', path: null, firstMatch: 2 }])
  render(
    <>
      <textarea className="node-input" defaultValue="alpha beta" aria-label="Editor" />
      <GlobalSearchPopup
        store={store}
        shortcuts={APPLE_SHORTCUTS}
        blocked={false}
        isEditorComposing={() => false}
        beforeOpen={vi.fn()}
        // Leaving Help, for example, can move the live caret after Search opened.
        beforeVisit={() => editor.setSelectionRange(4, 4)}
      />
    </>,
  )
  const editor = screen.getByLabelText<HTMLTextAreaElement>('Editor')
  const openAndChoose = (name: RegExp): void => {
    editor.focus()
    editor.setSelectionRange(2, 2)
    fireEvent.keyDown(editor, { key: 'f', metaKey: true })
    fireEvent.click(screen.getByRole('option', { name }))
  }

  openAndChoose(/^Note/)

  // The popup sends the result, the caret of the place being left and where the query first matches the
  // result's text; the store decides how the main view opens it.
  expect(store.openSearchResult).toHaveBeenCalledExactlyOnceWith('note', 4, 2)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

// @requirement PRODUCT.md §20.14.2
it('leads destination rows with their icon, before the title', () => {
  const store = createEditorStoreDouble({ snapshot: { status: 'ready' } })
  vi.mocked(store.initialSearchResults).mockReturnValue([
    { id: 'star', text: 'Starred note', path: null, starred: true },
  ])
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
  fireEvent.keyDown(editor, { key: 'f', metaKey: true })

  const destinationLine = screen.getByRole('option', { name: 'Top level' }).querySelector('.recent-node-title-line')!

  expect(screen.queryByRole('img', { name: 'Keyword' })).not.toBeInTheDocument()
  expect(destinationLine.firstElementChild).toHaveClass('recent-node-leading-icon')
  expect(destinationLine.lastElementChild).toBe(destinationLine.querySelector('.recent-node-text'))
  expect(screen.getByRole('img', { name: 'Starred' })).toBeInTheDocument()
})

// @requirement PRODUCT.md §20.14.2
it('keeps every group divider while selection moves through the desktop list', () => {
  const store = createEditorStoreDouble({ snapshot: { status: 'ready' } })
  vi.mocked(store.initialSearchResults).mockReturnValue([
    { id: 'first', text: 'First', path: 'Project', parentId: 'project', starred: true },
    { id: 'second', text: 'Second', path: 'Other', parentId: 'other', starred: true },
  ])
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
  fireEvent.keyDown(editor, { key: 'f', metaKey: true })
  const input = screen.getByRole('searchbox')
  const dividers = (): boolean[] =>
    Array.from(screen.getByRole('dialog', { name: 'Search' }).querySelectorAll('.recent-node-entry')).map(
      (entry) => entry.querySelector('.recent-node-group-divider') !== null,
    )
  const selected = (): string | null => screen.getByRole('option', { selected: true }).textContent

  // Destinations share one group; each starred node has its own parent.
  expect(dividers()).toEqual([false, false, true, true])

  fireEvent.keyDown(input, { key: 'ArrowDown' })
  expect(selected()).toBe('Archive')
  fireEvent.keyDown(input, { key: 'ArrowDown' })

  expect(selected()).toContain('First')
  expect(dividers()).toEqual([false, false, true, true])

  fireEvent.keyDown(input, { key: 'ArrowDown' })

  expect(selected()).toContain('Second')
  expect(dividers()).toEqual([false, false, true, true])
})

function setupDestinations() {
  const store = createEditorStoreDouble({ snapshot: { status: 'ready' } })
  vi.mocked(store.initialSearchResults).mockReturnValue([])
  vi.mocked(store.searchAll).mockImplementation((_query, publish) => {
    publish([{ id: 'found', text: 'Top notes', path: null }])
    return vi.fn()
  })
  const visitDestination = vi.fn()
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
        visitDestination={visitDestination}
      />
    </>,
  )
  const editor = screen.getByLabelText('Editor')
  editor.focus()
  fireEvent.keyDown(editor, { key: 'f', metaKey: true })
  return { visitDestination }
}

// @requirement PRODUCT.md §20.14.3
it('lists destinations that match every term before node results and opens one', () => {
  const { visitDestination } = setupDestinations()
  const input = screen.getByRole('searchbox')

  fireEvent.change(input, { target: { value: 'top' } })

  expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Top level', 'Top notes'])
  expect(screen.getByLabelText('Result position')).toHaveTextContent('1 / 2')
  expect(screen.queryByText('No starred nodes')).toBeNull()
  expect(screen.getByText('Destinations')).toBeInTheDocument()
  expect(screen.getByText('Results')).toBeInTheDocument()

  fireEvent.change(input, { target: { value: 'top lev' } })

  expect(screen.getAllByRole('option')[0]).toHaveTextContent('Top level')

  fireEvent.keyDown(input, { key: 'Enter' })

  expect(visitDestination).toHaveBeenCalledWith('root')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

// @requirement PRODUCT.md §20.14.3
it('omits destinations that miss a term or case', () => {
  setupDestinations()
  const input = screen.getByRole('searchbox')

  fireEvent.change(input, { target: { value: 'top zzz' } })

  expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Top notes'])
  expect(screen.queryByText('Destinations')).toBeNull()
  expect(screen.getByText('Results')).toBeInTheDocument()

  fireEvent.change(input, { target: { value: 'TOP' } })

  expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Top notes'])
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
  fireEvent.keyDown(input, { key: 'f', metaKey: true })
  return { store, input, beforeVisit }
}

// @requirement PRODUCT.md §20.14.2
it('shows each path inside its result row and visits the selected node', () => {
  const { store } = setup()
  const results = [
    { id: 'a', text: 'First needle\nFull second line', path: 'Project', parentId: 'p' },
    { id: 'b', text: 'Second needle', path: 'Project', parentId: 'p' },
    { id: 'c', text: 'Third needle', path: 'Other', parentId: 'other', firstMatch: 6 },
    { id: 'd', text: 'Fourth needle', path: 'Project', parentId: 'p' },
    { id: 'root', text: 'Root needle', path: null },
  ]
  vi.mocked(store.searchAll).mockImplementation((_query, publish) => {
    publish(results)
    return vi.fn()
  })

  const input = screen.getByRole('searchbox')
  fireEvent.change(input, { target: { value: 'needle' } })

  const options = screen.getAllByRole('option')
  expect(options).toHaveLength(5)
  expect(options.map((option) => option.querySelector('.recent-node-path')?.textContent ?? null)).toEqual([
    'Project',
    'Project',
    'Other',
    'Project',
    null,
  ])
  expect(options[0]).toHaveAccessibleDescription('Project')
  expect(options[3]).toHaveAccessibleDescription('Project')

  fireEvent.keyDown(input, { key: 'ArrowDown' })
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  fireEvent.keyDown(input, { key: 'Enter' })

  expect(store.openSearchResult).toHaveBeenCalledWith('c', 2, 6)
})

// @requirement PRODUCT.md §20.14
it('borrows focus, wraps two destinations and eight results and restores a directional selection without visiting', () => {
  const { input, store } = setup()
  expect(screen.getAllByRole('option')).toHaveLength(10)
  expect(screen.getByRole('searchbox', { name: 'Search query' })).toHaveFocus()
  fireEvent.keyDown(document, { key: 'ArrowUp' })
  expect(screen.getAllByRole('option')[9]).toHaveAttribute('aria-selected', 'true')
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
  const last = screen.getAllByRole('option')[9]!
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
    vi.mocked(store.searchAll).mockImplementation((_query, publish) => {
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

// @requirement PRODUCT.md §20.14
// @requirement PRODUCT.md §22.1
it('highlights repeated matches without splitting unstruck titles or paths into pieces', () => {
  const { store } = setup()
  const text = 'Ab '.repeat(40) + 'tail'
  vi.mocked(store.searchAll).mockImplementation((_query, publish) => {
    publish([{ id: 'one', text, path: 'Cabin' }])
    return vi.fn()
  })
  const split = vi.spyOn(ResultTextPieces.prototype, 'split')

  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ab' } })

  const result = screen.getByRole('option')
  const title = result.querySelector('.recent-node-text')!
  expect(title.textContent).toBe(text)
  expect(title.querySelectorAll('strong')).toHaveLength(40)
  expect(result.querySelector('.recent-node-path strong')).toHaveTextContent('ab')
  expect(split).not.toHaveBeenCalled()
})

// @requirement PRODUCT.md §20.14
// @requirement PRODUCT.md §22.1
it('skips unchanged result highlights on arrow keys but refreshes them for a new query', () => {
  const { store } = setup()
  let reads = 0
  const struck = {
    get start() {
      reads++
      return 0
    },
    end: 6,
  }
  vi.mocked(store.searchAll).mockImplementation((_query, publish) => {
    publish([
      { id: 'first', text: 'Parent note 1', path: null },
      { id: 'second', text: 'Parent note 2', path: null },
      { id: 'third', text: 'Note 3', path: 'Parent note', pathStruckMatches: [struck] },
    ])
    return vi.fn()
  })
  const input = screen.getByRole('searchbox')
  fireEvent.change(input, { target: { value: 'note' } })
  const path = screen.getAllByRole('option')[2]!.querySelector('.recent-node-path')!
  expect(path.querySelector('strong')).toHaveTextContent('note')
  expect(reads).toBeGreaterThan(0)
  reads = 0

  fireEvent.keyDown(input, { key: 'ArrowDown' })

  expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true')
  expect(reads).toBe(0)

  fireEvent.change(input, { target: { value: 'parent' } })

  expect(path.querySelector('strong .node-text-struck')).toHaveTextContent('Parent')
  expect(reads).toBeGreaterThan(0)
})

it('reveals an already highlighted selection without scheduling a second layout update', () => {
  const { store } = setup()
  vi.mocked(store.searchAll).mockImplementation((_query, publish) => {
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
  vi.mocked(store.searchAll).mockImplementation((_query, publish) => {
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
    expect(entry?.querySelector('.recent-node-path')).toHaveTextContent(`Parent ${index}`)
    expect(entry?.querySelector('.recent-node-text')).toHaveTextContent(`Needle ${index}`)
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
  vi.mocked(store.searchAll).mockImplementation((_query, publish) => {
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

// @requirement PRODUCT.md §20.14
// @requirement PRODUCT.md §22.1
it('reads each struck path range a bounded number of times while highlighting a path with many matches', () => {
  vi.useFakeTimers()
  const { store } = setup()
  const count = 2_000
  // Each struck ancestor word ("Launch" or "Branch") is six characters, followed by a space.
  const struck = Array.from({ length: count }, (_, index) => ({ start: index * 7, end: index * 7 + 6 }))
  let reads = 0
  const counted = new Proxy(struck, {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads++
      return Reflect.get(target, key, receiver) as unknown
    },
  })
  vi.mocked(store.searchAll).mockImplementation((_query, publish) => {
    publish([
      {
        id: 'long',
        text: 'Note',
        path: 'Launch Branch '.repeat(count / 2),
        parentId: 'parent',
        pathStruckMatches: counted,
      },
    ])
    return vi.fn()
  })

  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ch' } })
  act(() => vi.runAllTimers())

  // The query also matches the Archive destination, so only the result's own row is read.
  const list = screen.getByRole('listbox').querySelector('[data-result-id="long"]')!
  expect(list.querySelectorAll('.node-search-match')).toHaveLength(count)
  expect([...list.querySelectorAll('.node-text-struck')].map((span) => span.textContent)).toEqual(
    Array.from({ length: count / 2 }, () => ['Laun', 'ch', 'Bran', 'ch']).flat(),
  )
  // A few renders, each reading every range a constant number of times; a per-fragment rescan reads millions.
  expect(reads).toBeLessThan(count * 50)
})

it('visits only on confirmation and permits dismissing a list without saved nodes', () => {
  const { store, beforeVisit } = setup()
  // Past the two destinations to the second starred node.
  for (let step = 0; step < 3; step += 1) fireEvent.keyDown(document, { key: 'ArrowDown' })

  expect(beforeVisit).not.toHaveBeenCalled()

  fireEvent.keyDown(document, { key: 'Enter' })

  expect(beforeVisit).toHaveBeenCalledOnce()
  expect(store.openSearchResult).toHaveBeenCalledWith('1', 2, undefined)
  expect(screen.queryByRole('dialog')).toBeNull()

  cleanup()
  const empty = setup(true)
  expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Top level', 'Archive'])
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(empty.store.openSearchResult).not.toHaveBeenCalled()
  expect(empty.input).toHaveFocus()
})

it('cancels obsolete searches, restores the initial list on clear and starts empty with Cmd+F', () => {
  const { store } = setup()
  const cancel = vi.fn()
  vi.mocked(store.searchAll).mockImplementation((_query, publish) => {
    publish([{ id: 'result', text: 'Found', path: null }])
    return cancel
  })
  const input = screen.getByRole('searchbox')
  fireEvent.change(input, { target: { value: 'needle' } })
  expect(screen.getByText('Found')).toBeInTheDocument()
  fireEvent.change(input, { target: { value: '' } })
  expect(cancel).toHaveBeenCalledOnce()
  expect(screen.getAllByRole('option')).toHaveLength(10)
  fireEvent.change(input, { target: { value: 'next' } })
  fireEvent.keyDown(input, { key: 'Escape' })
  fireEvent.keyDown(document, { key: 'f', metaKey: true })

  expect(screen.getByRole('searchbox')).toHaveValue('')
  expect(screen.getByRole('searchbox')).toHaveFocus()
})

// @requirement PRODUCT.md §20.14
it.each([
  ['Cmd+F', { key: 'f', code: 'KeyF' }],
  ['Cmd+F on Dvorak', { key: 'f', code: 'KeyY' }],
  // A layout without Latin letters reports its own character, so the physical key decides.
  ['Cmd+F on a Cyrillic layout', { key: 'а', code: 'KeyF' }],
])('opens Search with %s', (_name, keys) => {
  setup()
  fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' })
  expect(screen.queryByRole('searchbox')).toBeNull()

  fireEvent.keyDown(document, { ...keys, metaKey: true })

  expect(screen.getByRole('searchbox')).toHaveFocus()
})

// @requirement PRODUCT.md §20.14
it.each([
  ['Cmd+;', { key: ';', code: 'Semicolon' }],
  ['Shift+Cmd+F', { key: 'F', code: 'KeyF', shiftKey: true }],
  ['Option+Cmd+F', { key: 'ƒ', code: 'KeyF', altKey: true }],
  ['Shift+Option+Cmd+F', { key: 'Ï', code: 'KeyF', shiftKey: true, altKey: true }],
  ['Ctrl+Cmd+F', { key: 'f', code: 'KeyF', ctrlKey: true }],
  ['Cmd+G', { key: 'g', code: 'KeyG' }],
  ['Shift+Cmd+G', { key: 'G', code: 'KeyG', shiftKey: true }],
  // On Dvorak the physical F key types U; the letter decides, so Cmd+U stays free.
  ['Cmd+U on Dvorak', { key: 'u', code: 'KeyF' }],
])('leaves %s to other commands', (_name, keys) => {
  setup()
  fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' })

  fireEvent.keyDown(document, { ...keys, metaKey: true })

  expect(screen.queryByRole('searchbox')).toBeNull()
})

function setupVim(mode: VimMode, vimEnabled = true) {
  const store = createEditorStoreDouble({ snapshot: { status: 'ready' } })
  vi.mocked(store.initialSearchResults).mockReturnValue([])
  const commandState = createVimCommandState()
  const beforeOpen = vi.fn()
  render(
    <>
      <textarea className="node-input" defaultValue="alpha/beta" aria-label="Editor" />
      <input aria-label="Other field" />
      <div role="dialog" tabIndex={0} aria-label="Other dialog" />
      <GlobalSearchPopup
        store={store}
        shortcuts={APPLE_SHORTCUTS}
        blocked={false}
        isEditorComposing={() => false}
        beforeOpen={beforeOpen}
        beforeVisit={vi.fn()}
        vimEnabled={vimEnabled}
        getVimState={() => ({ mode, commandState })}
      />
    </>,
  )
  const editor = screen.getByLabelText('Editor')
  editor.focus()
  return { editor, commandState, beforeOpen }
}

// @requirement PRODUCT.md §20.14
it('opens an empty Search with / in Vim Normal mode and drops a pending operator', () => {
  const { editor, commandState, beforeOpen } = setupVim('normal')
  commandState.pending = { operator: 'd' }
  const reachedEditor = vi.fn()
  editor.addEventListener('keydown', reachedEditor)

  const delivered = fireEvent.keyDown(editor, { key: '/' })

  expect(delivered).toBe(false)
  expect(reachedEditor).not.toHaveBeenCalled()
  expect(beforeOpen).toHaveBeenCalledOnce()
  expect(commandState.pending).toBeUndefined()
  expect(screen.getByRole('searchbox')).toHaveFocus()
  expect(screen.getByRole('searchbox')).toHaveValue('')
})

// @requirement PRODUCT.md §20.14
it.each([
  ['Vim editing is off', { vimEnabled: false }],
  ['Insert mode', { mode: 'insert' }],
  ['Visual mode', { mode: 'visual' }],
  ['node Visual mode', { mode: 'visual-node' }],
  ['a pending f', { awaiting: 'f' }],
  ['a pending r', { awaiting: 'r' }],
  ['a pending operator and t', { awaiting: 't', operator: 'd' }],
  ['Cmd held', { keys: { metaKey: true } }],
  ['Ctrl held', { keys: { ctrlKey: true } }],
  ['Option held', { keys: { altKey: true } }],
  ['another text field', { target: 'Other field' }],
  ['another dialog', { target: 'Other dialog' }],
] as const)('leaves / to the editor with %s', (_name, options) => {
  const o: {
    vimEnabled?: boolean
    mode?: VimMode
    awaiting?: 'f' | 'r' | 't'
    operator?: 'd'
    keys?: KeyboardEventInit
    target?: string
  } = options
  const { editor, commandState } = setupVim(o.mode ?? 'normal', o.vimEnabled ?? true)
  if (o.awaiting !== undefined) {
    commandState.pending = {
      awaiting: o.awaiting,
      ...(o.operator && { operator: o.operator }),
    }
  }
  const pending = commandState.pending
  const target = o.target === undefined ? editor : screen.getByLabelText(o.target)
  target.focus()

  const delivered = fireEvent.keyDown(target, { key: '/', ...o.keys })

  expect(delivered).toBe(true)
  expect(screen.queryByRole('searchbox')).toBeNull()
  expect(commandState.pending).toBe(pending)
})

it.each(['#', '#work'])(
  'closes Search on the first Escape for the literal query %s and restores selection',
  (query) => {
    const { store, input: editor, beforeVisit } = setup()
    const cancel = vi.fn()
    vi.mocked(store.searchAll).mockReturnValue(cancel)
    const input = screen.getByRole('searchbox')
    fireEvent.change(input, { target: { value: query } })

    expect(store.searchAll).toHaveBeenLastCalledWith(query, expect.any(Function))

    fireEvent.keyDown(input, { key: 'Escape' })

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(editor).toHaveFocus()
    expect([editor.selectionStart, editor.selectionEnd, editor.selectionDirection]).toEqual([2, 7, 'backward'])
    expect(cancel).toHaveBeenCalledOnce()
    expect(store.openSearchResult).not.toHaveBeenCalled()
    expect(beforeVisit).not.toHaveBeenCalled()

    fireEvent.keyDown(editor, { key: 'f', metaKey: true })

    expect(screen.getByRole('searchbox')).toHaveValue('')
  },
)

it('keeps Search open and the query unchanged while an input method owns Tab, Escape and Enter', () => {
  const { store } = setup()
  const input = screen.getByRole('searchbox')
  fireEvent.change(input, { target: { value: 'work' } })
  fireEvent.compositionStart(input)
  fireEvent.change(input, { target: { value: '作' } })

  expect(fireEvent.keyDown(input, { key: 'Tab', isComposing: true })).toBe(false)
  fireEvent.keyDown(input, { key: 'Escape', isComposing: false })
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })

  expect(input).toHaveFocus()
  expect(input).toHaveValue('作')
  expect(store.openSearchResult).not.toHaveBeenCalled()

  fireEvent.compositionEnd(input)
  fireEvent.keyDown(input, { key: 'Escape' })

  expect(screen.queryByRole('dialog')).toBeNull()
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
    vi.mocked(store.searchAll).mockClear()
    vi.mocked(store.getSnapshot).mockReturnValue({ ...snapshot, document: { roots: [] } })

    act(() => notify())
    expect(store.searchAll).toHaveBeenCalledOnce()

    fireEvent.change(input, { target: { value: '' } })
    beforeVisit.mockImplementation(() => {
      vi.mocked(store.getSnapshot).mockReturnValue({ ...snapshot, document: { roots: [] } })
      notify()
    })
    // The first starred node follows the two destinations.
    if (path === 'keyboard') {
      fireEvent.keyDown(input, { key: 'ArrowDown' })
      fireEvent.keyDown(input, { key: 'ArrowDown' })
      fireEvent.keyDown(input, { key: 'Enter' })
    } else fireEvent.click(screen.getAllByRole('option')[2]!)

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(store.openSearchResult).toHaveBeenCalledWith('0', 2, undefined)
  },
)
