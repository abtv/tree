import { describe, expect, it, vi } from 'vitest'
import type { ReadySnapshot } from '../application/editor-runtime-state'
import type { EditorSnapshot } from '../application/editor-store-types'
import { displayedNodes, type Document, type TreeNode } from '../domain/document'
import { COLLAPSED_EXPANSION_STATE, expansionFromIds } from '../application/expansion-state'
import { buildVisibleRows } from '../application/visible-rows'
import { createRealStoreHarness } from './test/real-store-harness'
import { navigateVertically, type VimVerticalNavigationStore } from './vim-vertical-navigation'

function node(id: string, text: string, children: TreeNode[] = []): TreeNode {
  return { id, text, children }
}

function store(
  document: Document,
  selectedNodeId: string,
  currentParentId: string | null,
  expandedIds: readonly string[] = [],
): VimVerticalNavigationStore & {
  snapshot: ReadySnapshot
} {
  let token = 0
  const state: { snapshot: ReadySnapshot } = {
    snapshot: {
      status: 'ready',
      document,
      location: { currentParentId, selectedNodeId },
      focus: { nodeId: selectedNodeId, cursor: 0, token },
      structuralVersion: 0,
      expansion: expansionFromIds(expandedIds),
    },
  }
  return {
    get snapshot() {
      return state.snapshot
    },
    getSnapshot: () => state.snapshot,
    getVisibleRows: () =>
      buildVisibleRows(
        displayedNodes(document, currentParentId),
        (id) => state.snapshot.status === 'ready' && state.snapshot.expansion.expandedIds.has(id),
      ),
    moveSelection: (direction, cursor) => {
      const rows = buildVisibleRows(
        displayedNodes(document, currentParentId),
        (id) => state.snapshot.status === 'ready' && state.snapshot.expansion.expandedIds.has(id),
      )
      const index = rows.findIndex((row) => row.node.id === state.snapshot.location.selectedNodeId)
      const next = rows[direction === 'down' ? Math.min(rows.length - 1, index + 1) : Math.max(0, index - 1)]?.node
      if (next === undefined || next.id === state.snapshot.location.selectedNodeId) return
      token += 1
      state.snapshot = {
        ...state.snapshot,
        location: { ...state.snapshot.location, selectedNodeId: next.id },
        focus: { nodeId: next.id, cursor, token },
      }
    },
  }
}

function readySnapshot(
  document: Document,
  selectedNodeId: string,
  currentParentId: string | null,
  focus: { cursor: number; token: number } = { cursor: 0, token: 0 },
): ReadySnapshot {
  return {
    status: 'ready',
    document,
    location: { currentParentId, selectedNodeId },
    focus: { nodeId: selectedNodeId, ...focus },
    structuralVersion: 0,
    expansion: COLLAPSED_EXPANSION_STATE,
  }
}

/** A store whose `moveSelection` outcome is scripted, for results the real store never produces. */
function scriptedStore(
  initial: EditorSnapshot,
  rows: readonly TreeNode[],
  onMove: (direction: 'up' | 'down', cursor: number, current: EditorSnapshot) => EditorSnapshot,
) {
  let snapshot = initial
  return {
    getSnapshot: () => snapshot,
    getVisibleRows: () => rows.map((row) => ({ node: row })),
    moveSelection: vi.fn((direction: 'up' | 'down', cursor: number) => {
      snapshot = onMove(direction, cursor, snapshot)
    }),
  }
}

const IMAGE = { id: 'image', mimeType: 'image/png' as const }

