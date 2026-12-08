import { afterEach, expect, it, vi } from 'vitest'
import { EditorStore, type EditorServices } from './editor-store'
import type { ReadySnapshot } from './editor-runtime-state'
import { EditorSearch } from './editor-search'
import { agendaDayId } from '../domain/document-agenda'

afterEach(() => vi.useRealTimers())

// @requirement PRODUCT.md §20.2.26
// @requirement PRODUCT.md §23.3
it('starts Find before the selected day heading or at the note caret', async () => {
  const { state } = await setup()
  const search = new EditorSearch(vi.fn())
  const heading = { currentParentId: agendaDayId(100), selectedNodeId: agendaDayId(100) }
  const origin = { location: state().location, cursor: 0 }
  const agendaNotebook = {
    today: 100,
    day: 100,
    mode: 'week' as const,
    headingSelected: true,
    collapsedDays: new Set<number>(),
    origin,
  }
  const base = {
    ...state(),
    agendaNotebook,
    location: heading,
  }

  expect(search.origin(base, 4)).toEqual({ beforeDay: 100, offset: 0 })
  expect(
    search.origin(
      {
        ...base,
        agendaNotebook: { ...agendaNotebook, headingSelected: false },
        location: { ...heading, selectedNodeId: 'note' },
      },
      4,
    ),
  ).toEqual({ nodeId: 'note', day: 100, offset: 4 })
})

// @requirement PRODUCT.md §20.2.31
// @requirement PRODUCT.md §23.5
it('keeps a day open when the user takes over a temporary Find reveal', async () => {
  const { store, state } = await setup()
  store.openAgenda()
  const day = state().agendaNotebook!.day
  store.createNotebookChild()
  const note = state().location.selectedNodeId
  store.editText(note, 'Agenda needle')
  store.toggleNotebookDay(day)

  store.search.begin(store.searchOrigin(0))
  store.search.edit('needle')
  store.search.confirm()
  await vi.advanceTimersByTimeAsync(20)

  expect(state().location.selectedNodeId).toBe(note)
  expect(state().agendaNotebook?.collapsedDays.has(day)).toBe(false)

  store.toggleNotebookDay(day)
  expect(state().agendaNotebook?.headingSelected).toBe(true)
  store.toggleNotebookDay(day)
  store.hideSearch()

  expect(store.getNotebookSections().find((section) => section.day === day)).toMatchObject({
    collapsed: false,
    nodes: [{ id: note, text: 'Agenda needle' }],
  })
})

it.each(['confirm', 'navigate'])('keeps a newer jump started by a subscriber during %s', async (action) => {
  const { state } = await setup()
  const apply = vi.fn(() => true)
  const search = new EditorSearch(apply)
  const origin = { nodeId: 'a', offset: 0 }
  search.update(state())
  search.begin(origin)
  search.edit('apple')
  if (action === 'navigate') {
    search.confirm()
    await vi.runAllTimersAsync()
    search.hide()
    apply.mockClear()
  }
  const stop = search.subscribe(() => {
    stop()
    search.interruptNavigation()
    search.navigate(origin, 1, 1)
  })

  if (action === 'confirm') search.confirm()
  else search.navigate(origin, -1, 1)
  await vi.runAllTimersAsync()

  expect(apply).toHaveBeenCalledOnce()
  expect(apply.mock.calls[0]).toEqual([expect.objectContaining({ nodeId: 'a', caret: 6 })])
})

it('does not resume the old queue when a subscriber replaces it after an applied jump', async () => {
  const { state } = await setup()
  const apply = vi.fn(() => true)
  const search = new EditorSearch(apply)
  const origin = { nodeId: 'a', offset: 0 }
  search.update(state())
  search.begin(origin)
  search.edit('apple')
  search.confirm()
  search.navigate(origin, 1, 1)
  const stop = search.subscribe(() => {
    if (search.getResult()?.destination === undefined) return
    stop()
    search.interruptNavigation()
    search.navigate({ nodeId: 'c', offset: 0 }, 1, 1)
  })

  await vi.runAllTimersAsync()

  expect(apply.mock.calls).toEqual([
    [expect.objectContaining({ nodeId: 'a', caret: 6 })],
    [expect.objectContaining({ nodeId: 'd', caret: 0 })],
  ])
})

it('publishes a zero-result search without applying an absent destination', async () => {
  const { state } = await setup()
  const apply = vi.fn()
  const search = new EditorSearch(apply)
  search.update(state())
  search.begin({ nodeId: 'a', offset: 0 })
  search.edit('missing')

  search.confirm()
  search.navigate({ nodeId: 'a', offset: 0 }, 1, 1)
  await vi.runAllTimersAsync()

  expect(apply).not.toHaveBeenCalled()
  expect(search.getResult()).toMatchObject({ kind: 'navigate', total: 0 })
  expect(search.getResult()?.destination).toBeUndefined()
})

it('notifies a jump listener only for applied destinations until it unsubscribes', async () => {
  const { state } = await setup()
  const apply = vi.fn(() => true).mockReturnValueOnce(false)
  const search = new EditorSearch(apply)
  const onJump = vi.fn()
  const stop = search.onJump(onJump)
  const origin = { nodeId: 'a', offset: 0 }
  search.update(state())
  search.begin(origin)
  search.edit('apple')

  search.confirm()
  await vi.runAllTimersAsync()

  expect(apply).toHaveBeenCalledOnce()
  expect(onJump).not.toHaveBeenCalled()

  search.navigate(origin, 1, 1)
  await vi.runAllTimersAsync()

  expect(apply).toHaveBeenCalledTimes(2)
  expect(onJump).toHaveBeenCalledOnce()

  stop()
  search.navigate(origin, 1, 1)
  await vi.runAllTimersAsync()

  expect(apply).toHaveBeenCalledTimes(3)
  expect(onJump).toHaveBeenCalledOnce()
})

it('transfers a nonrecursive Tree fold without transferring its children and releases all on a global fold', async () => {
  const { state } = await setup(1, true)
  const search = new EditorSearch(vi.fn())
  search.update(state())
  for (const id of ['a', 'b', 'c']) search.recordOpenedFold(id)

  search.manualFold('a')

  expect(search.takeFoldsToClose(new Set(['c']))).toEqual(['b'])

  for (const id of ['a', 'b', 'd']) search.recordOpenedFold(id)
  search.manualFold('a', true)

  expect(search.takeFoldsToClose(new Set())).toEqual(['d'])

  for (const id of ['a', 'b', 'c']) search.recordOpenedFold(id)
  search.manualFold()

  expect(search.takeFoldsToClose(new Set())).toEqual([])
})

