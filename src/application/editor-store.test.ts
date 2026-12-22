import { describe, expect, it, vi } from 'vitest'
import { EditorStore, type ClipboardValue, type Clock, type EditorServices } from './editor-store'
import type { ReadySnapshot } from './editor-runtime-state'
import { transparentPng } from '../shared/png-test-utils'
import {
  displayedNodes,
  isValidLocation,
  MAX_DOCUMENT_DEPTH,
  MAX_DOCUMENT_DEPTH_ERROR,
  reconcileLinkTextEdit,
  type TreeNode,
} from '../domain/document'

class FakeClock implements Clock {
  private readonly timers = new Map<number, () => void>()
  private nextId = 1

  public setTimeout(callback: () => void): number {
    const id = this.nextId
    this.nextId += 1
    this.timers.set(id, callback)
    return id
  }

  public clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number)
  }

  public runAll(): void {
    const callbacks = [...this.timers.values()]
    this.timers.clear()
    for (const callback of callbacks) callback()
  }
}

function createServices(clipboard: ClipboardValue = { kind: 'text', text: '' }): EditorServices & { saves: unknown[] } {
  const saves: unknown[] = []
  return {
    saves,
    load: async () => null,
    save: async (state) => {
      saves.push(state)
    },
    readClipboard: async () => clipboard,
    writeAttachment: async () => undefined,
    cleanupAttachments: async () => undefined,
  }
}

function ids(...values: string[]): () => string {
  let index = 0
  return () => values[index++] ?? `id-${index}`
}

describe('event-supplied paste source', () => {
  // @requirement PRODUCT.md §13.1
  it('replaces selected text and links only after a successful read, in one history step', async () => {
    const url = 'https://example.com'
    const services = loadedState(
      { roots: [{ id: 'a', text: 'a link here', children: [] }] },
      { currentParentId: null, selectedNodeId: 'a' },
    )
    const store = new EditorStore(services, ids('next'), new FakeClock())
    await store.initialize()
    const before = store.getSnapshot() as ReadySnapshot

    await store.paste('a', 2, undefined, 6)
    await expect(
      store.paste(
        'a',
        2,
        async () => {
          throw new Error('read failed')
        },
        6,
      ),
    ).rejects.toThrow('read failed')

    expect(store.getSnapshot()).toEqual(before)
    expect(store.canUndo).toBe(false)

    await store.paste('a', 2, async () => ({ kind: 'text', text: url, links: [{ start: 0, end: url.length, url }] }), 6)

    expect(store.getSnapshot()).toMatchObject({
      document: { roots: [{ text: `a ${url} here`, links: [{ start: 2, end: 2 + url.length, url }] }] },
      focus: { nodeId: 'a', cursor: 2 + url.length },
    })

    store.undo()

    expect((store.getSnapshot() as ReadySnapshot).document).toEqual(before.document)
    expect(store.canUndo).toBe(false)
  })

  it.each(['plain', 'rich'] as const)(
    'keeps a %s pasted URL when replacing text breaks the surrounding link',
    async (kind) => {
      const url = 'https://example.com'
      const pasted = 'https://paste.example'
      const prefix = kind === 'rich' ? 'see:' : ''
      const services = loadedState(
        { roots: [{ id: 'a', text: url, links: [{ start: 0, end: url.length, url }], children: [] }] },
        { currentParentId: null, selectedNodeId: 'a' },
      )
      const store = new EditorStore(services, ids(), new FakeClock())
      await store.initialize()
      const start = 5 + prefix.length

      await store.paste(
        'a',
        5,
        async () => ({
          kind: 'text',
          text: prefix + pasted,
          ...(kind === 'rich'
            ? { links: [{ start: prefix.length, end: prefix.length + pasted.length, url: pasted }] }
            : {}),
        }),
        6,
      )

      expect(store.getSnapshot()).toMatchObject({
        document: {
          roots: [
            {
              text: 'https' + prefix + pasted + '//example.com',
              links: [{ start, end: start + pasted.length, url: pasted }],
            },
          ],
        },
        focus: { nodeId: 'a', cursor: start + pasted.length },
      })
    },
  )

  it('keeps a partially replaced URL clickable, shifts the next address and restores both on undo', async () => {
    const url = 'https://old.example/a'
    const other = 'https://example.com'
    const services = loadedState(
      {
        roots: [
          {
            id: 'a',
            text: url + ' ' + other,
            links: [
              { start: 0, end: url.length, url },
              { start: url.length + 1, end: url.length + 1 + other.length, url: other },
            ],
            children: [],
          },
        ],
      },
      { currentParentId: null, selectedNodeId: 'a' },
    )
    const store = new EditorStore(services, ids(), new FakeClock())
    await store.initialize()
    const before = store.getSnapshot() as ReadySnapshot
    const changed = 'https://newer.example/a'

    await store.paste('a', 8, async () => ({ kind: 'text', text: 'newer' }), 11)

    expect(store.getSnapshot()).toMatchObject({
      document: {
        roots: [
          {
            text: changed + ' ' + other,
            links: [
              { start: 0, end: changed.length, url: changed },
              { start: changed.length + 1, end: changed.length + 1 + other.length, url: other },
            ],
          },
        ],
      },
    })

    store.undo()

    expect((store.getSnapshot() as ReadySnapshot).document).toEqual(before.document)
  })

  it.each([
    [6, 'aXdef!'],
    [0, '!aXdef'],
    [1, 'a!Xdef'],
    [3, 'aX!def'],
  ] as const)('preserves a queued selection when an earlier paste at %i is outside it', async (cursor, expected) => {
    const services = loadedState(
      { roots: [{ id: 'a', text: 'abcdef', children: [] }] },
      { currentParentId: null, selectedNodeId: 'a' },
    )
    const store = new EditorStore(services, ids(), new FakeClock())
    await store.initialize()

    const first = store.paste('a', cursor, async () => ({ kind: 'text', text: '!' }))
    const second = store.paste('a', 1, async () => ({ kind: 'text', text: 'X' }), 3)
    await Promise.all([first, second])

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: expected }] } })
  })

  it('consumes the selection once for rapid cut then paste and preserves the suffix', async () => {
    const services = loadedState(
      { roots: [{ id: 'a', text: 'abcdefg', children: [] }] },
      { currentParentId: null, selectedNodeId: 'a' },
    )
    services.writeClipboard = async () => undefined
    const store = new EditorStore(services, ids(), new FakeClock())
    await store.initialize()

    const cut = store.cut('a', 1, 4)
    const paste = store.paste('a', 1, async () => ({ kind: 'text', text: 'x' }), 4)
    await Promise.all([cut, paste])

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'axefg' }] } })
  })

  it('does not replace a selection if the original text changed while the clipboard was pending', async () => {
    const services = loadedState(
      { roots: [{ id: 'a', text: 'abcdef', children: [] }] },
      { currentParentId: null, selectedNodeId: 'a' },
    )
    const store = new EditorStore(services, ids(), new FakeClock())
    await store.initialize()

    const paste = store.paste('a', 1, async () => ({ kind: 'text', text: 'x' }), 4)
    store.editText('a', 'new text')
    await paste

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'new text' }] } })
  })

  it('uses the captured source instead of reading the system clipboard', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: 'Hello', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const systemRead = vi.spyOn(services, 'readClipboard')
    const store = new EditorStore(services, ids('new'), new FakeClock())

    await store.initialize()
    await store.paste('root', 5, async () => ({ kind: 'text', text: ' world' }))

    expect((store.getSnapshot() as ReadySnapshot).document.roots[0]?.text).toBe('Hello world')
    expect(systemRead).not.toHaveBeenCalled()

    store.undo()

    expect((store.getSnapshot() as ReadySnapshot).document.roots[0]?.text).toBe('Hello')
  })

  it('propagates captured source failures without reading the system clipboard or changing the document', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: 'Hello', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const systemRead = vi.spyOn(services, 'readClipboard')
    const store = new EditorStore(services, ids('new'), new FakeClock())

    await store.initialize()
    const before = store.getSnapshot()

    await expect(
      store.paste('root', 5, async () => {
        throw new Error('Clipboard read failed')
      }),
    ).rejects.toThrow('Clipboard read failed')
    expect(store.getSnapshot()).toEqual(before)
    expect(systemRead).not.toHaveBeenCalled()
  })
})

function loadedState(document: unknown, location: unknown): EditorServices & { saves: unknown[] } {
  const services = createServices()
  services.load = async () => ({ version: 1, document, location })
  return services
}

it('joins with the previous sibling at Backspace zero and restores the split through Undo', async () => {
  const services = loadedState(
    {
      roots: [
        { id: 'a', text: 'first', children: [] },
        { id: 'b', text: 'second', children: [] },
      ],
    },
    { currentParentId: null, selectedNodeId: 'b' },
  )
  const store = new EditorStore(services, ids('new'), new FakeClock())
  await store.initialize()

  expect(store.backspaceAtStart(2)).toBe(false)
  expect(store.backspaceAtStart(0)).toBe(true)
  expect(store.getSnapshot()).toMatchObject({
    document: { roots: [{ id: 'a', text: 'firstsecond' }] },
    location: { selectedNodeId: 'a' },
    focus: { nodeId: 'a', cursor: 5 },
  })
  expect((store.getSnapshot() as ReadySnapshot).document.roots).toHaveLength(1)

  store.undo()

  expect((store.getSnapshot() as ReadySnapshot).document.roots.map((node) => node.text)).toEqual(['first', 'second'])
})

function deferredSaveServices(): {
  services: EditorServices & { saves: unknown[] }
  pending: Array<{ resolve: () => void; reject: (error: Error) => void }>
} {
  const services = loadedState(
    { roots: [{ id: 'root', text: '', children: [] }] },
    { currentParentId: null, selectedNodeId: 'root' },
  )
  const pending: Array<{ resolve: () => void; reject: (error: Error) => void }> = []
  services.save = (state) => {
    services.saves.push(state)
    return new Promise<void>((resolve, reject) => {
      pending.push({ resolve, reject })
    })
  }
  return { services, pending }
}

function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