describe('Vim vertical navigation', () => {
  // @requirement PRODUCT.md §20.2.9
  it('moves from a row to the previous note image and then its last line', async () => {
    const note = { ...node('note', 'Line one\nLine two'), attachment: IMAGE }
    const below = node('below', 'Below')
    const f = await createRealStoreHarness({
      document: { roots: [note, below] },
      location: { currentParentId: null, selectedNodeId: 'below' },
    })
    const applyCaretState = vi.fn()

    navigateVertically({
      store: f.store,
      node: below,
      caret: { cursor: 0, imageActive: false },
      direction: 'up',
      count: 2,
      textLineCursor: (_node, _cursor, entering) => (entering ? 9 : undefined),
      applyCaretState,
    })

    expect(applyCaretState).toHaveBeenNthCalledWith(
      1,
      'note',
      { cursor: note.text.length, imageActive: true, imageTextReturnCursor: 9 },
      true,
    )
    expect(applyCaretState).toHaveBeenNthCalledWith(2, 'note', { cursor: 9, imageActive: false })
  })

  // @requirement PRODUCT.md §4.3
  it.each([1, 2])('keeps the desired column when moving up through an image-only row with count %i', (count) => {
    const first = node('a', 'abcdef')
    const image = { ...node('b', ''), attachment: IMAGE }
    const last = node('c', 'ghijkl')
    const current = count === 1 ? image : last
    const navigationStore = store({ roots: [first, image, last] }, current.id, null)
    const applyCaretState = vi.fn()

    navigateVertically({
      store: navigationStore,
      node: current,
      caret: { cursor: count === 1 ? 0 : 1, imageActive: count === 1 },
      direction: 'up',
      count,
      applyCaretState,
      textLineCursor: (target, _cursor, entering, resetColumn) =>
        entering && target.text.length > 0 ? (resetColumn ? 0 : 3) : undefined,
    })

    expect(applyCaretState).toHaveBeenLastCalledWith('a', { cursor: 3, imageActive: false }, true)
  })

  // @requirement PRODUCT.md §4.3
  it('resolves each destination line in a counted motion across text rows', () => {
    const first = node('a', 'abcdef')
    const navigationStore = store({ roots: [first, node('b', 'ghijkl'), node('c', 'mnopqr')] }, 'a', null)
    const applyCaretState = vi.fn()

    navigateVertically({
      store: navigationStore,
      node: first,
      caret: { cursor: 1, imageActive: false },
      direction: 'down',
      count: 2,
      applyCaretState,
      textLineCursor: (target, _cursor, entering) => (entering ? (target.id === 'b' ? 2 : 3) : undefined),
    })

    expect(applyCaretState.mock.calls.map((call) => call[1])).toEqual([
      { cursor: 2, imageActive: false },
      { cursor: 3, imageActive: false },
    ])
  })

  // @requirement PRODUCT.md §4.3
  it('remembers the destination text column when moving up onto an image and back to text', () => {
    const first = { ...node('a', 'abcdef'), attachment: IMAGE }
    const second = node('b', 'next')
    const navigationStore = store({ roots: [first, second] }, 'b', null)
    const applyCaretState = vi.fn()
    const textLineCursor = vi.fn((target: TreeNode, _cursor: number, entering: boolean, resetColumn?: boolean) => {
      if (target.id !== 'a') return undefined
      return entering ? (resetColumn ? 0 : 2) : 1
    })

    navigateVertically({
      store: navigationStore,
      node: second,
      caret: { cursor: 1, imageActive: false },
      direction: 'up',
      count: 1,
      applyCaretState,
      textLineCursor,
    })

    navigateVertically({
      store: navigationStore,
      node: first,
      caret: applyCaretState.mock.calls[0]![1],
      direction: 'up',
      count: 1,
      applyCaretState,
      textLineCursor,
    })

    expect(applyCaretState.mock.calls.map((call) => call[1])).toEqual([
      { cursor: 6, imageActive: true, imageTextReturnCursor: 2 },
      { cursor: 2, imageActive: false },
    ])
  })

  // @requirement PRODUCT.md §4.3
  it('resets the destination text column when the first downward step leaves an image', () => {
    const first = { ...node('a', 'abcdef'), attachment: IMAGE }
    const second = node('b', 'next')
    const navigationStore = store({ roots: [first, second] }, 'a', null)
    const applyCaretState = vi.fn()

    navigateVertically({
      store: navigationStore,
      node: first,
      caret: { cursor: 6, imageActive: true, imageTextReturnCursor: 2 },
      direction: 'down',
      count: 1,
      applyCaretState,
      textLineCursor: (_node, _cursor, entering, resetColumn) => (entering ? (resetColumn ? 0 : 2) : undefined),
    })

    expect(applyCaretState).toHaveBeenLastCalledWith('b', { cursor: 0, imageActive: false }, true)
  })

  // @requirement PRODUCT.md §4.3
  it('starts the next node at text position zero when a counted motion leaves an image-only row', () => {
    const first = node('a', 'abcdef')
    const image = { ...node('b', ''), attachment: IMAGE }
    const last = node('c', 'ghijkl')
    const navigationStore = store({ roots: [first, image, last] }, 'a', null)
    const applyCaretState = vi.fn()

    navigateVertically({
      store: navigationStore,
      node: first,
      caret: { cursor: 2, imageActive: false },
      direction: 'down',
      count: 2,
      applyCaretState,
      textLineCursor: (target, cursor, entering, resetColumn) =>
        entering && target.text.length > 0 ? (resetColumn ? 0 : cursor) : undefined,
    })

    expect(applyCaretState.mock.calls.map((call) => call[1])).toEqual([
      { cursor: 0, imageActive: true, imageTextReturnCursor: undefined },
      { cursor: 0, imageActive: false },
    ])
  })

  // @requirement PRODUCT.md §20.2.9
  it.each([
    ['down', 'a', 1],
    ['down', 'a', 2],
    ['down', 'a', 3],
    ['down', 'a', 4],
    ['up', 'c', 1],
    ['up', 'c', 2],
    ['up', 'c', 3],
    ['up', 'c', 4],
  ] as const)(
    'counts an intervening image as one step moving %s from %s, so a count of %i equals repeated motions',
    (direction, start, count) => {
      const roots = [node('a', 'abcdef'), { ...node('b', 'ghijkl'), attachment: IMAGE }, node('c', 'mnopqr')]
      const textLineCursor = (target: TreeNode, cursor: number, entering: boolean, resetColumn?: boolean) =>
        entering && target.text.length > 0 ? (resetColumn ? 0 : Math.min(cursor, target.text.length - 1)) : undefined
      const startNode = roots.find((root) => root.id === start)!
      const counted = store({ roots }, start, null)
      const countedCarets = vi.fn()
      const repeated = store({ roots }, start, null)
      let repeatedNode: TreeNode = startNode
      let repeatedCaret = { cursor: 2, imageActive: false } as Parameters<typeof navigateVertically>[0]['caret']

      navigateVertically({
        store: counted,
        node: startNode,
        caret: { cursor: 2, imageActive: false },
        direction,
        count,
        applyCaretState: countedCarets,
        textLineCursor,
      })
      for (let step = 0; step < count; step += 1) {
        navigateVertically({
          store: repeated,
          node: repeatedNode,
          caret: repeatedCaret,
          direction,
          count: 1,
          applyCaretState: (nodeId, caret) => {
            repeatedNode = roots.find((root) => root.id === nodeId)!
            repeatedCaret = caret
          },
          textLineCursor,
        })
      }

      expect(counted.snapshot.location.selectedNodeId).toBe(repeatedNode.id)
      expect(countedCarets.mock.lastCall?.[1]).toEqual(repeatedCaret)
    },
  )

  // @requirement PRODUCT.md §20.2.9
  it.each(['down', 'up'] as const)(
    'clamps the column at a short intervening node %s exactly as repeated motions do',
    (direction) => {
      const roots = [node('a', 'abcdefgh'), node('b', 'ab'), node('c', 'abcdefgh')]
      const start = direction === 'down' ? roots[0]! : roots[2]!
      const counted = store({ roots }, start.id, null)
      const countedCarets = vi.fn()
      const repeated = store({ roots }, start.id, null)
      let repeatedNode: TreeNode = start
      let repeatedCaret = { cursor: 6, imageActive: false } as Parameters<typeof navigateVertically>[0]['caret']

      navigateVertically({
        store: counted,
        node: start,
        caret: { cursor: 6, imageActive: false },
        direction,
        count: 2,
        applyCaretState: countedCarets,
      })
      for (let step = 0; step < 2; step += 1) {
        navigateVertically({
          store: repeated,
          node: repeatedNode,
          caret: repeatedCaret,
          direction,
          count: 1,
          applyCaretState: (nodeId, caret) => {
            repeatedNode = roots.find((root) => root.id === nodeId)!
            repeatedCaret = caret
          },
        })
      }

      expect(counted.snapshot.location.selectedNodeId).toBe(repeatedNode.id)
      expect(countedCarets.mock.lastCall?.[1]).toEqual(repeatedCaret)
      expect(repeatedCaret.cursor).toBe(1)
    },
  )

  // @requirement PRODUCT.md §20.2.9
  it.each([
    ['down', 'a', 'b', { cursor: 6, imageActive: true, imageTextReturnCursor: 2 }],
    ['up', 'c', 'b', { cursor: 2, imageActive: false }],
  ] as const)('stops a counted %s motion from %s on the intervening image step', (direction, start, end, caret) => {
    const roots = [node('a', 'abcdef'), { ...node('b', 'ghijkl'), attachment: IMAGE }, node('c', 'mnopqr')]
    const navigationStore = store({ roots }, start, null)
    const applyCaretState = vi.fn()

    navigateVertically({
      store: navigationStore,
      node: roots.find((root) => root.id === start)!,
      caret: { cursor: 2, imageActive: false },
      direction,
      count: 2,
      applyCaretState,
      textLineCursor: (target, _cursor, entering) => (entering && target.text.length > 0 ? 2 : undefined),
    })

    expect(navigationStore.snapshot.location.selectedNodeId).toBe(end)
    expect(applyCaretState.mock.lastCall?.[1]).toEqual(caret)
  })

  it('consumes wrapped text steps before entering an image in a counted motion', () => {
    const current = { ...node('a', 'abcdefghijkl'), attachment: IMAGE }
    const navigationStore = store({ roots: [current, node('b', 'next')] }, 'a', null)
    const applyCaretState = vi.fn()
    const textLineCursor = (_node: TreeNode, cursor: number, entering: boolean) =>
      entering ? 0 : cursor < 8 ? cursor + 4 : undefined

    navigateVertically({
      store: navigationStore,
      node: current,
      caret: { cursor: 0, imageActive: false },
      direction: 'down',
      count: 3,
      applyCaretState,
      textLineCursor,
    })

    expect(navigationStore.snapshot.location.selectedNodeId).toBe('a')
    expect(applyCaretState.mock.calls.map((call) => call[1])).toEqual([
      { cursor: 4, imageActive: false },
      { cursor: 8, imageActive: false },
      { cursor: 12, imageActive: true, imageTextReturnCursor: 8 },
    ])
  })

  it('uses the destination text line even when the carried offset would reach its image', () => {
    const first = node('a', 'abcdefghijkl')
    const second = { ...node('b', 'hi'), attachment: IMAGE }
    const navigationStore = store({ roots: [first, second] }, 'a', null)
    const applyCaretState = vi.fn()

    navigateVertically({
      store: navigationStore,
      node: first,
      caret: { cursor: 10, imageActive: false },
      direction: 'down',
      count: 1,
      applyCaretState,
      textLineCursor: (_node, _cursor, entering) => (entering ? 1 : undefined),
    })

    expect(applyCaretState).toHaveBeenLastCalledWith('b', { cursor: 1, imageActive: false }, true)
  })

  it('does nothing while the store is not ready', () => {
    const applyCaretState = vi.fn()
    const navigationStore = scriptedStore({ status: 'loading' }, [], (_direction, _cursor, current) => current)

    navigateVertically({
      store: navigationStore,
      node: node('a', 'abc'),
      caret: { cursor: 1, imageActive: false },
      direction: 'down',
      count: 2,
      applyCaretState,
    })

    expect(navigationStore.moveSelection).not.toHaveBeenCalled()
    expect(applyCaretState).not.toHaveBeenCalled()
  })

  it('applies a boundary caret once however large the count is', () => {
    const current = node('current', 'abc')
    const navigationStore = store({ roots: [current] }, current.id, null)
    const applyCaretState = vi.fn()

    navigateVertically({
      store: navigationStore,
      node: current,
      caret: { cursor: 2, imageActive: false },
      direction: 'down',
      count: 3,
      applyCaretState,
    })

    expect(applyCaretState).toHaveBeenCalledTimes(1)
    expect(applyCaretState).toHaveBeenCalledWith('current', { cursor: 2, imageActive: false })
  })

  it.each([
    ['down', '8'],
    ['up', '2'],
  ] as const)('reuses verified row positions through counted Tree navigation %s', (direction, destination) => {
    const roots = Array.from({ length: 10 }, (_, i) => node(String(i), 'abc'))
    const document = { roots }
    const rows = buildVisibleRows(roots, () => false)
    const find = vi.spyOn(rows, 'findIndex')
    const navigationStore = scriptedStore(readySnapshot(document, '5', null), roots, (motion, cursor, current) => {
      if (current.status !== 'ready') return current
      const nodeId = String(Number(current.location.selectedNodeId) + (motion === 'down' ? 1 : -1))
      return {
        ...current,
        location: { ...current.location, selectedNodeId: nodeId },
        focus: { nodeId, cursor, token: current.focus.token + 1 },
      }
    })
    navigationStore.getVisibleRows = () => rows
    const applyCaretState = vi.fn()

    navigateVertically({
      store: navigationStore,
      node: roots[5]!,
      caret: { cursor: 1, imageActive: false },
      direction,
      count: 3,
      applyCaretState,
    })

    expect(find).toHaveBeenCalledTimes(1)
    expect(applyCaretState).toHaveBeenLastCalledWith(destination, { cursor: 1, imageActive: false }, true)
  })

  it('moves down from a selected heading only when it has visible rows', () => {
    const withChild = node('parent', 'heading', [node('child', 'child')])
    const childStore = store({ roots: [withChild] }, withChild.id, withChild.id)
    const moveWithChild = vi.spyOn(childStore, 'moveSelection')

    navigateVertically({
      store: childStore,
      node: withChild,
      caret: { cursor: 3, imageActive: false },
      direction: 'down',
      count: 1,
      applyCaretState: vi.fn(),
    })

    expect(moveWithChild).toHaveBeenCalledWith('down', 3, -1)

    const childless = node('parent', 'heading')
    const emptyStore = store({ roots: [childless] }, childless.id, childless.id)
    const moveEmpty = vi.spyOn(emptyStore, 'moveSelection')

    navigateVertically({
      store: emptyStore,
      node: childless,
      caret: { cursor: 3, imageActive: false },
      direction: 'down',
      count: 1,
      applyCaretState: vi.fn(),
    })

    expect(moveEmpty).not.toHaveBeenCalled()
  })

  it('moves up from a selected heading even when it has no visible rows', () => {
    const childless = node('parent', 'heading')
    const navigationStore = store({ roots: [childless] }, childless.id, childless.id)
    const moveSelection = vi.spyOn(navigationStore, 'moveSelection')

    navigateVertically({
      store: navigationStore,
      node: childless,
      caret: { cursor: 2, imageActive: false },
      direction: 'up',
      count: 1,
      applyCaretState: vi.fn(),
    })

    expect(moveSelection).toHaveBeenCalledWith('up', 2, -1)
  })

  // @requirement PRODUCT.md §20.16.4
  it('stops a counted upward motion on the read-only keyword heading without restoring an editor caret', async () => {
    const first = node('first', 'Plan one')
    const second = node('second', 'Plan two')
    const harness = await createRealStoreHarness({ document: { roots: [first, second], keywords: ['Plan'] } })
    harness.store.openKeyword('plan')
    harness.store.selectNode(second.id, 1)
    const applyCaretState = vi.fn()

    navigateVertically({
      store: harness.store,
      node: second,
      caret: { cursor: 1, imageActive: false },
      direction: 'up',
      count: 4,
      applyCaretState,
    })

    expect(harness.snapshot().keywordView?.headingSelected).toBe(true)
    expect(applyCaretState.mock.calls).toEqual([[first.id, { cursor: 1, imageActive: false }, true]])
  })

  it('crosses from a selection that is not among the visible rows', () => {
    const first = node('first', 'abc')
    const navigationStore = store({ roots: [first] }, 'missing', null)
    const moveSelection = vi.spyOn(navigationStore, 'moveSelection')

    navigateVertically({
      store: navigationStore,
      node: node('missing', 'abc'),
      caret: { cursor: 1, imageActive: false },
      direction: 'up',
      count: 1,
      applyCaretState: vi.fn(),
    })

    expect(moveSelection).toHaveBeenCalledWith('up', 1, -1)
  })

  it('carries the starting caret column through every counted step', () => {
    const roots = [node('a', 'abcdef'), node('b', 'ghijkl'), node('c', 'mnopqr')]
    const navigationStore = store({ roots }, 'a', null)
    const moveSelection = vi.spyOn(navigationStore, 'moveSelection')

    navigateVertically({
      store: navigationStore,
      node: roots[0] as TreeNode,
      caret: { cursor: 3, imageActive: false },
      direction: 'down',
      count: 2,
      applyCaretState: vi.fn(),
    })

    expect(moveSelection.mock.calls).toEqual([
      ['down', 3, 0],
      ['down', 3, 1],
    ])
  })

  it('restarts the column at zero after the first step down from an image', () => {
    const roots = [{ ...node('a', 'abcd'), attachment: IMAGE }, node('b', 'ghijkl'), node('c', 'mnopqr')]
    const navigationStore = store({ roots }, 'a', null)
    const moveSelection = vi.spyOn(navigationStore, 'moveSelection')

    navigateVertically({
      store: navigationStore,
      node: roots[0] as TreeNode,
      caret: { cursor: 4, imageActive: true, imageTextReturnCursor: 1 },
      direction: 'down',
      count: 2,
      applyCaretState: vi.fn(),
    })

    expect(moveSelection.mock.calls).toEqual([
      ['down', 0, 0],
      ['down', 0, 1],
    ])
  })

  it('restarts the column at zero when a later step leaves an image-only node', () => {
    const roots = [
      node('a', 'abcdef'),
      { ...node('b', ''), attachment: IMAGE },
      node('c', 'ghijkl'),
      node('d', 'mnopqr'),
    ]
    const navigationStore = store({ roots }, 'a', null)
    const moveSelection = vi.spyOn(navigationStore, 'moveSelection')

    navigateVertically({
      store: navigationStore,
      node: roots[0] as TreeNode,
      caret: { cursor: 2, imageActive: false },
      direction: 'down',
      count: 3,
      applyCaretState: vi.fn(),
    })

    expect(moveSelection.mock.calls).toEqual([
      ['down', 2, 0],
      ['down', 0, 1],
      ['down', 0, 2],
    ])
  })

  it('stops with the unchanged caret when the store keeps the same focus token', () => {
    const roots = [node('a', 'abcdef'), node('b', 'ghijkl')]
    const navigationStore = store({ roots }, 'a', null)
    const moveSelection = vi.spyOn(navigationStore, 'moveSelection').mockImplementation(() => {})
    const applyCaretState = vi.fn()
    const caret = { cursor: 1, imageActive: false }

    navigateVertically({
      store: navigationStore,
      node: roots[0] as TreeNode,
      caret,
      direction: 'down',
      count: 2,
      applyCaretState,
    })

    expect(moveSelection).toHaveBeenCalledTimes(1)
    expect(applyCaretState).toHaveBeenCalledTimes(1)
    expect(applyCaretState).toHaveBeenCalledWith('a', caret)
  })

  it('stops without applying a caret when the store stops being ready', () => {
    const roots = [node('a', 'abc'), node('b', 'abc')]
    const navigationStore = scriptedStore(readySnapshot({ roots }, 'a', null), roots, () => ({ status: 'loading' }))
    const applyCaretState = vi.fn()

    navigateVertically({
      store: navigationStore,
      node: roots[0] as TreeNode,
      caret: { cursor: 1, imageActive: false },
      direction: 'down',
      count: 2,
      applyCaretState,
    })

    expect(navigationStore.moveSelection).toHaveBeenCalledTimes(1)
    expect(applyCaretState).not.toHaveBeenCalled()
  })

  it('treats a new focus token on the same node as a new focus, not a no-op', () => {
    const parent = node('p', 'parent', [{ ...node('a', 'abcd'), attachment: IMAGE }])
    const document = { roots: [parent] }
    const navigationStore = scriptedStore(
      readySnapshot(document, 'a', 'p', { cursor: 0, token: 0 }),
      parent.children,
      (_direction, _cursor, current) =>
        current.status === 'ready' ? { ...current, focus: { nodeId: 'a', cursor: 1, token: 1 } } : current,
    )
    const applyCaretState = vi.fn()

    navigateVertically({
      store: navigationStore,
      node: parent.children[0] as TreeNode,
      caret: { cursor: 1, imageActive: false },
      direction: 'up',
      count: 1,
      applyCaretState,
      textLineCursor: (_node, _cursor, entering) => (entering ? 0 : undefined),
    })

    expect(applyCaretState).toHaveBeenCalledTimes(1)
    expect(applyCaretState).toHaveBeenCalledWith('a', { cursor: 1, imageActive: false }, true)
  })

  it('places the caret at the cursor the store focused rather than the requested one', () => {
    const roots = [node('a', 'abcdefgh'), node('b', 'ghijklmn')]
    const document = { roots }
    const navigationStore = scriptedStore(readySnapshot(document, 'a', null), roots, (_direction, _cursor, current) =>
      current.status === 'ready'
        ? {
            ...current,
            location: { ...current.location, selectedNodeId: 'b' },
            focus: { nodeId: 'b', cursor: 2, token: 1 },
          }
        : current,
    )
    const applyCaretState = vi.fn()

    navigateVertically({
      store: navigationStore,
      node: roots[0] as TreeNode,
      caret: { cursor: 5, imageActive: false },
      direction: 'down',
      count: 1,
      applyCaretState,
    })

    expect(navigationStore.moveSelection).toHaveBeenCalledWith('down', 5, 0)
    expect(applyCaretState).toHaveBeenLastCalledWith('b', { cursor: 2, imageActive: false }, true)
  })

  it('enters and exits an image without reading the store for a same-node step', () => {
    const current = {
      ...node('current', 'abcd', [node('child', 'child')]),
      attachment: { id: 'image', mimeType: 'image/png' as const },
    }
    const navigationStore = store({ roots: [current] }, current.id, null)
    const applyCaretState = vi.fn()

    navigateVertically({
      store: navigationStore,
      node: current,
      caret: { cursor: 1, imageActive: false },
      direction: 'down',
      count: 1,
      applyCaretState,
    })

    expect(applyCaretState).toHaveBeenLastCalledWith('current', {
      cursor: 4,
      imageActive: true,
      imageTextReturnCursor: 1,
    })
  })

  it('uses the visible-row order for each counted step across expanded branches', () => {
    const first = node('first', 'a', [node('first-child', 'child')])
    const second = node('second', 'abcdef')
    const navigationStore = store({ roots: [first, second] }, first.id, null, ['first'])
    const getSnapshot = vi.spyOn(navigationStore, 'getSnapshot')
    const applyCaretState = vi.fn()

    navigateVertically({
      store: navigationStore,
      node: first,
      caret: { cursor: 0, imageActive: false },
      direction: 'down',
      count: 2,
      applyCaretState,
    })

    expect(getSnapshot).toHaveBeenCalledTimes(4)
    expect(navigationStore.snapshot.status).toBe('ready')
    if (navigationStore.snapshot.status === 'ready')
      expect(navigationStore.snapshot.location.selectedNodeId).toBe('second')
    expect(applyCaretState).toHaveBeenLastCalledWith(
      'second',
      {
        cursor: 0,
        imageActive: false,
        imageTextReturnCursor: undefined,
      },
      true,
    )
  })

  it('keeps a boundary caret when the store cannot move selection', () => {
    const current = node('current', 'abc')
    const navigationStore = store({ roots: [current] }, current.id, null)
    const applyCaretState = vi.fn()

    navigateVertically({
      store: navigationStore,
      node: current,
      caret: { cursor: 2, imageActive: false },
      direction: 'down',
      count: 1,
      applyCaretState,
    })

    expect(applyCaretState).toHaveBeenCalledWith('current', { cursor: 2, imageActive: false })
  })

  it('keeps the caret the focus step produced when the destination note has no text', () => {
    const roots = [node('a', 'abcdef'), node('b', '')]
    const navigationStore = store({ roots }, 'a', null)
    const applyCaretState = vi.fn()

    navigateVertically({
      store: navigationStore,
      node: roots[0] as TreeNode,
      caret: { cursor: 5, imageActive: false },
      direction: 'down',
      count: 1,
      applyCaretState,
      textLineCursor: (_target, _cursor, entering) => (entering ? 4 : undefined),
    })

    expect(applyCaretState).toHaveBeenLastCalledWith('b', { cursor: 0, imageActive: false }, true)
  })
})