it('tolerates previously opened folds removed by a document edit during a manual recursive fold', async () => {
  const { state } = await setup()
  const search = new EditorSearch(vi.fn())
  const base = state()
  search.update(base)
  search.recordOpenedFold('b')
  search.recordOpenedFold('c')
  search.update({
    ...base,
    document: { roots: [base.document.roots[1]!] },
    location: { currentParentId: null, selectedNodeId: 'c' },
    focus: { ...base.focus, nodeId: 'c', token: base.focus.token + 1 },
  })

  expect(() => search.manualFold('c', true)).not.toThrow()
  expect(search.takeFoldsToClose(new Set())).toEqual(['b'])
})

it('hides confirmed feedback and recounts when moving between two focused Agenda days', async () => {
  const { state } = await setup()
  const search = new EditorSearch(vi.fn())
  const base = {
    ...state(),
    document: {
      roots: [{ id: 'origin', text: 'Tree', children: [] }],
      agendaDays: [
        { id: agendaDayId(100), text: '1970-04-11', children: [{ id: 'a', text: 'apple', children: [] }] },
        { id: agendaDayId(101), text: '1970-04-12', children: [{ id: 'b', text: 'apple apple', children: [] }] },
      ],
    },
  }
  const focusDay = (day: number): ReadySnapshot => ({
    ...base,
    location: { currentParentId: agendaDayId(day), selectedNodeId: agendaDayId(day) },
    agendaNotebook: {
      day,
      today: 100,
      mode: 'day',
      collapsedDays: new Set(),
      headingSelected: true,
      origin: { location: base.location, cursor: 0 },
    },
  })
  search.update(focusDay(100))
  search.begin({ beforeDay: 100, offset: 0 })
  search.edit('apple')
  search.confirm()
  await vi.runAllTimersAsync()

  expect(search.session.getSnapshot().count?.total).toBe(1)

  search.update(focusDay(101))

  expect(search.session.getSnapshot()).toMatchObject({ visible: false, confirmed: 'apple' })

  search.begin({ beforeDay: 101, offset: 0 })
  await vi.runAllTimersAsync()

  expect(search.session.getSnapshot().count?.total).toBe(2)
})

// @requirement PRODUCT.md §20.2.31
it('keeps Find open when the selection moves from the day heading to a note of the same focused day', async () => {
  const { state } = await setup()
  const search = new EditorSearch(vi.fn())
  const heading: ReadySnapshot = {
    ...state(),
    document: {
      roots: [{ id: 'origin', text: 'Tree', children: [] }],
      agendaDays: [{ id: agendaDayId(100), text: '1970-04-11', children: [{ id: 'a', text: 'apple', children: [] }] }],
    },
    location: { currentParentId: agendaDayId(100), selectedNodeId: agendaDayId(100) },
    agendaNotebook: {
      day: 100,
      today: 100,
      mode: 'day',
      collapsedDays: new Set(),
      headingSelected: true,
      origin: { location: state().location, cursor: 0 },
    },
  }
  search.update(heading)
  search.begin({ beforeDay: 100, offset: 0 })
  search.edit('apple')
  search.confirm()
  await vi.runAllTimersAsync()

  search.update({
    ...heading,
    location: { currentParentId: agendaDayId(100), selectedNodeId: 'a' },
    focus: { ...heading.focus, nodeId: 'a', token: heading.focus.token + 1 },
    agendaNotebook: { ...heading.agendaNotebook!, headingSelected: false },
  })

  expect(search.session.getSnapshot()).toMatchObject({ visible: true, confirmed: 'apple', count: { total: 1 } })
})

// @requirement PRODUCT.md §20.2.26
it('finds nothing in an empty focused Agenda day opened from inside a Tree branch', async () => {
  const { state } = await setup()
  const search = new EditorSearch(vi.fn())
  const inBranch = { currentParentId: 'a', selectedNodeId: 'b' }
  const emptyDay: ReadySnapshot = {
    ...state(),
    location: inBranch,
    agendaNotebook: {
      day: 100,
      today: 100,
      mode: 'day',
      collapsedDays: new Set(),
      headingSelected: true,
      origin: { location: inBranch, cursor: 0 },
    },
  }
  search.update(emptyDay)
  search.begin(search.origin(emptyDay, 0))
  search.edit('apple')
  search.confirm()
  await vi.runAllTimersAsync()

  expect(search.session.getSnapshot().count?.total).toBe(0)
})

// @requirement PRODUCT.md §20.2.26
it('searches the displayed Agenda scope without taking a Tree branch for an empty day', async () => {
  const { state } = await setup()
  const search = new EditorSearch(vi.fn())
  const today = 100
  const treeId = agendaDayId(today)
  const treeLocation = { currentParentId: null, selectedNodeId: treeId }
  const week: ReadySnapshot = {
    ...state(),
    document: {
      roots: [
        {
          id: treeId,
          text: 'Legacy Tree branch',
          children: [{ id: 'tree-only', text: 'needle', children: [] }],
        },
      ],
      agendaDays: [
        {
          id: agendaDayId(today + 1),
          text: '1970-04-12',
          children: [
            {
              id: 'branch',
              text: 'needle branch',
              children: [{ id: 'nested', text: 'needle nested', children: [] }],
            },
            { id: 'sibling', text: 'needle sibling', children: [] },
          ],
        },
      ],
    },
    location: treeLocation,
    focus: { ...state().focus, nodeId: treeId, cursor: 0 },
    agendaNotebook: {
      day: today,
      today,
      mode: 'week',
      headingSelected: true,
      collapsedDays: new Set(),
      origin: { location: treeLocation, cursor: 0 },
    },
  }
  search.update(week)
  search.begin(search.origin(week, 0))
  search.edit('needle')
  search.confirm()
  await vi.runAllTimersAsync()

  expect(search.session.getSnapshot().count?.total).toBe(3)

  const entered: ReadySnapshot = {
    ...week,
    location: { currentParentId: 'branch', selectedNodeId: 'branch' },
    focus: { ...week.focus, nodeId: 'branch', token: week.focus.token + 1 },
    agendaNotebook: { ...week.agendaNotebook!, mode: 'day', day: today + 1, headingSelected: false },
  }
  search.update(entered)
  expect(search.session.getSnapshot()).toMatchObject({ visible: false, confirmed: 'needle' })
  search.begin(search.origin(entered, 0))
  await vi.runAllTimersAsync()

  expect(search.session.getSnapshot().count?.total).toBe(2)

  const sibling: ReadySnapshot = {
    ...entered,
    location: { currentParentId: 'sibling', selectedNodeId: 'sibling' },
    focus: { ...entered.focus, nodeId: 'sibling', token: entered.focus.token + 1 },
  }
  search.update(sibling)
  expect(search.session.getSnapshot()).toMatchObject({ visible: false, confirmed: 'needle' })
  search.begin(search.origin(sibling, 0))
  await vi.runAllTimersAsync()

  expect(search.session.getSnapshot().count?.total).toBe(1)
})

