// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditorStore } from '../application/editor-store'
import { createEditorStoreDouble } from './test/editor-store-double'
import { createRealStoreHarness } from './test/real-store-harness'
import { useScrollRestoration } from './use-scroll-restoration'

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function geometry(options: { top?: number; height?: number; heading?: boolean } = {}) {
  const row = document.createElement('div')
  row.dataset.nodeId = 'node'
  row.className = options.heading ? 'current-parent' : 'node-row'
  const list = document.createElement('div')
  list.className = 'node-list'
  list.append(row)
  document.body.append(list)
  const position = { top: options.top ?? 300, height: options.height ?? 40 }
  vi.spyOn(row, 'getBoundingClientRect').mockImplementation(
    () => ({ top: position.top, height: position.height, bottom: position.top + position.height }) as DOMRect,
  )
  vi.stubGlobal('scrollBy', (_x: number, y: number) => {
    position.top -= y
  })
  vi.stubGlobal('innerHeight', 500)
  return { row, position }
}

function resizeObserver() {
  let callback: ResizeObserverCallback | undefined
  const observed = new Set<Element>()
  let disconnected = false
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: ResizeObserverCallback) {
        callback = cb
      }
      observe(element: Element) {
        observed.add(element)
      }
      disconnect() {
        disconnected = true
        observed.clear()
      }
    },
  )
  return { observed, disconnected: () => disconnected, notify: () => act(() => callback?.([], {} as ResizeObserver)) }
}