it('passes save timing to the scheduler while preserving text-session grouping', async () => {
  vi.useFakeTimers()
  try {
    const services = loadedState(
      { roots: [{ id: 'root', text: '', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('new'), undefined, {
      idleMilliseconds: 300,
      cleanupRetryMilliseconds: 300,
    })
    await store.initialize()
    await store.flushPersistence()
    services.saves.length = 0

    store.editText('root', 'first')
    await vi.advanceTimersByTimeAsync(299)

    expect(services.saves).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(1)

    expect(services.saves).toHaveLength(1)

    store.editText('root', 'second')
    store.undo()

    expect((store.getSnapshot() as ReadySnapshot).document.roots[0]?.text).toBe('')
  } finally {
    vi.useRealTimers()
  }
})

async function lockEditor(
  clock: FakeClock,
  roots?: TreeNode[],
): Promise<{ store: EditorStore; services: EditorServices & { saves: unknown[] }; attempts: () => number }> {
  const services = createServices()
  if (roots !== undefined)
    services.load = async () => ({
      version: 1,
      document: { roots },
      location: { currentParentId: null, selectedNodeId: 'root' },
    })
  let attempts = 0
  const store = new EditorStore(services, ids('root'), clock)
  await store.initialize()
  await store.flushPersistence()
  services.saves.length = 0
  services.save = async () => {
    attempts += 1
    throw new Error('disk full')
  }
  store.editText('root', 'one two three four five six seven eight nine ten')
  await tick()
  clock.runAll()
  await tick()
  clock.runAll()
  await tick()
  return { store, services, attempts: () => attempts }
}

describe('EditorStore', () => {
  // @requirement PRODUCT.md §10
  // @requirement PRODUCT.md §16.1.1
  describe('navigation command outcomes', () => {
    const document = {
      roots: [{ id: 'root', text: 'Root', children: [{ id: 'child', text: 'Child', children: [] }] }],
    }

    it.each(['enter', 'leave', 'ancestor'] as const)(
      'saves the %s location on idle and advances the displayed-list version',
      async (command) => {
        const clock = new FakeClock()
        const services = loadedState(document, {
          currentParentId: command === 'enter' ? null : 'root',
          selectedNodeId: command === 'enter' ? 'root' : 'child',
        })
        const store = new EditorStore(services, ids('unused'), clock)

        await store.initialize()
        const version = (store.getSnapshot() as ReadySnapshot).structuralVersion
        if (command === 'ancestor') store.navigateToAncestor(null)
        else store[command]()
        const expectedLocation =
          command === 'enter'
            ? { currentParentId: 'root', selectedNodeId: 'child' }
            : { currentParentId: null, selectedNodeId: 'root' }

        expect(store.getSnapshot()).toMatchObject({
          document,
          location: expectedLocation,
          focus: { nodeId: expectedLocation.selectedNodeId, cursor: 0 },
        })
        expect((store.getSnapshot() as ReadySnapshot).structuralVersion).toBe(version + 1)
        expect(services.saves).toEqual([])

        clock.runAll()
        await tick()

        expect(services.saves).toHaveLength(1)
        expect(services.saves[0]).toMatchObject({ document, location: expectedLocation })
      },
    )

    it.each(['enter', 'leave', 'ancestor'] as const)(
      'ends typing when %s keeps the same node focused',
      async (command) => {
        const services = loadedState(
          { roots: [{ id: 'root', text: 'Root', children: [] }] },
          { currentParentId: command === 'enter' ? null : 'root', selectedNodeId: 'root' },
        )
        const store = new EditorStore(services, ids('unused'), new FakeClock())

        await store.initialize()
        store.editText('root', 'Root first')
        if (command === 'ancestor') store.navigateToAncestor(null)
        else store[command]()

        store.editText('root', 'Root second')
        store.undo()

        expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ id: 'root', text: 'Root first' }] } })

        store.undo()

        expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ id: 'root', text: 'Root' }] } })
      },
    )
  })

  // @requirement PRODUCT.md §16.2
  describe('locked structural commands', () => {
    const source: TreeNode = { id: 'source', text: 'Source', children: [] }
    it.each([
      ['split', (store: EditorStore) => store.createSiblingOrFirstChild(1), false],
      ['star', (store: EditorStore) => store.toggleStarNode(), false],
      ['child', (store: EditorStore) => store.createChild(), false],
      ['add below', (store: EditorStore) => store.addOutlineItem('below'), false],
      ['counted insertion', (store: EditorStore) => store.insertInTextSession('root', 0, 'more'), false],
      ['sibling with text', (store: EditorStore) => store.createSiblingWithText('after', 'Inserted')],
      ['child with text', (store: EditorStore) => store.createChildWithText('Inserted')],
      ['delete', (store: EditorStore) => store.deleteSelected(), false],
      ['counted delete', (store: EditorStore) => store.deleteSiblingRange(2)],
      [
        'counted forest put',
        (store: EditorStore) => store.pasteNodeForest('root', 'after', { nodes: [source], sourceIds: [] }, 3),
        false,
      ],
      [
        'subtree put',
        (store: EditorStore) => store.pasteNodeForest('root', 'after', { nodes: [source], sourceIds: [] }),
        false,
      ],
      ['empty deletion', (store: EditorStore) => store.deleteEmptySelected(), false],
      ['reorder', (store: EditorStore) => store.moveNodeToParent('root', null, 1), false],
    ] as const)('preserves state for %s and permits it after recovery', async (_name, command, result?: false) => {
      const clock = new FakeClock()
      const { store, services } = await lockEditor(clock)
      const before = store.getSnapshot()

      expect(command(store)).toBe(result)
      expect(store.getSnapshot()).toBe(before)

      services.save = async (state) => {
        services.saves.push(state)
      }
      await store.flushPersistence()

      expect((store.getSnapshot() as ReadySnapshot).persistenceLocked).toBeUndefined()

      // Make empty deletion and reordering real mutations, rather than no-op defenses.
      store.createSibling('after')

      expect(store.getSnapshot()).toMatchObject({ location: { selectedNodeId: 'id-2' } })

      store.selectNode('root', 0)
      store.editText('root', '')
      const recovered = store.getSnapshot()

      command(store)

      expect(store.getSnapshot()).not.toBe(recovered)
    })
  })

  // @requirement PRODUCT.md §16.2
  it.each(['empty deletion', 'reorder'] as const)('blocks an available %s while locked', async (command) => {
    const { store } = await lockEditor(new FakeClock(), [
      { id: 'root', text: '', children: [] },
      { id: 'empty', text: '', children: [] },
    ])

    store.selectNode('empty', 0)
    const before = store.getSnapshot()
    if (command === 'empty deletion') store.deleteEmptySelected()
    else store.moveNodeToParent('empty', null, 0)

    expect(store.getSnapshot()).toBe(before)
  })

  // @requirement PRODUCT.md §16.2
  it('blocks a Visual shift while locked', async () => {
    const { store } = await lockEditor(new FakeClock(), [
      { id: 'root', text: '', children: [] },
      { id: 'b', text: 'B', children: [] },
    ])
    const before = store.getSnapshot()

    expect(store.shiftNodeVisual('in', 'b', 'b')).toBe(0)
    expect(store.getSnapshot()).toBe(before)
  })

  // @requirement PRODUCT.md §20.2.23
  describe('Visual shift (> and <)', () => {
    const roots: TreeNode[] = [
      { id: 'a', text: 'A', children: [] },
      { id: 'b', text: 'B', children: [{ id: 'b1', text: 'B1', children: [] }] },
      { id: 'c', text: 'C', children: [] },
      { id: 'd', text: 'D', children: [] },
    ]
    const ready = (store: EditorStore): ReadySnapshot => {
      const snapshot = store.getSnapshot()
      if (snapshot.status !== 'ready') throw new Error('Editor did not load')
      return snapshot
    }
    const rootShape = (store: EditorStore): unknown =>
      ready(store).document.roots.map((root) => [root.id, root.children.map((child) => child.id)])

    async function load(selectedNodeId: string, currentParentId: string | null = null): Promise<EditorStore> {
      const store = new EditorStore(
        loadedState({ roots }, { currentParentId, selectedNodeId }),
        ids('unused'),
        new FakeClock(),
      )
      await store.initialize()
      return store
    }

    it('indents a range into the preceding sibling in one undo step, expands it, and keeps the selection', async () => {
      const store = await load('c')

      expect(store.shiftNodeVisual('in', 'b', 'c')).toBe(2)
      expect(rootShape(store)).toEqual([
        ['a', ['b', 'c']],
        ['d', []],
      ])

      const snapshot = ready(store)

      expect(snapshot.location).toEqual({ currentParentId: null, selectedNodeId: 'c' })
      expect(snapshot.expansion.expandedIds.has('a')).toBe(true)
      expect(store.getVisibleRows().map((row) => row.node.id)).toEqual(['a', 'b', 'c', 'd'])

      store.undo()

      expect(rootShape(store)).toEqual([
        ['a', []],
        ['b', ['b1']],
        ['c', []],
        ['d', []],
      ])
    })

    it('uses the live renderer cursor for shift replay and publishes no focus on rejection', async () => {
      const store = await load('b')

      store.selectNode('b', 0)

      expect(store.shiftNodeVisual('in', 'b', 'b', 1, 1)).toBe(1)
      expect(ready(store).focus).toMatchObject({ nodeId: 'b', cursor: 1 })

      store.undo()
      const before = ready(store)

      expect(store.shiftNodeVisual('out', 'b', 'b', 1, 1)).toBe(0)
      expect(ready(store)).toBe(before)
    })

    it('outdents a range to directly after its parent and changes the location only when it leaves it', async () => {
      const store = await load('c')

      store.shiftNodeVisual('in', 'b', 'c')

      // Same range, now one level down inside `a`, displayed from the root location.
      expect(store.shiftNodeVisual('out', 'c', 'b')).toBe(2)
      expect(rootShape(store)).toEqual([
        ['a', []],
        ['b', ['b1']],
        ['c', []],
        ['d', []],
      ])
      expect(ready(store).location.currentParentId).toBeNull()
    })

    it('moves the displayed location up when the range leaves the current parent', async () => {
      const store = await load('b1', 'b')

      store.selectNode('b1', 0)

      expect(store.shiftNodeVisual('out', 'b1', 'b1')).toBe(1)
      expect(rootShape(store)).toEqual([
        ['a', []],
        ['b', []],
        ['b1', []],
        ['c', []],
        ['d', []],
      ])
      expect(ready(store).location).toEqual({ currentParentId: null, selectedNodeId: 'b1' })
    })

    it('confines Tab outdents to the displayed current parent without changing Vim <', async () => {
      const direct = new EditorStore(
        loadedState(
          {
            roots: [
              {
                id: 'a',
                text: 'A',
                children: [
                  { id: 'b', text: 'B', children: [] },
                  { id: 'c', text: 'C', children: [] },
                ],
              },
            ],
          },
          { currentParentId: 'a', selectedNodeId: 'b' },
        ),
        ids('unused'),
        new FakeClock(),
      )

      await direct.initialize()
      const directBefore = ready(direct)

      expect(direct.canShiftNodeVisualOutWithinCurrentParent('b', 'c')).toBe(false)
      expect(direct.shiftNodeVisual('out', 'b', 'c', 1, 0, true)).toBe(0)
      expect(ready(direct)).toBe(directBefore)
      // The default transition remains Vim `<` behavior and can leave the zoomed location.
      expect(direct.shiftNodeVisual('out', 'b', 'c')).toBe(2)
      expect(ready(direct).location.currentParentId).toBeNull()

      const deep = new EditorStore(
        loadedState(
          {
            roots: [
              {
                id: 'a',
                text: 'A',
                children: [
                  { id: 'b', text: 'B', children: [{ id: 'b1', text: 'B1', children: [] }] },
                  { id: 'c', text: 'C', children: [] },
                ],
              },
            ],
          },
          { currentParentId: 'a', selectedNodeId: 'b1' },
        ),
        ids('unused'),
        new FakeClock(),
      )

      await deep.initialize()
      const beforeDeepShift = ready(deep)

      expect(deep.canShiftNodeVisualOutWithinCurrentParent('b1', 'b1')).toBe(true)
      // The first internal step would make `b1` a direct child of A, so the second would cross A.
      // The whole counted transition must remain atomic.
      expect(deep.shiftNodeVisual('out', 'b1', 'b1', 2, 0, true)).toBe(0)
      expect(ready(deep)).toBe(beforeDeepShift)
      expect(deep.shiftNodeVisual('out', 'b1', 'b1', 1, 0, true)).toBe(1)
      expect(ready(deep).document.roots[0]!.children.map((child) => child.id)).toEqual(['b', 'b1', 'c'])
      expect(ready(deep).location.currentParentId).toBe('a')
    })

    it('applies a count as successive levels in one undo step, or not at all', async () => {
      const store = await load('d')
      const before = ready(store)

      // `d` can enter `c`, but `c` then has no earlier child to receive it a second time.
      expect(store.shiftNodeVisual('in', 'd', 'd', 2)).toBe(0)
      expect(ready(store).document).toBe(before.document)

      // `c` enters `b`, then `b1`: two levels, both destinations expanded, one history entry.
      expect(store.shiftNodeVisual('in', 'c', 'c', 2)).toBe(1)

      const snapshot = ready(store)

      expect(snapshot.document.roots[1]!.children[0]!.children.map((child) => child.id)).toEqual(['c'])
      expect([...snapshot.expansion.expandedIds].sort()).toEqual(['b', 'b1'])

      store.undo()

      expect(ready(store).document).toBe(before.document)
    })

    it('does nothing for the first sibling, a root moving out, and the current-parent heading', async () => {
      const store = await load('a')
      const before = ready(store)

      expect(store.shiftNodeVisual('in', 'a', 'a')).toBe(0)
      expect(store.shiftNodeVisual('out', 'b', 'c')).toBe(0)
      expect(ready(store)).toBe(before)

      const parentStore = await load('b', 'b')
      const parentBefore = ready(parentStore)

      expect(parentStore.shiftNodeVisual('out', 'b', 'b')).toBe(0)
      expect(parentStore.shiftNodeVisual('in', 'b', 'b')).toBe(0)
      expect(ready(parentStore)).toBe(parentBefore)
    })

    it('reports the depth error and changes nothing when a moved descendant would pass the limit', async () => {
      let chain: TreeNode = { id: 'leaf', text: '', children: [] }
      for (let level = MAX_DOCUMENT_DEPTH - 2; level >= 1; level -= 1) {
        chain = { id: `n${level}`, text: '', children: [chain] }
      }
      const store = new EditorStore(
        loadedState(
          { roots: [{ id: 'first', text: '', children: [{ id: 'sibling', text: '', children: [] }] }, chain] },
          { currentParentId: null, selectedNodeId: 'n1' },
        ),
        ids('unused'),
        new FakeClock(),
      )

      await store.initialize()
      const before = ready(store)

      // `n1` is MAX_DOCUMENT_DEPTH - 1 levels tall: one indent fits, a second would pass the limit.
      expect(store.shiftNodeVisual('in', 'n1', 'n1', 2)).toBe(0)
      expect(ready(store).document).toBe(before.document)
      expect(ready(store).operationError).toBe(MAX_DOCUMENT_DEPTH_ERROR)
    })
  })

  // @requirement PRODUCT.md §16.1.1
  // @requirement PRODUCT.md §16.2
  describe('move to another parent', () => {
    const image = { id: 'image', mimeType: 'image/png' as const }
    const roots: TreeNode[] = [
      { id: 'a', text: 'A', children: [] },
      { id: 'b', text: 'B', children: [{ id: 'b1', text: 'B1', children: [] }] },
      { id: 'c', text: 'C', attachment: image, children: [] },
      { id: 'd', text: 'D', children: [] },
    ]
    const ready = (store: EditorStore): ReadySnapshot => {
      const snapshot = store.getSnapshot()
      if (snapshot.status !== 'ready') throw new Error('Editor did not load')
      return snapshot
    }
    const rootShape = (store: EditorStore): unknown =>
      ready(store).document.roots.map((root) => [root.id, root.children.map((child) => child.id)])

    async function load(
      selectedNodeId: string,
      currentParentId: string | null = null,
    ): Promise<{ store: EditorStore; services: EditorServices & { saves: unknown[] }; clock: FakeClock }> {
      const services = loadedState({ roots }, { currentParentId, selectedNodeId })
      const clock = new FakeClock()
      const store = new EditorStore(services, ids('unused'), clock)
      await store.initialize()
      return { store, services, clock }
    }

    // The observable state a one-level move leaves behind; the caret intent is compared by node and offset.
    function outcome(store: EditorStore): unknown {
      const snapshot = ready(store)
      return {
        document: snapshot.document,
        location: snapshot.location,
        expandedIds: [...snapshot.expansion.expandedIds].sort(),
        focus: { nodeId: snapshot.focus.nodeId, cursor: snapshot.focus.cursor },
      }
    }

    it.each([
      ['in', 'c', 'b', 1, null],
      ['in', 'b', 'a', 0, null],
      ['out', 'b1', null, 2, null],
      ['out', 'b1', null, 2, 'b'],
    ] as const)(
      'is the same command as Visual shift %s for %s (parent %s, index %s, location %s)',
      async (direction, nodeId, parentId, index, currentParentId) => {
        const shifted = await load(nodeId, currentParentId)

        shifted.store.selectNode(nodeId, 1)

        expect(shifted.store.shiftNodeVisual(direction, nodeId, nodeId)).toBe(1)

        const dropped = await load(nodeId, currentParentId)

        dropped.store.selectNode(nodeId, 1)

        expect(dropped.store.moveNodeToParent(nodeId, parentId, index)).toBe(true)
        expect(outcome(dropped.store)).toEqual(outcome(shifted.store))

        // One history entry each: a single undo restores the starting document.
        shifted.store.undo()
        dropped.store.undo()

        expect(ready(dropped.store).document).toEqual({ roots })
        expect(ready(dropped.store).document).toEqual(ready(shifted.store).document)
      },
    )

    it('opens the receiving fold and every fold on the way, selects the moved node, and undoes in one step', async () => {
      const { store } = await load('d')

      expect(store.moveNodeToParent('d', 'b1', 0)).toBe(true)
      expect(rootShape(store)).toEqual([
        ['a', []],
        ['b', ['b1']],
        ['c', []],
      ])

      const snapshot = ready(store)

      expect(snapshot.document.roots[1]!.children[0]!.children.map((child) => child.id)).toEqual(['d'])
      expect(snapshot.location).toEqual({ currentParentId: null, selectedNodeId: 'd' })
      expect([...snapshot.expansion.expandedIds].sort()).toEqual(['b', 'b1'])
      expect(store.getVisibleRows().map((row) => [row.node.id, row.depth])).toEqual([
        ['a', 0],
        ['b', 0],
        ['b1', 1],
        ['d', 2],
        ['c', 0],
      ])

      store.undo()

      expect(ready(store).document).toEqual({ roots })

      store.redo()

      expect(rootShape(store)).toEqual([
        ['a', []],
        ['b', ['b1']],
        ['c', []],
      ])
      expect(ready(store).location.selectedNodeId).toBe('d')
    })

    it('keeps the caret of a focused node and starts an unfocused node at the start', async () => {
      const { store } = await load('a')

      store.selectNode('a', 1)

      expect(store.moveNodeToParent('a', 'd', 0)).toBe(true)
      expect(ready(store).focus).toMatchObject({ nodeId: 'a', cursor: 1 })

      store.selectNode('b', 1)

      expect(store.moveNodeToParent('c', 'b', 0)).toBe(true)
      expect(ready(store).focus).toMatchObject({ nodeId: 'c', cursor: 0 })
      expect(ready(store).location.selectedNodeId).toBe('c')
    })

    it('moves the displayed location up to the new parent only when the node leaves it', async () => {
      const inside = await load('b1', 'b')

      expect(inside.store.moveNodeToParent('b1', 'b', 0)).toBe(false)
      expect(inside.store.moveNodeToParent('b1', 'a', 0)).toBe(true)
      expect(ready(inside.store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'b1' })

      inside.store.undo()

      expect(ready(inside.store).document).toEqual({ roots })

      const restored = ready(inside.store)

      expect(isValidLocation(restored.document, restored.location)).toBe(true)
      expect(restored.location).toEqual({ currentParentId: 'b', selectedNodeId: 'b1' })
      expect(restored.focus).toMatchObject({ nodeId: 'b1', cursor: 0 })

      inside.store.redo()

      expect(ready(inside.store).location).toEqual({ currentParentId: 'a', selectedNodeId: 'b1' })
    })

    it('opens no fold and adds no pending mark for a no-op, and reports nothing', async () => {
      const { store, services, clock } = await load('b')
      const before = ready(store)

      // The same place, a clamped index past the end, a destination inside the node, and unknown ids.
      expect(store.moveNodeToParent('b', null, 1)).toBe(false)
      expect(store.moveNodeToParent('d', null, 99)).toBe(false)
      expect(store.moveNodeToParent('b', 'b', 0)).toBe(false)
      expect(store.moveNodeToParent('b', 'b1', 0)).toBe(false)
      expect(store.moveNodeToParent('missing', null, 0)).toBe(false)
      expect(store.moveNodeToParent('b', 'missing', 0)).toBe(false)
      expect(ready(store)).toBe(before)

      clock.runAll()
      await tick()

      expect(services.saves).toEqual([])

      store.undo()

      expect(ready(store).document).toBe(before.document)
    })

    it('reports the depth error and changes nothing when the subtree would pass the limit', async () => {
      let chain: TreeNode = { id: 'leaf', text: '', children: [] }
      for (let level = MAX_DOCUMENT_DEPTH - 2; level >= 1; level -= 1) {
        chain = { id: `n${level}`, text: '', children: [chain] }
      }
      const store = new EditorStore(
        loadedState(
          { roots: [{ id: 'first', text: '', children: [{ id: 'second', text: '', children: [] }] }, chain] },
          { currentParentId: null, selectedNodeId: 'n1' },
        ),
        ids('unused'),
        new FakeClock(),
      )

      await store.initialize()
      const before = ready(store)

      expect(store.moveNodeToParent('n1', 'second', 0)).toBe(false)
      expect(ready(store).document).toBe(before.document)
      expect(ready(store).location).toBe(before.location)
      expect(ready(store).operationError).toBe(MAX_DOCUMENT_DEPTH_ERROR)
    })

    it('marks one pending change without an immediate save and queues no attachment cleanup', async () => {
      const { store, services, clock } = await load('c')
      const cleanup = vi.fn(async () => undefined)
      services.cleanupAttachments = cleanup

      expect(store.moveNodeToParent('c', 'b', 1)).toBe(true)

      await tick()

      expect(services.saves).toEqual([])

      clock.runAll()
      await tick()

      expect(services.saves).toHaveLength(1)
      expect(services.saves[0]).toMatchObject({
        document: {
          roots: [{ id: 'a' }, { id: 'b', children: [{ id: 'b1' }, { id: 'c', attachment: image }] }, { id: 'd' }],
        },
      })
      expect(cleanup).not.toHaveBeenCalled()
    })

    it('blocks a move while persistence is locked and works after recovery', async () => {
      const clock = new FakeClock()
      const { store, services } = await lockEditor(clock, [
        { id: 'root', text: '', children: [] },
        { id: 'b', text: 'B', children: [] },
      ])
      const before = ready(store)

      expect(store.moveNodeToParent('b', 'root', 0)).toBe(false)
      expect(store.getSnapshot()).toBe(before)

      services.save = async (state) => {
        services.saves.push(state)
      }
      await store.flushPersistence()

      expect(store.moveNodeToParent('b', 'root', 0)).toBe(true)
      expect(rootShape(store)).toEqual([['root', ['b']]])
    })
  })

  // @requirement PRODUCT.md §20.2.14
  // @requirement PRODUCT.md §16.2
  describe('sibling joins (J and gJ)', () => {
    const image = { id: 'image', mimeType: 'image/png' as const }
    const roots: TreeNode[] = [
      { id: 'a', text: 'alpha  ', children: [{ id: 'a1', text: 'one', children: [] }] },
      { id: 'b', text: '  beta', children: [{ id: 'b1', text: 'two', children: [] }] },
      { id: 'c', text: 'gamma', children: [] },
      { id: 'd', text: 'delta', attachment: image, children: [] },
    ]
    const ready = (store: EditorStore): ReadySnapshot => {
      const snapshot = store.getSnapshot()
      if (snapshot.status !== 'ready') throw new Error('Editor did not load')
      return snapshot
    }

    async function load(selectedNodeId: string, currentParentId: string | null = null): Promise<EditorStore> {
      const store = new EditorStore(
        loadedState({ roots }, { currentParentId, selectedNodeId }),
        ids('unused'),
        new FakeClock(),
      )
      await store.initialize()
      return store
    }

    it('joins the selected node with the next one, selects the first, and puts the caret on the join point', async () => {
      const store = await load('a')

      expect(store.joinNodes({ count: 1 })).toBe(2)

      const snapshot = ready(store)

      expect(
        snapshot.document.roots.map((root) => [root.id, root.text, root.children.map((child) => child.id)]),
      ).toEqual([
        ['a', 'alpha    beta', ['a1', 'b1']],
        ['c', 'gamma', []],
        ['d', 'delta', []],
      ])
      expect(snapshot.location).toEqual({ currentParentId: null, selectedNodeId: 'a' })
      expect(snapshot.focus).toMatchObject({ nodeId: 'a', cursor: 7 })
    })

    it('keeps the texts unchanged for gJ', async () => {
      const store = await load('a')

      expect(store.joinNodes({ count: 1 })).toBe(2)
      expect(ready(store).document.roots[0]!.text).toBe('alpha    beta')
      expect(ready(store).focus).toMatchObject({ cursor: 7 })
    })

    it('joins a counted range in one undo step, clamped at the last sibling', async () => {
      const store = await load('a')
      const before = ready(store).document

      expect(store.joinNodes({ count: 3 })).toBe(3)
      expect(ready(store).document.roots.map((root) => root.text)).toEqual(['alpha    betagamma', 'delta'])

      store.undo()

      expect(ready(store).document).toBe(before)

      // `9gJ` from `c` reaches only `d`; the single attachment moves to the retained node.
      const clamped = await load('c')

      expect(clamped.joinNodes({ count: 9 })).toBe(2)
      expect(ready(clamped).document.roots.map((root) => [root.id, root.text, root.attachment])).toEqual([
        ['a', 'alpha  ', undefined],
        ['b', '  beta', undefined],
        ['c', 'gammadelta', image],
      ])
    })

    it('does nothing for the last sibling and the current-parent heading', async () => {
      const last = await load('d')
      const lastBefore = ready(last)

      expect(last.joinNodes({ count: 1 })).toBe(0)
      expect(ready(last)).toBe(lastBefore)

      const heading = await load('a', 'a')
      const headingBefore = ready(heading)

      expect(heading.joinNodes({ count: 1 })).toBe(0)
      expect(heading.joinNodes({ anchorId: 'a', focusId: 'a' })).toBe(0)
      expect(ready(heading)).toBe(headingBefore)
    })

    it('joins a whole-node Visual range in either direction', async () => {
      const store = await load('c')

      expect(store.joinNodes({ anchorId: 'c', focusId: 'a' })).toBe(3)
      expect(ready(store).document.roots.map((root) => root.text)).toEqual(['alpha    betagamma', 'delta'])

      const single = await load('b')
      const before = ready(single)

      expect(single.joinNodes({ anchorId: 'b', focusId: 'b' })).toBe(0)
      expect(ready(single)).toBe(before)
    })

    it('rejects a range with two attached nodes with the approved message and changes nothing', async () => {
      const store = new EditorStore(
        loadedState(
          {
            roots: [
              { id: 'a', text: 'A', attachment: image, children: [] },
              { id: 'b', text: 'B', attachment: image, children: [] },
            ],
          },
          { currentParentId: null, selectedNodeId: 'a' },
        ),
        ids('unused'),
        new FakeClock(),
      )

      await store.initialize()
      const before = ready(store).document

      expect(store.joinNodes({ count: 1 })).toBe(0)
      expect(ready(store).document).toBe(before)
      expect(ready(store).operationError).toBe('Cannot join nodes that both have attachments')
    })

    it('is blocked while persistence is locked', async () => {
      const clock = new FakeClock()
      const { store } = await lockEditor(clock, [
        { id: 'root', text: 'one', children: [] },
        { id: 'next', text: 'two', children: [] },
      ])

      // The two-node document needs one more failed retry before the editor locks.
      clock.runAll()
      await tick()
      const before = store.getSnapshot()

      expect(before).toMatchObject({ status: 'ready', persistenceLocked: true })
      expect(store.joinNodes({ count: 1 })).toBe(0)
      expect(store.getSnapshot()).toBe(before)
    })
  })

  // @requirement PRODUCT.md §16.1.1
  // @requirement PRODUCT.md §20.2.19
  describe('text-bearing structural creation', () => {
    // Opaque text may equal a mutation placeholder; it must still be inserted and counted.
    it.each(['sibling', 'child'] as const)('inserts and counts literal diagnostic text in a %s', async (kind) => {
      const services = loadedState(
        { roots: [{ id: 'root', text: '', children: [] }] },
        { currentParentId: null, selectedNodeId: 'root' },
      )
      const store = new EditorStore(services, ids('created'), new FakeClock())

      await store.initialize()
      const text = 'Stryker was here!'
      if (kind === 'sibling') store.createSiblingWithText('after', text)
      else store.createChildWithText(text)
      const created = store.getSnapshot() as ReadySnapshot
      const node = kind === 'sibling' ? created.document.roots[1] : created.document.roots[0]?.children[0]

      expect(node?.text).toBe(text)

      await tick()

      expect(services.saves).toEqual([])

      store.editText('created', `${text} four five six seven eight nine ten`)
      await tick()

      expect(services.saves).toHaveLength(1)
    })

    it.each(['sibling', 'child'] as const)('counts words in a new %s toward the next volume save', async (kind) => {
      const services = loadedState(
        { roots: [{ id: 'root', text: '', children: [] }] },
        { currentParentId: null, selectedNodeId: 'root' },
      )
      const store = new EditorStore(services, ids('created'), new FakeClock())

      await store.initialize()
      const text = 'Some words are inserted into a new node here!'
      if (kind === 'sibling') store.createSiblingWithText('after', text)
      else store.createChildWithText(text)

      await tick()

      expect(services.saves).toEqual([])
      expect(store.getSnapshot()).toMatchObject({ focus: { nodeId: 'created', cursor: text.length } })

      store.editText('created', `${text} ten`)
      await tick()

      expect(services.saves).toHaveLength(1)
      expect(services.saves[0]).toMatchObject({ location: { selectedNodeId: 'created' } })

      store.undo()

      expect(store.getSnapshot()).toMatchObject({ focus: { nodeId: 'created' } })

      store.undo()

      expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ id: 'root', text: '', children: [] }] } })
    })
  })

  // @requirement PRODUCT.md §20.2.21
  it('does not fabricate source provenance for a subtree put with opaque ancestor IDs', async () => {
    const store = new EditorStore(
      loadedState(
        {
          roots: [
            { id: 'Stryker was here', text: 'Ancestor', children: [{ id: 'target', text: 'Target', children: [] }] },
          ],
        },
        { currentParentId: 'Stryker was here', selectedNodeId: 'target' },
      ),
      ids('copy'),
      new FakeClock(),
    )

    await store.initialize()

    expect(
      store.pasteNodeForest('target', 'after', {
        nodes: [{ id: 'unrelated', text: 'Copy', children: [] }],
        sourceIds: [],
      }),
    ).toBe(true)
    expect(store.getSnapshot()).toMatchObject({
      document: { roots: [{ children: [{ id: 'target' }, { id: 'copy', text: 'Copy' }] }] },
      location: { selectedNodeId: 'copy' },
    })
  })

  // @requirement PRODUCT.md §16.2
  it('does not queue attachment cleanup for a locked empty-node deletion', async () => {
    const { store, services } = await lockEditor(new FakeClock(), [
      { id: 'root', text: '', children: [] },
      { id: 'empty', text: '', attachment: { id: 'image', mimeType: 'image/png' }, children: [] },
    ])
    const cleanups: string[][] = []
    services.cleanupAttachments = async (ids) => {
      cleanups.push(ids)
    }

    store.selectNode('empty', 0)
    store.deleteEmptySelected()
    services.save = async (state) => {
      services.saves.push(state)
    }
    await store.flushPersistence()

    expect(cleanups).toEqual([])
    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ id: 'root' }, { id: 'empty' }] } })
  })

  // @requirement PRODUCT.md §20.2.23
  it('reports a source-descendant put', async () => {
    const source: TreeNode = { id: 'root', text: 'Root', children: [{ id: 'child', text: 'Child', children: [] }] }
    const store = new EditorStore(
      loadedState({ roots: [source] }, { currentParentId: 'root', selectedNodeId: 'child' }),
      ids('unused'),
      new FakeClock(),
    )

    await store.initialize()
    const before = store.getSnapshot()
    const result = store.pasteNodeForest('child', 'after', { nodes: [source], sourceIds: ['root'] })

    expect(result).toBe(false)
    expect(store.getSnapshot()).toMatchObject({
      operationError: 'Cannot paste a node into one of its descendants.',
    })

    const after = store.getSnapshot() as ReadySnapshot

    expect(after.document).toBe((before as ReadySnapshot).document)
    expect(after.location).toEqual((before as ReadySnapshot).location)
    expect(after.focus).toEqual((before as ReadySnapshot).focus)

    store.undo()

    expect((store.getSnapshot() as ReadySnapshot).document).toBe(after.document)
  })

  // @requirement PRODUCT.md §11
  it('starts at zero when reordering a node other than the focused node', async () => {
    const store = new EditorStore(
      loadedState(
        {
          roots: [
            { id: 'a', text: 'Alpha', children: [] },
            { id: 'b', text: 'Beta', children: [] },
          ],
        },
        { currentParentId: null, selectedNodeId: 'a' },
      ),
      ids('unused'),
      new FakeClock(),
    )

    await store.initialize()
    store.selectNode('a', 3)
    store.moveNodeToParent('b', null, 0)

    expect(store.getSnapshot()).toMatchObject({
      document: { roots: [{ id: 'b' }, { id: 'a' }] },
      location: { selectedNodeId: 'b' },
      focus: { nodeId: 'b', cursor: 0 },
    })
  })

  // @requirement PRODUCT.md §10
  it.each(['case', 'reorder'] as const)(
    'ends typing before a %s command that keeps the edited node',
    async (command) => {
      const store = new EditorStore(
        loadedState(
          {
            roots: [
              { id: 'root', text: 'Initial', children: [] },
              { id: 'other', text: 'Other', children: [] },
            ],
          },
          { currentParentId: null, selectedNodeId: 'root' },
        ),
        ids('unused'),
        new FakeClock(),
      )

      await store.initialize()
      store.editText('root', 'Typed')
      if (command === 'case') store.applyNodeVisual('U', 'root', 'root')
      else store.moveNodeToParent('root', null, 1)
      const afterCommand = (store.getSnapshot() as ReadySnapshot).document

      store.editText('root', 'Following')
      store.undo()

      expect((store.getSnapshot() as ReadySnapshot).document).toEqual(afterCommand)

      store.undo()

      expect(store.getSnapshot()).toMatchObject({
        document: { roots: [{ id: 'root', text: 'Typed' }, { id: 'other' }] },
      })

      store.undo()

      expect(store.getSnapshot()).toMatchObject({
        document: { roots: [{ id: 'root', text: 'Initial' }, { id: 'other' }] },
      })
    },
  )

  // @requirement PRODUCT.md §17
  // @requirement PRODUCT.md §10
  it.each(['visual deletion', 'single deletion', 'counted deletion', 'empty deletion', 'case'] as const)(
    'performs only the required attachment cleanup after %s',
    async (command) => {
      const services = loadedState(
        {
          roots: [
            {
              id: 'root',
              text: command === 'empty deletion' ? '' : 'Root',
              attachment: { id: 'image', mimeType: 'image/png' },
              children: [],
            },
            { id: 'other', text: 'Other', children: [] },
          ],
        },
        { currentParentId: null, selectedNodeId: 'root' },
      )
      const events: unknown[] = []
      services.save = async () => {
        events.push('save')
      }
      services.cleanupAttachments = async (ids) => {
        events.push([...ids].sort())
      }
      const store = new EditorStore(services, ids('unused'), new FakeClock())

      await store.initialize()
      await store.flushPersistence()
      events.length = 0
      if (command === 'visual deletion') store.applyNodeVisual('d', 'root', 'root')
      else if (command === 'single deletion') expect(store.deleteSelected()).toBe(true)
      else if (command === 'counted deletion')
        expect(store.deleteSiblingRange(1)?.map((node) => node.id)).toEqual(['root'])
      else if (command === 'empty deletion') store.deleteEmptySelected()
      else store.applyNodeVisual('U', 'root', 'root')
      await store.flushPersistence()

      expect(events).toEqual(command === 'case' ? ['save'] : ['save', ['image']])

      store.undo()

      expect(store.getSnapshot()).toMatchObject({
        document: { roots: [{ id: 'root', attachment: { id: 'image' } }, { id: 'other' }] },
      })
    },
  )

  it('owns expansion and memoizes visible rows until document, location, or expansion changes', async () => {
    const store = new EditorStore(
      loadedState(
        {
          roots: [
            {
              id: 'root',
              text: 'Root',
              children: [
                { id: 'child', text: 'Child', children: [{ id: 'grandchild', text: 'Grandchild', children: [] }] },
              ],
            },
          ],
        },
        { currentParentId: null, selectedNodeId: 'root' },
      ),
      ids('unused'),
      new FakeClock(),
    )

    await store.initialize()
    const collapsedRows = store.getVisibleRows()

    expect(collapsedRows.map((row) => row.node.id)).toEqual(['root'])
    expect(store.getVisibleRows()).toBe(collapsedRows)

    store.toggleExpansion('root')
    const expandedRows = store.getVisibleRows()

    expect(expandedRows.map((row) => row.node.id)).toEqual(['root', 'child'])
    expect(expandedRows).not.toBe(collapsedRows)

    store.selectNode('child', 1)

    expect(store.getVisibleRows()).toBe(expandedRows)

    store.editText('child', 'Updated child')
    const editedRows = store.getVisibleRows()

    expect(editedRows).not.toBe(expandedRows)

    store.toggleExpansion('root')

    expect(store.getSnapshot()).toMatchObject({
      status: 'ready',
      location: { selectedNodeId: 'root' },
      focus: { nodeId: 'root', cursor: 0 },
    })
  })

  it('gives the top-level rows the displayed parent as their parent id', async () => {
    const document = {
      roots: [
        {
          id: 'a',
          text: 'A',
          children: [{ id: 'a1', text: 'A1', children: [{ id: 'a1x', text: 'X', children: [] }] }],
        },
      ],
    }
    const store = new EditorStore(
      loadedState(document, { currentParentId: 'a', selectedNodeId: 'a1' }),
      ids('unused'),
      new FakeClock(),
    )

    await store.initialize()
    store.toggleExpansion('a1')

    expect(store.getVisibleRows().map((row) => [row.node.id, row.depth, row.parentId])).toEqual([
      ['a1', 0, 'a'],
      ['a1x', 1, 'a1'],
    ])

    store.navigateToAncestor(null)

    expect(store.getVisibleRows()[0]).toMatchObject({ node: { id: 'a' }, parentId: null })
  })

  // @requirement PRODUCT.md §2.5
  describe('strikethrough', () => {
    const tasks = {
      roots: [
        { id: 'a', text: 'Alpha', children: [{ id: 'a1', text: 'Step', children: [] }] },
        { id: 'b', text: 'Beta', struckThrough: true, children: [] },
        { id: 'c', text: 'Gamma', children: [] },
      ],
    }

    function struck(store: EditorStore): string[] {
      const state = store.getSnapshot()
      if (state.status !== 'ready') throw new Error('Expected a ready editor.')
      const ids: string[] = []
      const visit = (node: TreeNode): void => {
        if (node.struckThrough === true) ids.push(node.id)
        node.children.forEach(visit)
      }
      state.document.roots.forEach(visit)
      return ids
    }

    it('toggles only the selected node as one undoable change that keeps the location and caret', async () => {
      const clock = new FakeClock()
      const services = loadedState(tasks, { currentParentId: null, selectedNodeId: 'a' })
      const store = new EditorStore(services, ids('unused'), clock)

      await store.initialize()
      store.selectNode('a', 3)
      const before = store.getSnapshot()
      if (before.status !== 'ready') throw new Error('Expected a ready editor.')

      expect(store.toggleStrikethrough('a', 'a')).toBe(true)
      expect(struck(store)).toEqual(['a', 'b'])

      const after = store.getSnapshot()
      if (after.status !== 'ready') throw new Error('Expected a ready editor.')

      expect(after.location).toEqual(before.location)
      expect(after.focus).toBe(before.focus)
      expect(after.document.roots[0]!.children).toBe(before.document.roots[0]!.children)
      expect(after.document.roots[0]).toMatchObject({ id: 'a', text: 'Alpha' })

      expect(store.toggleStrikethrough('a', 'a')).toBe(true)
      expect(struck(store)).toEqual(['b'])

      store.undo()

      expect(struck(store)).toEqual(['a', 'b'])

      const undone = store.getSnapshot()

      expect(undone.status === 'ready' && undone.focus).toMatchObject({ nodeId: 'a', cursor: 0 })

      store.undo()

      expect(struck(store)).toEqual(['b'])

      store.redo()

      expect(struck(store)).toEqual(['a', 'b'])
    })

    it('marks a pending change saved by the idle trigger rather than saving immediately', async () => {
      const clock = new FakeClock()
      const services = loadedState(tasks, { currentParentId: null, selectedNodeId: 'c' })
      const store = new EditorStore(services, ids('unused'), clock)

      await store.initialize()

      store.toggleStrikethrough('c', 'c')
      await tick()

      expect(services.saves).toHaveLength(0)

      clock.runAll()
      await store.flushPersistence()

      expect(services.saves.at(-1)).toMatchObject({
        version: 7,
        document: { roots: [{ id: 'a' }, { id: 'b', struckThrough: true }, { id: 'c', struckThrough: true }] },
      })
      expect((services.saves.at(-1) as { document: { roots: TreeNode[] } }).document.roots[0]).not.toHaveProperty(
        'struckThrough',
      )
    })

    it('strikes a mixed range through and returns an all-struck range to normal, in either direction', async () => {
      const store = new EditorStore(loadedState(tasks, { currentParentId: null, selectedNodeId: 'c' }), ids('unused'))

      await store.initialize()

      expect(store.toggleStrikethrough('c', 'a')).toBe(true)
      expect(struck(store)).toEqual(['a', 'b', 'c'])
      expect(store.toggleStrikethrough('a', 'b')).toBe(true)
      expect(struck(store)).toEqual(['c'])

      store.undo()

      expect(struck(store)).toEqual(['a', 'b', 'c'])

      const undone = store.getSnapshot()

      expect(undone.status === 'ready' && undone.focus).toMatchObject({ nodeId: 'a', cursor: 0 })
    })

    it('strikes only the editable current-parent heading', async () => {
      const store = new EditorStore(loadedState(tasks, { currentParentId: 'a', selectedNodeId: 'a' }), ids('unused'))

      await store.initialize()

      expect(store.toggleStrikethrough('a', 'a')).toBe(true)
      expect(struck(store)).toEqual(['a', 'b'])

      const state = store.getSnapshot()

      expect(state.status === 'ready' && state.location).toEqual({ currentParentId: 'a', selectedNodeId: 'a' })
    })

    it('changes nothing for ends that are not siblings', async () => {
      const store = new EditorStore(loadedState(tasks, { currentParentId: null, selectedNodeId: 'a' }), ids('unused'))

      await store.initialize()
      const before = store.getSnapshot()

      expect(store.toggleStrikethrough('a', 'a1')).toBe(false)
      expect(store.getSnapshot()).toBe(before)
    })

    it('is rejected while persistence is locked', async () => {
      const { store } = await lockEditor(new FakeClock())
      const before = store.getSnapshot()

      expect(store.toggleStrikethrough('root', 'root')).toBe(false)
      expect(store.getSnapshot()).toBe(before)
    })

    it('keeps the strikethrough through a split, a join, a subtree put, and a move', async () => {
      const store = new EditorStore(
        loadedState(tasks, { currentParentId: null, selectedNodeId: 'b' }),
        ids('split', 'copy'),
      )

      await store.initialize()

      // Splitting keeps the first part struck through; the new part starts normal.
      store.selectNode('b', 2)
      store.createSiblingOrFirstChild(2)

      expect(struck(store)).toEqual(['b'])

      const split = store.getSnapshot()

      expect(split.status === 'ready' && split.document.roots.map((node) => node.text)).toEqual([
        'Alpha',
        'Be',
        'ta',
        'Gamma',
      ])

      // A join keeps the first node's state.
      store.selectNode('b', 0)

      expect(store.joinNodes({ count: 2 })).toBe(2)
      expect(struck(store)).toEqual(['b'])

      // A subtree put copies the strikethrough with the node; a move keeps it.
      const source = store.getSnapshot()
      if (source.status !== 'ready') throw new Error('Expected a ready editor.')

      expect(store.pasteNodeForest('b', 'after', { nodes: [source.document.roots[1]!], sourceIds: [] })).toBe(true)
      expect(struck(store)).toEqual(['b', 'copy'])

      store.moveNodeToParent('copy', null, 0)

      expect(struck(store)).toEqual(['copy', 'b'])
    })
  })

  describe('remembered expansion', () => {
    // root ─ child ─ grandchild ─ leaf, plus a second root 'other' with one child.
    const nestedDocument = {
      roots: [
        {
          id: 'root',
          text: 'Root',
          children: [
            {
              id: 'child',
              text: 'Child',
              children: [
                { id: 'grandchild', text: 'Grandchild', children: [{ id: 'leaf', text: 'Leaf', children: [] }] },
              ],
            },
          ],
        },
        { id: 'other', text: 'Other', children: [{ id: 'other-child', text: 'Other child', children: [] }] },
      ],
    }

    function viewState(document: unknown, location: unknown, view: unknown): EditorServices & { saves: unknown[] } {
      const services = createServices()
      services.load = async () => ({ version: 3, document, location, view })
      return services
    }

    function rowIds(store: EditorStore): string[] {
      return store.getVisibleRows().map((row) => row.node.id)
    }

    it('invalidates cached rows when only the current parent changes', async () => {
      const store = new EditorStore(
        viewState(nestedDocument, { currentParentId: null, selectedNodeId: 'root' }, { expandedIds: ['root'] }),
        ids('unused'),
        new FakeClock(),
      )

      await store.initialize()
      const before = store.getSnapshot() as ReadySnapshot

      expect(rowIds(store)).toEqual(['root', 'child', 'other'])

      store.enter()

      expect((store.getSnapshot() as ReadySnapshot).document).toBe(before.document)
      expect((store.getSnapshot() as ReadySnapshot).expansion).toBe(before.expansion)
      expect(rowIds(store)).toEqual(['child'])
    })

    it('keeps a newer row measurement reader when the old registration is disposed', async () => {
      const services = loadedState(nestedDocument, { currentParentId: null, selectedNodeId: 'root' })
      const store = new EditorStore(services, ids('unused'), new FakeClock())

      await store.initialize()
      const disposeOld = store.registerSelectedRowTopReader(() => 100)
      const disposeNew = store.registerSelectedRowTopReader(() => 321.4)

      disposeOld()
      store.noteViewportChange()
      await store.flushPersistence()

      expect(services.saves.at(-1)).toMatchObject({ view: { selectedRowTop: 321 } })

      disposeNew()
    })

    // @requirement PRODUCT.md §2.4
    it('preserves the caret when expanding the selected row or collapsing another branch', async () => {
      const services = viewState(
        nestedDocument,
        { currentParentId: null, selectedNodeId: 'child' },
        { expandedIds: ['root', 'other'] },
      )
      const store = new EditorStore(services, ids('unused'), new FakeClock())

      await store.initialize()
      store.selectNode('child', 3)
      const before = store.getSnapshot() as ReadySnapshot

      store.toggleExpansion('child')

      expect((store.getSnapshot() as ReadySnapshot).location).toBe(before.location)
      expect((store.getSnapshot() as ReadySnapshot).focus).toBe(before.focus)

      store.toggleExpansion('other')

      expect((store.getSnapshot() as ReadySnapshot).location).toBe(before.location)
      expect((store.getSnapshot() as ReadySnapshot).focus).toBe(before.focus)
      expect(rowIds(store)).toEqual(['root', 'child', 'grandchild', 'other'])
    })

    it('ignores fold requests for the current heading and requests without a node', async () => {
      const services = viewState(
        nestedDocument,
        { currentParentId: 'root', selectedNodeId: 'child' },
        { expandedIds: ['root'] },
      )
      const clock = new FakeClock()
      const store = new EditorStore(services, ids('unused'), clock)

      await store.initialize()
      const before = store.getSnapshot()

      store.toggleExpansion('root')
      store.applyFold('open', 'root')
      store.applyFold('open')

      expect(store.getSnapshot()).toBe(before)

      clock.runAll()
      await store.flushPersistence()

      expect(services.saves).toEqual([])
    })

    it('collapses a distant ancestor onto its own row and preserves nested expansion choices', async () => {
      const store = new EditorStore(
        viewState(
          nestedDocument,
          { currentParentId: null, selectedNodeId: 'grandchild' },
          { expandedIds: ['root', 'child'] },
        ),
        ids('unused'),
        new FakeClock(),
      )

      await store.initialize()
      store.toggleExpansion('root')

      expect(rowIds(store)).toEqual(['root', 'other'])
      expect(store.getSnapshot()).toMatchObject({
        location: { selectedNodeId: 'root' },
        focus: { nodeId: 'root', cursor: 0 },
      })

      store.toggleExpansion('root')

      expect(rowIds(store)).toEqual(['root', 'child', 'grandchild', 'other'])
    })

    it('opens all descendants and saves the view on idle without moving the caret', async () => {
      const clock = new FakeClock()
      const services = loadedState(nestedDocument, { currentParentId: null, selectedNodeId: 'root' })
      const store = new EditorStore(services, ids('unused'), clock)

      await store.initialize()
      store.selectNode('root', 2)
      await store.flushPersistence()
      services.saves.length = 0
      const before = store.getSnapshot() as ReadySnapshot

      store.applyFold('open-all')

      expect(rowIds(store)).toEqual(['root', 'child', 'grandchild', 'leaf', 'other', 'other-child'])
      expect((store.getSnapshot() as ReadySnapshot).location).toBe(before.location)
      expect((store.getSnapshot() as ReadySnapshot).focus).toBe(before.focus)
      expect(services.saves).toEqual([])

      clock.runAll()
      await tick()

      expect(services.saves).toHaveLength(1)
      expect(services.saves[0]).toMatchObject({ view: { expandedIds: ['root', 'child', 'grandchild', 'other'] } })

      const opened = store.getSnapshot()

      store.applyFold('open-all')

      expect(store.getSnapshot()).toBe(opened)

      await store.flushPersistence()

      expect(services.saves).toHaveLength(1)
    })

    it('closes root folds without traversing descendants', async () => {
      const store = new EditorStore(
        viewState(
          nestedDocument,
          { currentParentId: null, selectedNodeId: 'root' },
          { expandedIds: ['root', 'child'] },
        ),
        ids('unused'),
        new FakeClock(),
      )
      await store.initialize()
      // Initialization has already indexed this document. Count subsequent tree reads,
      // independently of elapsed time, to guard the root-level constant-cost path.
      const root = (store.getSnapshot() as ReadySnapshot).document.roots[0]!
      const children = root.children
      const readChildren = vi.fn(() => children)
      Object.defineProperty(root, 'children', { configurable: true, get: readChildren })
      try {
        store.applyFold('close-all')

        expect(readChildren).not.toHaveBeenCalled()
        expect([...(store.getSnapshot() as ReadySnapshot).expansion.expandedIds]).toEqual([])
      } finally {
        Object.defineProperty(root, 'children', { configurable: true, value: children })
      }
    })

    it('keeps the caret and snapshot for already closed folds, and saves a single fold on idle', async () => {
      const clock = new FakeClock()
      const services = loadedState(nestedDocument, { currentParentId: null, selectedNodeId: 'root' })
      const store = new EditorStore(services, ids('unused'), clock)

      await store.initialize()
      store.selectNode('root', 2)
      await store.flushPersistence()
      services.saves.length = 0
      const before = store.getSnapshot() as ReadySnapshot

      store.applyFold('close-all')
      store.applyFold('close', 'root')

      expect(store.getSnapshot()).toBe(before)

      store.applyFold('open', 'root')

      expect(rowIds(store)).toEqual(['root', 'child', 'other'])

      clock.runAll()
      await tick()

      expect(services.saves).toHaveLength(1)
      expect(services.saves[0]).toMatchObject({ view: { expandedIds: ['root'] } })

      const opened = store.getSnapshot()

      store.applyFold('open', 'root')

      expect(store.getSnapshot()).toBe(opened)

      store.applyFold('close-all')

      expect((store.getSnapshot() as ReadySnapshot).focus).toBe(before.focus)
      expect((store.getSnapshot() as ReadySnapshot).location).toBe(before.location)

      clock.runAll()
      await tick()

      expect(services.saves).toHaveLength(2)
      expect(services.saves[1]).toMatchObject({ view: { expandedIds: [] } })
    })

    it('keeps each node’s expansion across entering, leaving, and breadcrumb navigation', async () => {
      const store = new EditorStore(
        loadedState(nestedDocument, { currentParentId: null, selectedNodeId: 'root' }),
        ids('unused'),
        new FakeClock(),
      )

      await store.initialize()
      store.toggleExpansion('root')
      store.toggleExpansion('child')

      expect(rowIds(store)).toEqual(['root', 'child', 'grandchild', 'other'])

      store.enter()

      expect(rowIds(store)).toEqual(['child', 'grandchild'])

      store.selectNode('child', 0)
      store.enter()

      expect(rowIds(store)).toEqual(['grandchild'])

      store.navigateToAncestor(null)

      expect(rowIds(store)).toEqual(['root', 'child', 'grandchild', 'other'])

      store.selectNode('child', 0)
      store.enter()
      store.leave()

      expect(store.getSnapshot()).toMatchObject({ location: { currentParentId: 'root', selectedNodeId: 'child' } })
      expect(rowIds(store)).toEqual(['child', 'grandchild'])
    })

    it('saves an expansion change by the idle and quit triggers without an undo entry', async () => {
      const clock = new FakeClock()
      const services = loadedState(nestedDocument, { currentParentId: null, selectedNodeId: 'root' })
      const store = new EditorStore(services, ids('unused'), clock)

      await store.initialize()

      store.toggleExpansion('root')

      expect(services.saves).toHaveLength(0)

      clock.runAll()
      await store.flushPersistence()

      expect(services.saves.at(-1)).toMatchObject({ version: 7, view: { expandedIds: ['root'] } })

      store.applyFold('open', 'child')
      await store.flushPersistence()

      expect(services.saves.at(-1)).toMatchObject({ view: { expandedIds: ['root', 'child'] } })

      store.undo()

      expect(rowIds(store)).toEqual(['root', 'child', 'grandchild', 'other'])
    })

    it('restores expansion and a descendant selection it displays after a restart', async () => {
      const store = new EditorStore(
        viewState(
          nestedDocument,
          { currentParentId: null, selectedNodeId: 'grandchild' },
          { expandedIds: ['root', 'child'] },
        ),
        ids('unused'),
        new FakeClock(),
      )

      await store.initialize()

      expect(rowIds(store)).toEqual(['root', 'child', 'grandchild', 'other'])
      expect(store.getSnapshot()).toMatchObject({
        location: { currentParentId: null, selectedNodeId: 'grandchild' },
        focus: { nodeId: 'grandchild', cursor: 0 },
      })
    })

    it('moves a restored selection hidden by a collapsed ancestor to the nearest displayed row', async () => {
      const store = new EditorStore(
        viewState(nestedDocument, { currentParentId: null, selectedNodeId: 'leaf' }, { expandedIds: ['root'] }),
        ids('unused'),
        new FakeClock(),
      )

      await store.initialize()

      expect(store.getSnapshot()).toMatchObject({
        location: { currentParentId: null, selectedNodeId: 'child' },
        focus: { nodeId: 'child', cursor: 0 },
      })
    })

    it('closes only the folds inside the current location with zM', async () => {
      const store = new EditorStore(
        viewState(
          nestedDocument,
          { currentParentId: 'root', selectedNodeId: 'grandchild' },
          { expandedIds: ['root', 'child', 'grandchild', 'other'] },
        ),
        ids('unused'),
        new FakeClock(),
      )

      await store.initialize()

      expect(rowIds(store)).toEqual(['child', 'grandchild', 'leaf'])

      store.applyFold('close-all')

      expect(rowIds(store)).toEqual(['child'])
      expect(store.getSnapshot()).toMatchObject({ location: { selectedNodeId: 'child' }, focus: { cursor: 0 } })

      store.navigateToAncestor(null)

      expect(rowIds(store)).toEqual(['root', 'child', 'other', 'other-child'])

      store.applyFold('close-all')

      expect(rowIds(store)).toEqual(['root', 'other'])
    })

    it('restores the selected row position and saves the live measurement on a viewport change', async () => {
      const clock = new FakeClock()
      const services = viewState(
        nestedDocument,
        { currentParentId: null, selectedNodeId: 'root' },
        { expandedIds: [], selectedRowTop: 240 },
      )
      const store = new EditorStore(services, ids('unused'), clock)

      expect(store.getRestoredSelectedRowTop()).toBeUndefined()

      store.noteViewportChange()
      await store.initialize()

      expect(store.getRestoredSelectedRowTop()).toBe(240)

      await store.flushPersistence()

      expect(services.saves).toHaveLength(0)

      let measured: number | undefined = 512.6
      const unregister = store.registerSelectedRowTopReader(() => measured)

      store.noteViewportChange()

      expect(services.saves).toHaveLength(0)

      clock.runAll()
      await store.flushPersistence()

      expect(services.saves.at(-1)).toMatchObject({ view: { expandedIds: [], selectedRowTop: 513 } })

      // A reading with no rendered row, or a non-finite one, keeps the last known value.
      measured = undefined

      store.toggleExpansion('root')
      await store.flushPersistence()

      expect(services.saves.at(-1)).toMatchObject({ view: { selectedRowTop: 513 } })

      measured = Number.NaN

      store.toggleExpansion('root')
      await store.flushPersistence()

      expect(services.saves.at(-1)).toMatchObject({ view: { selectedRowTop: 513 } })

      unregister()
      measured = 7

      store.toggleExpansion('root')
      await store.flushPersistence()

      expect(services.saves.at(-1)).toMatchObject({ view: { selectedRowTop: 513 } })
      expect(store.getRestoredSelectedRowTop()).toBe(240)
    })

    it('never postpones an idle save already armed when the user scrolls', async () => {
      const clock = new FakeClock()
      const services = loadedState(nestedDocument, { currentParentId: null, selectedNodeId: 'root' })
      const store = new EditorStore(services, ids('unused'), clock)

      await store.initialize()
      store.editText('root', 'Root edited')
      const clearTimeout = vi.spyOn(clock, 'clearTimeout')
      const setTimeout = vi.spyOn(clock, 'setTimeout')

      store.noteViewportChange()
      store.noteViewportChange()

      expect(clearTimeout).not.toHaveBeenCalled()
      expect(setTimeout).not.toHaveBeenCalled()

      clock.runAll()
      await store.flushPersistence()

      expect(services.saves).toHaveLength(1)

      // With nothing armed, a scroll arms the idle save itself.
      store.noteViewportChange()

      expect(setTimeout).toHaveBeenCalledOnce()
    })

    it('omits the selected row position while nothing has measured it', async () => {
      const services = loadedState(nestedDocument, { currentParentId: null, selectedNodeId: 'root' })
      const store = new EditorStore(services, ids('unused'), new FakeClock())

      await store.initialize()

      expect(store.getRestoredSelectedRowTop()).toBeUndefined()

      store.toggleExpansion('root')
      await store.flushPersistence()

      expect(services.saves.at(-1)).toMatchObject({ view: { expandedIds: ['root'] } })
      expect((services.saves.at(-1) as { view: object }).view).not.toHaveProperty('selectedRowTop')
    })

    it('keeps an undo site displayed after navigation left its branch expanded', async () => {
      const store = new EditorStore(
        loadedState(nestedDocument, { currentParentId: null, selectedNodeId: 'root' }),
        ids('unused'),
        new FakeClock(),
      )

      await store.initialize()
      store.toggleExpansion('root')
      store.toggleExpansion('child')
      store.editText('grandchild', 'Edited')
      store.selectNode('other', 0)
      store.enter()

      store.undo()

      expect(store.getSnapshot()).toMatchObject({
        location: { currentParentId: 'child', selectedNodeId: 'grandchild' },
      })
      expect(rowIds(store)).toContain('grandchild')
    })

    it('keeps the location when undoing the deletion of a visible descendant', async () => {
      const store = new EditorStore(
        loadedState(nestedDocument, { currentParentId: null, selectedNodeId: 'root' }),
        ids('unused'),
        new FakeClock(),
      )

      await store.initialize()
      store.toggleExpansion('root')
      store.toggleExpansion('child')
      store.selectNode('grandchild', 0)

      store.deleteSelected()

      expect(store.getSnapshot()).toMatchObject({ location: { currentParentId: null, selectedNodeId: 'child' } })

      store.undo()

      expect(store.getSnapshot()).toMatchObject({ location: { currentParentId: null, selectedNodeId: 'grandchild' } })
      expect(rowIds(store)).toContain('grandchild')

      store.redo()

      expect(store.getSnapshot()).toMatchObject({ location: { currentParentId: null, selectedNodeId: 'child' } })
      expect(rowIds(store)).not.toContain('grandchild')
    })

    it('keeps the location for a whole-node Visual delete and a subtree put on a visible descendant, and their undo', async () => {
      const store = new EditorStore(
        loadedState(nestedDocument, { currentParentId: null, selectedNodeId: 'root' }),
        ids('copy'),
        new FakeClock(),
      )

      await store.initialize()
      for (const id of ['root', 'child', 'grandchild']) store.toggleExpansion(id)
      const atRoot = (selectedNodeId: string) => ({ location: { currentParentId: null, selectedNodeId } })

      store.selectNode('leaf', 0)
      store.applyNodeVisual('d', 'leaf', 'leaf')

      expect(store.getSnapshot()).toMatchObject(atRoot('grandchild'))

      store.undo()

      expect(store.getSnapshot()).toMatchObject(atRoot('leaf'))

      store.pasteNodeForest('leaf', 'after', { nodes: [{ id: 'src', text: 'Src', children: [] }], sourceIds: [] })

      expect(store.getSnapshot()).toMatchObject(atRoot('copy'))

      store.undo()

      expect(store.getSnapshot()).toMatchObject(atRoot('leaf'))

      store.redo()

      expect(store.getSnapshot()).toMatchObject(atRoot('copy'))
    })

    it('does nothing when P puts a subtree or forest on the current-parent heading', async () => {
      const store = new EditorStore(
        loadedState(nestedDocument, { currentParentId: 'child', selectedNodeId: 'child' }),
        ids('copy'),
        new FakeClock(),
      )

      await store.initialize()
      const before = store.getSnapshot()

      expect(
        store.pasteNodeForest('child', 'before', {
          nodes: [{ id: 'src', text: 'Src', children: [] }],
          sourceIds: [],
        }),
      ).toBe(false)

      const after = store.getSnapshot()

      expect(after).toMatchObject({ document: (before as { document: unknown }).document })
      expect(after).toMatchObject({ location: { currentParentId: 'child', selectedNodeId: 'child' } })
    })

    it.each(['subtree', 'forest'] as const)(
      'puts a %s as first children of a populated or empty heading',
      async (kind) => {
        for (const children of [[], [{ id: 'existing', text: 'Existing', children: [] }]]) {
          const store = new EditorStore(
            loadedState(
              { roots: [{ id: 'parent', text: 'Parent', children }] },
              {
                currentParentId: 'parent',
                selectedNodeId: 'parent',
              },
            ),
            ids('copy', 'copy-2'),
            new FakeClock(),
          )

          await store.initialize()
          const before = store.getSnapshot()
          const source = { id: 'source', text: 'Source', children: [] }

          expect(
            kind === 'subtree'
              ? store.pasteNodeForest('parent', 'after', { nodes: [source], sourceIds: [] })
              : store.pasteNodeForest('parent', 'after', { nodes: [source], sourceIds: [] }, 2, true),
          ).toBe(true)

          const state = store.getSnapshot() as ReadySnapshot

          expect(state.document.roots[0]!.children.map((node) => node.id)).toEqual([
            'copy',
            ...(kind === 'forest' ? ['copy-2'] : []),
            ...children.map((node) => node.id),
          ])
          expect(state.location).toEqual({
            currentParentId: 'parent',
            selectedNodeId: kind === 'subtree' ? 'copy' : (children[0]?.id ?? 'copy-2'),
          })
          expect(state.focus).toMatchObject({ nodeId: state.location.selectedNodeId, cursor: 0 })

          store.undo()

          expect(store.getSnapshot()).toMatchObject({ document: (before as ReadySnapshot).document })

          store.redo()

          expect(store.getSnapshot()).toMatchObject({
            document: state.document,
            location: { currentParentId: 'parent' },
          })
        }
      },
    )

    it('keeps the location for Backspace on an empty visible descendant and for undoing a visible text edit', async () => {
      const store = new EditorStore(
        loadedState(nestedDocument, { currentParentId: null, selectedNodeId: 'root' }),
        ids('unused'),
        new FakeClock(),
      )

      await store.initialize()
      for (const id of ['root', 'child', 'grandchild']) store.toggleExpansion(id)

      store.editText('leaf', 'Edited')
      store.selectNode('other', 0)
      store.undo()

      expect(store.getSnapshot()).toMatchObject({ location: { currentParentId: null, selectedNodeId: 'leaf' } })

      store.editText('leaf', '')
      store.deleteEmptySelected()

      expect(store.getSnapshot()).toMatchObject({ location: { currentParentId: null, selectedNodeId: 'grandchild' } })

      store.undo()

      expect(store.getSnapshot()).toMatchObject({ location: { currentParentId: null, selectedNodeId: 'leaf' } })
    })
  })
  it('edits a whole-node Visual sibling range in one undo step and rejects paste into a source descendant', async () => {
    const services = loadedState(
      {
        roots: [
          { id: 'a', text: 'A', children: [{ id: 'a-child', text: 'child', children: [] }] },
          { id: 'b', text: 'B', children: [] },
          { id: 'c', text: 'C', children: [] },
        ],
      },
      { currentParentId: null, selectedNodeId: 'a' },
    )
    const store = new EditorStore(services, ids('new-node', 'copy-a', 'copy-child', 'copy-b'))

    await store.initialize()
    const forest = store.applyNodeVisual('y', 'a', 'b')!

    expect(forest.nodes.map((node) => node.id)).toEqual(['a', 'b'])
    expect(forest.nodes[0]?.children[0]?.id).toBe('a-child')

    store.enter()
    const before = store.getSnapshot()

    expect(store.pasteNodeForest('a-child', 'after', forest)).toBe(false)
    expect(store.applyNodeVisual('p', 'a-child', 'a-child', forest)).toBeUndefined()

    const rejected = store.getSnapshot()

    expect(rejected.status).toBe('ready')

    if (rejected.status !== 'ready') throw new Error('Editor did not load')

    expect(rejected.document).toBe(before.status === 'ready' ? before.document : undefined)
    expect(rejected.operationError).toMatch(/descendant/u)

    store.leave()
    store.applyNodeVisual('d', 'a', 'b')
    const deleted = store.getSnapshot()

    expect(deleted.status).toBe('ready')

    if (deleted.status !== 'ready') throw new Error('Editor did not load')

    expect(deleted.document.roots.map((node) => node.id)).toEqual(['c'])

    store.undo()
    const restored = store.getSnapshot()

    expect(restored.status).toBe('ready')

    if (restored.status !== 'ready') throw new Error('Editor did not load')

    expect(restored.document.roots.map((node) => node.id)).toEqual(['a', 'b', 'c'])
  })

  it('pastes a node forest with fresh IDs and changes case through selected descendants', async () => {
    const services = loadedState(
      {
        roots: [
          { id: 'a', text: 'Ab', children: [{ id: 'a-child', text: 'Cd', children: [] }] },
          { id: 'b', text: 'Ef', children: [] },
        ],
      },
      { currentParentId: null, selectedNodeId: 'a' },
    )
    const store = new EditorStore(services, ids('copy-a', 'copy-child'))

    await store.initialize()
    const forest = store.applyNodeVisual('y', 'a', 'a')!

    expect(store.pasteNodeForest('b', 'after', forest)).toBe(true)

    const pasted = store.getSnapshot()

    expect(pasted.status).toBe('ready')

    if (pasted.status !== 'ready') throw new Error('Editor did not load')

    expect(pasted.document.roots[2]?.id).toBe('copy-a')
    expect(pasted.document.roots[2]?.children[0]?.id).toBe('copy-child')

    store.applyNodeVisual('U', 'a', 'b')
    const upper = store.getSnapshot()

    expect(upper.status).toBe('ready')

    if (upper.status !== 'ready') throw new Error('Editor did not load')

    expect(upper.document.roots[0]?.text).toBe('AB')
    expect(upper.document.roots[0]?.children[0]?.text).toBe('CD')
    expect(upper.document.roots[1]?.text).toBe('EF')
  })

  it('deletes a counted sibling range with descendants in one undo step and clamps at the last sibling', async () => {
    const services = loadedState(
      {
        roots: [
          { id: 'a', text: 'A', children: [] },
          { id: 'b', text: 'B', children: [{ id: 'b-child', text: 'child', children: [] }] },
          { id: 'c', text: 'C', children: [] },
        ],
      },
      { currentParentId: null, selectedNodeId: 'b' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    const removed = store.deleteSiblingRange(5)

    expect(removed?.map((node) => node.id)).toEqual(['b', 'c'])
    expect(removed?.[0]?.children.map((node) => node.id)).toEqual(['b-child'])
    expect(store.getSnapshot()).toMatchObject({
      document: { roots: [{ id: 'a' }] },
      location: { selectedNodeId: 'a' },
    })

    store.undo()

    expect(store.getSnapshot()).toMatchObject({
      document: { roots: [{ id: 'a' }, { id: 'b', children: [{ id: 'b-child' }] }, { id: 'c' }] },
    })
  })

  it('leaves the document and history alone when counted deletion selects the current-parent heading', async () => {
    const services = loadedState(
      { roots: [{ id: 'a', text: 'A', children: [{ id: 'a1', text: 'A1', children: [] }] }] },
      { currentParentId: 'a', selectedNodeId: 'a' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    const before = store.getSnapshot()

    expect(store.deleteSiblingRange(2)).toBeUndefined()
    expect(store.getSnapshot()).toBe(before)
  })

  it('rejects counted forest puts before allocating IDs when descendant text exceeds the copy budget', async () => {
    const services = loadedState(
      { roots: [{ id: 'a', text: 'A', children: [] }] },
      { currentParentId: null, selectedNodeId: 'a' },
    )
    const createId = vi.fn(ids('c1', 'c2', 'c3', 'c4'))
    const store = new EditorStore(services, createId)
    await store.initialize()
    const forest = {
      nodes: [{ id: 'x', text: 'X', children: [{ id: 'y', text: 'A'.repeat(524_288), children: [] }] }],
      sourceIds: ['x'],
    }
    const before = store.getSnapshot()

    expect(store.pasteNodeForest('a', 'after', forest, 2)).toBe(false)
    expect(store.applyNodeVisual('p', 'a', 'a', forest, '', 2)).toBeUndefined()
    expect(store.applyNodeVisual('P', 'a', 'a', forest, '', 2)).toBeUndefined()

    expect(store.getSnapshot()).toBe(before)
    expect(createId).not.toHaveBeenCalled()
  })

  it('puts counted copies of a forest with fresh IDs in one undo step', async () => {
    const services = loadedState(
      {
        roots: [
          { id: 'a', text: 'A', children: [] },
          { id: 'b', text: 'B', children: [] },
        ],
      },
      { currentParentId: null, selectedNodeId: 'a' },
    )
    const store = new EditorStore(services, ids('c1', 'c2', 'c3'))

    await store.initialize()
    const forest = { nodes: [{ id: 'x', text: 'X', children: [] }], sourceIds: ['x'] }

    expect(store.pasteNodeForest('a', 'after', forest, 3)).toBe(true)
    expect(store.getSnapshot()).toMatchObject({
      document: { roots: [{ id: 'a' }, { id: 'c1' }, { id: 'c2' }, { id: 'c3' }, { id: 'b' }] },
      location: { selectedNodeId: 'c1' },
    })

    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ id: 'a' }, { id: 'b' }] } })
  })

  // @requirement PRODUCT.md §20.2.13
  describe('put on a node with children', () => {
    const source: TreeNode = { id: 'x', text: 'X', children: [{ id: 'x-child', text: 'XC', children: [] }] }
    const forest = { nodes: [source], sourceIds: ['x'] }
    const ready = (store: EditorStore): ReadySnapshot => {
      const snapshot = store.getSnapshot()
      if (snapshot.status !== 'ready') throw new Error('Editor did not load')
      return snapshot
    }
    const setup = async (idValues: string[], selectedNodeId = 'a') => {
      const store = new EditorStore(
        loadedState(
          {
            roots: [
              {
                id: 'a',
                text: 'A',
                children: [
                  { id: 'a1', text: 'A1', children: [] },
                  { id: 'a2', text: 'A2', children: [] },
                ],
              },
              { id: 'b', text: 'B', children: [] },
            ],
          },
          { currentParentId: null, selectedNodeId },
        ),
        ids(...idValues),
        new FakeClock(),
      )
      await store.initialize()
      store.applyFold('open', 'a')
      return store
    }

    it.each(['subtree', 'forest'] as const)('puts a %s after a folded branch without opening it', async (kind) => {
      const store = await setup(['c1', 'c2', 'c3', 'c4'])

      store.applyFold('close', 'a')
      const before = ready(store)
      const result =
        kind === 'subtree'
          ? store.pasteNodeForest('a', 'after', { nodes: [source], sourceIds: ['x'] })
          : store.pasteNodeForest('a', 'after', forest, 2)

      expect(result).toBe(true)

      const state = ready(store)

      expect(state.document.roots.map((node) => node.id)).toEqual(
        kind === 'subtree' ? ['a', 'c1', 'b'] : ['a', 'c1', 'c3', 'b'],
      )
      expect(state.document.roots[0]).toBe(before.document.roots[0])
      expect(state.location).toEqual({ currentParentId: null, selectedNodeId: 'c1' })
      expect(state.focus).toMatchObject({ nodeId: 'c1', cursor: 0 })
      expect(state.expansion).toBe(before.expansion)

      store.undo()

      expect(ready(store).document).toEqual(before.document)

      store.redo()

      expect(ready(store).document).toEqual(state.document)
      expect(ready(store).expansion).toBe(before.expansion)
    })

    it('selects the next sibling after gp on a folded branch', async () => {
      const store = await setup(['c1', 'c2'])

      store.applyFold('close', 'a')

      expect(store.pasteNodeForest('a', 'after', forest, 1, true)).toBe(true)
      expect(ready(store).document.roots.map((node) => node.id)).toEqual(['a', 'c1', 'b'])
      expect(ready(store).location.selectedNodeId).toBe('b')
      expect(ready(store).expansion.expandedIds.has('a')).toBe(false)
    })

    it('puts a subtree as the first child, keeps the location, and keeps the fold open', async () => {
      const store = await setup(['c1', 'c2'])

      expect(store.pasteNodeForest('a', 'after', { nodes: [source], sourceIds: ['x'] })).toBe(true)

      const state = ready(store)

      expect(state.document.roots.map((node) => node.id)).toEqual(['a', 'b'])
      expect(state.document.roots[0]!.children.map((node) => node.id)).toEqual(['c1', 'a1', 'a2'])
      expect(state.document.roots[0]!.children[0]!.children.map((node) => node.id)).toEqual(['c2'])
      expect(state.location).toEqual({ currentParentId: null, selectedNodeId: 'c1' })
      expect(state.expansion.expandedIds.has('a')).toBe(true)

      store.undo()

      expect(ready(store).document.roots[0]!.children.map((node) => node.id)).toEqual(['a1', 'a2'])
    })

    it('puts counted forest copies as the first children in one undo step', async () => {
      const store = await setup(['c1', 'c2', 'c3', 'c4'])

      expect(store.pasteNodeForest('a', 'after', forest, 2)).toBe(true)
      expect(ready(store).document.roots[0]!.children.map((node) => node.id)).toEqual(['c1', 'c3', 'a1', 'a2'])
      expect(ready(store).location.selectedNodeId).toBe('c1')

      store.undo()

      expect(ready(store).document.roots[0]!.children.map((node) => node.id)).toEqual(['a1', 'a2'])
    })

    it('selects the old first child after a put that leaves the caret after the content', async () => {
      const store = await setup(['c1', 'c2'])

      expect(store.pasteNodeForest('a', 'after', forest, 1, true)).toBe(true)
      expect(ready(store).document.roots[0]!.children.map((node) => node.id)).toEqual(['c1', 'a1', 'a2'])
      expect(ready(store).location.selectedNodeId).toBe('a1')
      expect(ready(store).expansion.expandedIds.has('a')).toBe(true)
    })

    it('keeps the sibling-before put and the sibling put on a leaf', async () => {
      const store = await setup(['c1', 'c2', 'c3', 'c4'])

      store.applyFold('close', 'a')

      expect(store.pasteNodeForest('a', 'before', { nodes: [source], sourceIds: ['x'] })).toBe(true)
      expect(ready(store).document.roots.map((node) => node.id)).toEqual(['c1', 'a', 'b'])
      expect(ready(store).document.roots[1]!.children.map((node) => node.id)).toEqual(['a1', 'a2'])
      expect(ready(store).expansion.expandedIds.has('a')).toBe(false)
      expect(store.pasteNodeForest('b', 'after', { nodes: [source], sourceIds: ['x'] })).toBe(true)
      expect(ready(store).document.roots.map((node) => node.id)).toEqual(['c1', 'a', 'b', 'c3'])
    })

    it('keeps P inactive for the current-parent heading', async () => {
      const store = new EditorStore(
        loadedState(
          { roots: [{ id: 'a', text: 'A', children: [{ id: 'a1', text: 'A1', children: [] }] }] },
          { currentParentId: 'a', selectedNodeId: 'a' },
        ),
        ids('unused'),
        new FakeClock(),
      )

      await store.initialize()
      const before = store.getSnapshot()

      expect(store.pasteNodeForest('a', 'before', { nodes: [source], sourceIds: ['x'] })).toBe(false)
      expect(store.pasteNodeForest('a', 'before', forest)).toBe(false)
      expect(store.getSnapshot()).toBe(before)
    })

    it.each([false, true])('rejects putting the heading into its own children (empty: %s)', async (empty) => {
      const own: TreeNode = {
        id: 'parent',
        text: 'Parent',
        children: empty ? [] : [{ id: 'child', text: '', children: [] }],
      }
      const createId = vi.fn(() => 'unused')
      const store = new EditorStore(
        loadedState(
          { roots: [own] },
          {
            currentParentId: 'parent',
            selectedNodeId: 'parent',
          },
        ),
        createId,
        new FakeClock(),
      )

      await store.initialize()
      const before = store.getSnapshot() as ReadySnapshot

      expect(store.pasteNodeForest('parent', 'after', { nodes: [own], sourceIds: ['parent'] })).toBe(false)
      expect(store.pasteNodeForest('parent', 'after', { nodes: [own], sourceIds: ['parent'] }, 2)).toBe(false)
      expect((store.getSnapshot() as ReadySnapshot).document).toBe(before.document)
      expect((store.getSnapshot() as ReadySnapshot).operationError).toBe(
        'Cannot paste a node into one of its descendants.',
      )
      expect(createId).not.toHaveBeenCalled()
    })

    it('rejects a put of the node into its own children', async () => {
      const store = await setup(['unused'])
      const own = { id: 'a', text: 'A', children: [{ id: 'a1', text: 'A1', children: [] }] }
      const before = ready(store)
      const result = store.pasteNodeForest('a', 'after', { nodes: [own], sourceIds: ['a'] })

      expect(result).toBe(false)
      expect(ready(store).operationError).toBe('Cannot paste a node into one of its descendants.')
      expect(ready(store).document).toBe(before.document)
      expect(ready(store).expansion).toBe(before.expansion)
    })

    it('rejects a put whose content would pass the depth limit as a child', async () => {
      let node: TreeNode = { id: 'leaf', text: '', children: [] }
      node = { id: 'n', text: '', children: [node] }
      // `n` sits at depth MAX - 1, so its children are at the limit and a two-level subtree cannot fit.
      for (let level = MAX_DOCUMENT_DEPTH - 2; level >= 1; level -= 1) {
        node = { id: `p${level}`, text: '', children: [node] }
      }
      const store = new EditorStore(
        loadedState({ roots: [node] }, { currentParentId: null, selectedNodeId: 'n' }),
        ids('c1', 'c2'),
        new FakeClock(),
      )

      await store.initialize()
      store.applyFold('open', 'n')
      const before = ready(store)

      expect(store.pasteNodeForest('n', 'after', { nodes: [source], sourceIds: ['x'] })).toBe(false)
      expect(ready(store).operationError).toBe(MAX_DOCUMENT_DEPTH_ERROR)
      expect(ready(store).document).toBe(before.document)
      expect(ready(store).expansion).toBe(before.expansion)
    })
  })

  it('replaces a range with counted forest copies in one undo step and returns the removed range', async () => {
    const services = loadedState(
      {
        roots: [
          { id: 'a', text: 'A', children: [] },
          { id: 'b', text: 'B', children: [{ id: 'b-child', text: 'child', children: [] }] },
          { id: 'c', text: 'C', children: [] },
        ],
      },
      { currentParentId: null, selectedNodeId: 'b' },
    )
    const store = new EditorStore(services, ids('c1', 'c2', 'c3'))

    await store.initialize()
    const forest = { nodes: [{ id: 'x', text: 'X', children: [] }], sourceIds: ['x'] }

    const removed = store.applyNodeVisual('p', 'b', 'b', forest, '', 3)

    expect(removed?.sourceIds).toEqual(['b'])
    expect(removed?.nodes[0]?.children.map((node) => node.id)).toEqual(['b-child'])
    expect(store.getSnapshot()).toMatchObject({
      document: { roots: [{ id: 'a' }, { id: 'c1' }, { id: 'c2' }, { id: 'c3' }, { id: 'c' }] },
      location: { selectedNodeId: 'c1' },
    })

    store.undo()

    expect(store.getSnapshot()).toMatchObject({
      document: { roots: [{ id: 'a' }, { id: 'b', children: [{ id: 'b-child' }] }, { id: 'c' }] },
    })
  })

  // @requirement PRODUCT.md §16.2
  it('blocks a Visual put and a Visual text replacement while locked and reports the rejection', async () => {
    const { store } = await lockEditor(new FakeClock(), [
      { id: 'root', text: 'root text', children: [] },
      { id: 'b', text: 'B', children: [] },
    ])
    const before = store.getSnapshot()
    const forest = { nodes: [{ id: 'x', text: 'X', children: [] }], sourceIds: ['x'] }

    expect(store.applyNodeVisual('p', 'b', 'b', forest, '', 2)).toBeUndefined()
    expect(store.replaceTextRange('b', 0, 1, 'ZZ')).toBe(false)
    expect(store.replaceTextRanges('b', [{ start: 0, end: 1, inserted: 'ZZ' }])).toBe(false)
    expect(store.getSnapshot()).toBe(before)
  })

  it('replaces selected node ranges with an empty node or a captured forest and undoes each command', async () => {
    const services = loadedState(
      {
        roots: [
          { id: 'a', text: 'A', children: [] },
          { id: 'b', text: 'B', children: [] },
          { id: 'c', text: 'C', children: [] },
        ],
      },
      { currentParentId: null, selectedNodeId: 'a' },
    )
    const store = new EditorStore(services, ids('empty', 'copy-a', 'copy-b', 'open'))

    await store.initialize()
    const forest = store.applyNodeVisual('y', 'a', 'b')!
    store.applyNodeVisual('c', 'a', 'b')
    let snapshot = store.getSnapshot()
    if (snapshot.status !== 'ready') throw new Error('Editor did not load')

    expect(snapshot.document.roots.map((node) => node.text)).toEqual(['', 'C'])
    expect(snapshot.location.selectedNodeId).toBe('empty')

    store.undo()
    snapshot = store.getSnapshot()
    if (snapshot.status !== 'ready') throw new Error('Editor did not load')

    expect(snapshot.document.roots.map((node) => node.text)).toEqual(['A', 'B', 'C'])

    store.applyNodeVisual('P', 'a', 'b', forest)
    snapshot = store.getSnapshot()
    if (snapshot.status !== 'ready') throw new Error('Editor did not load')

    expect(snapshot.document.roots.map((node) => node.id)).toEqual(['copy-a', 'copy-b', 'c'])

    store.undo()
    store.createSiblingWithText('after', 'opened')
    snapshot = store.getSnapshot()
    if (snapshot.status !== 'ready') throw new Error('Editor did not load')

    expect(snapshot.document.roots.map((node) => node.text)).toEqual(['A', 'opened', 'B', 'C'])

    store.undo()
    snapshot = store.getSnapshot()
    if (snapshot.status !== 'ready') throw new Error('Editor did not load')

    expect(snapshot.document.roots.map((node) => node.text)).toEqual(['A', 'B', 'C'])
  })

  it('keeps invalid or unchanged whole-node Visual operations out of history', async () => {
    const services = loadedState(
      {
        roots: [
          { id: 'a', text: 'lower', children: [] },
          { id: 'b', text: 'also lower', children: [] },
        ],
      },
      { currentParentId: null, selectedNodeId: 'a' },
    )
    const store = new EditorStore(services, ids('replacement'))

    await store.initialize()
    const initial = store.getSnapshot()

    expect(store.applyNodeVisual('d', 'missing', 'b')).toBeUndefined()
    expect(store.applyNodeVisual('p', 'a', 'b')).toBeUndefined()
    expect(store.applyNodeVisual('u', 'a', 'b')).toBeUndefined()
    expect(store.pasteNodeForest('a', 'before', { nodes: [], sourceIds: [] })).toBe(false)
    expect(store.getSnapshot()).toBe(initial)

    store.applyNodeVisual('x', 'a', 'b')
    const deleted = store.getSnapshot()
    if (deleted.status !== 'ready') throw new Error('Editor did not load')

    expect(deleted.document.roots).toEqual([{ id: 'replacement', text: '', children: [] }])

    store.undo()
    const restored = store.getSnapshot()
    if (restored.status !== 'ready') throw new Error('Editor did not load')

    expect(restored.document.roots.map((node) => node.id)).toEqual(['a', 'b'])
  })

  // @requirement PRODUCT.md §20.2.11
  it('keeps hyperlink offsets valid and the link unchanged when subtree case conversion expands Unicode text', async () => {
    const url = 'https://example.com'
    const services = loadedState(
      { roots: [{ id: 'a', text: `ß ${url}`, links: [{ start: 2, end: 2 + url.length, url }], children: [] }] },
      { currentParentId: null, selectedNodeId: 'a' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    store.applyNodeVisual('U', 'a', 'a')
    const snapshot = store.getSnapshot()
    if (snapshot.status !== 'ready') throw new Error('Editor did not load')

    expect(snapshot.document.roots[0]?.text).toBe(`SS ${url}`)
    expect(snapshot.document.roots[0]?.links).toEqual([{ start: 3, end: 3 + url.length, url }])
  })

  it.each(['split', 'child', 'child with text', 'add child'] as const)(
    'reports maximum depth for %s without changing state',
    async (command) => {
      const deepest: TreeNode = {
        id: `n${MAX_DOCUMENT_DEPTH - 1}`,
        text: `node-${MAX_DOCUMENT_DEPTH - 1}`,
        children: [],
      }
      let root: TreeNode = deepest
      for (let index = MAX_DOCUMENT_DEPTH - 2; index >= 0; index -= 1) {
        root = { id: `n${index}`, text: index === 0 ? 'root' : `node-${index}`, children: [root] }
      }
      const services = loadedState({ roots: [root] }, { currentParentId: deepest.id, selectedNodeId: deepest.id })
      const createId = vi.fn(() => 'must-not-be-consumed')
      const store = new EditorStore(services, createId)

      await store.initialize()
      const before = store.getSnapshot()
      if (before.status !== 'ready') throw new Error('Expected a ready editor.')

      if (command === 'split') expect(store.createSiblingOrFirstChild(0)).toBe(false)
      else if (command === 'child') expect(store.createChild()).toBe(false)
      else if (command === 'add child') expect(store.addOutlineItem('child')).toBe(false)
      else store.createChildWithText('Inserted')

      const after = store.getSnapshot()

      expect(after).toMatchObject({
        status: 'ready',
        location: { currentParentId: deepest.id, selectedNodeId: deepest.id },
        operationError: 'Nodes cannot be nested deeper than 20 levels.',
      })

      if (after.status !== 'ready') throw new Error('Expected a ready editor.')

      expect(after.document).toEqual(before.document)
      expect(after.focus).toEqual(before.focus)
      expect(createId).not.toHaveBeenCalled()
      expect(services.saves).toEqual([])

      store.undo()

      expect(store.getSnapshot()).toMatchObject({ location: { selectedNodeId: deepest.id } })
    },
  )

  it.each(['forest', 'visual'] as const)('rejects an over-depth %s paste without changing state', async (command) => {
    const deepest: TreeNode = {
      id: `n${MAX_DOCUMENT_DEPTH - 1}`,
      text: `node-${MAX_DOCUMENT_DEPTH - 1}`,
      children: [],
    }
    let root: TreeNode = deepest
    for (let index = MAX_DOCUMENT_DEPTH - 2; index >= 0; index -= 1) {
      root = { id: `n${index}`, text: index === 0 ? 'root' : `node-${index}`, children: [root] }
    }
    const services = loadedState(
      { roots: [root] },
      { currentParentId: `n${MAX_DOCUMENT_DEPTH - 2}`, selectedNodeId: deepest.id },
    )
    const createId = vi.fn(() => 'must-not-be-consumed')
    const store = new EditorStore(services, createId)

    await store.initialize()
    const before = store.getSnapshot()
    if (before.status !== 'ready') throw new Error('Expected a ready editor.')
    const source: TreeNode = {
      id: 'source',
      text: 'Source',
      children: [{ id: 'source-child', text: 'Child', children: [] }],
    }
    const forest = { nodes: [source], sourceIds: ['source'] }

    if (command === 'forest') expect(store.pasteNodeForest(deepest.id, 'after', forest)).toBe(false)
    else expect(store.applyNodeVisual('p', deepest.id, deepest.id, forest)).toBeUndefined()

    const after = store.getSnapshot()

    expect(after).toMatchObject({
      status: 'ready',
      location: { currentParentId: `n${MAX_DOCUMENT_DEPTH - 2}`, selectedNodeId: deepest.id },
      operationError: MAX_DOCUMENT_DEPTH_ERROR,
    })

    if (after.status !== 'ready') throw new Error('Expected a ready editor.')

    expect(after.document).toEqual(before.document)
    expect(after.focus).toEqual(before.focus)
    expect(createId).not.toHaveBeenCalled()
    expect(services.saves).toEqual([])

    store.undo()

    expect(store.getSnapshot()).toMatchObject({ location: { selectedNodeId: deepest.id } })

    // The document is still valid, so a later change saves normally instead of failing on the
    // over-depth document the rejected paste must never create.
    expect(store.createSibling('after')).toBe(true)

    await store.flushPersistence()

    expect(services.saves).toHaveLength(1)
  })

  it('advances the structural version for displayed-list changes but not for text edits or selection', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: 'Root', children: [{ id: 'child', text: 'Child', children: [] }] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('next'))

    await store.initialize()
    const initial = store.getSnapshot()
    if (initial.status !== 'ready') throw new Error('Expected a ready editor.')

    store.editText('root', 'Changed')
    store.selectNode('child', 0)
    const afterEdits = store.getSnapshot()
    if (afterEdits.status !== 'ready') throw new Error('Expected a ready editor.')

    expect(afterEdits.structuralVersion).toBe(initial.structuralVersion)

    store.enter()
    const afterEnter = store.getSnapshot()
    if (afterEnter.status !== 'ready') throw new Error('Expected a ready editor.')

    expect(afterEnter.structuralVersion).toBeGreaterThan(initial.structuralVersion)

    store.createSiblingOrFirstChild(0)
    const afterStructural = store.getSnapshot()
    if (afterStructural.status !== 'ready') throw new Error('Expected a ready editor.')

    expect(afterStructural.structuralVersion).toBeGreaterThan(afterEnter.structuralVersion)

    store.undo()
    const afterUndo = store.getSnapshot()
    if (afterUndo.status !== 'ready') throw new Error('Expected a ready editor.')

    expect(afterUndo.structuralVersion).toBeGreaterThan(afterStructural.structuralVersion)
  })

  it('creates an initial root and a sibling split', async () => {
    const store = new EditorStore(createServices(), ids('root', 'next'))

    await store.initialize()
    store.editText('root', 'Current')

    const changed = store.createSiblingOrFirstChild(3)

    const state = store.getSnapshot()

    expect(changed).toBe(true)
    expect(state.status).toBe('ready')
    if (state.status === 'ready') {
      expect(state.document.roots.map((node) => [node.id, node.text])).toEqual([
        ['root', 'Cur'],
        ['next', 'rent'],
      ])
      expect(state.location.selectedNodeId).toBe('next')
    }
  })

  it('creates an empty sibling before a node when Enter is pressed at the beginning', async () => {
    const services = loadedState(
      {
        roots: [{ id: 'root', text: 'Current', children: [{ id: 'child', text: 'Child', children: [] }] }],
      },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('before'))

    await store.initialize()

    store.createSiblingOrFirstChild(0)

    const state = store.getSnapshot()

    expect(state.status).toBe('ready')
    if (state.status === 'ready') {
      expect(state.document.roots.map((node) => [node.id, node.text, node.children.map((child) => child.id)])).toEqual([
        ['before', '', []],
        ['root', 'Current', ['child']],
      ])
      expect(state.location.selectedNodeId).toBe('root')
      expect(state.focus).toMatchObject({ nodeId: 'root', cursor: 0 })
    }
  })

  it('creates the next sibling after an empty node when Enter is pressed', async () => {
    const services = loadedState(
      {
        roots: [
          { id: 'root', text: 'Current', children: [] },
          { id: 'empty', text: '', children: [] },
        ],
      },
      { currentParentId: null, selectedNodeId: 'empty' },
    )
    const store = new EditorStore(services, ids('next'))

    await store.initialize()

    store.createSiblingOrFirstChild(0)

    expect(store.getSnapshot()).toMatchObject({
      status: 'ready',
      document: { roots: [{ id: 'root' }, { id: 'empty' }, { id: 'next' }] },
      location: { selectedNodeId: 'next' },
      focus: { nodeId: 'next', cursor: 0 },
    })
  })

  // @requirement PRODUCT.md §8.2
  it('moves a final empty inline child after its parent on Enter', async () => {
    const services = loadedState(
      { roots: [{ id: 'parent', text: 'Parent', children: [{ id: 'empty', text: '', children: [] }] }] },
      { currentParentId: null, selectedNodeId: 'parent' },
    )
    const createId = vi.fn(() => 'unused')
    const store = new EditorStore(services, createId)
    await store.initialize()
    store.toggleExpansion('parent')
    store.selectNode('empty', 0)

    const moved = store.createSiblingOrFirstChild(0)

    expect(moved).toBe(true)
    expect(store.getSnapshot()).toMatchObject({
      document: {
        roots: [
          { id: 'parent', children: [] },
          { id: 'empty', text: '' },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'empty' },
    })
    expect(createId).not.toHaveBeenCalled()
  })

  it.each([false, true])('Enter at text end follows the selected parent expansion (expanded: %s)', async (expanded) => {
    const services = loadedState(
      { roots: [{ id: 'root', text: 'Root', children: [{ id: 'child', text: 'Child', children: [] }] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('created'))

    await store.initialize()
    if (expanded) store.toggleExpansion('root')
    const before = store.getSnapshot() as ReadySnapshot
    store.createSiblingOrFirstChild(4)
    const after = store.getSnapshot() as ReadySnapshot

    expect(after.document.roots.map((node) => node.id)).toEqual(expanded ? ['root'] : ['root', 'created'])
    expect(after.document.roots[0]!.children.map((node) => node.id)).toEqual(
      expanded ? ['created', 'child'] : ['child'],
    )
    expect(after.location).toEqual({ currentParentId: null, selectedNodeId: 'created' })
    expect(after.focus).toMatchObject({ nodeId: 'created', cursor: 0 })
    expect(after.expansion).toBe(before.expansion)

    store.undo()

    expect((store.getSnapshot() as ReadySnapshot).document).toEqual(before.document)

    store.redo()

    expect((store.getSnapshot() as ReadySnapshot).document).toEqual(after.document)
  })

  it('creates a first child from the focused current parent', async () => {
    const store = new EditorStore(createServices(), ids('root', 'child'))

    await store.initialize()
    store.enter()
    store.createSiblingOrFirstChild(0)

    const state = store.getSnapshot()

    expect(state.status).toBe('ready')
    if (state.status === 'ready') {
      expect(state.document.roots[0]!.children[0]!.id).toBe('child')
      expect(state.location).toEqual({ currentParentId: 'root', selectedNodeId: 'child' })
    }
  })

  it('creates and focuses a child with Vim structural insertion', async () => {
    const store = new EditorStore(createServices(), ids('root', 'child', 'empty-grandchild', 'grandchild'))

    await store.initialize()

    expect(store.createChild()).toBe(true)
    expect(store.getSnapshot()).toMatchObject({
      document: { roots: [{ id: 'root', children: [{ id: 'child', text: '' }] }] },
      location: { currentParentId: 'root', selectedNodeId: 'child' },
    })

    store.createChildWithText('')
    store.createChildWithText('Grandchild')

    expect(store.getSnapshot()).toMatchObject({
      document: {
        roots: [
          {
            children: [
              { children: [{ id: 'empty-grandchild', children: [{ id: 'grandchild', text: 'Grandchild' }] }] },
            ],
          },
        ],
      },
      location: { currentParentId: 'empty-grandchild', selectedNodeId: 'grandchild' },
    })
  })

  it('creates an empty sibling before or after the selected node and focuses the new node', async () => {
    const services = loadedState(
      {
        roots: [
          {
            id: 'root',
            text: 'Root',
            children: [
              { id: 'a', text: 'A', children: [] },
              { id: 'b', text: 'B', children: [] },
            ],
          },
        ],
      },
      { currentParentId: 'root', selectedNodeId: 'b' },
    )
    const store = new EditorStore(services, ids('before', 'after'))

    await store.initialize()

    expect(store.createSibling('before')).toBe(true)
    expect(store.getSnapshot()).toMatchObject({
      status: 'ready',
      document: { roots: [{ id: 'root', children: [{ id: 'a' }, { id: 'before', text: '' }, { id: 'b' }] }] },
      location: { currentParentId: 'root', selectedNodeId: 'before' },
      focus: { nodeId: 'before', cursor: 0 },
    })

    expect(store.createSibling('after')).toBe(true)
    expect(store.getSnapshot()).toMatchObject({
      status: 'ready',
      document: {
        roots: [
          { id: 'root', children: [{ id: 'a' }, { id: 'before', text: '' }, { id: 'after', text: '' }, { id: 'b' }] },
        ],
      },
      location: { currentParentId: 'root', selectedNodeId: 'after' },
      focus: { nodeId: 'after', cursor: 0 },
    })
  })

  it.each([false, true])(
    'opens below according to expansion, including replay with text (expanded: %s)',
    async (expanded) => {
      const services = loadedState(
        {
          roots: [
            {
              id: 'root',
              text: 'Root',
              children: [
                { id: 'p', text: 'P', children: [{ id: 'c', text: 'C', children: [] }] },
                { id: 'leaf', text: 'Leaf', children: [] },
              ],
            },
          ],
        },
        { currentParentId: 'root', selectedNodeId: 'p' },
      )
      const store = new EditorStore(services, ids('first', 'repeat'))
      const ready = (target: EditorStore) => target.getSnapshot() as ReadySnapshot

      await store.initialize()
      if (expanded) store.toggleExpansion('p')
      const expansionBefore = ready(store).expansion

      expect(store.createSibling('after')).toBe(true)
      expect(ready(store)).toMatchObject({
        document: {
          roots: [
            {
              children: expanded
                ? [{ id: 'p', children: [{ id: 'first', text: '' }, { id: 'c' }] }, { id: 'leaf' }]
                : [{ id: 'p', children: [{ id: 'c' }] }, { id: 'first', text: '' }, { id: 'leaf' }],
            },
          ],
        },
        location: { currentParentId: 'root', selectedNodeId: 'first' },
        focus: { nodeId: 'first', cursor: 0 },
      })
      expect(ready(store).expansion).toBe(expansionBefore)

      store.undo()

      expect(ready(store).document.roots[0]!.children[0]!.children.map((node) => node.id)).toEqual(['c'])

      store.redo()

      expect(ready(store).location.selectedNodeId).toBe('first')

      store.undo()

      store.selectNode('p', 0)
      store.createSiblingWithText('after', 'Typed')
      const parent = ready(store).document.roots[0]!.children[0]!

      expect(parent.children.map((node) => node.id)).toEqual(expanded ? ['repeat', 'c'] : ['c'])

      const inserted = expanded ? parent.children[0]! : ready(store).document.roots[0]!.children[1]!

      expect(inserted).toMatchObject({ id: 'repeat', text: 'Typed' })
      expect(ready(store).expansion).toBe(expansionBefore)
    },
  )

  it('returns to the current parent after deleting its only child', async () => {
    const store = new EditorStore(createServices(), ids('root', 'child'))

    await store.initialize()
    store.enter()
    store.createSiblingOrFirstChild(0)

    store.deleteSelected()

    const state = store.getSnapshot()

    expect(state.status).toBe('ready')
    if (state.status === 'ready') {
      expect(state.location).toEqual({ currentParentId: 'root', selectedNodeId: 'root' })
    }
  })

  it('deletes an empty node on Backspace and selects the previous sibling at the end', async () => {
    const services = loadedState(
      {
        roots: [
          {
            id: 'root',
            text: 'Root',
            children: [
              { id: 'a', text: 'Alpha', children: [] },
              { id: 'b', text: '', children: [] },
            ],
          },
        ],
      },
      { currentParentId: 'root', selectedNodeId: 'b' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    store.deleteEmptySelected()

    const state = store.getSnapshot()

    expect(state.status).toBe('ready')
    if (state.status === 'ready') {
      expect(state.document.roots[0]!.children.map((node) => node.id)).toEqual(['a'])
      expect(state.location).toEqual({ currentParentId: 'root', selectedNodeId: 'a' })
      expect(state.focus).toMatchObject({ nodeId: 'a', cursor: 5 })
    }
  })

  it('focuses the current parent when Backspace deletes the first child with no previous sibling', async () => {
    const services = loadedState(
      {
        roots: [
          {
            id: 'root',
            text: 'Parent',
            children: [
              { id: 'a', text: '', children: [] },
              { id: 'b', text: 'B', children: [] },
            ],
          },
        ],
      },
      { currentParentId: 'root', selectedNodeId: 'a' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    store.deleteEmptySelected()

    const state = store.getSnapshot()

    expect(state.status).toBe('ready')
    if (state.status === 'ready') {
      expect(state.document.roots[0]!.children.map((node) => node.id)).toEqual(['b'])
      expect(state.location).toEqual({ currentParentId: 'root', selectedNodeId: 'root' })
      expect(state.focus).toMatchObject({ nodeId: 'root', cursor: 6 })
    }
  })

  it('focuses the current parent when Backspace deletes the only child', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: 'Parent', children: [{ id: 'a', text: '', children: [] }] }] },
      { currentParentId: 'root', selectedNodeId: 'a' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    store.deleteEmptySelected()

    const state = store.getSnapshot()

    expect(state.status).toBe('ready')
    if (state.status === 'ready') {
      expect(state.document.roots[0]!.children).toEqual([])
      expect(state.location).toEqual({ currentParentId: 'root', selectedNodeId: 'root' })
    }
  })

  it('deletes an empty subtree on Backspace', async () => {
    const services = loadedState(
      {
        roots: [
          {
            id: 'root',
            text: 'Root',
            children: [{ id: 'a', text: '', children: [{ id: 'a1', text: 'A1', children: [] }] }],
          },
        ],
      },
      { currentParentId: 'root', selectedNodeId: 'a' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    store.deleteEmptySelected()

    const state = store.getSnapshot()

    expect(state.status === 'ready' && state.document.roots[0]!.children).toEqual([])
  })

  it('keeps the only empty root when Backspace is pressed', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: '', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    const removed = store.deleteEmptySelected()

    const state = store.getSnapshot()

    expect(removed).toBe(false)
    expect(state.status).toBe('ready')
    if (state.status === 'ready') {
      expect(state.document.roots.map((node) => node.id)).toEqual(['root'])
      expect(state.location).toEqual({ currentParentId: null, selectedNodeId: 'root' })
    }
  })

  it('selects the next root at the beginning when Backspace deletes an empty first root', async () => {
    const services = loadedState(
      {
        roots: [
          { id: 'r1', text: '', children: [] },
          { id: 'r2', text: 'Second', children: [] },
        ],
      },
      { currentParentId: null, selectedNodeId: 'r1' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    const removed = store.deleteEmptySelected()

    const state = store.getSnapshot()

    expect(removed).toBe(true)
    expect(state.status).toBe('ready')
    if (state.status === 'ready') {
      expect(state.document.roots.map((node) => node.id)).toEqual(['r2'])
      expect(state.location).toEqual({ currentParentId: null, selectedNodeId: 'r2' })
      expect(state.focus).toMatchObject({ nodeId: 'r2', cursor: 0 })
    }
  })

  it('does nothing when Backspace is pressed on a non-empty node or the current parent', async () => {
    const nonEmpty = loadedState(
      { roots: [{ id: 'root', text: 'Root', children: [{ id: 'a', text: 'A', children: [] }] }] },
      { currentParentId: 'root', selectedNodeId: 'a' },
    )
    const store = new EditorStore(nonEmpty, ids('unused'))

    await store.initialize()

    const removed = store.deleteEmptySelected()

    expect(removed).toBe(false)
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', document: { roots: [{ children: [{ id: 'a' }] }] } })

    const emptyParent = loadedState(
      { roots: [{ id: 'root', text: '', children: [] }] },
      { currentParentId: 'root', selectedNodeId: 'root' },
    )
    const parentStore = new EditorStore(emptyParent, ids('unused'))

    await parentStore.initialize()

    const removedParent = parentStore.deleteEmptySelected()

    expect(removedParent).toBe(false)
    expect(parentStore.getSnapshot()).toMatchObject({
      status: 'ready',
      document: { roots: [{ id: 'root' }] },
      location: { currentParentId: 'root' },
    })
  })

  it('preserves the caret position when ArrowUp moves from the first child to the current parent', async () => {
    const services = loadedState(
      {
        roots: [
          {
            id: 'root',
            text: 'Parent',
            children: [
              { id: 'a', text: 'A', children: [] },
              { id: 'b', text: 'B', children: [] },
            ],
          },
        ],
      },
      { currentParentId: 'root', selectedNodeId: 'a' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    store.moveSelection('up', 1)

    const state = store.getSnapshot()

    expect(state.status).toBe('ready')
    if (state.status === 'ready') {
      expect(state.location).toEqual({ currentParentId: 'root', selectedNodeId: 'root' })
      expect(state.focus).toMatchObject({ nodeId: 'root', cursor: 1 })
    }
  })

  it('moves the caret to the beginning on ArrowUp from the first root', async () => {
    const services = loadedState(
      {
        roots: [
          { id: 'r1', text: 'A', children: [] },
          { id: 'r2', text: 'B', children: [] },
        ],
      },
      { currentParentId: null, selectedNodeId: 'r1' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    // Start from a later caret, so the expected focus intent cannot be the initial one.
    store.selectNode('r1', 1)

    store.moveSelection('up', 1)

    expect(store.getSnapshot()).toMatchObject({
      status: 'ready',
      location: { currentParentId: null, selectedNodeId: 'r1' },
      focus: { nodeId: 'r1', cursor: 0 },
    })
  })

  it('does not publish a new focus intent for a vertical boundary with no caret change', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: 'A', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    const before = store.getSnapshot()
    if (before.status !== 'ready') throw new Error('Expected a ready editor.')

    store.moveSelection('up', 0)
    store.moveSelection('down', 1)

    const after = store.getSnapshot()

    expect(after.status).toBe('ready')
    if (after.status === 'ready') expect(after.focus).toBe(before.focus)
  })

  it('moves the current parent caret to the beginning on ArrowUp', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: 'Parent', children: [{ id: 'child', text: 'Child', children: [] }] }] },
      { currentParentId: 'root', selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    store.moveSelection('up', 3)

    expect(store.getSnapshot()).toMatchObject({ focus: { nodeId: 'root', cursor: 0 } })
  })

  it('moves the last displayed node caret to the end on ArrowDown', async () => {
    const services = loadedState(
      {
        roots: [
          {
            id: 'root',
            text: 'Parent',
            children: [
              { id: 'a', text: 'First', children: [] },
              { id: 'b', text: 'Last', children: [] },
            ],
          },
        ],
      },
      { currentParentId: 'root', selectedNodeId: 'b' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    store.moveSelection('down', 0)

    expect(store.getSnapshot()).toMatchObject({ focus: { nodeId: 'b', cursor: 4 } })
  })

  it('moves a childless current parent caret to the end on ArrowDown', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: 'Parent', children: [] }] },
      { currentParentId: 'root', selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    store.moveSelection('down', 0)

    expect(store.getSnapshot()).toMatchObject({ focus: { nodeId: 'root', cursor: 6 } })
  })

  it('groups direct text edits until a structural boundary', async () => {
    vi.useFakeTimers()
    const store = new EditorStore(createServices(), ids('root', 'sibling'))

    await store.initialize()
    store.editText('root', 'a')
    store.editText('root', 'ab')
    vi.advanceTimersByTime(5_000)

    store.undo()
    let state = store.getSnapshot()

    expect(state.status === 'ready' && state.document.roots[0]!.text).toBe('')

    store.redo()
    state = store.getSnapshot()

    expect(state.status === 'ready' && state.document.roots[0]!.text).toBe('ab')

    vi.useRealTimers()
  })

  // @requirement PRODUCT.md §12
  it('uses image clipboard data in preference to text and keeps it undoable', async () => {
    const services = createServices({ kind: 'image', png: new Uint8Array([1, 2]) })
    const store = new EditorStore(services, ids('root', 'image'))

    await store.initialize()
    await store.paste('root', 0)
    let state = store.getSnapshot()

    expect(state.status === 'ready' && state.document.roots[0]!.attachment?.id).toBe('image')

    store.undo()
    state = store.getSnapshot()

    expect(state.status === 'ready' && state.document.roots[0]!.attachment).toBeUndefined()
  })

  // @requirement PRODUCT.md §17
  it('stores the pasted image size read from its PNG header, and no size for an unreadable header', async () => {
    const sized = createServices({ kind: 'image', png: transparentPng })
    const sizedStore = new EditorStore(sized, ids('root', 'image'))
    const unsized = createServices({ kind: 'image', png: new Uint8Array([1, 2]) })
    const unsizedStore = new EditorStore(unsized, ids('root', 'image'))
    await sizedStore.initialize()
    await unsizedStore.initialize()

    await sizedStore.paste('root', 0)
    await unsizedStore.paste('root', 0)

    const sizedState = sizedStore.getSnapshot()
    const unsizedState = unsizedStore.getSnapshot()
    expect(sizedState.status === 'ready' && sizedState.document.roots[0]!.attachment).toEqual({
      id: 'image',
      mimeType: 'image/png',
      width: 2,
      height: 1,
    })
    expect(unsizedState.status === 'ready' && unsizedState.document.roots[0]!.attachment).toEqual({
      id: 'image',
      mimeType: 'image/png',
    })
  })

  // @requirement PRODUCT.md §13
  it('keeps an adjacent URL intact when replaying disjoint edits in one undo step', async () => {
    const url = 'https://a.test/p'
    const text = `x${url}TAIL q`
    const links = [{ start: 1, end: 1 + url.length, url }]
    const services = loadedState(
      { roots: [{ id: 'a', text, links, children: [] }] },
      { currentParentId: null, selectedNodeId: 'a' },
    )
    const store = new EditorStore(services, ids(), new FakeClock())
    await store.initialize()

    store.replaceTextRanges(
      'a',
      [
        { start: 0, end: 1, inserted: '' },
        { start: text.length, end: text.length, inserted: '!' },
      ],
      'replay',
    )

    expect(store.getSnapshot()).toMatchObject({
      document: { roots: [{ text: `${url}TAIL q!`, links: [{ start: 0, end: url.length, url }] }] },
    })
    store.undo()
    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text, links }] } })
  })

  it('rejects empty copy and cut selections and propagates clipboard failures', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: 'copy me', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    expect(await store.copy('root', 2, 2)).toBe(false)
    expect(await store.cut('root', 2, 2)).toBe(false)
    expect(await store.copy('root', 0, 4)).toBe(false)

    services.writeClipboard = async () => {
      throw new Error('clipboard unavailable')
    }

    await expect(store.cut('root', 0, 4)).rejects.toThrow('clipboard unavailable')
    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'copy me' }] } })
  })

  it('does not cut after the asynchronous selection changes', async () => {
    let release: (() => void) | undefined
    const services = loadedState(
      {
        roots: [
          { id: 'root', text: 'copy me', children: [] },
          { id: 'other', text: 'other', children: [] },
        ],
      },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    services.writeClipboard = () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    const pending = store.cut('root', 0, 4)

    store.selectNode('other', 0)
    release!()

    await expect(pending).resolves.toBe(true)

    const state = store.getSnapshot()
    if (state.status !== 'ready') throw new Error('Expected a ready editor.')

    expect(state.document.roots[0]!.text).toBe('copy me')
  })

  // @requirement PRODUCT.md §13.1
  it('does not remove text when the target content changes during the clipboard write', async () => {
    let release: (() => void) | undefined
    const services = loadedState(
      { roots: [{ id: 'root', text: 'abc', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    services.writeClipboard = () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    const pending = store.cut('root', 1, 2)
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))

    store.editText('root', 'Xabc')
    release!()

    await expect(pending).resolves.toBe(true)
    expect(store.getSnapshot()).toMatchObject({
      status: 'ready',
      document: { roots: [{ text: 'Xabc' }] },
      operationError: 'The cut could not finish because the text changed.',
    })
  })

  it('applies a delayed cut with the original payload when the target is unchanged', async () => {
    let release: (() => void) | undefined
    const payloads: Array<{ text: string; html: string }> = []
    const services = loadedState(
      { roots: [{ id: 'root', text: 'abc', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    services.writeClipboard = (payload) => {
      payloads.push(payload)
      return new Promise<void>((resolve) => {
        release = resolve
      })
    }
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    const pending = store.cut('root', 1, 2)
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))

    release!()

    await expect(pending).resolves.toBe(true)
    expect(payloads).toEqual([{ text: 'b', html: 'b' }])
    expect(store.getSnapshot()).toMatchObject({
      status: 'ready',
      document: { roots: [{ text: 'ac' }] },
      focus: { nodeId: 'root', cursor: 1 },
    })

    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'abc' }] } })

    store.redo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'ac' }] } })
  })

  it('still cuts when only an unrelated node changes during the clipboard write', async () => {
    let release: (() => void) | undefined
    const services = loadedState(
      {
        roots: [
          { id: 'root', text: 'abc', children: [] },
          { id: 'other', text: '', children: [] },
        ],
      },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    services.writeClipboard = () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    const pending = store.cut('root', 1, 2)
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))

    store.editText('other', 'changed')
    store.interruptPendingClipboardEdits('other')
    release!()

    await expect(pending).resolves.toBe(true)

    const state = store.getSnapshot()

    expect(state).toMatchObject({
      status: 'ready',
      document: {
        roots: [{ text: 'ac' }, { text: 'changed' }],
      },
    })
    if (state.status === 'ready') expect(state.operationError).toBeUndefined()
  })

  // @requirement PRODUCT.md §10
  it('records typing after a late cut as its own undo step', async () => {
    let release: (() => void) | undefined
    const services = loadedState(
      {
        roots: [
          { id: 'root', text: 'abc', children: [] },
          { id: 'other', text: '', children: [] },
        ],
      },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    services.writeClipboard = () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
    const store = new EditorStore(services, ids('unused'))
    await store.initialize()
    const pending = store.cut('root', 1, 2)
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    store.editText('other', 'x')
    store.interruptPendingClipboardEdits('other')
    release!()
    await pending

    store.editText('other', 'xy')
    store.undo()

    // The cut is a boundary (§10): it neither absorbs the typing after it nor joins the session before it.
    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'ac' }, { text: 'x' }] } })

    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'abc' }, { text: 'x' }] } })
  })

  it('does not cut after the target node is deleted during the clipboard write', async () => {
    let release: (() => void) | undefined
    const services = loadedState(
      {
        roots: [
          { id: 'root', text: 'abc', children: [] },
          { id: 'other', text: 'other', children: [] },
        ],
      },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    services.writeClipboard = () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    const pending = store.cut('root', 1, 2)
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))

    store.deleteSelected()
    release!()

    await expect(pending).resolves.toBe(true)

    const state = store.getSnapshot()

    expect(state).toMatchObject({ status: 'ready', document: { roots: [{ id: 'other', text: 'other' }] } })
    if (state.status === 'ready') expect(state.operationError).toBeUndefined()
  })

  it('applies the cut when an intervening edit is undone back to the original content', async () => {
    let release: (() => void) | undefined
    const services = loadedState(
      { roots: [{ id: 'root', text: 'abc', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    services.writeClipboard = () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    const pending = store.cut('root', 1, 2)
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))

    store.editText('root', 'abcX')
    store.undo()
    release!()

    await expect(pending).resolves.toBe(true)

    const state = store.getSnapshot()

    expect(state).toMatchObject({ status: 'ready', document: { roots: [{ text: 'ac' }] } })
    if (state.status === 'ready') expect(state.operationError).toBeUndefined()
  })

  it('records a cut separately from surrounding text edits', async () => {
    const services = createServices()
    services.writeClipboard = async () => undefined
    const store = new EditorStore(services, ids('root'))

    await store.initialize()

    store.editText('root', 'hello')

    await expect(store.cut('root', 0, 2)).resolves.toBe(true)

    store.editText('root', 'lloX')

    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'llo' }] } })

    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'hello' }] } })

    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: '' }] } })
  })

  // @requirement PRODUCT.md §10
  it('ends typing when a cut is invoked, so typing while its clipboard write is pending is its own undo step', async () => {
    let release: (() => void) | undefined
    const services = createServices()
    services.writeClipboard = () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
    const store = new EditorStore(services, ids('root'))
    await store.initialize()
    store.editText('root', 'hello')

    const pending = store.cut('root', 0, 2)
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    store.editText('root', 'helloX')
    release!()
    await pending

    // The cut no longer matches the text it was taken from, so it applies nothing.
    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'helloX' }] } })

    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'hello' }] } })
  })

  // @requirement PRODUCT.md §10
  it('asks the editor to reveal the changed line after Undo and Redo', async () => {
    const store = new EditorStore(createServices(), ids('root'))
    await store.initialize()
    store.editText('root', 'hello')

    store.undo()

    expect(store.getSnapshot()).toMatchObject({ focus: { nodeId: 'root', revealLine: 'history' } })

    store.redo()

    expect(store.getSnapshot()).toMatchObject({ focus: { nodeId: 'root', revealLine: 'history' } })
  })

  it('does not apply a paste after the asynchronous clipboard read changes selection', async () => {
    let release: ((value: ClipboardValue) => void) | undefined
    const services = loadedState(
      {
        roots: [
          { id: 'root', text: '', children: [] },
          { id: 'other', text: '', children: [] },
        ],
      },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    services.readClipboard = () =>
      new Promise<ClipboardValue>((resolve) => {
        release = resolve
      })
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    const pending = store.paste('root', 0)
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))

    store.selectNode('other', 0)
    release!({ kind: 'text', text: 'ignored' })
    await pending
    const state = store.getSnapshot()
    if (state.status !== 'ready') throw new Error('Expected a ready editor.')

    expect(state.document.roots[0]!.text).toBe('')
  })

  it('does not apply an image paste after attachment writing changes selection', async () => {
    let release: (() => void) | undefined
    const services = loadedState(
      {
        roots: [
          { id: 'root', text: '', children: [] },
          { id: 'other', text: '', children: [] },
        ],
      },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    services.readClipboard = async () => ({ kind: 'image', png: new Uint8Array([1]) })
    services.writeAttachment = () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
    const store = new EditorStore(services, ids('attachment'))

    await store.initialize()
    const pending = store.paste('root', 0)
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))

    store.selectNode('other', 0)
    release!()
    await pending
    const state = store.getSnapshot()
    if (state.status !== 'ready') throw new Error('Expected a ready editor.')

    expect(state.document.roots[0]!.attachment).toBeUndefined()
  })

  // @requirement PRODUCT.md §15
  it('creates a following sibling when image paste targets a node with an image', async () => {
    const store = new EditorStore(
      createServices({ kind: 'image', png: new Uint8Array([1]) }),
      ids('root', 'first-image', 'second-image', 'image-node'),
    )

    await store.initialize()
    await store.paste('root', 0)
    await store.paste('root', 0)

    const state = store.getSnapshot()

    expect(state.status).toBe('ready')
    if (state.status === 'ready') {
      expect(state.document.roots.map((node) => node.attachment?.id)).toEqual(['first-image', 'second-image'])
      expect(state.location.selectedNodeId).toBe('image-node')
    }
  })

  it('moves a dragged displayed sibling and keeps it selected', async () => {
    const store = new EditorStore(createServices(), ids('root', 'second'))

    await store.initialize()
    store.createSiblingOrFirstChild(0)

    store.editText('second', 'second')
    store.selectNode('second', 4)
    store.moveNodeToParent('second', null, 0)

    const state = store.getSnapshot()

    expect(state.status === 'ready' && state.document.roots.map((node) => node.id)).toEqual(['second', 'root'])
    expect(state.status === 'ready' && state.location.selectedNodeId).toBe('second')
    expect(state.status === 'ready' && state.focus.cursor).toBe(4)
  })

  it('opens a document whose referenced attachment file is missing', async () => {
    const services = createServices()
    services.load = async () => ({
      version: 1,
      document: {
        roots: [{ id: 'root', text: '', attachment: { id: 'missing', mimeType: 'image/png' }, children: [] }],
      },
      location: { currentParentId: null, selectedNodeId: 'root' },
    })
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    const snapshot = store.getSnapshot()

    expect(snapshot.status).toBe('ready')
    expect(snapshot.status === 'ready' && snapshot.document.roots[0]?.attachment?.id).toBe('missing')
    expect(services.saves).toEqual([])
  })

  it('returns to the parent level when a second image is pasted into the current parent', async () => {
    const services = createServices({ kind: 'image', png: new Uint8Array([1]) })
    services.load = async () => ({
      version: 1,
      document: {
        roots: [{ id: 'parent', text: '', attachment: { id: 'existing', mimeType: 'image/png' }, children: [] }],
      },
      location: { currentParentId: 'parent', selectedNodeId: 'parent' },
    })
    const store = new EditorStore(services, ids('new-image', 'sibling'))

    await store.initialize()

    await store.paste('parent', 0)

    const state = store.getSnapshot()

    expect(state.status === 'ready' && state.location).toEqual({ currentParentId: null, selectedNodeId: 'sibling' })
  })

  it('navigates to an ancestor and selects the direct child on the previous path', async () => {
    const services = createServices()
    services.load = async () => ({
      version: 1,
      document: {
        roots: [
          {
            id: 'root',
            text: 'Root',
            children: [{ id: 'parent', text: 'Parent', children: [{ id: 'current', text: 'Current', children: [] }] }],
          },
        ],
      },
      location: { currentParentId: 'current', selectedNodeId: 'current' },
    })
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    store.navigateToAncestor('parent')
    let state = store.getSnapshot()

    expect(state.status === 'ready' && state.location).toEqual({ currentParentId: 'parent', selectedNodeId: 'current' })
    expect(state.status === 'ready' && state.focus).toMatchObject({ nodeId: 'current', cursor: 0 })

    store.navigateToAncestor(null)
    state = store.getSnapshot()

    expect(state.status === 'ready' && state.location).toEqual({ currentParentId: null, selectedNodeId: 'root' })
  })

  // @requirement PRODUCT.md §13
  it('pastes plain text at the cursor', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: 'abcdef', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    services.readClipboard = async () => ({ kind: 'text', text: 'XYZ' })
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    await store.paste('root', 3)

    expect(store.getSnapshot()).toMatchObject({ status: 'ready', document: { roots: [{ text: 'abcXYZdef' }] } })
  })

  it('does not record a history entry for pasting empty clipboard text', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: 'abc', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    services.readClipboard = async () => ({ kind: 'text', text: '' })
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    store.editText('root', 'abcd')
    store.endTextSession()
    await store.paste('root', 4)

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'abcd' }] } })

    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'abc' }] } })
  })

  it('stores a valid pasted URL as a link and leaves an invalid URL as text', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: '', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    services.readClipboard = async () => ({ kind: 'text', text: 'https://example.com' })
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    await store.paste('root', 0)

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ links: [{ url: 'https://example.com' }] }] } })

    services.readClipboard = async () => ({ kind: 'text', text: 'example.com' })

    await store.paste('root', 19)
    const state = store.getSnapshot()

    expect(state.status === 'ready' && state.document.roots[0]!.text).toBe('https://example.comexample.com')
  })

  it('removes a complete pasted link with Backspace at its end', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: '', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    services.readClipboard = async () => ({ kind: 'text', text: 'https://example.com' })
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    await store.paste('root', 0)

    expect(store.deleteLink('root', 19)).toBe(true)
    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: '' }] } })
  })

  it('places the caret where a removed link was when text follows it', async () => {
    const services = loadedState(
      {
        roots: [
          {
            id: 'root',
            text: 'Ahttps://example.comB',
            links: [{ start: 1, end: 20, url: 'https://example.com' }],
            children: [],
          },
        ],
      },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    expect(store.deleteLink('root', 20)).toBe(true)
    expect(store.getSnapshot()).toMatchObject({
      status: 'ready',
      document: { roots: [{ text: 'AB' }] },
      focus: { nodeId: 'root', cursor: 1 },
    })
  })

  it('undoes and redoes link removal', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: '', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    services.readClipboard = async () => ({ kind: 'text', text: 'https://example.com' })
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    await store.paste('root', 0)
    store.deleteLink('root', 19)
    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ links: [{ url: 'https://example.com' }] }] } })

    store.redo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: '' }] } })
  })

  it('pastes multiline text as separate nodes', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: 'abcdef', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    services.readClipboard = async () => ({ kind: 'text', text: 'one\ntwo\nthree' })
    const store = new EditorStore(services, ids('two', 'three'))

    await store.initialize()

    await store.paste('root', 3)

    const state = store.getSnapshot()

    expect(state.status === 'ready' && state.document.roots.map((node) => node.text)).toEqual([
      'abcone',
      'two',
      'threedef',
    ])
    expect(state.status === 'ready' && state.location.selectedNodeId).toBe('three')
  })

  it('does not delete the current parent when it is focused', async () => {
    const services = loadedState(
      {
        roots: [
          {
            id: 'root',
            text: 'Root',
            children: [{ id: 'parent', text: 'Parent', children: [{ id: 'child', text: 'Child', children: [] }] }],
          },
        ],
      },
      { currentParentId: 'parent', selectedNodeId: 'parent' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    expect(store.deleteSelected()).toBe(false)

    const state = store.getSnapshot()

    expect(state.status === 'ready' && state.document.roots[0]!.children[0]!.id).toBe('parent')
    expect(state.status === 'ready' && state.location).toEqual({ currentParentId: 'parent', selectedNodeId: 'parent' })
  })

  it('does not delete a top-level root when it is the current parent', async () => {
    const services = loadedState(
      {
        roots: [
          { id: 'r1', text: 'First', children: [] },
          { id: 'r2', text: 'Second', children: [] },
        ],
      },
      { currentParentId: 'r1', selectedNodeId: 'r1' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    expect(store.deleteSelected()).toBe(false)

    const state = store.getSnapshot()

    expect(state.status === 'ready' && state.document.roots.map((node) => node.id)).toEqual(['r1', 'r2'])
    expect(state.status === 'ready' && state.location).toEqual({ currentParentId: 'r1', selectedNodeId: 'r1' })
  })

  it('selects the next sibling when deleting a middle sibling', async () => {
    const services = loadedState(
      {
        roots: [
          {
            id: 'root',
            text: 'Root',
            children: [
              { id: 'a', text: 'A', children: [] },
              { id: 'b', text: 'B', children: [] },
              { id: 'c', text: 'C', children: [] },
            ],
          },
        ],
      },
      { currentParentId: 'root', selectedNodeId: 'b' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    store.deleteSelected()

    const state = store.getSnapshot()

    expect(state.status === 'ready' && state.document.roots[0]!.children.map((node) => node.id)).toEqual(['a', 'c'])
    expect(state.status === 'ready' && state.location.selectedNodeId).toBe('c')
  })

  it('selects the previous sibling when deleting the last sibling', async () => {
    const services = loadedState(
      {
        roots: [
          {
            id: 'root',
            text: 'Root',
            children: [
              { id: 'a', text: 'A', children: [] },
              { id: 'b', text: 'B', children: [] },
            ],
          },
        ],
      },
      { currentParentId: 'root', selectedNodeId: 'b' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    store.deleteSelected()

    const state = store.getSnapshot()

    expect(state.status === 'ready' && state.document.roots[0]!.children.map((node) => node.id)).toEqual(['a'])
    expect(state.status === 'ready' && state.location.selectedNodeId).toBe('a')
  })

  it('replaces the only top-level root when it is deleted', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: 'Root', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('replacement'))

    await store.initialize()

    store.deleteSelected()

    const state = store.getSnapshot()

    expect(state.status === 'ready' && state.document.roots.map((node) => node.id)).toEqual(['replacement'])
    expect(state.status === 'ready' && state.location).toEqual({ currentParentId: null, selectedNodeId: 'replacement' })
  })

  it('reconciles the location on undo when the current location no longer exists', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: 'Root', children: [{ id: 'parent', text: 'Parent', children: [] }] }] },
      { currentParentId: 'parent', selectedNodeId: 'parent' },
    )
    const store = new EditorStore(services, ids('child'))

    await store.initialize()
    store.createSiblingOrFirstChild(0)

    store.undo()

    const state = store.getSnapshot()

    expect(state.status === 'ready' && state.document.roots[0]!.children[0]!.children).toEqual([])
    expect(state.status === 'ready' && state.location).toEqual({ currentParentId: 'parent', selectedNodeId: 'parent' })
  })

  it('surfaces a persistence error in the snapshot', async () => {
    const services = createServices()
    services.save = async () => {
      throw new Error('disk full')
    }
    const store = new EditorStore(services, ids('root'))

    await store.initialize()

    await vi.waitFor(() => {
      const state = store.getSnapshot()

      expect(state.status === 'ready' && state.saveError).toContain('disk full')
    })

    services.save = async (state) => {
      services.saves.push(state)
    }

    store.editText('root', 'recovered')
    await store.flushPersistence()
    const recovered = store.getSnapshot()

    expect(recovered).toMatchObject({ status: 'ready' })
    if (recovered.status === 'ready') expect(recovered.saveError).toBeUndefined()
  })

  // @requirement PRODUCT.md §16.1.2
  it('surfaces a failing attachment cleanup, retries it once per flush and still resolves the flush', async () => {
    const services = createServices()
    let attempts = 0
    services.cleanupAttachments = async () => {
      attempts += 1
      throw new Error('cleanup failed')
    }
    const store = new EditorStore(services, ids('root'), new FakeClock())
    await store.initialize()
    await vi.waitFor(() => expect(store.getSnapshot()).toMatchObject({ operationError: 'cleanup failed' }))

    await expect(store.flushPersistence()).resolves.toBeUndefined()

    expect(attempts).toBe(2)
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', operationError: 'cleanup failed' })
    expect(store.getSnapshot()).not.toHaveProperty('saveError')
  })

  // @requirement PRODUCT.md §17
  it('clears an earlier save error when the retried save succeeds and the cleanup after it fails', async () => {
    const services = createServices()
    services.cleanupAttachments = async () => {
      throw new Error('cleanup failed')
    }
    let saveFails = true
    services.save = async (state) => {
      if (saveFails) throw new Error('disk full')
      services.saves.push(state)
    }
    const store = new EditorStore(services, ids('root'), new FakeClock())
    await store.initialize()
    store.editText('root', 'typed')
    await expect(store.flushPersistence()).rejects.toThrow('disk full')
    expect(store.getSnapshot()).toMatchObject({ saveError: 'disk full' })
    saveFails = false

    await expect(store.flushPersistence()).resolves.toBeUndefined()

    expect(services.saves.at(-1)).toMatchObject({ document: { roots: [{ text: 'typed' }] } })
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', operationError: 'cleanup failed' })
    expect(store.getSnapshot()).not.toHaveProperty('saveError')
  })

  // @requirement PRODUCT.md §16.1.2
  it('saves a pending edit during a flush while attachment cleanup keeps failing', async () => {
    const services = createServices()
    services.cleanupAttachments = async () => {
      throw new Error('cleanup failed')
    }
    const store = new EditorStore(services, ids('root'), new FakeClock())
    await store.initialize()
    await vi.waitFor(() => expect(store.getSnapshot()).toMatchObject({ operationError: 'cleanup failed' }))
    store.editText('root', 'typed')

    await expect(store.flushPersistence()).resolves.toBeUndefined()

    expect(services.saves.at(-1)).toMatchObject({ document: { roots: [{ text: 'typed' }] } })
  })

  // @requirement PRODUCT.md §16.1.2
  it('reports a failed emoji history write once per flush pass without failing the flush', async () => {
    const services = createServices()
    const writeHistory = vi.fn(async (): Promise<void> => Promise.reject(new Error('history blocked')))
    services.saveEmojiHistory = writeHistory
    const store = new EditorStore(services, ids('root'), new FakeClock())
    await store.initialize()
    store.emojiHistory.remember('smile')
    await vi.waitFor(() => expect(store.getSnapshot()).toMatchObject({ operationError: 'history blocked' }))
    // The edit clears the earlier report, so the error below comes from the flush's own write.
    store.editText('root', 'typed')
    expect(store.getSnapshot()).not.toHaveProperty('operationError')
    writeHistory.mockClear()

    await expect(store.flushPersistence()).resolves.toBeUndefined()

    expect(writeHistory).toHaveBeenCalledOnce()
    expect(services.saves.at(-1)).toMatchObject({ document: { roots: [{ text: 'typed' }] } })
    expect(store.emojiHistory.hasPendingChanges()).toBe(true)
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', operationError: 'history blocked' })
  })

  // @requirement PRODUCT.md §16.1.2
  it('waits for emoji history chosen after its write while the flush waits for command history', async () => {
    const services = createServices()
    const writeHistory = vi.fn<(names: readonly string[]) => Promise<void>>(async () => undefined)
    services.saveEmojiHistory = writeHistory
    const store = new EditorStore(services, ids('root'), new FakeClock())
    await store.initialize()
    let releaseCommands!: () => void
    store.queueCommandHistoryWrite(
      () =>
        new Promise<void>((resolve) => {
          releaseCommands = resolve
        }),
    )
    let flushed = false
    const flush = store.flushPersistence().then(() => {
      flushed = true
    })
    await tick()
    let releaseHistory!: () => void
    writeHistory.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseHistory = resolve
        }),
    )

    store.emojiHistory.remember('smile')
    releaseCommands()
    await tick()

    expect(writeHistory).toHaveBeenCalledExactlyOnceWith(['smile'])
    expect(flushed).toBe(false)

    releaseHistory()
    await flush

    expect(store.emojiHistory.hasPendingChanges()).toBe(false)
  })

  it('waits for queued persistence when flushing', async () => {
    let release: (() => void) | undefined
    const services = createServices()
    services.save = () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
    const store = new EditorStore(services, ids('root'))

    await store.initialize()

    let flushed = false
    const pending = store.flushPersistence().then(() => {
      flushed = true
    })
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))

    expect(flushed).toBe(false)

    release!()
    await pending

    expect(flushed).toBe(true)
  })

  it('flushes text typed while a quit save is in flight', async () => {
    const { services, pending } = deferredSaveServices()
    const store = new EditorStore(services, ids('root'))

    await store.initialize()

    store.editText('root', 'before quit')
    let flushed = false
    const flush = store.flushPersistence().then(() => {
      flushed = true
    })
    await vi.waitFor(() => expect(pending).toHaveLength(1))

    store.editText('root', 'before quit typed while quit save pending')
    pending[0]!.resolve()
    await tick()

    expect(flushed).toBe(false)
    expect(pending).toHaveLength(2)

    pending[1]!.resolve()
    await flush

    expect(flushed).toBe(true)
    expect(services.saves.at(-1)).toMatchObject({
      document: { roots: [{ text: 'before quit typed while quit save pending' }] },
    })
  })

  describe('late edits during emoji persistence', () => {
    // @requirement PRODUCT.md §16.1.2
    it.each(['text', 'buffered', 'pending-paste', 'immediate'] as const)(
      'waits for a late %s edit and its document save',
      async (edit) => {
        const services = loadedState(
          { roots: [{ id: 'root', text: 'initial', children: [] }] },
          { currentParentId: null, selectedNodeId: 'root' },
        )
        const writePreference = vi.fn(async (): Promise<void> => undefined)
        services.saveEmojiHistory = writePreference
        const store = new EditorStore(services, ids('new'), new FakeClock())
        await store.initialize()
        await store.flushPersistence()
        services.saves.length = 0
        let releasePreference!: () => void
        writePreference.mockImplementationOnce(
          () =>
            new Promise<void>((resolve) => {
              releasePreference = resolve
            }),
        )
        let releaseSave!: () => void
        const pendingSave = new Promise<void>((resolve) => {
          releaseSave = resolve
        })
        services.save = async (state) => {
          services.saves.push(state)
          if (services.saves.length > 1) await pendingSave
        }
        let releaseClipboard!: () => void
        services.readClipboard = () =>
          new Promise<ClipboardValue>((resolve) => {
            releaseClipboard = () => resolve({ kind: 'text', text: 'late' })
          })
        let buffered = false
        store.registerPendingEditFinisher(() => {
          if (!buffered) return false
          buffered = false
          store.editText('root', 'buffered')
          return true
        })
        store.editText('root', 'before')
        store.emojiHistory.remember('smile')
        let flushed = false
        const flush = store.flushPersistence().then(() => {
          flushed = true
        })
        await vi.waitFor(() => {
          expect(releasePreference).toBeTypeOf('function')
          expect(services.saves).toHaveLength(1)
        })
        await tick()

        let paste: Promise<void> | undefined
        const immediateText = 'one two three four five six seven eight nine ten'
        if (edit === 'text') store.editText('root', 'after')
        else if (edit === 'buffered') buffered = true
        else if (edit === 'immediate') store.editText('root', immediateText)
        else paste = store.paste('root', 0)
        if (edit === 'immediate') await vi.waitFor(() => expect(services.saves).toHaveLength(2))
        releasePreference()
        await tick()

        expect(flushed).toBe(false)

        if (paste !== undefined) {
          releaseClipboard()
          await paste
        }
        await vi.waitFor(() => expect(services.saves).toHaveLength(2))

        expect(flushed).toBe(false)
        expect(services.saves.at(-1)).toMatchObject({
          document: {
            roots: [
              {
                text:
                  edit === 'text'
                    ? 'after'
                    : edit === 'buffered'
                      ? 'buffered'
                      : edit === 'immediate'
                        ? immediateText
                        : 'latebefore',
              },
            ],
          },
        })

        releaseSave()
        await flush
        await store.flushPersistence()

        expect(flushed).toBe(true)
        expect(buffered).toBe(false)
        expect(services.saves).toHaveLength(2)
      },
    )
  })

  it('drains late emoji changes after the final document save', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: 'initial', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    let releaseSave!: () => void
    const pendingSave = new Promise<void>((resolve) => {
      releaseSave = resolve
    })
    let releasePreference!: () => void
    const pendingPreference = new Promise<void>((resolve) => {
      releasePreference = resolve
    })
    const words = 'one two three four five six seven eight nine ten'
    services.save = async (state) => {
      services.saves.push(state)
      if (services.saves.length === 2) await pendingSave
    }
    let emojiWrites = 0
    const emoji = vi.fn(async () => {
      if (++emojiWrites === 1) store.editText('root', words)
      else await pendingPreference
    })
    services.saveEmojiHistory = emoji
    const store = new EditorStore(services, ids('new'), new FakeClock())
    await store.initialize()
    store.editText('root', 'before')
    store.emojiHistory.remember('smile')
    let flushed = false
    const flush = store.flushPersistence().then(() => {
      flushed = true
    })
    await vi.waitFor(() => expect(services.saves).toHaveLength(2))
    await tick()

    store.emojiHistory.remember('heart')
    releaseSave()
    await tick()

    expect(flushed).toBe(false)
    expect(emoji).toHaveBeenCalledTimes(2)

    releasePreference()
    await flush

    expect(flushed).toBe(true)
    expect(services.saves).toHaveLength(2)
  })

  it('reports a late immediate-save failure before retrying after metadata persistence', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: 'initial', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    let releasePreference!: () => void
    services.saveEmojiHistory = () =>
      new Promise<void>((resolve) => {
        releasePreference = resolve
      })
    const save = vi.spyOn(services, 'save')
    const store = new EditorStore(services, ids('new'), new FakeClock())
    await store.initialize()
    store.editText('root', 'before')
    store.emojiHistory.remember('smile')
    const outcome = store.flushPersistence().then(
      () => undefined,
      (error: unknown) => error,
    )
    await vi.waitFor(() => {
      expect(releasePreference).toBeTypeOf('function')
      expect(save).toHaveBeenCalledOnce()
    })
    let rejectSave!: (error: Error) => void
    save.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectSave = reject
        }),
    )
    const failure = new Error('late save failed')

    store.editText('root', 'one two three four five six seven eight nine ten')
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    rejectSave(failure)
    await tick()
    releasePreference()

    expect(await outcome).toBe(failure)
    expect(save).toHaveBeenCalledTimes(2)
    expect(store.getSnapshot()).toMatchObject({ saveError: 'late save failed' })
  })

  it('commits a registered pending edit before the flush captures a save', async () => {
    const services = createServices()
    const store = new EditorStore(services, ids('root'))

    await store.initialize()
    await store.flushPersistence()
    services.saves.length = 0
    const order: string[] = []
    let committed = false

    store.registerPendingEditFinisher(() => {
      order.push('finish')
      if (committed) return false
      committed = true
      store.editText('root', 'typed')
      return true
    })
    services.save = async (state) => {
      order.push('save')
      services.saves.push(state)
    }

    await store.flushPersistence()

    expect(order).toEqual(['finish', 'save', 'finish'])
    expect(services.saves).toHaveLength(1)
    expect(services.saves[0]).toMatchObject({ document: { roots: [{ text: 'typed' }] } })
  })

  it('retains a pending-edit commit after a failed flush and saves it on retry', async () => {
    const services = createServices()
    const store = new EditorStore(services, ids('root'))

    await store.initialize()
    await store.flushPersistence()
    services.saves.length = 0
    let commits = 0

    store.registerPendingEditFinisher(() => {
      if (commits > 0) return false
      commits += 1
      store.editText('root', 'typed')
      return true
    })
    services.save = async () => {
      throw new Error('disk full')
    }

    await expect(store.flushPersistence()).rejects.toThrow('disk full')

    expect(commits).toBe(1)

    const failed = store.getSnapshot()

    expect(failed.status === 'ready' && failed.document.roots[0]!.text).toBe('typed')

    services.save = async (state) => {
      services.saves.push(state)
    }
    await store.flushPersistence()

    expect(commits).toBe(1)
    expect(services.saves.at(-1)).toMatchObject({ document: { roots: [{ text: 'typed' }] } })
  })

  it('defers a pending-edit finisher while locked and commits it after a successful flush unlocks the store', async () => {
    const clock = new FakeClock()
    const { store, services } = await lockEditor(clock)
    let commits = 0

    store.registerPendingEditFinisher(() => {
      if (commits > 0) return false
      commits += 1
      store.editText('root', 'replace commit')
      return true
    })

    await expect(store.flushPersistence()).rejects.toThrow('disk full')
    expect(commits).toBe(0)

    services.save = async (state) => {
      services.saves.push(state)
    }
    await store.flushPersistence()

    expect(commits).toBe(1)
    expect(services.saves.at(-1)).toMatchObject({ document: { roots: [{ text: 'replace commit' }] } })

    const recovered = store.getSnapshot()

    expect(recovered.status === 'ready' && recovered.persistenceLocked).toBeUndefined()
  })

  it('captures a pending edit completed while the flush save is in flight', async () => {
    const { services, pending } = deferredSaveServices()
    const store = new EditorStore(services, ids('root'))

    await store.initialize()
    await store.flushPersistence()
    services.saves.length = 0
    pending.length = 0

    store.editText('root', 'before quit')
    let armed = false
    let committed = false

    store.registerPendingEditFinisher(() => {
      if (!armed || committed) return false
      committed = true
      store.editText('root', 'completed while pending')
      return true
    })

    const flush = store.flushPersistence()
    await vi.waitFor(() => expect(pending).toHaveLength(1))
    armed = true

    pending[0]!.resolve()
    await vi.waitFor(() => expect(pending).toHaveLength(2))

    pending[1]!.resolve()
    await flush

    expect(committed).toBe(true)
    expect(services.saves.at(-1)).toMatchObject({ document: { roots: [{ text: 'completed while pending' }] } })
  })

  it('does not finish a new editing session on behalf of an already canceled quit', async () => {
    const store = new EditorStore(createServices(), ids('root'), new FakeClock())
    await store.initialize()
    const attempt = new AbortController()
    attempt.abort()
    const finish = vi.fn(() => false)
    store.registerPendingEditFinisher(finish)

    await store.flushPersistence({ sealEditsUntil: attempt.signal })

    expect(finish).not.toHaveBeenCalled()
    expect(store.isPersistenceLocked()).toBe(false)
  })

  it('leaves an editing session started after an update save timed out to its own flush', async () => {
    const { services, pending } = deferredSaveServices()
    const store = new EditorStore(services, ids('root'))
    const attempt = new AbortController()
    await store.initialize()
    store.editText('root', 'before update')

    const saving = store.flushPersistence({ sealEditsUntil: attempt.signal })
    await vi.waitFor(() => expect(pending).toHaveLength(1))
    attempt.abort()
    const finishNewSession = vi.fn(() => false)
    store.registerPendingEditFinisher(finishNewSession)
    pending[0]!.resolve()
    await saving

    expect(finishNewSession).not.toHaveBeenCalled()
    await store.flushPersistence()
    expect(finishNewSession).toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §20.2.30
  it('keeps a queued history write visible to quit after its predecessor completes', async () => {
    const { services } = deferredSaveServices()
    const store = new EditorStore(services, ids('root'))
    await store.initialize()
    let release!: () => void
    const blocked = new Promise<void>((resolve) => {
      release = resolve
    })
    const second = vi.fn(() => blocked)
    store.queueCommandHistoryWrite(async () => {})
    store.queueCommandHistoryWrite(second)
    await vi.waitFor(() => expect(second).toHaveBeenCalledOnce())

    let flushed = false
    const flush = store.flushPersistence().then(() => {
      flushed = true
    })
    await tick()
    const finishedBeforeHistory = flushed
    release()
    await flush

    expect(finishedBeforeHistory).toBe(false)
    expect(services.saves).toHaveLength(0)
  })

  // @requirement PRODUCT.md §20.2.30
  it('waits for command history queued during the second document drain', async () => {
    const { services, pending } = deferredSaveServices()
    const store = new EditorStore(services, ids('root'))
    await store.initialize()
    let releaseFirst!: () => void
    let releaseSecond!: () => void
    const firstBlocked = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    const secondBlocked = new Promise<void>((resolve) => {
      releaseSecond = resolve
    })
    const first = vi.fn(() => firstBlocked)
    const second = vi.fn(() => secondBlocked)
    store.queueCommandHistoryWrite(first)
    let flushed = false
    const flush = store.flushPersistence().then(() => {
      flushed = true
    })
    await vi.waitFor(() => expect(first).toHaveBeenCalledOnce())
    await tick()

    store.editText('root', 'one two three four five six seven eight nine ten')
    await vi.waitFor(() => expect(pending).toHaveLength(1))
    releaseFirst()
    await tick()
    store.queueCommandHistoryWrite(second)
    await vi.waitFor(() => expect(second).toHaveBeenCalledOnce())
    pending[0]!.resolve()
    await tick()
    const finishedBeforeHistory = flushed
    releaseSecond()
    await flush

    expect(finishedBeforeHistory).toBe(false)
    expect(services.saves).toHaveLength(1)
  })

  it('waits for the immediate save a post-save pending-edit commit requests', async () => {
    const { services, pending } = deferredSaveServices()
    const store = new EditorStore(services, ids('root'))

    await store.initialize()
    await store.flushPersistence()
    services.saves.length = 0
    pending.length = 0

    store.editText('root', 'before')
    let armed = false
    let committed = false

    store.registerPendingEditFinisher(() => {
      if (!armed || committed) return false
      committed = true
      store.editText('root', 'one two three four five six seven eight nine ten')
      return true
    })

    const flush = store.flushPersistence()
    await vi.waitFor(() => expect(pending).toHaveLength(1))
    armed = true

    pending[0]!.resolve()
    await vi.waitFor(() => expect(pending).toHaveLength(2))

    let flushed = false
    void flush.then(() => {
      flushed = true
    })

    await tick()

    expect(flushed).toBe(false)

    pending[1]!.resolve()
    await flush

    expect(services.saves.at(-1)).toMatchObject({
      document: { roots: [{ text: 'one two three four five six seven eight nine ten' }] },
    })
  })

  it('stops invoking a pending-edit finisher after it unregisters', async () => {
    const services = createServices()
    const store = new EditorStore(services, ids('root'))

    await store.initialize()
    await store.flushPersistence()
    const finish = vi.fn(() => false)
    const unregister = store.registerPendingEditFinisher(finish)

    unregister()
    await store.flushPersistence()

    expect(finish).not.toHaveBeenCalled()
  })

  it('keeps pending edits reported until the last overlapping clipboard read settles', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: '', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const pending = vi.fn()
    services.onPendingEditsChanged = pending
    const store = new EditorStore(services, ids('new'), new FakeClock())
    await store.initialize()
    let failFirst!: (error: Error) => void
    let completeSecond!: (value: ClipboardValue) => void
    const firstRead = new Promise<ClipboardValue>((_resolve, reject) => {
      failFirst = reject
    })
    const secondRead = new Promise<ClipboardValue>((resolve) => {
      completeSecond = resolve
    })
    const read = vi.fn<EditorServices['readClipboard']>().mockReturnValueOnce(firstRead).mockReturnValueOnce(secondRead)

    const first = store.paste('root', 0, read)
    const second = store.paste('root', 0, read)
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2))
    const failure = new Error('Clipboard read failed')
    failFirst(failure)
    await expect(first).rejects.toThrow(failure)

    expect(pending.mock.calls).toEqual([[true]])

    completeSecond({ kind: 'text', text: 'Second paste' })
    await second

    expect(pending.mock.calls).toEqual([[true], [false]])
    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'Second paste' }] } })
  })

  it.each(['clipboard read', 'attachment write', 'cut'] as const)(
    'waits for a pending %s and its resulting save during flush',
    async (stage) => {
      const services = createServices({ kind: 'image', png: new Uint8Array([1]) })
      const pending = vi.fn()
      services.onPendingEditsChanged = pending
      const store = new EditorStore(services, ids('root', 'image'))

      await store.initialize()
      store.editText('root', 'text')
      store.endTextSession()
      await store.flushPersistence()
      let release!: () => void
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      const blocked = vi.fn(async () => gate)
      if (stage === 'clipboard read') {
        services.readClipboard = async () => {
          await blocked()
          return { kind: 'text', text: 'pasted' }
        }
      } else if (stage === 'attachment write') services.writeAttachment = blocked
      else services.writeClipboard = blocked

      const operation = stage === 'cut' ? store.cut('root', 0, 4) : store.paste('root', 0)
      expect(pending.mock.calls).toEqual([[true]])
      await vi.waitFor(() => expect(blocked).toHaveBeenCalledOnce())
      let flushed = false
      const flush = store.flushPersistence().then(() => {
        flushed = true
      })
      try {
        await new Promise<void>((resolve) => setTimeout(resolve, 0))

        expect(flushed).toBe(false)
      } finally {
        release()
        await operation
        await flush
      }
      const expected =
        stage === 'attachment write'
          ? { text: 'text', attachment: { id: 'image', mimeType: 'image/png' } }
          : { text: stage === 'cut' ? '' : 'pastedtext' }

      expect(services.saves.at(-1)).toMatchObject({ document: { roots: [expected] } })
      expect(pending.mock.calls).toEqual([[true], [false]])
    },
  )

  it('rejects a flush when a pending attachment write fails and permits a later retry', async () => {
    const services = createServices({ kind: 'image', png: new Uint8Array([1]) })
    const store = new EditorStore(services, ids('root', 'image'))

    await store.initialize()
    await store.flushPersistence()
    let reject!: (error: Error) => void
    services.writeAttachment = vi.fn(
      () =>
        new Promise<void>((_resolve, fail) => {
          reject = fail
        }),
    )
    const paste = store.paste('root', 0)
    const pasteFailure = expect(paste).rejects.toThrow('attachment failed')
    await vi.waitFor(() => expect(services.writeAttachment).toHaveBeenCalledOnce())
    const flushFailure = expect(store.flushPersistence()).rejects.toThrow('attachment failed')

    reject(new Error('attachment failed'))
    await pasteFailure
    await flushFailure

    await expect(store.flushPersistence()).resolves.toBeUndefined()
    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: '' }] } })
  })

  // @requirement PRODUCT.md §20.15
  it('surfaces operation errors until the next successful command', async () => {
    const store = new EditorStore(createServices(), ids('root'))

    await store.initialize()

    store.reportError(new Error('clipboard unavailable'))

    expect(store.getSnapshot()).toMatchObject({ status: 'ready', operationError: 'clipboard unavailable' })

    store.editText('root', 'ok')
    const recovered = store.getSnapshot()

    expect(recovered).toMatchObject({ status: 'ready' })
    if (recovered.status === 'ready') expect(recovered.operationError).toBeUndefined()
  })

  it('places the caret on the restored character when a mid-text deletion is undone', async () => {
    const store = new EditorStore(
      loadedState(
        { roots: [{ id: 'root', text: 'abcde', children: [] }] },
        { currentParentId: null, selectedNodeId: 'root' },
      ),
      ids('unused'),
    )

    await store.initialize()

    store.replaceTextRange('root', 2, 3, '')

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'abde' }] } })

    store.undo()

    expect(store.getSnapshot()).toMatchObject({
      document: { roots: [{ text: 'abcde' }] },
      location: { currentParentId: null, selectedNodeId: 'root' },
      focus: { nodeId: 'root', cursor: 2 },
    })

    store.redo()

    expect(store.getSnapshot()).toMatchObject({
      document: { roots: [{ text: 'abde' }] },
      focus: { nodeId: 'root', cursor: 2 },
    })
  })

  it('redoes an empty-node Backspace onto the node that takes its place', async () => {
    // The forward command selects the previous sibling so typing can continue there, but a redo
    // restores nothing to that sibling: the change is the removal itself, so the caret lands on the
    // node now occupying the vacated position, as it does for any other removal.
    const store = new EditorStore(
      loadedState(
        {
          roots: [
            {
              id: 'root',
              text: 'Root',
              children: [
                { id: 'a', text: 'Alpha', children: [] },
                { id: 'b', text: '', children: [] },
                { id: 'c', text: 'Gamma', children: [] },
              ],
            },
          ],
        },
        { currentParentId: 'root', selectedNodeId: 'b' },
      ),
      ids('unused'),
    )

    await store.initialize()

    store.deleteEmptySelected()

    expect(store.getSnapshot()).toMatchObject({ focus: { nodeId: 'a', cursor: 5 } })

    store.undo()

    expect(store.getSnapshot()).toMatchObject({
      document: { roots: [{ children: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] }] },
      focus: { nodeId: 'b', cursor: 0 },
    })

    store.redo()

    expect(store.getSnapshot()).toMatchObject({
      document: { roots: [{ children: [{ id: 'a' }, { id: 'c' }] }] },
      location: { currentParentId: 'root', selectedNodeId: 'c' },
      focus: { nodeId: 'c', cursor: 0 },
    })
  })

  it('ignores repeated text and empty undo or redo', async () => {
    const store = new EditorStore(createServices(), ids('root'))

    await store.initialize()

    store.editText('root', '')
    store.undo()
    store.redo()

    const state = store.getSnapshot()

    expect(state.status === 'ready' && state.document.roots[0]!.text).toBe('')
  })

  it('distinguishes unavailable transitions from same-node focus requests', async () => {
    const store = new EditorStore(
      loadedState(
        { roots: [{ id: 'root', text: 'abc', attachment: { id: 'image', mimeType: 'image/png' }, children: [] }] },
        { currentParentId: null, selectedNodeId: 'root' },
      ),
      ids('unused'),
    )

    await store.initialize()
    const initial = store.getSnapshot()

    expect(initial.status).toBe('ready')

    if (initial.status !== 'ready') return

    store.undo()
    store.redo()
    store.leave()

    expect(store.getSnapshot()).toBe(initial)

    store.selectNode('root', 2)
    const reselection = store.getSnapshot()

    expect(reselection).toMatchObject({ location: { selectedNodeId: 'root' }, focus: { nodeId: 'root', cursor: 2 } })

    if (reselection.status !== 'ready') return

    expect(reselection.focus.token).not.toBe(initial.focus.token)

    store.moveSelection('up', 2)
    const clamped = store.getSnapshot()

    expect(clamped).toMatchObject({ location: { selectedNodeId: 'root' }, focus: { nodeId: 'root', cursor: 0 } })

    if (clamped.status !== 'ready') return

    expect(clamped.focus.token).not.toBe(reselection.focus.token)
  })

  it('ends the editing session after a standalone text edit', async () => {
    const store = new EditorStore(createServices(), ids('root'))

    await store.initialize()

    store.editText('root', 'a')
    store.markNextTextEditStandalone()
    store.editText('root', 'ab')
    store.undo()

    expect(store.getSnapshot()).toMatchObject({ status: 'ready', document: { roots: [{ text: 'a' }] } })
  })

  it('moves the selected node by index', async () => {
    const services = loadedState(
      {
        roots: [
          {
            id: 'root',
            text: 'Root',
            children: [
              { id: 'a', text: 'A', children: [] },
              { id: 'b', text: 'B', children: [] },
            ],
          },
        ],
      },
      { currentParentId: 'root', selectedNodeId: 'a' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    store.moveNodeToParent('a', 'root', 1)

    const state = store.getSnapshot()

    expect(state.status === 'ready' && state.document.roots[0]!.children.map((node) => node.id)).toEqual(['b', 'a'])
    expect(state.status === 'ready' && state.location.selectedNodeId).toBe('a')
  })

  it('moves from the current parent down to the first child and clamps the cursor', async () => {
    const services = loadedState(
      {
        roots: [
          {
            id: 'root',
            text: 'Parent',
            children: [
              { id: 'a', text: 'Alpha', children: [] },
              { id: 'b', text: 'B', children: [] },
            ],
          },
        ],
      },
      { currentParentId: 'root', selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    store.moveSelection('down', 10)
    let state = store.getSnapshot()

    expect(state.status === 'ready' && state.location.selectedNodeId).toBe('a')
    expect(state.status === 'ready' && state.focus).toMatchObject({ nodeId: 'a', cursor: 5 })

    store.selectNode('b', 10)
    store.moveSelection('up', 10)
    state = store.getSnapshot()

    expect(state.status === 'ready' && state.focus).toMatchObject({ nodeId: 'a', cursor: 5 })
  })

  it('uses a verified Tree row position and looks up the selected node when the position is stale', async () => {
    const services = loadedState(
      {
        roots: [
          { id: 'a', text: 'Alpha', children: [] },
          { id: 'b', text: 'Beta', children: [] },
          { id: 'c', text: 'C', children: [] },
        ],
      },
      { currentParentId: null, selectedNodeId: 'b' },
    )
    const store = new EditorStore(services, ids('unused'))
    await store.initialize()
    const rows = store.getVisibleRows()
    const index = rows.findIndex((row) => row.node.id === 'b')
    const find = vi.spyOn(rows, 'findIndex')
    try {
      store.moveSelection('down', 3, index)

      expect(find).not.toHaveBeenCalled()
      expect(store.getSnapshot()).toMatchObject({ focus: { nodeId: 'c', cursor: 1 } })

      store.moveSelection('up', 3, index)

      expect(find).toHaveBeenCalledOnce()
      expect(store.getSnapshot()).toMatchObject({ focus: { nodeId: 'b', cursor: 3 } })
    } finally {
      find.mockRestore()
    }
    await store.flushPersistence()
  })

  it('crosses an expanded branch boundary with moveHorizontal', async () => {
    const services = loadedState(
      {
        roots: [
          {
            id: 'root',
            text: 'Parent',
            children: [
              { id: 'a', text: 'Alpha', children: [{ id: 'a1', text: 'Grandchild', children: [] }] },
              { id: 'b', text: 'Beta', children: [] },
            ],
          },
        ],
      },
      { currentParentId: 'root', selectedNodeId: 'a' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    store.toggleExpansion('a')

    expect(store.getVisibleRows().map((row) => row.node.id)).toEqual(['a', 'a1', 'b'])

    // Leaving the branch rightward from its last visible descendant reaches Beta, and entering it
    // leftward from Beta returns to that same descendant.
    store.selectNode('a1', 'Grandchild'.length)

    expect(store.moveHorizontal('right', 'Grandchild'.length)).toBe(true)
    expect(store.getSnapshot()).toMatchObject({ location: { selectedNodeId: 'b' }, focus: { cursor: 0 } })

    expect(store.moveHorizontal('left', 0)).toBe(true)
    expect(store.getSnapshot()).toMatchObject({
      location: { selectedNodeId: 'a1' },
      focus: { cursor: 'Grandchild'.length },
    })
  })

  it('moves horizontally between siblings and from child boundaries to the parent', async () => {
    const services = loadedState(
      {
        roots: [
          {
            id: 'root',
            text: 'Parent',
            children: [
              { id: 'a', text: 'Alpha', children: [] },
              { id: 'b', text: 'Beta', children: [] },
            ],
          },
        ],
      },
      { currentParentId: 'root', selectedNodeId: 'a' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    expect(store.moveHorizontal('left', 0)).toBe(true)
    expect(store.getSnapshot()).toMatchObject({ location: { selectedNodeId: 'root' }, focus: { cursor: 6 } })

    store.selectNode('a', 0)

    expect(store.moveHorizontal('right', 5)).toBe(true)
    expect(store.getSnapshot()).toMatchObject({ location: { selectedNodeId: 'b' }, focus: { cursor: 0 } })

    expect(store.moveHorizontal('right', 4)).toBe(false)
    expect(store.getSnapshot()).toMatchObject({ location: { selectedNodeId: 'b' }, focus: { cursor: 0 } })

    store.selectNode('root', 6)
    store.moveSelection('up', 6)

    expect(store.getSnapshot()).toMatchObject({ location: { selectedNodeId: 'root' }, focus: { cursor: 0 } })

    store.selectNode('root', 6)

    expect(store.moveHorizontal('right', 6)).toBe(true)
    expect(store.getSnapshot()).toMatchObject({ location: { selectedNodeId: 'a' }, focus: { cursor: 0 } })
  })

  it('does not move horizontally away from a root boundary or from the current parent', async () => {
    const store = new EditorStore(createServices(), ids('root'))

    await store.initialize()

    expect(store.moveHorizontal('left', 0)).toBe(false)
    expect(store.moveHorizontal('right', 0)).toBe(false)

    store.enter()

    expect(store.moveHorizontal('left', 0)).toBe(false)
    expect(store.moveHorizontal('right', 0)).toBe(false)
  })

  it('ignores invalid selection and commands before initialization', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: 'Root', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    store.selectNode('missing', 0)
    store.enter()
    store.leave()
    store.navigateToAncestor('missing')

    expect(store.getSnapshot()).toMatchObject({
      status: 'ready',
      location: { currentParentId: null, selectedNodeId: 'root' },
    })

    const blank = new EditorStore(createServices(), ids('root'))

    expect(() => blank.deleteSelected()).toThrow('not ready')
  })

  it('enters a node and selects its first child at the beginning', async () => {
    const services = loadedState(
      {
        roots: [
          {
            id: 'root',
            text: 'Root',
            children: [{ id: 'parent', text: 'Parent', children: [{ id: 'child', text: 'Child', children: [] }] }],
          },
        ],
      },
      { currentParentId: 'root', selectedNodeId: 'parent' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    store.enter()

    const state = store.getSnapshot()

    expect(state.status === 'ready' && state.location).toEqual({ currentParentId: 'parent', selectedNodeId: 'child' })
    expect(state.status === 'ready' && state.focus).toMatchObject({ nodeId: 'child', cursor: 0 })
  })

  it('does nothing when entering the already-selected current parent', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: 'Root', children: [] }] },
      { currentParentId: 'root', selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    store.enter()

    expect(store.getSnapshot()).toMatchObject({
      status: 'ready',
      location: { currentParentId: 'root', selectedNodeId: 'root' },
    })
  })

  it('undoes a sibling reorder', async () => {
    const services = loadedState(
      {
        roots: [
          {
            id: 'root',
            text: 'Root',
            children: [
              { id: 'a', text: 'A', children: [] },
              { id: 'b', text: 'B', children: [] },
            ],
          },
        ],
      },
      { currentParentId: 'root', selectedNodeId: 'b' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    store.moveNodeToParent('b', 'root', 0)

    expect(store.getSnapshot()).toMatchObject({
      status: 'ready',
      document: { roots: [{ children: [{ id: 'b' }, { id: 'a' }] }] },
    })

    store.undo()

    expect(store.getSnapshot()).toMatchObject({
      status: 'ready',
      document: { roots: [{ children: [{ id: 'a' }, { id: 'b' }] }] },
    })
  })

  it('undoes a multiline paste', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: 'abcdef', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    services.readClipboard = async () => ({ kind: 'text', text: 'one\ntwo' })
    const store = new EditorStore(services, ids('two'))

    await store.initialize()
    await store.paste('root', 3)

    expect(store.getSnapshot()).toMatchObject({
      status: 'ready',
      document: { roots: [{ text: 'abcone' }, { text: 'twodef' }] },
    })

    store.undo()

    expect(store.getSnapshot()).toMatchObject({ status: 'ready', document: { roots: [{ text: 'abcdef' }] } })
  })

  it('undoes a subtree deletion', async () => {
    const services = loadedState(
      {
        roots: [
          {
            id: 'root',
            text: 'Root',
            children: [{ id: 'parent', text: 'Parent', children: [{ id: 'child', text: 'Child', children: [] }] }],
          },
        ],
      },
      { currentParentId: 'root', selectedNodeId: 'parent' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    store.deleteSelected()

    expect(store.getSnapshot()).toMatchObject({ status: 'ready', document: { roots: [{ children: [] }] } })

    store.undo()

    const state = store.getSnapshot()

    expect(state.status).toBe('ready')
    if (state.status === 'ready') {
      expect(state.document.roots[0]!.children[0]!.id).toBe('parent')
      expect(state.document.roots[0]!.children[0]!.children[0]!.id).toBe('child')
    }
  })

  it('undoes deletion of a node with an image', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: '', attachment: { id: 'image', mimeType: 'image/png' }, children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('replacement'))

    await store.initialize()
    store.deleteSelected()
    const deleted = store.getSnapshot()

    expect(deleted.status === 'ready' && deleted.document.roots[0]!.attachment).toBeUndefined()

    store.undo()

    const restored = store.getSnapshot()

    expect(restored.status === 'ready' && restored.document.roots[0]!.attachment?.id).toBe('image')
  })

  // @requirement PRODUCT.md §17
  it('retains attachments reachable only through undo history during cleanup', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: '', attachment: { id: 'image', mimeType: 'image/png' }, children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const cleanups: string[][] = []
    services.cleanupAttachments = async (referencedIds) => {
      cleanups.push(referencedIds)
    }
    const store = new EditorStore(services, ids('replacement'))

    await store.initialize()

    store.deleteSelected()
    await store.flushPersistence()

    expect(cleanups.at(-1)).toContain('image')
  })

  it('cleans up attachments discarded only through the redo branch', async () => {
    const services = createServices({ kind: 'image', png: new Uint8Array([1]) })
    const cleanups: string[][] = []
    services.cleanupAttachments = async (referencedIds) => {
      cleanups.push([...referencedIds])
    }
    const store = new EditorStore(services, ids('root', 'image'))

    await store.initialize()
    await store.paste('root', 0)
    await store.flushPersistence()

    expect(cleanups.at(-1)).toContain('image')

    store.undo()
    await store.flushPersistence()

    expect(cleanups.at(-1)).toContain('image')

    cleanups.length = 0

    store.editText('root', 'changed')
    await store.flushPersistence()

    expect(cleanups).toHaveLength(1)
    expect(cleanups.at(-1)).not.toContain('image')
  })

  // @requirement PRODUCT.md §16
  // @requirement PRODUCT.md §16.1.1
  it('does not save on every keystroke and saves when ten words have been inserted', async () => {
    const services = createServices()
    const store = new EditorStore(services, ids('root'))

    await store.initialize()
    await store.flushPersistence()
    services.saves.length = 0

    let text = ''
    for (let index = 0; index < 9; index += 1) {
      text = text === '' ? `w${index}` : `${text} w${index}`
      store.editText('root', text)
      await new Promise((resolve) => setTimeout(resolve, 0))
    }

    expect(services.saves).toEqual([])

    store.editText('root', `${text} w9`)
    await store.flushPersistence()

    expect(services.saves).toHaveLength(1)
  })

  it('counts inserted words since the last successful save across a failed save', async () => {
    const services = createServices()
    const clock = new FakeClock()
    const store = new EditorStore(services, ids('root'), clock)

    await store.initialize()
    await store.flushPersistence()
    services.saves.length = 0

    let fail = true
    services.save = async (state) => {
      if (fail) throw new Error('disk full')
      services.saves.push(state)
    }

    store.editText('root', 'a b c')
    clock.runAll()

    await expect(store.flushPersistence()).rejects.toThrow('disk full')

    fail = false

    store.editText('root', 'a b c d e f g h i j')
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(services.saves).toHaveLength(1)
  })

  it('requests a save for words inserted after an earlier successful snapshot when a later save fails', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: '', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const clock = new FakeClock()
    const pending: Array<{ resolve: () => void; reject: (error: Error) => void }> = []
    services.save = (state) => {
      services.saves.push(state)
      return new Promise<void>((resolve, reject) => {
        pending.push({ resolve, reject })
      })
    }
    const store = new EditorStore(services, ids('root'), clock)

    await store.initialize()
    await store.flushPersistence()

    const tenWords = 'one two three four five six seven eight nine ten '

    store.editText('root', tenWords)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(services.saves).toHaveLength(1)

    store.editText('root', tenWords + tenWords)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(services.saves).toHaveLength(1)

    pending[0]!.resolve()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(services.saves).toHaveLength(2)

    pending[1]!.reject(new Error('second save failed'))
    await new Promise((resolve) => setTimeout(resolve, 0))

    store.editText('root', `${tenWords}${tenWords}eleven `)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(services.saves).toHaveLength(3)
  })

  it('continues with the coalesced save after the first save fails', async () => {
    const { services, pending } = deferredSaveServices()
    const clock = new FakeClock()
    const store = new EditorStore(services, ids('root'), clock)

    await store.initialize()
    await store.flushPersistence()

    const tenWords = 'one two three four five six seven eight nine ten '

    store.editText('root', tenWords)
    await tick()
    store.editText('root', tenWords + tenWords)
    await tick()

    expect(services.saves).toHaveLength(1)

    pending[0]!.reject(new Error('first save failed'))
    await tick()

    expect(services.saves).toHaveLength(2)

    pending[1]!.resolve()
    await tick()

    store.editText('root', `${tenWords}${tenWords}eleven `)
    await tick()

    expect(services.saves).toHaveLength(2)
  })

  it('retains all inserted words after consecutive failed saves until one succeeds', async () => {
    const { services, pending } = deferredSaveServices()
    const clock = new FakeClock()
    const store = new EditorStore(services, ids('root'), clock)

    await store.initialize()
    await store.flushPersistence()

    const tenWords = 'one two three four five six seven eight nine ten '

    store.editText('root', tenWords)
    await tick()
    store.editText('root', tenWords + tenWords)
    await tick()

    pending[0]!.reject(new Error('first save failed'))
    await tick()
    pending[1]!.reject(new Error('second save failed'))
    await tick()

    store.editText('root', `${tenWords}${tenWords}eleven `)
    await tick()

    expect(services.saves).toHaveLength(3)

    pending[2]!.resolve()
    await tick()

    store.editText('root', `${tenWords}${tenWords}eleven twelve `)
    await tick()

    expect(services.saves).toHaveLength(3)
  })

  it('acknowledges each successful snapshot without re-saving already-saved words', async () => {
    const { services, pending } = deferredSaveServices()
    const clock = new FakeClock()
    const store = new EditorStore(services, ids('root'), clock)

    await store.initialize()
    await store.flushPersistence()

    const tenWords = 'one two three four five six seven eight nine ten '

    store.editText('root', tenWords)
    await tick()
    store.editText('root', tenWords + tenWords)
    await tick()

    pending[0]!.resolve()
    await tick()
    pending[1]!.resolve()
    await tick()

    expect(services.saves).toHaveLength(2)

    store.editText('root', `${tenWords}${tenWords}eleven `)
    await tick()

    expect(services.saves).toHaveLength(2)
  })

  it('does not request another save for edits below the threshold while a save is pending', async () => {
    const { services, pending } = deferredSaveServices()
    const clock = new FakeClock()
    const store = new EditorStore(services, ids('root'), clock)

    await store.initialize()
    await store.flushPersistence()

    store.editText('root', 'a b c')
    clock.runAll()
    await tick()

    expect(services.saves).toHaveLength(1)

    store.editText('root', 'a b c d e f g h i')
    await tick()

    expect(services.saves).toHaveLength(1)

    pending[0]!.resolve()
    await tick()
    store.editText('root', 'a b c d e f g h i j')
    await tick()

    expect(services.saves).toHaveLength(1)

    store.editText('root', 'a b c d e f g h i j k l m n')
    await tick()

    expect(services.saves).toHaveLength(2)
  })

  it('keeps the words saved by a successful save when the following cleanup fails', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: '', children: [{ id: 'child', text: '', children: [] }] }] },
      { currentParentId: 'root', selectedNodeId: 'child' },
    )
    const pending: Array<{ resolve: () => void; reject: (error: Error) => void }> = []
    services.save = (state) => {
      services.saves.push(state)
      return new Promise<void>((resolve, reject) => {
        pending.push({ resolve, reject })
      })
    }
    const store = new EditorStore(services, ids('unused'), new FakeClock())

    await store.initialize()
    await store.flushPersistence()
    services.cleanupAttachments = async () => {
      throw new Error('cleanup failed')
    }

    store.deleteSelected()
    const tenWords = 'one two three four five six seven eight nine ten '

    store.editText('root', tenWords)
    await tick()

    expect(services.saves).toHaveLength(1)

    pending[0]!.resolve()
    await tick()

    expect(services.saves).toHaveLength(1)
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', operationError: 'cleanup failed' })

    store.editText('root', `${tenWords}eleven `)
    await tick()

    expect(services.saves).toHaveLength(1)
  })

  it('saves pending changes after the idle interval', async () => {
    const services = createServices()
    const clock = new FakeClock()
    const store = new EditorStore(services, ids('root'), clock)

    await store.initialize()
    await store.flushPersistence()
    services.saves.length = 0

    store.editText('root', 'hello')
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(services.saves).toEqual([])

    clock.runAll()
    await store.flushPersistence()

    expect(services.saves).toHaveLength(1)
  })

  it('saves immediately when an image is pasted', async () => {
    const services = createServices({ kind: 'image', png: new Uint8Array([1]) })
    const store = new EditorStore(services, ids('root', 'image'))

    await store.initialize()
    await store.flushPersistence()
    services.saves.length = 0

    await store.paste('root', 0)
    await store.flushPersistence()

    expect(services.saves.at(-1)).toMatchObject({
      document: { roots: [{ attachment: { id: 'image', mimeType: 'image/png' } }] },
    })
  })

  it('saves immediately when a hyperlink is pasted', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: '', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    services.readClipboard = async () => ({ kind: 'text', text: 'https://example.com' })
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    await store.flushPersistence()
    services.saves.length = 0

    await store.paste('root', 0)
    await store.flushPersistence()

    expect(services.saves).toHaveLength(1)
  })

  it('does not save when typing before an existing hyperlink shifts its range', async () => {
    const services = loadedState(
      {
        roots: [
          {
            id: 'root',
            text: 'https://example.com',
            links: [{ start: 0, end: 19, url: 'https://example.com' }],
            children: [],
          },
        ],
      },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    await store.flushPersistence()
    services.saves.length = 0

    store.editContent('root', 'xhttps://example.com', [{ start: 1, end: 20, url: 'https://example.com' }], false)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(services.saves).toEqual([])
  })

  it('does not issue an immediate disk save for each character of an edited hyperlink', async () => {
    const url = 'https://example.com'
    const services = loadedState(
      { roots: [{ id: 'root', text: url, links: [{ start: 0, end: url.length, url }], children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    await store.flushPersistence()
    services.saves.length = 0

    for (let count = 1; count <= 100; count += 1) {
      const edited = `${url}/${'a'.repeat(count)}`
      store.editContent('root', edited, [{ start: 0, end: edited.length, url: edited }], false)
    }
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(services.saves).toEqual([])

    await store.flushPersistence()

    expect(services.saves).toHaveLength(1)
  })

  it('does not issue an immediate disk save when a link is restored after a brief invalid edit', async () => {
    const url = 'https://example.com'
    const services = loadedState(
      { roots: [{ id: 'root', text: url, links: [{ start: 0, end: url.length, url }], children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    await store.flushPersistence()
    services.saves.length = 0

    let text = url
    let links = [{ start: 0, end: url.length, url }]
    let draft: { start: number; end: number; url: string } | undefined
    const type = (nextText: string): void => {
      const edit = reconcileLinkTextEdit(text, links, nextText, draft)
      draft = edit.draft
      links = edit.links
      text = nextText
      store.editContent('root', text, links, edit.createsNewLink)
    }

    type('htps://example.com')
    type(url)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(services.saves).toEqual([])

    await store.flushPersistence()

    expect(services.saves).toHaveLength(1)
  })

  // @requirement PRODUCT.md §10
  it('ends a direct typing session after five seconds without a text change', async () => {
    vi.useFakeTimers()
    try {
      const store = new EditorStore(createServices(), ids('root'))

      await store.initialize()
      store.editText('root', 'a')
      await vi.advanceTimersByTimeAsync(4_000)

      store.editText('root', 'ab')
      await vi.advanceTimersByTimeAsync(4_000)

      store.editText('root', 'abc')
      await vi.advanceTimersByTimeAsync(5_000)

      store.editText('root', 'abcd')
      store.undo()

      expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'abc' }] } })

      store.undo()

      expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: '' }] } })
    } finally {
      vi.useRealTimers()
    }
  })

  // @requirement PRODUCT.md §10
  // @requirement PRODUCT.md §20.2.10
  it('keeps a held typing session past five seconds and ends it when released', async () => {
    vi.useFakeTimers()
    try {
      const store = new EditorStore(createServices(), ids('root'))

      await store.initialize()
      // Vim Insert mode holds the session: its whole typing is one undo step.
      store.setTextSessionHeld(true)
      store.editText('root', 'a')
      await vi.advanceTimersByTimeAsync(6_000)
      store.editText('root', 'ab')
      await vi.advanceTimersByTimeAsync(6_000)
      store.editText('root', 'abc')
      store.undo()

      expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: '' }] } })

      store.redo()
      store.endTextSession()
      store.editText('root', 'abcd')
      // Releasing the hold ends Insert mode's step, such as when Vim editing is disabled mid-session.
      store.setTextSessionHeld(false)
      store.editText('root', 'abcde')
      store.undo()

      expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'abcd' }] } })

      // Released, the pause boundary applies again.
      store.editText('root', 'abcdef')
      await vi.advanceTimersByTimeAsync(5_000)
      store.editText('root', 'abcdefg')
      store.undo()

      expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'abcdef' }] } })
    } finally {
      vi.useRealTimers()
    }
  })

  // @requirement PRODUCT.md §10
  it.each(['single', 'disjoint'] as const)('keeps a %s replacement separate from following typing', async (kind) => {
    const store = new EditorStore(createServices(), ids('root'), new FakeClock())

    await store.initialize()
    store.editText('root', 'abc')
    if (kind === 'single') store.replaceTextRange('root', 1, 2, 'X')
    else store.replaceTextRanges('root', [{ start: 1, end: 2, inserted: 'X' }])

    store.editText('root', 'aXcd')
    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'aXc' }] } })

    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'abc' }] } })

    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: '' }] } })

    store.redo()
    store.redo()
    store.redo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'aXcd' }] } })
  })

  // @requirement PRODUCT.md §20.2.10
  it('inserts into the ongoing typing session so one undo removes the typing and the insertion', async () => {
    const store = new EditorStore(createServices(), ids('root'), new FakeClock())

    await store.initialize()
    store.editText('root', 'ab')
    store.endTextSession()
    store.editText('root', 'axb')

    expect(store.insertInTextSession('root', 2, 'xx')).toBe(true)
    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'axxxb' }] } })

    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'ab' }] } })
  })

  // @requirement PRODUCT.md §20.2.11
  it('opens the typing session with a replacement that starts typing and ends the session before it', async () => {
    const store = new EditorStore(createServices(), ids('root'), new FakeClock())

    await store.initialize()
    store.editText('root', 'one two')

    expect(store.replaceTextRange('root', 0, 3, '', true)).toBe(true)

    store.editText('root', 'new two')
    store.undo()

    // One step removes the replacement and the typing after it, not the typing before it.
    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'one two' }] } })

    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: '' }] } })
  })

  // @requirement PRODUCT.md §20.2.11
  it('does not carry the boundary of a replacement that changed nothing into the next typing', async () => {
    const store = new EditorStore(createServices(), ids('root'), new FakeClock())

    await store.initialize()
    store.editText('root', 'one two')
    store.endTextSession()

    // A put of identical text changes nothing and must leave no pending boundary behind.
    expect(store.replaceTextRange('root', 0, 3, 'one')).toBe(true)

    store.replaceTextRange('root', 0, 3, '', true)
    store.editText('root', 'new two')
    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'one two' }] } })
  })

  // @requirement PRODUCT.md §20.2.11
  it('keeps a replacement that starts no typing as one undo step of its own', async () => {
    const store = new EditorStore(createServices(), ids('root'), new FakeClock())

    await store.initialize()
    store.editText('root', 'one two')
    store.endTextSession()
    store.replaceTextRange('root', 0, 3, '')
    store.editText('root', 'new two')
    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: ' two' }] } })
  })

  // @requirement PRODUCT.md §10
  it('keeps an unchanged disjoint replacement inside the ongoing typing session', async () => {
    const store = new EditorStore(createServices(), ids('root'), new FakeClock())

    await store.initialize()
    store.editText('root', 'abc')
    store.replaceTextRanges('root', [{ start: 1, end: 2, inserted: 'b' }])
    store.editText('root', 'abcd')
    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: '' }] } })

    store.redo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'abcd' }] } })
  })

  // @requirement PRODUCT.md §13.1
  it.each([undefined, [{ start: 0, end: 19, url: 'https://example.com' }]])(
    'returns false without changing the typing session when no link ends at the caret (%j)',
    async (links) => {
      const text = links === undefined ? 'plain' : 'https://example.com'
      const store = new EditorStore(
        loadedState(
          { roots: [{ id: 'root', text, ...(links === undefined ? {} : { links }), children: [] }] },
          { currentParentId: null, selectedNodeId: 'root' },
        ),
        ids('unused'),
        new FakeClock(),
      )

      await store.initialize()
      store.editContent('root', `${text}A`, links ?? [], false)
      const before = store.getSnapshot()

      expect(store.deleteLink('root', 2)).toBe(false)
      expect(store.getSnapshot()).toBe(before)

      store.editContent('root', `${text}AB`, links ?? [], false)
      store.undo()

      expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text }] } })
    },
  )

  // @requirement PRODUCT.md §10
  it('records link deletion separately from typing before and after it', async () => {
    const url = 'https://example.com'
    const links = [{ start: 0, end: url.length, url }]
    const store = new EditorStore(
      loadedState(
        { roots: [{ id: 'root', text: url, links, children: [] }] },
        { currentParentId: null, selectedNodeId: 'root' },
      ),
      ids('unused'),
      new FakeClock(),
    )

    await store.initialize()
    store.editContent('root', `${url}A`, links, false)

    expect(store.deleteLink('root', url.length)).toBe(true)
    expect(store.getSnapshot()).toMatchObject({
      document: { roots: [{ text: 'A' }] },
      focus: { nodeId: 'root', cursor: 0 },
    })

    store.editText('root', 'AB')
    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'A' }] } })

    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: `${url}A`, links }] } })

    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: url, links }] } })
  })

  // @requirement PRODUCT.md §16.2
  it.each(['single', 'disjoint'] as const)(
    'rejects a locked %s replacement without isolating the next edit after recovery',
    async (kind) => {
      const { store, services } = await lockEditor(new FakeClock())
      const before = store.getSnapshot()

      expect(before).toMatchObject({ status: 'ready', persistenceLocked: true })

      if (kind === 'single') store.replaceTextRange('root', 0, 3, 'changed')
      else store.replaceTextRanges('root', [{ start: 0, end: 3, inserted: 'changed' }])

      expect(store.getSnapshot()).toBe(before)

      services.save = async () => undefined
      await store.flushPersistence()

      store.editText('root', 'recovered')
      store.editText('root', 'recovered typing')
      store.undo()

      expect(store.getSnapshot()).toMatchObject({
        document: { roots: [{ text: 'one two three four five six seven eight nine ten' }] },
      })
    },
  )

  // @requirement PRODUCT.md §13.1
  it('deletes the link ending at the caret when another link precedes it', async () => {
    const first = 'https://example.com'
    const second = 'https://other.test'
    const start = first.length + 3
    const store = new EditorStore(
      loadedState(
        {
          roots: [
            {
              id: 'root',
              text: `A${first} B${second}C`,
              links: [
                { start: 1, end: first.length + 1, url: first },
                { start, end: start + second.length, url: second },
              ],
              children: [],
            },
          ],
        },
        { currentParentId: null, selectedNodeId: 'root' },
      ),
      ids('unused'),
      new FakeClock(),
    )

    await store.initialize()

    expect(store.deleteLink('root', start + second.length)).toBe(true)
    expect(store.getSnapshot()).toMatchObject({
      document: { roots: [{ text: `A${first} BC`, links: [{ start: 1, end: first.length + 1, url: first }] }] },
      focus: { nodeId: 'root', cursor: start },
    })
  })

  // @requirement PRODUCT.md §16.2
  it('returns false for a complete link deletion while saving is locked', async () => {
    const url = 'https://example.com'
    const links = [{ start: 0, end: url.length, url }]
    const services = loadedState(
      { roots: [{ id: 'root', text: url, links, children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const clock = new FakeClock()
    const store = new EditorStore(services, ids('unused'), clock)

    await store.initialize()
    services.save = async () => {
      throw new Error('disk full')
    }

    store.editContent('root', `${url} one two three four five six seven eight nine ten`, links, false)
    await tick()
    clock.runAll()
    await tick()
    clock.runAll()
    await tick()
    const before = store.getSnapshot()

    expect(before).toMatchObject({ status: 'ready', persistenceLocked: true })
    expect(store.deleteLink('root', url.length)).toBe(false)
    expect(store.getSnapshot()).toBe(before)
  })

  it('replaces one linked character while keeping the link destination aligned', async () => {
    const url = 'https://example.com'
    const services = loadedState(
      { roots: [{ id: 'root', text: url, links: [{ start: 0, end: url.length, url }], children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    store.replaceTextRange('root', 9, 10, 'A')

    expect(store.getSnapshot()).toMatchObject({
      status: 'ready',
      document: {
        roots: [{ text: 'https://eAample.com', links: [{ url: 'https://eAample.com' }] }],
      },
    })
  })

  it('wraps linked text with disjoint edits as one undoable change', async () => {
    const url = 'https://example.com'
    const text = `see ${url} now`
    const start = text.indexOf(url)
    const services = loadedState(
      { roots: [{ id: 'root', text, links: [{ start, end: start + url.length, url }], children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    store.replaceTextRanges('root', [
      { start, end: start, inserted: '(' },
      { start: start + url.length, end: start + url.length, inserted: ')' },
    ])

    expect(store.getSnapshot()).toMatchObject({
      status: 'ready',
      document: {
        roots: [{ text: `see (${url}) now`, links: [{ start: start + 1, end: start + url.length + 1, url }] }],
      },
    })

    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text }] } })
  })

  it('retains one undo step per standalone text replacement near the history limit', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: '', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('unused'))
    await store.initialize()

    for (let length = 0; length < 120; length += 1) store.replaceTextRange('root', length, length, 'x')
    for (let length = 119; length >= 0; length -= 1) {
      store.undo()

      expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'x'.repeat(length) }] } })
    }
  })

  it('ignores a multi-edit text change that leaves the text unchanged', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: 'plain', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    const accepted = store.replaceTextRanges('root', [{ start: 2, end: 2, inserted: '' }])

    expect(accepted).toBe(true)
    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'plain' }] } })

    store.undo()

    expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'plain' }] } })
  })

  it('saves immediately when an edit inserts a new hyperlink', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: 'x', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()
    await store.flushPersistence()
    services.saves.length = 0

    store.editContent('root', 'x https://example.com', [{ start: 2, end: 21, url: 'https://example.com' }], true)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(services.saves).toHaveLength(1)
  })

  it('runs attachment cleanup only after a reference-changing save', async () => {
    const order: string[] = []
    const services = loadedState(
      { roots: [{ id: 'root', text: 'Root', attachment: { id: 'image', mimeType: 'image/png' }, children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    services.cleanupAttachments = async () => {
      order.push('cleanup')
    }
    services.save = async () => {
      order.push('save')
    }
    const store = new EditorStore(services, ids('replacement'))

    await store.initialize()
    await store.flushPersistence()

    expect(order).toEqual(['cleanup'])

    order.length = 0

    store.editText('root', 'Changed')
    await store.flushPersistence()

    expect(order).toEqual(['save'])

    order.length = 0

    store.deleteSelected()
    await store.flushPersistence()

    expect(order).toEqual(['save', 'cleanup'])
  })

  it('keeps changes pending after a failed save and retries on the next idle interval', async () => {
    const services = createServices()
    let fail = true
    services.save = async (state) => {
      if (fail) throw new Error('disk full')
      services.saves.push(state)
    }
    const clock = new FakeClock()
    const store = new EditorStore(services, ids('root'), clock)

    await store.initialize()

    await expect(store.flushPersistence()).rejects.toThrow('disk full')
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', saveError: 'disk full' })

    fail = false

    clock.runAll()
    await store.flushPersistence()
    const recovered = store.getSnapshot()

    expect(recovered).toMatchObject({ status: 'ready' })
    if (recovered.status === 'ready') expect(recovered.saveError).toBeUndefined()
    expect(services.saves).toHaveLength(1)
  })

  // @requirement PRODUCT.md §16.2
  it('locks the editor after three consecutive failed save attempts and stops retrying', async () => {
    const clock = new FakeClock()
    const { store, attempts } = await lockEditor(clock)

    expect(attempts()).toBe(3)
    expect(store.getSnapshot()).toMatchObject({
      status: 'ready',
      saveError: 'disk full',
      persistenceLocked: true,
    })

    store.selectNode('root', 0)
    clock.runAll()
    await tick()

    expect(attempts()).toBe(3)

    store.editText('root', 'one two three four five six seven eight nine ten eleven')
    clock.runAll()
    await tick()

    expect(attempts()).toBe(3)

    const locked = store.getSnapshot()

    expect(locked.status === 'ready' && locked.document.roots[0]!.text).toBe(
      'one two three four five six seven eight nine ten',
    )
  })

  it('rejects document mutations while locked but keeps navigation, selection, and copy available', async () => {
    const clock = new FakeClock()
    const { store, services } = await lockEditor(clock)
    const writes: unknown[] = []
    services.writeClipboard = async (payload) => {
      writes.push(payload)
    }
    const readClipboard = vi.fn(async (): Promise<ClipboardValue> => ({ kind: 'text', text: 'clipboard' }))
    services.readClipboard = readClipboard

    const before = store.getSnapshot()
    if (before.status !== 'ready') throw new Error('Expected a ready editor.')

    store.editText('root', 'changed')
    store.createSiblingOrFirstChild(0)

    store.deleteSelected()
    store.undo()
    store.redo()
    await store.paste('root', 0)
    await store.cut('root', 0, 1)

    expect(readClipboard).not.toHaveBeenCalled()

    const after = store.getSnapshot()
    if (after.status !== 'ready') throw new Error('Expected a ready editor.')

    expect(after.document).toBe(before.document)
    expect(after.document.roots).toHaveLength(1)

    store.selectNode('root', 1)
    const selected = store.getSnapshot()

    expect(selected.status === 'ready' && selected.location.selectedNodeId).toBe('root')
    await expect(store.copy('root', 0, 1)).resolves.toBe(true)
    expect(writes).toHaveLength(1)
  })

  it('rejects createSibling while locked without changing document, location, or focus', async () => {
    const clock = new FakeClock()
    const { store } = await lockEditor(clock)
    const before = store.getSnapshot()
    if (before.status !== 'ready') throw new Error('Expected a ready editor.')

    expect(store.createSibling('after')).toBe(false)

    const after = store.getSnapshot()
    if (after.status !== 'ready') throw new Error('Expected a ready editor.')

    expect(after.document).toBe(before.document)
    expect(after.location).toEqual(before.location)
    expect(after.focus).toEqual(before.focus)
  })

  it('reports Backspace as rejected while locked even when the preceding empty node could be removed', async () => {
    const { store } = await lockEditor(new FakeClock(), [
      { id: 'before', text: '', children: [] },
      { id: 'root', text: 'Root', children: [] },
    ])
    const before = store.getSnapshot()

    expect(store.backspaceAtStart(0)).toBe(false)
    expect(store.getSnapshot()).toBe(before)
  })

  // @requirement PRODUCT.md §17
  it('retries failed cleanup without saving the document and never locks or sets a save error', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: '', children: [{ id: 'child', text: '', children: [] }] }] },
      { currentParentId: 'root', selectedNodeId: 'child' },
    )
    const clock = new FakeClock()
    let cleanupAttempts = 0
    let cleanupFails = true
    services.cleanupAttachments = async () => {
      cleanupAttempts += 1
      if (cleanupFails) throw new Error('cleanup failed')
    }
    const store = new EditorStore(services, ids('unused'), clock)

    await store.initialize()
    await tick()

    expect(cleanupAttempts).toBe(1)

    clock.runAll()
    await tick()
    clock.runAll()
    await tick()

    expect(cleanupAttempts).toBe(3)
    expect(services.saves).toEqual([])
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', operationError: 'cleanup failed' })
    expect(store.getSnapshot()).not.toHaveProperty('saveError')

    const locked = store.getSnapshot()

    expect(locked.status === 'ready' && locked.persistenceLocked).toBeUndefined()

    cleanupFails = false

    store.deleteSelected()
    await store.flushPersistence()

    await tick()

    expect(cleanupAttempts).toBeGreaterThanOrEqual(4)

    const recovered = store.getSnapshot()

    expect(recovered.status === 'ready' && recovered.saveError).toBeUndefined()
    // The delete was the next successful command, so it cleared the operation error (§20.15).
    expect(recovered).not.toHaveProperty('operationError')
  })

  // @requirement PRODUCT.md §16.1.1
  // @requirement PRODUCT.md §16.2
  it('saves a change typed during a failing cleanup at the idle interval, not only at the next edit', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: '', children: [] }] },
      { currentParentId: null, selectedNodeId: 'root' },
    )
    const clock = new FakeClock()
    let failCleanup!: (error: Error) => void
    services.cleanupAttachments = () =>
      new Promise<void>((_resolve, reject) => {
        failCleanup = reject
      })
    const store = new EditorStore(services, ids('unused'), clock)

    await store.initialize()
    await tick()

    store.editText('root', 'typed while cleanup runs')
    failCleanup(new Error('cleanup failed'))
    await tick()
    clock.runAll()
    await tick()

    expect(services.saves).toHaveLength(1)
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', operationError: 'cleanup failed' })
  })

  it('attempts a save on flush while locked and unlocks after success', async () => {
    const clock = new FakeClock()
    const { store, services } = await lockEditor(clock)
    services.save = async (state) => {
      services.saves.push(state)
    }

    await expect(store.flushPersistence()).resolves.toBeUndefined()

    expect(services.saves).toHaveLength(1)

    const recovered = store.getSnapshot()

    expect(recovered).toMatchObject({ status: 'ready' })
    if (recovered.status === 'ready') {
      expect(recovered.persistenceLocked).toBeUndefined()
      expect(recovered.saveError).toBeUndefined()
    }
  })

  // @requirement PRODUCT.md §16.1.1
  // @requirement PRODUCT.md §17
  it('unlocks after a flush saves the document while its attachment cleanup fails', async () => {
    const services = loadedState(
      { roots: [{ id: 'root', text: '', children: [{ id: 'child', text: '', children: [] }] }] },
      { currentParentId: 'root', selectedNodeId: 'child' },
    )
    const clock = new FakeClock()
    const store = new EditorStore(services, ids('unused'), clock)
    await store.initialize()
    await store.flushPersistence()
    let saveFails = true
    services.save = async (state) => {
      if (saveFails) throw new Error('disk full')
      services.saves.push(state)
    }
    services.cleanupAttachments = async () => {
      throw new Error('cleanup failed')
    }
    // The delete requests a cleanup, which waits for a saved document while three saves fail.
    store.deleteSelected()
    for (let round = 0; round < 3; round += 1) {
      await tick()
      clock.runAll()
    }
    await tick()
    expect(store.getSnapshot()).toMatchObject({ persistenceLocked: true, saveError: 'disk full' })
    saveFails = false

    await expect(store.flushPersistence()).resolves.toBeUndefined()

    const recovered = store.getSnapshot()

    expect(recovered).toMatchObject({ status: 'ready', operationError: 'cleanup failed' })
    expect(recovered).not.toHaveProperty('persistenceLocked')
    expect(recovered).not.toHaveProperty('saveError')
    expect(services.saves).toHaveLength(1)
  })

  it('resets the failure count after a successful save', async () => {
    const services = createServices()
    const clock = new FakeClock()
    let fail = false
    services.save = async (state) => {
      if (fail) throw new Error('disk full')
      services.saves.push(state)
    }
    const store = new EditorStore(services, ids('root'), clock)

    await store.initialize()
    await store.flushPersistence()
    services.saves.length = 0

    const tenWords = 'one two three four five six seven eight nine ten '

    store.editText('root', tenWords)
    fail = true

    await tick()
    clock.runAll()
    await tick()

    expect(services.saves).toEqual([])

    fail = false

    clock.runAll()
    await tick()

    expect(services.saves).toHaveLength(1)

    fail = true

    store.editText('root', `${tenWords}eleven twelve `)
    await tick()
    clock.runAll()
    await tick()
    clock.runAll()
    await tick()

    const state = store.getSnapshot()

    expect(state.status === 'ready' && state.persistenceLocked).toBeUndefined()
  })

  it('does not start a save queued before the third failure after locking', async () => {
    const { services, pending } = deferredSaveServices()
    const clock = new FakeClock()
    const store = new EditorStore(services, ids('root'), clock)

    await store.initialize()
    await store.flushPersistence()
    services.saves.length = 0

    const tenWords = 'one two three four five six seven eight nine ten '

    store.editText('root', tenWords)
    await tick()
    store.editText('root', `${tenWords}eleven `)
    await tick()
    pending[0]!.reject(new Error('first save failed'))
    await tick()
    await tick()

    store.editText('root', `${tenWords}eleven twelve `)
    await tick()
    pending[1]!.reject(new Error('second save failed'))
    await tick()
    await tick()

    store.editText('root', `${tenWords}eleven twelve thirteen `)
    await tick()
    pending[2]!.reject(new Error('third save failed'))
    await tick()
    await tick()
    await tick()

    const state = store.getSnapshot()

    expect(state.status === 'ready' && state.persistenceLocked).toBe(true)
    expect(services.saves).toHaveLength(3)
    expect(pending).toHaveLength(3)
  })

  it('cancels a pending idle save when the third consecutive failure locks the editor', async () => {
    const { services, pending } = deferredSaveServices()
    const clock = new FakeClock()
    const store = new EditorStore(services, ids('root'), clock)

    await store.initialize()
    await store.flushPersistence()
    services.saves.length = 0

    const tenWords = 'one two three four five six seven eight nine ten '

    store.editText('root', tenWords)
    await tick()
    pending[0]!.reject(new Error('first save failed'))
    await tick()
    await tick()

    clock.runAll()
    await tick()
    pending[1]!.reject(new Error('second save failed'))
    await tick()
    await tick()

    clock.runAll()
    await tick()

    expect(pending).toHaveLength(3)

    store.selectNode('root', 0)

    pending[2]!.reject(new Error('third save failed'))
    await tick()
    await tick()

    const locked = store.getSnapshot()

    expect(locked.status === 'ready' && locked.persistenceLocked).toBe(true)
    expect(services.saves).toHaveLength(3)
    expect(pending).toHaveLength(3)

    clock.runAll()
    await tick()

    expect(services.saves).toHaveLength(3)
    expect(pending).toHaveLength(3)
  })

  it('prompts for quit without saving only while locked and dismisses it', async () => {
    const unlockedServices = createServices()
    const unlocked = new EditorStore(unlockedServices, ids('root'), new FakeClock())

    await unlocked.initialize()
    unlocked.requestQuitWithoutSavingPrompt()
    const before = unlocked.getSnapshot()

    expect(before.status === 'ready' && before.quitWithoutSavingPrompt).toBeUndefined()

    const clock = new FakeClock()
    const { store } = await lockEditor(clock)

    store.requestQuitWithoutSavingPrompt()
    const locked = store.getSnapshot()

    expect(locked.status === 'ready' && locked.quitWithoutSavingPrompt).toBe(true)

    store.dismissQuitWithoutSavingPrompt()
    const dismissed = store.getSnapshot()

    expect(dismissed.status === 'ready' && dismissed.quitWithoutSavingPrompt).toBeUndefined()
  })

  it('normalizes a restored descendant selection below a non-null current parent to its direct child', async () => {
    const services = loadedState(
      {
        roots: [
          {
            id: 'parent',
            text: 'Parent',
            children: [
              {
                id: 'child',
                text: 'Child',
                children: [{ id: 'grandchild', text: 'Grandchild', children: [] }],
              },
            ],
          },
        ],
      },
      { currentParentId: 'parent', selectedNodeId: 'grandchild' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    const snapshot = store.getSnapshot()

    expect(snapshot.status).toBe('ready')

    if (snapshot.status !== 'ready') throw new Error('Editor did not load')

    expect(snapshot.location).toEqual({ currentParentId: 'parent', selectedNodeId: 'child' })
    expect(displayedNodes(snapshot.document, snapshot.location.currentParentId).map((node) => node.id)).toContain(
      snapshot.location.selectedNodeId,
    )
    expect(snapshot.focus.nodeId).toBe('child')
  })

  it('normalizes a restored descendant selection below a null current parent to its top-level root', async () => {
    const services = loadedState(
      {
        roots: [
          {
            id: 'root',
            text: 'Root',
            children: [
              {
                id: 'child',
                text: 'Child',
                children: [{ id: 'grandchild', text: 'Grandchild', children: [] }],
              },
            ],
          },
        ],
      },
      { currentParentId: null, selectedNodeId: 'grandchild' },
    )
    const store = new EditorStore(services, ids('unused'))

    await store.initialize()

    const snapshot = store.getSnapshot()

    expect(snapshot.status).toBe('ready')

    if (snapshot.status !== 'ready') throw new Error('Editor did not load')

    expect(snapshot.location).toEqual({ currentParentId: null, selectedNodeId: 'root' })
    expect(displayedNodes(snapshot.document, snapshot.location.currentParentId).map((node) => node.id)).toContain(
      snapshot.location.selectedNodeId,
    )
    expect(snapshot.focus.nodeId).toBe('root')
  })

  describe('clipboard and history outcomes', () => {
    const rootAt = { currentParentId: null, selectedNodeId: 'root' }

    function gate(): { promise: Promise<void>; open: () => void } {
      let open!: () => void
      const promise = new Promise<void>((resolve) => {
        open = resolve
      })
      return { promise, open }
    }

    function textState(text: string): EditorServices & { saves: unknown[] } {
      return loadedState({ roots: [{ id: 'root', text, children: [] }] }, rootAt)
    }

    function rootText(store: EditorStore): string | undefined {
      const state = store.getSnapshot()
      return state.status === 'ready' ? state.document.roots[0]!.text : undefined
    }

    it.each(['clipboard read', 'attachment write', 'preceding copy'] as const)(
      'preserves newer typing when paste waits for %s',
      async (stage) => {
        const pending = gate()
        const services = textState('abc')
        services.writeClipboard = () => pending.promise
        services.readClipboard = async () => {
          if (stage === 'attachment write') return { kind: 'image', png: new Uint8Array([1]) }
          if (stage === 'clipboard read') await pending.promise
          return { kind: 'text', text: 'P' }
        }
        services.writeAttachment = vi.fn(() => pending.promise)
        const store = new EditorStore(services, ids('image'), new FakeClock())
        await store.initialize()

        const copying = stage === 'preceding copy' ? store.copy('root', 0, 1) : undefined
        const pasting = store.paste('root', 3)
        if (stage === 'attachment write') await vi.waitFor(() => expect(services.writeAttachment).toHaveBeenCalled())
        else await tick()
        store.editText('root', 'Xabc')
        pending.open()
        await copying
        await pasting

        expect(store.getSnapshot()).toMatchObject({
          document: { roots: [{ text: 'Xabc' }] },
          operationError: 'The paste could not finish because editing continued.',
        })
        const state = store.getSnapshot()
        if (state.status !== 'ready') throw new Error('Expected a ready editor.')
        expect(state.document.roots[0]!.attachment).toBeUndefined()
        store.undo()
        expect(rootText(store)).toBe('abc')
      },
    )

    // @requirement PRODUCT.md §10
    it('separates typing before and after a paste that is still waiting for the clipboard', async () => {
      const pending = gate()
      const store = new EditorStore(textState('abc'), ids('unused'), new FakeClock())
      await store.initialize()
      store.editText('root', 'abcd')

      const pasting = store.paste('root', 4, async () => {
        await pending.promise
        return { kind: 'text', text: 'P' }
      })
      store.editText('root', 'abcde')
      pending.open()
      await pasting

      expect(rootText(store)).toBe('abcde')
      store.undo()
      expect(rootText(store)).toBe('abcd')
      store.undo()
      expect(rootText(store)).toBe('abc')
    })

    it('finishes a paste waiting on another node with the same text', async () => {
      const gates = [gate(), gate()] as const
      const services = loadedState(
        {
          roots: [
            { id: 'root', text: 'same', children: [] },
            { id: 'other', text: 'same', children: [] },
          ],
        },
        rootAt,
      )
      const store = new EditorStore(services, ids('unused'), new FakeClock())
      await store.initialize()
      const first = store.paste('root', 0, async () => {
        await gates[0].promise
        return { kind: 'text', text: 'X' }
      })
      store.selectNode('other', 4)
      const second = store.paste('other', 4, async () => {
        await gates[1].promise
        return { kind: 'text', text: 'Y' }
      })

      store.selectNode('root', 0)
      gates[0].open()
      await first
      store.selectNode('other', 4)
      gates[1].open()
      await second

      expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'Xsame' }, { text: 'sameY' }] } })
    })

    it('keeps newer typing without a conflict when a delayed clipboard read returns nothing', async () => {
      const pending = gate()
      const store = new EditorStore(textState('abc'), ids('unused'), new FakeClock())
      await store.initialize()

      const pasting = store.paste('root', 3, async () => {
        await pending.promise
        return { kind: 'text', text: '' }
      })
      store.editText('root', 'abcd')
      pending.open()
      await pasting

      const state = store.getSnapshot()
      if (state.status !== 'ready') throw new Error('Expected a ready editor.')
      expect(rootText(store)).toBe('abcd')
      expect(state.operationError).toBeUndefined()
      store.undo()
      expect(rootText(store)).toBe('abc')
    })

    it('keeps a successful delayed paste separate from typing that restored the original text', async () => {
      const pending = gate()
      const store = new EditorStore(textState('abc'), ids('unused'), new FakeClock())
      await store.initialize()

      const pasting = store.paste('root', 3, async () => {
        await pending.promise
        return { kind: 'text', text: 'P' }
      })
      store.editText('root', 'Xabc')
      store.editText('root', 'abc')
      pending.open()
      await pasting
      expect(rootText(store)).toBe('abcP')

      store.editText('root', 'abcPY')
      store.undo()
      expect(rootText(store)).toBe('abcP')
      store.undo()
      expect(rootText(store)).toBe('abc')
    })

    it('protects a hyperlink change even when the text returns to its original value', async () => {
      const pending = gate()
      const text = 'https://example.com'
      const links = [{ start: 0, end: text.length, url: text }]
      const services = loadedState({ roots: [{ id: 'root', text, links, children: [] }] }, rootAt)
      const store = new EditorStore(services, ids('unused'), new FakeClock())
      await store.initialize()
      expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ links }] } })

      const pasting = store.paste('root', text.length, async () => {
        await pending.promise
        return { kind: 'text', text: 'P' }
      })
      store.editText('root', '')
      store.editText('root', text)
      pending.open()
      await pasting

      const state = store.getSnapshot()
      if (state.status !== 'ready') throw new Error('Expected a ready editor.')
      expect(state.document.roots[0]).toEqual({ id: 'root', text, children: [] })
      expect(state.operationError).toBe('The paste could not finish because editing continued.')
    })

    it('accepts an unchanged target after its metadata or another node is edited', async () => {
      const pending = gate()
      const services = loadedState(
        { roots: [{ id: 'root', text: 'abc', children: [{ id: 'child', text: 'other', children: [] }] }] },
        rootAt,
      )
      const store = new EditorStore(services, ids('unused'), new FakeClock())
      await store.initialize()

      const pasting = store.paste('root', 3, async () => {
        await pending.promise
        return { kind: 'text', text: 'P' }
      })
      store.toggleStarNode()
      store.interruptPendingClipboardEdits('child')
      store.editText('child', 'changed')
      pending.open()
      await pasting

      expect(store.getSnapshot()).toMatchObject({
        document: { roots: [{ text: 'abcP', starred: true, children: [{ text: 'changed' }] }] },
      })
    })

    it('cancels only cuts requested before a new local draft starts on the target', async () => {
      const pending = gate()
      const services = textState('abcd')
      services.writeClipboard = () => pending.promise
      const store = new EditorStore(services, ids('unused'), new FakeClock())
      await store.initialize()

      const first = store.cut('root', 0, 1)
      store.interruptPendingClipboardEdits('root')
      const second = store.cut('root', 1, 2)
      pending.open()
      await Promise.all([first, second])

      expect(rootText(store)).toBe('acd')

      store.undo()

      expect(rootText(store)).toBe('abcd')
    })

    it('cancels the second cut when the first cut changes its target', async () => {
      const pending = gate()
      const services = textState('abcd')
      services.writeClipboard = () => pending.promise
      const store = new EditorStore(services, ids('unused'), new FakeClock())
      await store.initialize()

      const first = store.cut('root', 0, 1)
      const second = store.cut('root', 1, 2)
      pending.open()
      await Promise.all([first, second])

      expect(rootText(store)).toBe('bcd')
      expect(store.getSnapshot()).toMatchObject({
        operationError: 'The cut could not finish because the text changed.',
      })
    })

    it('pastes after an already requested cut finishes on the same node', async () => {
      const pending = gate()
      const services = textState('abc')
      services.writeClipboard = () => pending.promise
      services.readClipboard = async () => ({ kind: 'text', text: 'a' })
      const store = new EditorStore(services, ids('unused'), new FakeClock())
      await store.initialize()

      const cutting = store.cut('root', 0, 1)
      const pasting = store.paste('root', 3)
      pending.open()
      await cutting
      await pasting

      expect(rootText(store)).toBe('bca')
      store.undo()
      expect(rootText(store)).toBe('bc')
    })

    it('keeps a selection ending exactly at a split on the original row', async () => {
      const pending = gate()
      const store = new EditorStore(textState('abcdef'), ids('next'), new FakeClock())
      await store.initialize()

      const split = store.paste('root', 4, async () => ({ kind: 'text', text: '!\nZ' }))
      const replace = store.paste(
        'root',
        2,
        async () => {
          await pending.promise
          return { kind: 'text', text: 'X' }
        },
        4,
      )
      await split
      store.selectNode('root', 0)
      pending.open()
      await replace

      expect(store.getSnapshot()).toMatchObject({ document: { roots: [{ text: 'abX!' }, { text: 'Zef' }] } })
    })

    it('rejects a delayed replacement after a multiline paste moves the selection to another row', async () => {
      const pending = gate()
      const store = new EditorStore(textState('abcdef'), ids('next'), new FakeClock())
      await store.initialize()

      const split = store.paste('root', 0, async () => ({ kind: 'text', text: '1234567\nZ' }))
      const replace = store.paste(
        'root',
        2,
        async () => {
          await pending.promise
          return { kind: 'text', text: 'X' }
        },
        4,
      )
      await split
      store.selectNode('root', 0)
      pending.open()
      await replace

      expect(store.getSnapshot()).toMatchObject({
        document: { roots: [{ text: '1234567' }, { text: 'Zabcdef' }] },
        operationError: 'The paste could not finish because editing continued.',
      })

      store.undo()

      expect(rootText(store)).toBe('abcdef')
    })

    it('finishes a waiting paste beside a replacement that a multiline paste canceled', async () => {
      const gates = [gate(), gate()] as const
      const store = new EditorStore(textState('abcdef'), ids('next'), new FakeClock())
      await store.initialize()

      const split = store.paste('root', 0, async () => ({ kind: 'text', text: '12\nZ' }))
      const waiting = store.paste('root', 0, async () => {
        await gates[0].promise
        return { kind: 'text', text: 'X' }
      })
      const canceled = store.paste(
        'root',
        2,
        async () => {
          await gates[1].promise
          return { kind: 'text', text: 'Y' }
        },
        4,
      )
      await split
      store.selectNode('root', 0)
      gates[0].open()
      await waiting
      gates[1].open()
      await canceled

      expect(store.getSnapshot()).toMatchObject({
        document: { roots: [{ text: 'X12' }, { text: 'Zabcdef' }] },
        operationError: 'The paste could not finish because editing continued.',
      })
    })

    it.each(['first', 'second'] as const)(
      'handles overlapping pastes when the %s request finishes first',
      async (winner) => {
        const gates = [gate(), gate()] as const
        const store = new EditorStore(textState('abc'), ids('unused'), new FakeClock())
        await store.initialize()

        const pastes = gates.map((pending, index) =>
          store.paste('root', index, async () => {
            await pending.promise
            return { kind: 'text', text: index === 0 ? 'P' : 'Q' }
          }),
        )
        const first = winner === 'first' ? 0 : 1
        gates[first].open()
        await pastes[first]
        gates[1 - first]!.open()
        await Promise.all(pastes)

        expect(rootText(store)).toBe(winner === 'first' ? 'PQabc' : 'aQbc')
        const state = store.getSnapshot()
        if (state.status !== 'ready') throw new Error('Expected a ready editor.')
        expect(state.operationError).toBe(
          winner === 'first' ? undefined : 'The paste could not finish because editing continued.',
        )
      },
    )

    it('skips empty or unavailable Vim copies and tracks a pending write before paste', async () => {
      const services = textState('copy me')
      const store = new EditorStore(services, ids('unused'))

      await store.initialize()

      await expect(store.copyVimContent(undefined)).resolves.toBe(false)
      await expect(store.copyVimContent({ kind: 'text', text: 'copy me' })).resolves.toBe(false)

      const pending = gate()
      services.writeClipboardContent = vi.fn(() => pending.promise)
      services.readClipboard = vi.fn(async () => ({ kind: 'text' as const, text: 'copied' }))
      const before = store.getSnapshot()
      const copying = store.copyVimContent({ kind: 'text', text: 'copy me' })

      expect(store.getSnapshot()).toBe(before)

      const pasting = store.paste('root', 0)
      await Promise.resolve()

      expect(services.readClipboard).not.toHaveBeenCalled()

      pending.open()

      await expect(copying).resolves.toBe(true)

      await pasting

      expect(rootText(store)).toBe('copiedcopy me')
    })

    it('writes nothing for an empty copy or cut selection even when a clipboard writer exists', async () => {
      const services = textState('copy me')
      const writes: unknown[] = []
      services.writeClipboard = async (payload) => {
        writes.push(payload)
      }
      const store = new EditorStore(services, ids('unused'))

      await store.initialize()

      await expect(store.copy('root', 2, 2)).resolves.toBe(false)
      await expect(store.cut('root', 2, 2)).resolves.toBe(false)

      expect(writes).toEqual([])
      expect(rootText(store)).toBe('copy me')
    })

    it('refuses a cut without a clipboard writer and leaves the text and history unchanged', async () => {
      const store = new EditorStore(textState('copy me'), ids('unused'))

      await store.initialize()

      await expect(store.cut('root', 0, 4)).resolves.toBe(false)

      expect(rootText(store)).toBe('copy me')

      store.undo()

      expect(rootText(store)).toBe('copy me')
    })

    it('reports a locked cut as not performed without writing the clipboard', async () => {
      const { store, services } = await lockEditor(new FakeClock())
      const writes: unknown[] = []
      services.writeClipboard = async (payload) => {
        writes.push(payload)
      }
      const before = store.getSnapshot()

      await expect(store.cut('root', 0, 3)).resolves.toBe(false)

      expect(writes).toEqual([])
      expect(store.getSnapshot()).toBe(before)
    })

    it.each(['copy', 'cut'] as const)('does not make a later paste inherit a failed %s', async (kind) => {
      const services = textState('abcd')
      services.writeClipboard = async () => {
        throw new Error('clipboard unavailable')
      }
      services.readClipboard = async () => ({ kind: 'text', text: 'X' })
      const store = new EditorStore(services, ids('unused'))

      await store.initialize()

      const failed = kind === 'copy' ? store.copy('root', 0, 2) : store.cut('root', 0, 2)

      await expect(failed).rejects.toThrow('clipboard unavailable')
      await expect(store.paste('root', 4)).resolves.toBeUndefined()

      expect(rootText(store)).toBe('abcdX')
    })

    it.each(['copy', 'cut'] as const)(
      'keeps a paste waiting for a later clipboard write after an earlier %s finishes',
      async (first) => {
        const services = textState('abcd')
        const gates = [gate(), gate()]
        let writes = 0
        services.writeClipboard = () => gates[writes++]!.promise
        let reads = 0
        services.readClipboard = async () => {
          reads += 1
          return { kind: 'text', text: 'X' }
        }
        const store = new EditorStore(services, ids('unused'))

        await store.initialize()

        const earlier = first === 'copy' ? store.copy('root', 0, 1) : store.cut('root', 0, 1)
        const later = store.copy('root', 1, 2)

        gates[0]!.open()
        await earlier
        const paste = store.paste('root', 0)

        await tick()

        expect(reads).toBe(0)

        gates[1]!.open()
        await later
        await paste

        expect(reads).toBe(1)
        expect(rootText(store)).toBe(first === 'copy' ? 'Xabcd' : 'Xbcd')
      },
    )

    it.each(['cut', 'clipboard read', 'attachment write'] as const)(
      'ignores a %s that finishes after the editor failed to reload',
      async (stage) => {
        const services = textState('abcd')
        const release = gate()
        if (stage === 'cut') services.writeClipboard = () => release.promise
        else if (stage === 'clipboard read') {
          services.readClipboard = async () => {
            await release.promise
            return { kind: 'text', text: 'X' }
          }
        } else {
          services.readClipboard = async () => ({ kind: 'image', png: new Uint8Array([1]) })
          services.writeAttachment = () => release.promise
        }
        const store = new EditorStore(services, ids('image'))

        await store.initialize()
        const operation = stage === 'cut' ? store.cut('root', 0, 2) : store.paste('root', 0)

        await tick()

        services.load = async () => {
          throw new Error('reload failed')
        }

        await store.initialize()
        release.open()

        await expect(operation).resolves.toBe(stage === 'cut' ? true : undefined)
        expect(store.getSnapshot()).toEqual({ status: 'error', message: 'reload failed' })
      },
    )

    it('rejects a paste before the editor is ready without reading the clipboard', async () => {
      const services = textState('abcd')
      let reads = 0
      services.readClipboard = async () => {
        reads += 1
        return { kind: 'text', text: 'X' }
      }
      const store = new EditorStore(services, ids('unused'))

      await expect(store.paste('root', 0)).rejects.toThrow('The editor is not ready.')

      expect(reads).toBe(0)
    })

    it('ends direct typing before a paste so later typing is a separate undo step', async () => {
      const services = textState('')
      services.readClipboard = async () => ({ kind: 'text', text: 'X' })
      const store = new EditorStore(services, ids('unused'), new FakeClock())

      await store.initialize()

      store.editText('root', 'ab')
      await store.paste('root', 2)
      store.editText('root', 'abXc')

      const texts: Array<string | undefined> = []
      for (let step = 0; step < 3; step += 1) {
        store.undo()
        texts.push(rootText(store))
      }

      expect(texts).toEqual(['abX', 'ab', ''])
    })

    it('keeps an attachment that is still being written out of an attachment cleanup', async () => {
      const clock = new FakeClock()
      const services = createServices({ kind: 'image', png: new Uint8Array([1]) })
      const cleanups: string[][] = []
      services.cleanupAttachments = async (referencedIds) => {
        cleanups.push([...referencedIds])
      }
      const release = gate()
      let writing = false
      services.writeAttachment = () => {
        writing = true
        return release.promise
      }
      const store = new EditorStore(services, ids('root', 'image'), clock)

      await store.initialize()
      store.editText('root', 'a')
      store.endTextSession()
      await store.flushPersistence()
      cleanups.length = 0

      const pasting = store.paste('root', 0)
      await vi.waitFor(() => expect(writing).toBe(true))

      store.undo()
      clock.runAll()
      await tick()

      expect(cleanups).toHaveLength(1)
      expect(cleanups[0]).toContain('image')

      release.open()
      await pasting
    })

    it('saves an image paste immediately without waiting for the idle timer', async () => {
      const services = textState('')
      services.readClipboard = async () => ({ kind: 'image', png: new Uint8Array([1]) })
      const store = new EditorStore(services, ids('image'), new FakeClock())

      await store.initialize()
      await store.flushPersistence()
      services.saves.length = 0

      await store.paste('root', 0)
      await tick()

      expect(services.saves).toHaveLength(1)
      expect(services.saves[0]).toMatchObject({ document: { roots: [{ attachment: { id: 'image' } }] } })
    })

    it('does not record a history entry for empty clipboard text with an empty link list', async () => {
      const services = textState('abc')
      services.readClipboard = async () => ({ kind: 'text', text: '', links: [] })
      const store = new EditorStore(services, ids('unused'))

      await store.initialize()

      store.editText('root', 'abcd')
      store.endTextSession()
      await store.paste('root', 4)
      store.undo()

      expect(rootText(store)).toBe('abc')
    })

    it.each([
      { where: 'at the end of a word', text: 'abc', cursor: 3 },
      { where: 'past the end of a word', text: 'abc', cursor: 100 },
      { where: 'inside a word before a space', text: 'ab ', cursor: 1 },
    ])('does not count a pasted first word that continues a word $where', async ({ text, cursor }) => {
      const services = textState(text)
      services.readClipboard = async () => ({ kind: 'text', text: 'w w w w w w w w w w' })
      const store = new EditorStore(services, ids('unused'), new FakeClock())

      await store.initialize()
      await store.flushPersistence()
      services.saves.length = 0

      await store.paste('root', cursor)
      await tick()

      expect(services.saves).toEqual([])
    })

    it('saves immediately when a paste inserts ten new words', async () => {
      const services = textState('')
      services.readClipboard = async () => ({ kind: 'text', text: 'w w w w w w w w w w' })
      const store = new EditorStore(services, ids('unused'), new FakeClock())

      await store.initialize()
      await store.flushPersistence()
      services.saves.length = 0

      await store.paste('root', 0)
      await tick()

      expect(services.saves).toHaveLength(1)
      expect(services.saves[0]).toMatchObject({ document: { roots: [{ text: 'w w w w w w w w w w' }] } })
    })

    it('ends direct typing when undoing so the next edit is a separate undo step', async () => {
      const store = new EditorStore(textState(''), ids('unused'), new FakeClock())

      await store.initialize()

      store.editText('root', 'a')
      store.undo()
      store.editText('root', 'b')
      store.undo()

      expect(rootText(store)).toBe('')
    })

    it('schedules a save after undo and after redo', async () => {
      const clock = new FakeClock()
      const services = textState('')
      const store = new EditorStore(services, ids('unused'), clock)

      await store.initialize()
      store.editText('root', 'a')
      store.endTextSession()
      await store.flushPersistence()
      services.saves.length = 0

      store.undo()
      clock.runAll()
      await tick()

      expect(services.saves).toHaveLength(1)
      expect(services.saves[0]).toMatchObject({ document: { roots: [{ text: '' }] } })

      store.redo()
      clock.runAll()
      await tick()

      expect(services.saves).toHaveLength(2)
      expect(services.saves[1]).toMatchObject({ document: { roots: [{ text: 'a' }] } })
    })

    it('queues attachment cleanup after undo and after redo', async () => {
      const services = createServices({ kind: 'image', png: new Uint8Array([1]) })
      const cleanups: string[][] = []
      services.cleanupAttachments = async (referencedIds) => {
        cleanups.push([...referencedIds])
      }
      const store = new EditorStore(services, ids('root', 'image'))

      await store.initialize()
      await store.paste('root', 0)
      await store.flushPersistence()
      const before = cleanups.length

      store.undo()
      await store.flushPersistence()

      expect(cleanups).toHaveLength(before + 1)
      expect(cleanups.at(-1)).toContain('image')

      store.redo()
      await store.flushPersistence()

      expect(cleanups).toHaveLength(before + 2)
      expect(cleanups.at(-1)).toContain('image')
    })

    it('does not redo while persistence is locked', async () => {
      const clock = new FakeClock()
      const services = textState('')
      const store = new EditorStore(services, ids('unused'), clock)

      await store.initialize()
      store.editText('root', 'one')
      store.endTextSession()
      await store.flushPersistence()

      store.undo()
      services.save = async () => {
        throw new Error('disk full')
      }
      const isLocked = (): boolean => {
        const state = store.getSnapshot()
        return state.status === 'ready' && state.persistenceLocked === true
      }
      for (let attempt = 0; attempt < 8 && !isLocked(); attempt += 1) {
        store.selectNode('root', 0)
        clock.runAll()
        await tick()
      }

      expect(isLocked()).toBe(true)

      const before = store.getSnapshot()

      store.redo()

      expect(store.getSnapshot()).toBe(before)
      expect(rootText(store)).toBe('')
    })

    it('keeps the selected visible row with the caret at its start when undo finds no change site', async () => {
      const services = loadedState(
        { roots: [{ id: 'parent', text: 'Parent', children: [{ id: 'child', text: '', children: [] }] }] },
        { currentParentId: null, selectedNodeId: 'parent' },
      )
      const store = new EditorStore(services, ids('unused'), new FakeClock())

      await store.initialize()
      store.toggleExpansion('parent')
      store.selectNode('child', 0)
      store.editText('child', 'x')
      store.editText('child', '')

      store.undo()

      expect(store.getSnapshot()).toMatchObject({
        document: { roots: [{ children: [{ id: 'child', text: '' }] }] },
        location: { currentParentId: null, selectedNodeId: 'child' },
        focus: { nodeId: 'child', cursor: 0 },
      })
    })
  })

  describe('lifecycle and persistence wiring outcomes', () => {
    const rootAt = { currentParentId: null, selectedNodeId: 'root' }

    type Snapshot = ReturnType<EditorStore['getSnapshot']>

    function recordEmissions(store: EditorStore): Snapshot[] {
      const seen: Snapshot[] = []
      store.subscribe(() => {
        seen.push(store.getSnapshot())
      })
      return seen
    }

    function textState(text: string): EditorServices & { saves: unknown[] } {
      return loadedState({ roots: [{ id: 'root', text, children: [] }] }, rootAt)
    }

    function rootText(store: EditorStore): string | undefined {
      const state = store.getSnapshot()
      return state.status === 'ready' ? state.document.roots[0]!.text : undefined
    }

    async function failSavesUntilLocked(store: EditorStore, clock: FakeClock): Promise<void> {
      const isLocked = (): boolean => {
        const state = store.getSnapshot()
        return state.status === 'ready' && state.persistenceLocked === true
      }
      for (let attempt = 0; attempt < 8 && !isLocked(); attempt += 1) {
        store.selectNode('root', 0)
        clock.runAll()
        await tick()
      }

      expect(isLocked()).toBe(true)
    }

    it('commits a pending-edit finisher before the save that an earlier pending change requests', async () => {
      const services = createServices()
      const store = new EditorStore(services, ids('root'), new FakeClock())

      await store.initialize()
      await store.flushPersistence()
      services.saves.length = 0

      store.editText('root', 'a')
      let committed = false

      store.registerPendingEditFinisher(() => {
        if (committed) return false
        committed = true
        store.editText('root', 'ab')
        return true
      })

      await store.flushPersistence()

      expect(services.saves).toHaveLength(1)
      expect(services.saves[0]).toMatchObject({ document: { roots: [{ text: 'ab' }] } })
    })

    it('keeps flushing until a clipboard edit that starts during the flush save has been saved', async () => {
      const { services, pending } = deferredSaveServices()
      const readGate = { open: () => {} }
      const readBlocked = new Promise<void>((resolve) => {
        readGate.open = resolve
      })
      services.readClipboard = async () => {
        await readBlocked
        return { kind: 'text', text: 'pasted' }
      }
      const store = new EditorStore(services, ids('unused'))

      await store.initialize()
      store.editText('root', 'before')
      let flushed = false
      const flush = store.flushPersistence().then(() => {
        flushed = true
      })
      await vi.waitFor(() => expect(pending).toHaveLength(1))
      const paste = store.paste('root', 6)

      pending[0]!.resolve()
      await tick()

      expect(flushed).toBe(false)

      readGate.open()
      await paste
      await vi.waitFor(() => expect(pending).toHaveLength(2))

      pending[1]!.resolve()
      await flush

      expect(flushed).toBe(true)
      expect(services.saves.at(-1)).toMatchObject({ document: { roots: [{ text: 'beforepasted' }] } })
    })

    it('does not invoke pending-edit finishers before the store is ready and still completes the flush', async () => {
      const store = new EditorStore(createServices(), ids('root'))
      const finish = vi.fn(() => true)

      store.registerPendingEditFinisher(finish)

      await store.flushPersistence()

      expect(finish).not.toHaveBeenCalled()
      expect(store.getSnapshot()).toEqual({ status: 'loading' })
    })

    it('ignores a reported error before the store is ready and publishes it once afterwards', async () => {
      const store = new EditorStore(createServices(), ids('root'))
      const seen = recordEmissions(store)
      const before = store.getSnapshot()

      store.reportError(new Error('too early'))

      expect(store.getSnapshot()).toBe(before)
      expect(seen).toEqual([])

      await store.initialize()
      seen.length = 0

      store.reportError(new Error('clipboard unavailable'))

      expect(seen).toHaveLength(1)
      expect(seen[0]).toMatchObject({ status: 'ready', operationError: 'clipboard unavailable' })
    })

    it('publishes the quit prompt and its dismissal once each and ignores repeats', async () => {
      const { store } = await lockEditor(new FakeClock())
      const seen = recordEmissions(store)

      store.dismissQuitWithoutSavingPrompt()

      expect(seen).toEqual([])

      store.requestQuitWithoutSavingPrompt()

      expect(seen).toHaveLength(1)
      expect(seen[0]).toMatchObject({ quitWithoutSavingPrompt: true })

      const shown = store.getSnapshot()

      store.requestQuitWithoutSavingPrompt()

      expect(seen).toHaveLength(1)
      expect(store.getSnapshot()).toBe(shown)

      store.dismissQuitWithoutSavingPrompt()

      expect(seen).toHaveLength(2)
      expect(seen[1]).not.toHaveProperty('quitWithoutSavingPrompt')

      const dismissed = store.getSnapshot()

      store.dismissQuitWithoutSavingPrompt()

      expect(seen).toHaveLength(2)
      expect(store.getSnapshot()).toBe(dismissed)
    })

    it('publishes exactly one ready snapshot for a fresh document', async () => {
      const store = new EditorStore(createServices(), ids('root'))
      const seen = recordEmissions(store)

      await store.initialize()
      await tick()

      expect(seen.map((snapshot) => snapshot.status)).toEqual(['ready'])
    })

    it('publishes exactly one ready snapshot for a saved document', async () => {
      const store = new EditorStore(textState('saved'), ids('unused'))
      const seen = recordEmissions(store)

      await store.initialize()
      await tick()

      expect(seen).toHaveLength(1)
      expect(seen[0]).toMatchObject({ status: 'ready', document: { roots: [{ text: 'saved' }] } })
    })

    it('publishes exactly one error snapshot when loading fails', async () => {
      const services = createServices()
      services.load = async () => {
        throw new Error('unreadable')
      }
      const store = new EditorStore(services, ids('root'))
      const seen = recordEmissions(store)

      await store.initialize()
      await tick()

      expect(seen).toEqual([{ status: 'error', message: 'unreadable' }])
    })

    it('ends typing when the same node is selected again', async () => {
      const store = new EditorStore(textState(''), ids('unused'), new FakeClock())

      await store.initialize()

      store.editText('root', 'x')
      store.selectNode('root', 1)
      store.editText('root', 'xy')
      store.undo()

      expect(rootText(store)).toBe('x')
    })

    it('saves the selected node after the idle delay', async () => {
      const clock = new FakeClock()
      const services = loadedState(
        {
          roots: [
            { id: 'root', text: '', children: [] },
            { id: 'other', text: '', children: [] },
          ],
        },
        rootAt,
      )
      const store = new EditorStore(services, ids('unused'), clock)

      await store.initialize()
      await store.flushPersistence()

      expect(services.saves).toEqual([])

      store.selectNode('other', 0)
      clock.runAll()
      await tick()

      expect(services.saves).toHaveLength(1)
      expect(services.saves[0]).toMatchObject({ location: { selectedNodeId: 'other' } })
    })

    it('discards a cut that finishes after persistence locked', async () => {
      const clock = new FakeClock()
      const services = textState('one two three')
      const store = new EditorStore(services, ids('unused'), clock)

      await store.initialize()
      let open!: () => void
      const written = new Promise<void>((resolve) => {
        open = resolve
      })
      services.writeClipboard = async () => written
      services.save = async () => {
        throw new Error('disk full')
      }
      const cut = store.cut('root', 0, 3)

      await failSavesUntilLocked(store, clock)
      open()
      await cut

      expect(rootText(store)).toBe('one two three')
    })

    it('does not start reading the clipboard if saving locks while paste waits for copy', async () => {
      const clock = new FakeClock()
      let finishCopy!: () => void
      const pending = new Promise<void>((resolve) => {
        finishCopy = resolve
      })
      const services = textState('abc')
      services.writeClipboard = () => pending
      const readClipboard = vi
        .fn<EditorServices['readClipboard']>()
        .mockRejectedValue(new Error('Clipboard read failed'))
      services.readClipboard = readClipboard
      services.save = async () => {
        throw new Error('disk full')
      }
      const store = new EditorStore(services, ids('unused'), clock)
      await store.initialize()

      const copying = store.copy('root', 0, 1)
      const pasting = store.paste('root', 3)
      await failSavesUntilLocked(store, clock)
      finishCopy()
      await Promise.all([copying, pasting])

      expect(readClipboard).not.toHaveBeenCalled()
      expect(store.getSnapshot()).toMatchObject({ persistenceLocked: true })
      expect(rootText(store)).toBe('abc')
    })

    it.each(['short-text', 'ten-words', 'link', 'image-read', 'image-write'] as const)(
      'discards a %s paste that finishes after persistence locked without restarting automatic saves',
      async (kind) => {
        const clock = new FakeClock()
        const services = textState('one two three')
        const store = new EditorStore(services, ids('unused'), clock)

        await store.initialize()
        let open!: () => void
        const read = new Promise<void>((resolve) => {
          open = resolve
        })
        services.readClipboard = async () => {
          if (kind !== 'image-write') await read
          if (kind === 'image-read' || kind === 'image-write') return { kind: 'image', png: new Uint8Array([1]) }
          if (kind === 'ten-words') return { kind: 'text', text: 'one two three four five six seven eight nine ten ' }
          if (kind === 'link')
            return { kind: 'text', text: 'link ', links: [{ start: 0, end: 4, url: 'https://example.com' }] }
          return { kind: 'text', text: 'pasted ' }
        }
        const writeAttachment = vi.fn(async () => {
          if (kind === 'image-write') await read
        })
        services.writeAttachment = writeAttachment
        const save = vi.fn(async (): Promise<void> => {
          throw new Error('disk full')
        })
        services.save = save
        const paste = store.paste('root', 0)

        await failSavesUntilLocked(store, clock)
        const before = store.getSnapshot() as ReadySnapshot
        expect(save).toHaveBeenCalledTimes(3)
        save.mockResolvedValue(undefined)
        open()
        await paste
        clock.runAll()
        await tick()

        expect(rootText(store)).toBe('one two three')
        expect(store.getSnapshot()).toMatchObject({
          document: before.document,
          location: before.location,
          focus: before.focus,
          persistenceLocked: true,
        })
        expect(save).toHaveBeenCalledTimes(3)
        expect(writeAttachment).toHaveBeenCalledTimes(kind === 'image-write' ? 1 : 0)

        await store.flushPersistence()

        expect(save).toHaveBeenCalledTimes(4)
        expect((store.getSnapshot() as ReadySnapshot).persistenceLocked).not.toBe(true)
      },
    )

    it('cleans up attachments that only a redo branch discarded by a structural command held', async () => {
      const services = createServices({ kind: 'image', png: new Uint8Array([1]) })
      const cleanups: string[][] = []
      services.cleanupAttachments = async (referencedIds) => {
        cleanups.push([...referencedIds])
      }
      const store = new EditorStore(services, ids('root', 'image', 'sibling'))

      await store.initialize()
      await store.paste('root', 0)
      await store.flushPersistence()

      store.undo()
      await store.flushPersistence()

      expect(cleanups.at(-1)).toContain('image')

      cleanups.length = 0
      store.createSibling('after')
      await store.flushPersistence()

      expect(cleanups).toHaveLength(1)
      expect(cleanups.at(-1)).not.toContain('image')
    })

    it('publishes a recovery only when a successful save clears a previous failure', async () => {
      const clock = new FakeClock()
      const services = createServices()
      const store = new EditorStore(services, ids('root'), clock)

      await store.initialize()
      await store.flushPersistence()

      store.editText('root', 'a')
      const seen = recordEmissions(store)

      await store.flushPersistence()

      expect(seen).toEqual([])

      services.save = async () => {
        throw new Error('disk full')
      }

      store.editText('root', 'ab')
      seen.length = 0

      clock.runAll()
      await tick()

      expect(store.getSnapshot()).toMatchObject({ saveError: 'disk full' })

      seen.length = 0

      services.save = async (state) => {
        services.saves.push(state)
      }

      clock.runAll()
      await tick()

      expect(seen).toHaveLength(1)
      expect(seen[0]).not.toHaveProperty('saveError')
      expect(store.getSnapshot()).not.toHaveProperty('saveError')
    })

    it('stops retrying a failing attachment cleanup after three consecutive failures', async () => {
      const clock = new FakeClock()
      const services = createServices()
      let attempts = 0
      services.cleanupAttachments = async () => {
        attempts += 1
        throw new Error('cleanup failed')
      }
      const store = new EditorStore(services, ids('root'), clock)
      const seen = recordEmissions(store)

      await store.initialize()
      await tick()

      expect(attempts).toBe(1)

      for (let round = 0; round < 5; round += 1) {
        clock.runAll()
        await tick()
      }

      expect(attempts).toBe(3)
      expect(seen).toHaveLength(4)
      expect(seen.slice(1)).toEqual(Array(3).fill(expect.objectContaining({ operationError: 'cleanup failed' })))
    })
  })
})