async function setup(childCount = 1, nested = false, keywords?: string[]) {
  vi.useFakeTimers()
  const services: EditorServices = {
    load: async () => ({
      version: 1,
      document: {
        ...(keywords === undefined ? {} : { keywords }),
        roots: [
          {
            id: 'a',
            text: 'apple apple',
            children: Array.from({ length: childCount }, (_, index) => ({
              id: index === 0 ? 'b' : `b-${index}`,
              text: 'apple',
              children: nested ? [{ id: 'nested', text: 'apple', children: [] }] : [],
            })),
          },
          { id: 'c', text: 'apple', children: [{ id: 'd', text: 'apple', children: [] }] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'a' },
    }),
    save: vi.fn(async () => undefined),
    readClipboard: async () => ({ kind: 'text', text: '' }),
    writeAttachment: async () => undefined,
    cleanupAttachments: async () => undefined,
  }
  const store = new EditorStore(services, () => 'new')
  await store.initialize()
  return { store, services, state: () => store.getSnapshot() as ReadySnapshot }
}

it.each(['update', 'ordinary flush', 'expired request'] as const)(
  'handles pending navigation when a save fails for %s',
  async (reason) => {
    const { store, services, state } = await setup()
    store.editText('a', 'Origin!')
    store.search.begin(store.searchOrigin(7))
    store.search.edit('apple')
    store.search.confirm()
    const attempt = new AbortController()
    if (reason === 'expired request') attempt.abort()
    vi.mocked(services.save).mockRejectedValueOnce(new Error('Save failed'))

    await expect(
      store.flushPersistence(reason === 'ordinary flush' ? {} : { sealEditsUntil: attempt.signal }),
    ).rejects.toThrow('Save failed')
    attempt.abort()
    await vi.advanceTimersByTimeAsync(100)

    expect(state().document.roots[0]?.text).toBe('Origin!')
    expect(state().location.selectedNodeId).toBe(reason === 'update' ? 'a' : 'b')
    expect(store.search.session.getSnapshot().confirmed).toBe('apple')
  },
)

it.each([false, true])(
  'saves only completed Find navigation at the final quit seal (completed: %s)',
  async (completed) => {
    const { store, services, state } = await setup()
    store.search.begin(store.searchOrigin(0))
    store.search.edit('apple')
    store.search.confirm()
    await vi.advanceTimersByTimeAsync(20)
    store.selectNode('c', 0)
    store.editText('c', 'Last edit')
    let finishSave!: () => void
    vi.mocked(services.save).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishSave = resolve
        }),
    )

    const quit = store.flushPersistence({ sealEditsUntil: new AbortController().signal })
    await vi.advanceTimersByTimeAsync(0)
    expect(finishSave).toBeTypeOf('function')
    store.search.navigate(store.searchOrigin(0), 1, 1)
    if (completed) await vi.advanceTimersByTimeAsync(20)
    finishSave()
    await quit
    await vi.advanceTimersByTimeAsync(20)

    const saved = vi.mocked(services.save).mock.lastCall![0]
    expect(state().location.selectedNodeId).toBe(completed ? 'd' : 'c')
    expect(saved.location).toEqual(state().location)
    expect(saved.view?.expandedIds).toEqual([...state().expansion.expandedIds])
    expect(saved.document.roots[1]?.text).toBe('Last edit')
  },
)

it('publishes draft counts and navigation results and stops notifying unsubscribed listeners', async () => {
  const { store } = await setup()
  const listener = vi.fn(() => store.search.getResult())
  const unsubscribe = store.search.subscribe(listener)

  store.search.begin({ nodeId: 'a', offset: 0 })
  store.search.edit('apple')
  listener.mockClear()
  await vi.runAllTimersAsync()

  expect(listener).toHaveBeenCalled()
  expect(store.search.getResult()).toBeUndefined()

  store.search.confirm()
  await vi.runAllTimersAsync()

  expect(store.search.getResult()).toMatchObject({ destination: { nodeId: 'a', start: 6 } })
  expect(listener.mock.results.some((result) => result.value?.destination?.start === 6)).toBe(true)

  unsubscribe()
  listener.mockClear()
  store.search.begin({ nodeId: 'a', offset: 0 })
  store.search.edit('pear')
  await vi.runAllTimersAsync()

  expect(listener).not.toHaveBeenCalled()
})

it('replaces one non-root Tree scope with another and releases previous folds', async () => {
  const { state } = await setup(3)
  const search = new EditorSearch(vi.fn())
  const scoped = (currentParentId: string, selectedNodeId: string): ReadySnapshot => {
    const location = { currentParentId, selectedNodeId }
    return { ...state(), location }
  }
  search.update(scoped('a', 'b'))
  search.begin({ nodeId: 'b', offset: 0 })
  search.edit('apple')
  search.confirm()
  await vi.runAllTimersAsync()

  expect(search.session.getSnapshot().count?.total).toBe(5)

  search.recordOpenedFold('old-fold')
  search.update(scoped('c', 'd'))

  expect(search.session.getSnapshot()).toMatchObject({ visible: false, confirmed: 'apple' })
  expect(search.takeFoldsToClose(new Set())).toEqual([])

  search.begin({ nodeId: 'd', offset: 0 })
  await vi.runAllTimersAsync()

  expect(search.session.getSnapshot().count?.total).toBe(2)
})