describe('useScrollRestoration', () => {
  it('waits for ready, restores once, and keeps the saved row top while layout grows', async () => {
    const f = await createRealStoreHarness({ selectedRowTop: 80 }),
      g = geometry(),
      observer = resizeObserver()
    const { rerender } = renderHook(({ ready }) => useScrollRestoration(f.store, ready), {
      initialProps: { ready: false },
    })

    expect(g.position.top).toBe(300)

    rerender({ ready: true })

    expect(g.position.top).toBe(80)
    expect(observer.observed.has(document.documentElement)).toBe(true)

    g.position.top = 240

    observer.notify()

    expect(g.position.top).toBe(80)

    window.dispatchEvent(new Event('scroll'))
    await f.store.flushPersistence()

    expect(f.saves).toHaveLength(0)

    f.store.editText('node', 'changed')
    await f.store.flushPersistence()

    expect(f.saves.at(-1)).toMatchObject({ view: { selectedRowTop: 80 } })

    rerender({ ready: false })
    g.position.top = 200

    rerender({ ready: true })

    expect(g.position.top).toBe(200)
  })

  it.each([
    [900, 40, 460],
    [80, 700, 0],
    [0, 40, 0],
  ])('clamps saved top %s for row height %s to %s', async (top, height, expected) => {
    const f = await createRealStoreHarness({ selectedRowTop: top }),
      g = geometry({ height })
    renderHook(() => useScrollRestoration(f.store, true))

    expect(g.position.top).toBe(expected)
  })

  it('restores the current-parent heading when that is selected', async () => {
    const f = await createRealStoreHarness({
        selectedRowTop: 100,
        location: { currentParentId: 'node', selectedNodeId: 'node' },
      }),
      g = geometry({ heading: true })
    renderHook(() => useScrollRestoration(f.store, true))

    expect(g.position.top).toBe(100)
  })

  // @requirement PRODUCT.md §16.1.4
  // @requirement PRODUCT.md §27.6
  it('saves the notes heading even when a deleted heading comes first', async () => {
    const f = await createRealStoreHarness({
      location: { currentParentId: 'node', selectedNodeId: 'node' },
      services: { desktopWorkspace: true },
    })
    geometry({ heading: true, top: 40 })
    const viewport = document.createElement('div')
    viewport.className = 'scroll-viewport'
    document.body.append(viewport)
    viewport.append(geometry({ heading: true, top: 90 }).row.parentElement!)
    renderHook(() => useScrollRestoration(f.store, true))

    f.store.openArchive(0)
    f.store.setTabColumnWidth(200)
    await f.store.flushPersistence()

    expect(f.saves.at(-1)).toMatchObject({ view: { selectedRowTop: 90 } })
  })

  it('retains the pending measurement for a missing row and aligns when it appears', async () => {
    const f = await createRealStoreHarness({ selectedRowTop: 70 }),
      observer = resizeObserver()
    vi.stubGlobal('scrollBy', () => undefined)
    renderHook(() => useScrollRestoration(f.store, true))

    observer.notify()
    f.store.editText('node', 'changed')
    await f.store.flushPersistence()

    expect(f.saves.at(-1)).toMatchObject({ view: { selectedRowTop: 70 } })

    const g = geometry()

    observer.notify()

    expect(g.position.top).toBe(70)
  })

  // @requirement PRODUCT.md §2.1.1
  it('ignores line-number reflow without cancelling earlier changes or later scrolling', async () => {
    const f = await createRealStoreHarness()
    const g = geometry()
    const { rerender } = renderHook((numbers) => useScrollRestoration(f.store, true, numbers), {
      initialProps: true,
    })

    window.dispatchEvent(new Event('keydown'))
    rerender(false)
    window.dispatchEvent(new Event('scroll'))
    await f.store.flushPersistence()

    expect(f.saves).toHaveLength(0)

    window.dispatchEvent(new Event('wheel'))
    g.position.top = 160
    window.dispatchEvent(new Event('scroll'))
    rerender(true)
    await f.store.flushPersistence()

    expect(f.saves).toHaveLength(1)
    expect(f.saves[0]).toMatchObject({ view: { selectedRowTop: 160 } })
  })

  it.each(['wheel', 'keydown', 'pointerdown', 'touchstart'])(
    'stops realigning after %s and records subsequent user scrolling',
    async (event) => {
      const f = await createRealStoreHarness({ selectedRowTop: 80 }),
        g = geometry(),
        observer = resizeObserver()
      renderHook(() => useScrollRestoration(f.store, true))

      window.dispatchEvent(new Event(event))
      g.position.top = 230

      observer.notify()

      expect(g.position.top).toBe(230)

      window.dispatchEvent(new Event('scroll'))
      await f.store.flushPersistence()

      expect(f.saves.at(-1)).toMatchObject({ view: { selectedRowTop: 230 } })
    },
  )

  // A native menu command changes the place without a renderer input event (PRODUCT.md §27.6). Archive keeps
  // the notes place with the row position of the moment it opened, which was still the restored one.
  it.each([
    ['another node is selected', 'other', (store: EditorStore) => store.selectNode('other', 0), 230],
    ['Archive opens', 'node', (store: EditorStore) => store.openArchive(0), 80],
  ])('stops realigning when %s without user input', async (_, selected, change, saved) => {
    const f = await createRealStoreHarness({
        document: {
          roots: [
            { id: 'node', text: 'hello', children: [] },
            { id: 'other', text: 'world', children: [] },
          ],
        },
        selectedRowTop: 80,
        services: { desktopWorkspace: true },
      }),
      g = geometry(),
      observer = resizeObserver()
    renderHook(() => useScrollRestoration(f.store, true))
    g.row.dataset.nodeId = selected
    g.position.top = 230

    act(() => change(f.store))
    observer.notify()

    expect(g.position.top).toBe(230)

    f.store.setTabColumnWidth(200)
    await f.store.flushPersistence()

    expect(f.saves.at(-1)).toMatchObject({ view: { selectedRowTop: saved } })
  })

  it.each([-100, 900])('clamps a user-scrolled offscreen row at %s when saving', async (top) => {
    const f = await createRealStoreHarness(),
      g = geometry()
    vi.stubGlobal('ResizeObserver', undefined)
    renderHook(() => useScrollRestoration(f.store, true))

    expect(g.position.top).toBe(300)

    window.dispatchEvent(new Event('wheel'))
    g.position.top = top

    window.dispatchEvent(new Event('scroll'))
    await f.store.flushPersistence()

    expect(f.saves.at(-1)).toMatchObject({ view: { selectedRowTop: top < 0 ? 0 : 460 } })
  })

  it('measures a clicked row separately from the row selected at launch', async () => {
    const f = await createRealStoreHarness({ selectedRowTop: 80 })
    geometry()
    const register = vi.spyOn(f.store, 'registerSelectedRowTopReader')

    renderHook(() => useScrollRestoration(f.store, true))
    const other = geometry({ top: 230 })
    other.row.dataset.nodeId = 'other'
    const read = register.mock.calls[0]![0]

    expect(read('other')).toBe(230)
    expect(read('missing')).toBeUndefined()
    expect(read()).toBe(80)
  })

  it('keeps the restore pending while the store shows no document', () => {
    let read: (() => number | undefined) | undefined
    const store = createEditorStoreDouble({
      getRestoredSelectedRowTop: () => 80,
      registerSelectedRowTopReader: (reader) => {
        read = reader
        return () => undefined
      },
    })

    renderHook(() => useScrollRestoration(store, true))

    expect(read?.()).toBe(80)
  })

  it('keeps saves usable when there is no restored top and no rendered row', async () => {
    const f = await createRealStoreHarness()
    renderHook(() => useScrollRestoration(f.store, true))

    f.store.editText('node', 'changed')
    await f.store.flushPersistence()

    expect(f.saves.at(-1)).toMatchObject({ document: { roots: [{ text: 'changed' }] } })
  })

  it('removes observers, listeners, and the measurement reader on unmount', async () => {
    const f = await createRealStoreHarness({ selectedRowTop: 80 }),
      g = geometry(),
      observer = resizeObserver()
    const { unmount } = renderHook(() => useScrollRestoration(f.store, true))

    unmount()

    expect(observer.disconnected()).toBe(true)

    g.position.top = 200

    window.dispatchEvent(new Event('wheel'))
    window.dispatchEvent(new Event('scroll'))
    await f.store.flushPersistence()

    expect(f.saves).toHaveLength(0)

    f.store.editText('node', 'changed')
    await f.store.flushPersistence()

    expect(f.saves.at(-1)).toMatchObject({ view: { selectedRowTop: 80 } })
  })
})
