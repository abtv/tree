import { describe, expect, it, vi } from 'vitest'
import type { NodeResult as SearchResult } from '../application/node-result'
import { GlobalSearchSession, startsSearchGroup } from './global-search-session'

const initial: readonly SearchResult[] = [
  { id: 'first', text: 'First', path: null },
  { id: 'second', text: 'Second', path: null },
]

function fixture() {
  const requests: {
    query: string
    publish: (items: readonly SearchResult[]) => void
    cancel: ReturnType<typeof vi.fn>
  }[] = []
  const source = {
    initial: vi.fn(() => initial),
    search: vi.fn((query: string, publish: (items: readonly SearchResult[]) => void) => {
      const cancel = vi.fn()
      requests.push({ query, publish, cancel })
      return cancel
    }),
  }
  const session = new GlobalSearchSession(source)
  session.open()
  return { session, source, requests }
}

describe('global Search session', () => {
  // @requirement PRODUCT.md §20.14.7
  it('hands over where the query first matches a chosen node', () => {
    const { session, requests } = fixture()
    session.edit('note')
    requests[0]!.publish([{ id: 'a', text: 'First note', path: 'Project', parentId: 'parent', firstMatch: 6 }])

    expect(session.takeResult(0)).toEqual({ id: 'a', kind: 'node', firstMatch: 6 })
  })

  it('reuses the completed result list and selection when only repeated terms or spacing change', () => {
    const { session, requests } = fixture()
    session.edit('#al')
    requests[0]!.publish(initial)
    session.moveResult(1)
    const original = session.getSnapshot()

    session.edit('#al  #al ')

    expect(requests).toHaveLength(1)
    expect(session.getSnapshot()).toMatchObject({ completedQuery: '#al  #al ', selected: 1, pending: false })
    expect(session.getSnapshot().items).toBe(original.items)

    session.edit('#alex')

    expect(requests.map(({ query }) => query)).toEqual(['#al', '#alex'])
    expect(session.getSnapshot()).toMatchObject({ query: '#alex', pending: true })
  })

  it('keeps a reused pending search current until its results arrive', () => {
    const { session, requests } = fixture()
    session.edit('al')

    session.edit('al ')

    expect(session.getSnapshot()).toMatchObject({ query: 'al ', completedQuery: '', pending: true })

    requests[0]!.publish(initial)

    expect(requests).toHaveLength(1)
    expect(session.getSnapshot()).toMatchObject({ completedQuery: 'al ', items: initial, pending: false })
  })

  it.each(['s', 'se', 'second', '😀'])(
    'keeps completed results while refining to %s and forbids stale selection until replacement',
    (query) => {
      const { session, requests } = fixture()
      session.edit('first')
      requests[0]!.publish(initial)
      session.moveResult(1)

      session.edit(query)
      session.moveResult(1)

      expect(requests[0]!.cancel).toHaveBeenCalledOnce()
      expect(session.getSnapshot()).toMatchObject({
        query,
        completedQuery: 'first',
        items: initial,
        pending: true,
        selected: 1,
      })
      expect(session.takeResult()).toBeUndefined()

      requests[0]!.publish([])

      expect(session.getSnapshot().pending).toBe(true)
      expect(session.getSnapshot().items).toBe(initial)

      requests[1]!.publish([initial[1]!])

      expect(session.getSnapshot()).toMatchObject({
        completedQuery: query,
        items: [initial[1]],
        pending: false,
        selected: 0,
      })
      expect(session.takeResult()).toEqual({ id: 'second', kind: 'node' })
      expect(session.getSnapshot().items).toBeUndefined()
    },
  )

  it('cancels clear, close and reopen without allowing old callbacks to revive the session', () => {
    const { session, requests } = fixture()
    session.edit('first')

    session.edit('')
    requests[0]!.publish([])

    expect(session.getSnapshot()).toMatchObject({ query: '', completedQuery: '', items: initial, pending: false })

    session.edit('second')
    expect(session.close()).toBe(true)
    expect(session.close()).toBe(false)
    requests[1]!.publish(initial)

    expect(session.getSnapshot().items).toBeUndefined()
    expect(requests[1]!.cancel).toHaveBeenCalledOnce()

    session.open()
    requests[1]!.publish([])

    expect(session.getSnapshot()).toMatchObject({ query: '', items: initial, pending: false, selected: 0 })
  })

  it('makes cleared results selectable in one transition and keeps a resulting dismissal closed', () => {
    const { session, requests } = fixture()
    session.edit('second')
    requests[0]!.publish([initial[1]!])
    const visited: string[] = []
    session.subscribe(() => {
      const state = session.getSnapshot()
      if (state.items && state.query === '' && !state.pending && visited.length === 0) {
        const chosen = session.takeResult()
        if (chosen && 'id' in chosen) visited.push(chosen.id)
      }
    })

    session.edit('')

    expect(visited).toEqual(['first'])
    expect(session.getSnapshot().items).toBeUndefined()
  })

  it('starts only the current search when a pending-state subscriber replaces the query', () => {
    const { session, requests } = fixture()
    session.subscribe(() => {
      if (session.getSnapshot().query === 'old') session.edit('new')
    })

    session.edit('old')
    session.close()

    expect(requests.map(({ query }) => query)).toEqual(['new'])
    expect(requests[0]!.cancel).toHaveBeenCalledOnce()
  })

  it('retains the newer cancellation handle when a search completes during startup', () => {
    const { session, source, requests } = fixture()
    const cancelOld = vi.fn()
    source.search.mockImplementationOnce((_query, publish) => {
      publish([])
      return cancelOld
    })
    session.subscribe(() => {
      if (session.getSnapshot().completedQuery === 'old' && !session.getSnapshot().pending) session.edit('new')
    })

    session.edit('old')
    session.close()

    expect(cancelOld).toHaveBeenCalledOnce()
    expect(requests[0]!.cancel).toHaveBeenCalledOnce()
  })

  it.each([undefined, 1])('closes before a buffered edit can refresh the document (index=%s)', (index) => {
    const { session, source } = fixture()
    session.moveResult(-1)

    const destination = session.takeResult(index)
    session.refresh()

    expect(destination).toEqual({ id: 'second', kind: 'node' })
    expect(source.search).not.toHaveBeenCalled()
    expect(session.getSnapshot().items).toBeUndefined()
  })

  it('refreshes the current query and rejects results from the old document', () => {
    const { session, requests } = fixture()
    session.edit('first')

    session.refresh()
    requests[0]!.publish(initial)

    expect(requests[0]!.cancel).toHaveBeenCalledOnce()
    expect(requests[1]!.query).toBe('first')
    expect(session.getSnapshot().pending).toBe(true)

    requests[1]!.publish([])

    expect(session.getSnapshot()).toMatchObject({ items: [], completedQuery: 'first', pending: false })
  })

  it('accepts synchronous no-match results without leaving pending work', () => {
    const { session, source } = fixture()
    source.search.mockImplementation((_query, publish) => {
      publish([])
      return vi.fn()
    })

    session.edit('ab')

    expect(session.getSnapshot()).toMatchObject({ query: 'ab', completedQuery: 'ab', items: [], pending: false })
    expect(session.takeResult()).toBeUndefined()

    session.edit('#unknown')

    expect(session.getSnapshot()).toMatchObject({ completedQuery: '#unknown', items: [], pending: false })
  })

  it('searches the committed text when composition ends', () => {
    const { session, requests } = fixture()
    session.beginComposition()

    expect(session.isComposing()).toBe(true)

    session.endComposition('作業')

    expect(session.isComposing()).toBe(false)
    expect(requests.map(({ query }) => query)).toEqual(['作業'])
  })

  it('drops the pending search when Search opens again', () => {
    const { session, requests } = fixture()
    session.edit('first')

    session.open()
    requests[0]!.publish([])

    expect(requests[0]!.cancel).toHaveBeenCalledOnce()
    expect(session.getSnapshot()).toMatchObject({ query: '', items: initial, pending: false })
  })

  it('ends composition with the session and ignores later input', () => {
    const { session, source } = fixture()
    session.beginComposition()

    session.close()
    session.endComposition('late')
    session.beginComposition()
    session.open()

    expect(session.isComposing()).toBe(false)
    expect(source.search).not.toHaveBeenCalled()
    session.beginComposition()
    session.close()
    expect(session.isComposing()).toBe(false)
    expect(session.getSnapshot().items).toBeUndefined()
  })

  it('refreshes the initial results of an empty query', () => {
    const { session, source } = fixture()
    const current = [initial[1]!]
    source.initial.mockReturnValue(current)

    session.refresh()

    expect(session.getSnapshot().items).toBe(current)
    expect(source.search).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §20.14.2
  it('starts a result group when the path or the parent changes', () => {
    const items = [
      { id: 'a', text: 'A', path: 'Work', parentId: 'one' },
      { id: 'b', text: 'B', path: 'Work', parentId: 'one' },
      { id: 'c', text: 'C', path: 'Work', parentId: 'two' },
      { id: 'd', text: 'D', path: 'Home', parentId: 'two' },
    ]

    expect(items.map((_, index) => startsSearchGroup(items, index))).toEqual([true, false, true, true])
  })

  it('publishes one current snapshot and releases subscriptions', () => {
    const { session } = fixture()
    const changed = vi.fn()
    const unsubscribe = session.subscribe(changed)

    session.moveResult(1)

    expect(changed).toHaveBeenCalledOnce()
    expect(session.getSnapshot().selected).toBe(1)

    unsubscribe()
    session.close()

    expect(changed).toHaveBeenCalledOnce()
  })
})