// @requirement PRODUCT.md §20.2.26
// @requirement PRODUCT.md §20.2.31
it('closes Find whenever a keyword view opens, replaces another or closes, even at the same Tree location', async () => {
  const { store, state } = await setup(1, false, ['apple', 'Carol'])
  const find = async () => {
    store.search.begin(store.searchOrigin(0))
    store.search.edit('apple')
    store.search.confirm()
    await vi.runAllTimersAsync()
  }
  const visible = () => store.search.session.getSnapshot().visible
  store.applyFold('open', 'c')
  await find()
  store.search.navigate({ nodeId: 'a', offset: 6 }, 1, 1)
  await vi.runAllTimersAsync()
  store.selectNode('d', 0)

  // Find opened `a` to reveal `b`; the user's own fold is `c`.
  expect(state().expansion.expandedIds).toEqual(new Set(['a', 'c']))
  expect(visible()).toBe(true)

  // At the root, opening a keyword view keeps the Tree location, so only the presentation changes.
  store.openKeyword('apple')

  expect(state().location.currentParentId).toBeNull()
  expect(visible()).toBe(false)
  expect(state().expansion.expandedIds).toEqual(new Set(['c']))

  await find()
  store.selectNode(store.getVisibleRows().at(-1)!.node.id, 0)

  expect(visible()).toBe(true)
  expect(state().expansion.expandedIds).toEqual(new Set(['c']))

  store.openKeyword('carol')

  expect(state().keywordView?.key).toBe('carol')
  expect(state().location.currentParentId).toBeNull()
  expect(visible()).toBe(false)

  await find()

  expect(visible()).toBe(true)

  store.leave()

  expect(state().keywordView).toBeUndefined()
  expect(state().location.currentParentId).toBeNull()
  expect(visible()).toBe(false)
  expect(state().expansion.expandedIds).toEqual(new Set(['c']))
})

it('advances from the actual match when its caret snaps to the start of a combining grapheme', async () => {
  const { store, state } = await setup()
  store.editText('a', 'a\u0301b\u0301')
  store.search.begin({ nodeId: 'a', offset: 0 })
  store.search.edit('\u0301')
  store.search.confirm()
  await vi.runAllTimersAsync()

  expect(store.search.getResult()?.destination).toMatchObject({ nodeId: 'a', start: 1, caret: 0 })

  store.search.navigate({ nodeId: 'a', offset: state().focus.cursor }, 1, 1)
  await vi.runAllTimersAsync()

  expect(store.search.getResult()?.destination).toMatchObject({ nodeId: 'a', start: 3, caret: 2 })
  expect(state().focus.cursor).toBe(2)

  // A manual caret selection starts before the accent again.
  store.selectNode('a', 2)
  store.search.navigate({ nodeId: 'a', offset: state().focus.cursor }, 1, 1)
  await vi.runAllTimersAsync()

  expect(store.search.getResult()?.destination).toMatchObject({ nodeId: 'a', start: 3, caret: 2 })
})

// @requirement PRODUCT.md §20.2.26
it('repeats from the live caret when it differs from the last Find arrival', async () => {
  const { store, state } = await setup()
  store.search.begin(store.searchOrigin(0))
  store.search.edit('apple')
  store.search.confirm()
  await vi.runAllTimersAsync()
  expect(state().focus).toMatchObject({ nodeId: 'a', cursor: 6 })

  const onJump = vi.fn()
  store.search.onJump(onJump)

  store.search.navigate(store.searchOrigin(2), 1, 1)
  await vi.runAllTimersAsync()

  expect(state().focus).toMatchObject({ nodeId: 'a', cursor: 6 })
  expect(onJump).toHaveBeenCalledOnce()
})

it('applies every identical queued repeat and then accepts another jump', async () => {
  const { store, state } = await setup()
  const origin = { nodeId: 'a', offset: 0 }

  store.search.begin(origin)
  store.search.edit('apple')
  store.search.confirm()
  store.search.navigate(origin, 1, 1)
  store.search.navigate(origin, 1, 1)
  await vi.runAllTimersAsync()

  expect(state().location.selectedNodeId).toBe('c')

  store.search.navigate({ nodeId: 'c', offset: 0 }, 1, 1)
  await vi.runAllTimersAsync()

  expect(state().location.selectedNodeId).toBe('d')
})

it('serializes rapid jumps started after confirmation has already finished', async () => {
  const { store, state } = await setup()
  store.search.begin({ nodeId: 'a', offset: 0 })
  store.search.edit('apple')
  store.search.confirm()
  await vi.runAllTimersAsync()
  const origin = { nodeId: 'a', offset: state().focus.cursor }

  store.search.navigate(origin, 1, 1)
  store.search.navigate(origin, 1, 1)
  await vi.runAllTimersAsync()

  expect(state().location.selectedNodeId).toBe('c')
  expect(store.search.getResult()?.destination?.nodeId).toBe('c')
})

it('drops queued jumps when their origin is missing before a new valid jump', async () => {
  const { store, state } = await setup()
  const origin = { nodeId: 'a', offset: 0 }
  store.search.begin({ nodeId: 'missing', offset: 0 })
  store.search.edit('apple')
  store.search.confirm()
  store.search.navigate(origin, 1, 1)
  store.search.navigate(origin, 1, 1)
  await vi.runAllTimersAsync()
  expect(store.search.getResult()?.missingOrigin).toBe(true)

  store.search.navigate(origin, 1, 1)
  await vi.runAllTimersAsync()

  expect(state().focus).toMatchObject({ nodeId: 'a', cursor: 6 })
})

it.each(['begin', 'hide'] as const)('clears the old navigation result on %s', async (action) => {
  const { store } = await setup()
  store.search.begin({ nodeId: 'a', offset: 0 })
  store.search.edit('apple')
  store.search.confirm()
  await vi.runAllTimersAsync()

  expect(store.search.getResult()?.destination).toBeDefined()

  if (action === 'begin') store.search.begin({ nodeId: 'a', offset: 6 })
  else store.disposeSearch()

  expect(store.search.getResult()).toBeUndefined()
})

it('preserves pending navigation on an unchanged publication and fold ownership on an in-scope edit', async () => {
  const { state } = await setup()
  const apply = vi.fn()
  const search = new EditorSearch(apply)
  const base = state()
  search.update(base)
  search.begin({ nodeId: 'a', offset: 0 })
  search.edit('apple')
  search.confirm()
  await vi.runAllTimersAsync()
  apply.mockClear()

  search.navigate({ nodeId: 'a', offset: 6 }, 1, 1)
  search.update(base)
  await vi.runAllTimersAsync()

  expect(apply).toHaveBeenCalledOnce()
  expect(apply.mock.calls[0]?.[0]).toMatchObject({ nodeId: 'b' })

  search.recordOpenedFold('a')
  search.update({
    ...base,
    document: { roots: base.document.roots.map((node) => ({ ...node, text: `${node.text}!` })) },
  })

  expect(search.takeFoldsToClose(new Set())).toEqual(['a'])
})

it('keeps different repeat counts distinct while navigation is pending', async () => {
  const { store, state } = await setup()
  const origin = { nodeId: 'a', offset: 0 }

  store.search.begin(origin)
  store.search.edit('apple')
  store.search.confirm()
  store.search.navigate(origin, 1, 1)
  store.search.navigate(origin, 1, 2)
  await vi.runAllTimersAsync()

  expect(state().location.selectedNodeId).toBe('d')
})

it('preserves every destination in a mixed queue of rapid jumps', async () => {
  const { store, state } = await setup()
  const origin = { nodeId: 'a', offset: 0 }
  let previous = state().focus
  const destinations: [string, number][] = []
  const unsubscribe = store.subscribe(() => {
    const focus = state().focus
    if (focus !== previous) destinations.push([focus.nodeId, focus.cursor])
    previous = focus
  })

  store.search.begin(origin)
  store.search.edit('apple')
  store.search.confirm()
  store.search.navigate(origin, 1, 1)
  store.search.navigate(origin, -1, 1)
  store.search.navigate(origin, 1, 2)
  store.search.navigate(origin, -1, 1)
  await vi.runAllTimersAsync()
  unsubscribe()

  expect(destinations).toEqual([
    ['a', 6],
    ['b', 0],
    ['a', 6],
    ['c', 0],
    ['b', 0],
  ])
})

it('releases scheduled corpus work when manual input interrupts navigation', async () => {
  const { state } = await setup(2000)
  const apply = vi.fn()
  const search = new EditorSearch(apply)
  search.update(state())
  search.begin({ nodeId: 'a', offset: 0 })
  search.edit('apple')
  search.confirm()
  await vi.runAllTimersAsync()
  apply.mockClear()

  // The first jump retained the positions near `a`; a distant origin needs a scan.
  search.navigate({ nodeId: 'b-1000', offset: 0 }, 1, 1500)

  expect(vi.getTimerCount()).toBe(1)

  search.interruptNavigation()

  expect(vi.getTimerCount()).toBe(0)

  await vi.runAllTimersAsync()

  expect(apply).not.toHaveBeenCalled()
})

it('confirms backward through the editor from the captured caret', async () => {
  const { store, state } = await setup()
  store.search.begin({ nodeId: 'a', offset: 6 })
  store.search.edit('apple')

  store.search.confirm(-1)
  await vi.runAllTimersAsync()

  expect(state().focus).toMatchObject({ nodeId: 'a', cursor: 0 })
  expect(store.search.getResult()).toMatchObject({ destination: { nodeId: 'a', start: 0 } })
})

it('transfers recursive Tree fold ownership only for descendants', async () => {
  const { store, state } = await setup(1, true)
  const origin = { nodeId: 'a', offset: 0 }
  store.search.begin(origin)
  store.search.edit('apple')
  store.search.confirm()
  store.search.navigate(origin, 1, 2)
  await vi.runAllTimersAsync()
  store.search.navigate({ nodeId: 'nested', offset: 0 }, 1, 2)
  await vi.runAllTimersAsync()

  expect(state().expansion.expandedIds).toEqual(new Set(['a', 'b', 'c']))

  store.applyFold('open-recursive', 'a')
  store.search.navigate({ nodeId: 'd', offset: 0 }, -1, 1)
  await vi.runAllTimersAsync()
  store.hideSearch()

  expect(state().expansion.expandedIds).toEqual(new Set(['a', 'b']))
  store.hideSearch()

  expect(state().expansion.expandedIds).toEqual(new Set(['a', 'b']))
})

it('serializes navigation, reveals only ancestors and cleans search-owned folds', async () => {
  const { store, state } = await setup()

  store.search.begin({ nodeId: 'a', offset: 0 })
  store.search.edit('apple')
  await vi.runAllTimersAsync()

  expect(store.search.session.getSnapshot().count?.total).toBe(5)
  expect(state().expansion.expandedIds.size).toBe(0)

  store.search.confirm()
  store.search.navigate({ nodeId: 'a', offset: 0 }, 1, 1)
  await vi.runAllTimersAsync()

  expect(state().location.selectedNodeId).toBe('b')
  expect(state().expansion.expandedIds).toEqual(new Set(['a']))

  store.search.navigate({ nodeId: 'b', offset: 0 }, 1, 2)
  await vi.runAllTimersAsync()

  expect(state().location.selectedNodeId).toBe('d')

  store.hideSearch()

  expect(state().expansion.expandedIds).toEqual(new Set(['c']))
  expect(store.search.session.getSnapshot()).toMatchObject({ confirmed: 'apple', visible: false })
})

it('resolves a reveal without publishing or mutating the supplied view', async () => {
  const { state } = await setup()
  const before = state()
  const apply = vi.fn()
  const search = new EditorSearch(apply)
  const destination = { nodeId: 'b', start: 0, end: 5, caret: 0 }

  const view = search.revealView(before, destination)

  expect(view).toMatchObject({
    kind: 'tree',
    location: { currentParentId: null, selectedNodeId: 'b' },
    focus: { nodeId: 'b', cursor: 0, revealLine: true },
    expansion: { expandedIds: new Set(['a']) },
  })
  expect(view?.focus).not.toHaveProperty('token')
  expect(state()).toBe(before)
  expect(before.expansion.expandedIds.size).toBe(0)
  expect(apply).not.toHaveBeenCalled()

  expect(search.revealView(before, { ...destination, nodeId: 'missing' })).toBeUndefined()
  expect(search.takeFoldsToClose(new Set())).toEqual(['a'])
})

it('disposes search without closing its revealed folds or publishing a new editor view', async () => {
  const { store, state } = await setup()
  store.search.begin({ nodeId: 'a', offset: 0 })
  store.search.edit('apple')
  store.search.confirm()
  store.search.navigate({ nodeId: 'a', offset: 0 }, 1, 1)
  await vi.runAllTimersAsync()
  const before = state()
  const publish = vi.fn()
  const unsubscribe = store.subscribe(publish)

  store.disposeSearch()
  await vi.runAllTimersAsync()

  expect(state()).toBe(before)
  expect(state().expansion.expandedIds).toEqual(new Set(['a']))
  expect(store.search.session.getSnapshot().visible).toBe(false)
  expect(publish).not.toHaveBeenCalled()
  unsubscribe()
})

// @requirement PRODUCT.md §20.2.31
it('saves search-opened folds as Escape would leave them while they stay open on screen', async () => {
  const { store, services, state } = await setup()
  store.search.begin({ nodeId: 'a', offset: 0 })
  store.search.edit('apple')
  store.search.confirm()
  store.search.navigate({ nodeId: 'a', offset: 0 }, 1, 1)
  await vi.runAllTimersAsync()
  store.search.navigate({ nodeId: 'b', offset: 0 }, 1, 2)
  await vi.runAllTimersAsync()

  await store.flushPersistence()

  expect(state().location.selectedNodeId).toBe('d')
  expect(state().expansion.expandedIds).toEqual(new Set(['a', 'c']))
  expect(vi.mocked(services.save).mock.lastCall![0].view?.expandedIds).toEqual(['c'])

  store.applyFold('open', 'a')
  store.selectNode('d', 0)
  await store.flushPersistence()

  // An explicit fold command makes the branch the user's own choice.
  expect(vi.mocked(services.save).mock.lastCall![0].view?.expandedIds).toEqual(['a', 'c'])
})

// @requirement PRODUCT.md §20.2.31
it.each(['enter', 'agenda'] as const)(
  'closes search-opened folds as Escape does when %s closes search',
  async (action) => {
    const { store, state } = await setup()
    store.search.begin({ nodeId: 'a', offset: 0 })
    store.search.edit('apple')
    store.search.confirm()
    store.search.navigate({ nodeId: 'a', offset: 0 }, 1, 1)
    await vi.runAllTimersAsync()
    store.search.navigate({ nodeId: 'b', offset: 0 }, 1, 2)
    await vi.runAllTimersAsync()

    expect(state().expansion.expandedIds).toEqual(new Set(['a', 'c']))

    if (action === 'enter') store.enter()
    else store.openAgenda()

    expect(store.search.session.getSnapshot().visible).toBe(false)
    expect(state().expansion.expandedIds).toEqual(new Set(['c']))

    if (action === 'enter') store.leave()
    else store.closeAgenda()

    expect(state().expansion.expandedIds).toEqual(new Set(['c']))
  },
)

// @requirement PRODUCT.md §20.2.31
it('keeps search folds on screen after a text click, out of saves until a location change closes them', async () => {
  const { store, services, state } = await setup()
  store.search.begin({ nodeId: 'a', offset: 0 })
  store.search.edit('apple')
  store.search.confirm()
  store.search.navigate({ nodeId: 'a', offset: 0 }, 1, 1)
  await vi.runAllTimersAsync()
  store.search.navigate({ nodeId: 'b', offset: 0 }, 1, 2)
  await vi.runAllTimersAsync()

  store.hideSearchAtPointer()
  store.selectNode('b', 0)
  await store.flushPersistence()

  expect(store.search.session.getSnapshot().visible).toBe(false)
  expect(state().expansion.expandedIds).toEqual(new Set(['a', 'c']))
  expect(vi.mocked(services.save).mock.lastCall![0].view?.expandedIds).toEqual(['a'])

  store.enter()

  expect(state().expansion.expandedIds).toEqual(new Set(['a']))
})

// @requirement PRODUCT.md §20.2.31
it('closes search folds in the view a star change leaves before the starred view copies it', async () => {
  vi.useFakeTimers()
  const save = vi.fn<EditorServices['save']>(async () => undefined)
  const branch = (id: string) => ({ id, text: id, children: [{ id: `${id}1`, text: 'needle', children: [] }] })
  const store = new EditorStore(
    {
      load: async () => ({
        version: 1,
        document: { roots: [{ id: 'p', text: 'project', children: [branch('x'), branch('y')] }] },
        location: { currentParentId: 'p', selectedNodeId: 'x' },
      }),
      save,
      readClipboard: async () => ({ kind: 'text', text: '' }),
      writeAttachment: async () => undefined,
      cleanupAttachments: async () => undefined,
    },
    () => 'new',
  )
  await store.initialize()
  const state = () => store.getSnapshot() as ReadySnapshot
  store.search.begin({ nodeId: 'p', offset: 0 })
  store.search.edit('needle')
  store.search.confirm()
  await vi.runAllTimersAsync()
  store.search.navigate({ nodeId: 'x1', offset: 0 }, 1, 1)
  await vi.runAllTimersAsync()
  store.selectNode('p', 0)

  expect(state().expansion.expandedIds).toEqual(new Set(['x', 'y']))

  store.toggleStarNode()
  await store.flushPersistence()

  expect(state().expansion.viewOwnerId).toBe('p')
  expect(state().expansion.expandedIds).toEqual(new Set())
  expect(store.search.session.getSnapshot().visible).toBe(true)
  const view = save.mock.lastCall![0].view
  expect(view?.expandedIds).toEqual([])
  expect(Object.values(view?.starredExpandedIds ?? {}).flat()).toEqual([])
})

// @requirement PRODUCT.md §20.2.31
it('closes the search-opened node a user enters, as Escape would before entering', async () => {
  const { store, services, state } = await setup(1, true)
  store.search.begin({ nodeId: 'a', offset: 0 })
  store.search.edit('apple')
  store.search.confirm()
  await vi.runAllTimersAsync()
  store.search.navigate({ nodeId: 'a', offset: 6 }, 1, 2)
  await vi.runAllTimersAsync()

  expect(state().location.selectedNodeId).toBe('nested')
  expect(state().expansion.expandedIds).toEqual(new Set(['a', 'b']))

  store.selectNode('b', 0)
  store.enter()
  await store.flushPersistence()

  expect(state().location.currentParentId).toBe('b')
  expect(state().expansion.expandedIds).toEqual(new Set(['a']))
  expect(vi.mocked(services.save).mock.lastCall![0].view?.expandedIds).toEqual(['a'])
})

it('keeps a fold the user took over from search when a location change closes search', async () => {
  const { store, state } = await setup()
  store.search.begin({ nodeId: 'a', offset: 0 })
  store.search.edit('apple')
  store.search.confirm()
  store.search.navigate({ nodeId: 'a', offset: 0 }, 1, 1)
  await vi.runAllTimersAsync()
  store.search.navigate({ nodeId: 'b', offset: 0 }, 1, 2)
  await vi.runAllTimersAsync()
  store.applyFold('open', 'a')

  store.enter()

  expect(state().expansion.expandedIds).toEqual(new Set(['a', 'c']))
})

it('derives the saved expansion from Tree search folds only', async () => {
  const { state } = await setup()
  const search = new EditorSearch(vi.fn())
  const tree: ReadySnapshot = {
    ...state(),
    expansion: { ...state().expansion, expandedIds: new Set(['a', 'c']) },
    location: { currentParentId: null, selectedNodeId: 'd' },
  }
  search.update(tree)

  expect(search.persistentExpansion(tree)).toBe(tree.expansion)

  search.recordOpenedFold('a')
  search.recordOpenedFold('c')

  expect(search.persistentExpansion(tree).expandedIds).toEqual(new Set(['c']))
  expect(tree.expansion.expandedIds).toEqual(new Set(['a', 'c']))

  search.recordOpenedFold('d')
  search.manualFold('a')

  expect(search.persistentExpansion(tree).expandedIds).toEqual(new Set(['a', 'c']))
  // A location the runtime has not corrected yet keeps no path instead of throwing.
  expect(
    search.persistentExpansion({ ...tree, location: { currentParentId: null, selectedNodeId: 'missing' } }).expandedIds,
  ).toEqual(new Set(['a']))
})

// @requirement PRODUCT.md §20.2.31
it('leaves the folds of a view that replaced the searched view before publication alone', async () => {
  const { state } = await setup()
  const search = new EditorSearch(vi.fn())
  const previous: ReadySnapshot = { ...state(), expansion: { ...state().expansion, expandedIds: new Set(['a']) } }
  search.update(previous)
  search.recordOpenedFold('a')
  const next: ReadySnapshot = {
    ...previous,
    location: { currentParentId: 'c', selectedNodeId: 'd' },
    expansion: { ...previous.expansion, viewOwnerId: 'c', expandedIds: new Set(['a']) },
  }

  search.closeFoldsLeavingScope(next, previous)

  expect(next.expansion.expandedIds).toEqual(new Set(['a']))
})

// @requirement PRODUCT.md §20.2.31
it('releases search folds when a restored expansion view takes over the same location', async () => {
  const { state } = await setup(1, true)
  const search = new EditorSearch(vi.fn())
  const before: ReadySnapshot = {
    ...state(),
    location: { currentParentId: 'a', selectedNodeId: 'a' },
  }
  search.update(before)
  const reveal = search.revealView(before, { nodeId: 'nested', start: 0, end: 5, caret: 0 })
  if (reveal?.kind !== 'tree') throw new Error('Expected a Tree search reveal')
  const previous = { ...before, expansion: reveal.expansion }
  search.update(previous)
  const next: ReadySnapshot = {
    ...previous,
    document: { roots: previous.document.roots.map((root) => (root.id === 'a' ? { ...root, starred: true } : root)) },
    expansion: {
      viewOwnerId: 'a',
      expandedIds: new Set(['b']),
      otherViews: new Map([[null, new Set<string>()]]),
    },
  }

  search.closeFoldsLeavingScope(next, previous)
  search.update(next)

  expect(search.persistentExpansion(next)).toBe(next.expansion)
  expect(search.hideView(next)).toBeUndefined()
})

// @requirement PRODUCT.md §20.2.31
it('closes Find without a save when every search fold shows the selection, and the kept fold is the user’s', async () => {
  const { store, services, state } = await setup()
  store.search.begin({ nodeId: 'a', offset: 0 })
  store.search.edit('apple')
  store.search.confirm()
  await vi.runAllTimersAsync()
  store.search.navigate({ nodeId: 'a', offset: 6 }, 1, 1)
  await vi.runAllTimersAsync()
  await store.flushPersistence()
  vi.mocked(services.save).mockClear()

  expect(state().location.selectedNodeId).toBe('b')
  expect(state().expansion.expandedIds).toEqual(new Set(['a']))

  store.hideSearch()
  await vi.runAllTimersAsync()

  expect(state().expansion.expandedIds).toEqual(new Set(['a']))
  expect(services.save).not.toHaveBeenCalled()

  store.selectNode('c', 0)
  await store.flushPersistence()

  expect(vi.mocked(services.save).mock.lastCall![0].view?.expandedIds).toEqual(['a'])
})

// @requirement PRODUCT.md §20.2.31
it('keeps search folds open while text edits change the document', async () => {
  const { store, state } = await setup()
  store.search.begin({ nodeId: 'a', offset: 0 })
  store.search.edit('apple')
  store.search.confirm()
  store.search.navigate({ nodeId: 'a', offset: 0 }, 1, 1)
  await vi.runAllTimersAsync()
  store.search.navigate({ nodeId: 'b', offset: 0 }, 1, 2)
  await vi.runAllTimersAsync()

  expect(state().expansion.expandedIds).toEqual(new Set(['a', 'c']))

  store.editText('d', 'apple pie')

  expect(state().expansion.expandedIds).toEqual(new Set(['a', 'c']))
  expect(store.search.session.getSnapshot().visible).toBe(true)
})

it('does not save query entry and preserves only confirmed recall across presentation changes', async () => {
  const { store, services, state } = await setup()

  store.search.begin({ nodeId: 'a', offset: 0 })
  store.search.edit('apple')
  await vi.runAllTimersAsync()

  expect(services.save).not.toHaveBeenCalled()

  store.search.confirm()
  await vi.runAllTimersAsync()

  store.search.begin({ nodeId: 'a', offset: 0 })
  store.search.edit('draft')
  store.openAgenda()

  expect(store.search.session.getSnapshot()).toMatchObject({ confirmed: 'apple', visible: false })

  store.closeAgenda()
  store.search.begin({ nodeId: state().location.selectedNodeId, offset: 0 })

  expect(store.search.session.getSnapshot().draft).toBe('apple')
})

it('invalidates pending destinations after editing and keeps manual fold choices', async () => {
  const { store, state } = await setup()

  store.search.begin({ nodeId: 'a', offset: 0 })
  store.search.edit('apple')
  store.search.confirm()
  store.editText('a', 'changed')
  await vi.runAllTimersAsync()

  expect(state().location.selectedNodeId).toBe('a')
  expect(store.search.session.getSnapshot().count?.total).toBe(3)

  store.search.navigate({ nodeId: 'a', offset: 0 }, 1, 1)
  await vi.runAllTimersAsync()

  store.toggleExpansion('a')
  store.toggleExpansion('a')
  store.search.navigate({ nodeId: 'a', offset: 0 }, 1, 3)
  await vi.runAllTimersAsync()

  store.hideSearch()

  expect(state().expansion.expandedIds.has('a')).toBe(true)
})

it('keeps a newer manual selection authoritative over a pending search jump', async () => {
  const { store, state } = await setup()

  store.search.begin({ nodeId: 'a', offset: 0 })
  store.search.edit('apple')
  store.search.confirm()
  store.search.navigate({ nodeId: 'a', offset: 0 }, 1, 1)
  store.selectNode('c', 0)
  await vi.runAllTimersAsync()

  expect(state().location.selectedNodeId).toBe('c')
  expect(state().focus?.cursor).toBe(0)
  expect(store.search.session.getSnapshot()).toMatchObject({ confirmed: 'apple', visible: true })

  store.search.navigate({ nodeId: 'c', offset: 0 }, 1, 1)
  await vi.runAllTimersAsync()

  expect(state().location.selectedNodeId).toBe('d')
})

it('recounts structural deletion, split, join and history before navigating current text', async () => {
  const { store, state } = await setup()

  store.search.begin({ nodeId: 'a', offset: 0 })
  store.search.edit('apple')
  store.search.confirm()
  store.deleteSelected() // Removes a and its folded child while confirmation is pending.
  await vi.runAllTimersAsync()

  expect(state().location.selectedNodeId).toBe('c')
  expect(store.search.session.getSnapshot().count?.total).toBe(2)

  store.undo()
  await vi.runAllTimersAsync()

  expect(store.search.session.getSnapshot().count?.total).toBe(5)

  store.redo()
  await vi.runAllTimersAsync()

  expect(store.search.session.getSnapshot().count?.total).toBe(2)

  store.undo()
  store.selectNode('a', 2)
  store.createSiblingOrFirstChild(2)
  await vi.runAllTimersAsync()

  expect(store.search.session.getSnapshot().count?.total).toBe(4)

  store.selectNode('a', 0)

  expect(store.joinNodes({ count: 2 })).toBe(true)

  await vi.runAllTimersAsync()

  expect(store.search.session.getSnapshot().count?.total).toBe(5)

  store.search.navigate({ nodeId: 'a', offset: 0 }, 1, 1)
  await vi.runAllTimersAsync()

  expect(state().focus).toMatchObject({ nodeId: 'a', cursor: 6 })
})

it('replaces scope after subtree moves and retains recall through Undo and Redo', async () => {
  const { store, state } = await setup()

  store.enter()
  store.search.begin({ nodeId: 'b', offset: 0 })
  store.search.edit('apple')
  store.search.confirm()
  await vi.runAllTimersAsync()

  expect(store.search.session.getSnapshot().count?.total).toBe(3)
  expect(store.moveNodeToParent('c', 'a', 1)).toBe(true)

  await vi.runAllTimersAsync()

  expect(store.search.session.getSnapshot().count?.total).toBe(5)
  expect(store.moveNodeToParent('c', null, 1)).toBe(true)
  expect(store.search.session.getSnapshot()).toMatchObject({ confirmed: 'apple', visible: false })
  expect(state().location.currentParentId).toBeNull()

  store.undo()
  store.redo()
  store.search.begin({ nodeId: 'c', offset: 0 })
  await vi.runAllTimersAsync()

  expect(store.search.session.getSnapshot()).toMatchObject({ draft: 'apple', count: { total: 5 } })
})

it('serializes alternating rapid jumps and discards the remaining queue on mutation', async () => {
  const { store, state } = await setup()
  const origin = { nodeId: 'a', offset: 0 }

  store.search.begin(origin)
  store.search.edit('apple')
  store.search.confirm()
  store.search.navigate(origin, 1, 3)
  store.search.navigate(origin, -1, 2)
  await vi.runAllTimersAsync()

  expect(state().focus).toMatchObject({ nodeId: 'b', cursor: 0 })

  store.search.navigate({ nodeId: 'b', offset: 0 }, 1, 1)
  store.search.navigate({ nodeId: 'b', offset: 0 }, -1, 1)
  store.editText('b', 'pear')
  await vi.runAllTimersAsync()

  expect(state().location.selectedNodeId).toBe('b')
  expect(store.search.session.getSnapshot().count?.total).toBe(4)
})

it('refines pending scans and rejects destinations in a removed large folded branch', async () => {
  const { store, state } = await setup(2000)

  store.search.begin({ nodeId: 'a', offset: 0 })
  store.search.edit('absent phrase')
  await vi.advanceTimersToNextTimerAsync()

  store.search.edit('apple')
  store.search.confirm()
  store.search.navigate({ nodeId: 'a', offset: 0 }, 1, 1500)
  store.deleteSelected()
  await vi.runAllTimersAsync()

  expect(store.search.session.getSnapshot().count).toEqual({ kind: 'count', total: 2, capped: false })
  expect(state().location.selectedNodeId).toBe('c')

  store.undo()
  await vi.runAllTimersAsync()

  expect(store.search.session.getSnapshot().count).toEqual({ kind: 'count', total: 100, capped: true })

  store.search.navigate({ nodeId: 'a', offset: 0 }, 1, 1500)
  await vi.runAllTimersAsync()

  expect(state().location.selectedNodeId).toBe('b-1498')
})
