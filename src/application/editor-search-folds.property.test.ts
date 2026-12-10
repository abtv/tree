import fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { propertyRuns } from '../test/property-runs'
import {
  locateNode,
  serializeState,
  type Document,
  type NodeId,
  type PersistedView,
  type TreeNode,
} from '../domain/document'
import { EditorStore } from './editor-store'
import type { ReadySnapshot } from './editor-runtime-state'
import { savedExpansionViews, type ExpansionState } from './expansion-state'
import { allIds, createServices, firstLocation, freshIds, isDisplayed } from './test/editor-store-arbitraries'

// The properties below keep their own record of the folds that search opened: a fold that a jump opens
// joins it, and an explicit fold command on that fold removes it. They never read the owner's record, so
// a transition that forgets to consult the owner fails here.

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

interface Shape {
  readonly match: boolean
  readonly starred: boolean
  readonly children: readonly Shape[]
}

function shape(depth: number): fc.Arbitrary<Shape> {
  return fc.record<Shape>({
    match: fc.integer({ min: 0, max: 3 }).map((value) => value > 0),
    starred: fc.integer({ min: 0, max: 3 }).map((value) => value === 0),
    children: depth === 0 ? fc.constant([]) : fc.array(shape(depth - 1), { maxLength: 2 }),
  })
}

function treeDocument(shapes: readonly Shape[]): Document {
  let counter = 0
  const build = (source: Shape): TreeNode => {
    const id = `n${counter++}`
    return {
      id,
      text: source.match ? 'needle' : 'plain',
      ...(source.starred ? { starred: true as const } : {}),
      children: source.children.map(build),
    }
  }
  // Keyword views list the nodes that mention a keyword; `leave` closes one.
  return { roots: shapes.map(build), keywords: ['needle', 'plain'] }
}

const FOLDS = ['close', 'open', 'toggle', 'close-recursive', 'open-recursive', 'close-all', 'open-all'] as const

const treeStep = fc.record({
  kind: fc.constantFrom(
    'find' as const,
    'repeat' as const,
    'repeat' as const,
    'escape' as const,
    'click' as const,
    'select' as const,
    'enter' as const,
    'leave' as const,
    'root' as const,
    'star' as const,
    'keyword' as const,
    'chevron' as const,
    'fold' as const,
    'fold' as const,
    'edit' as const,
  ),
  a: fc.nat({ max: 1_000 }),
  b: fc.nat({ max: 1_000 }),
})

type TreeStep = { kind: string; a: number; b: number }

/**
 * On every other choice, narrows the candidates to those search opened, when there are any: the commands
 * that take a fold over from search would otherwise rarely meet one.
 */
function preferring<T>(candidates: readonly T[], opened: (candidate: T) => boolean, choice: number): readonly T[] {
  const preferred = choice % 2 === 0 ? candidates.filter(opened) : []
  return preferred.length > 0 ? preferred : candidates
}

function pathTo(document: Document, nodeId: NodeId): Set<NodeId> {
  return new Set(locateNode(document, nodeId)?.ancestors.map((node) => node.id) ?? [])
}

function subtreeIds(node: TreeNode): NodeId[] {
  return [node.id, ...node.children.flatMap(subtreeIds)]
}

function viewsOf(expansion: ExpansionState): Map<NodeId | null, ReadonlySet<NodeId>> {
  return new Map([...expansion.otherViews, [expansion.viewOwnerId, expansion.expandedIds]])
}

function scopeOf(state: ReadySnapshot): string {
  return `${state.location.currentParentId ?? ''}|${state.expansion.viewOwnerId ?? ''}`
}

/** The active view as Escape would leave it (§20.2.26): search folds stay only on the selected path. */
function escapeLeaves(state: ReadySnapshot, owned: ReadonlySet<NodeId>): Set<NodeId> {
  const keep = pathTo(state.document, state.location.selectedNodeId)
  return new Set([...state.expansion.expandedIds].filter((id) => !owned.has(id) || keep.has(id)))
}

function foldsOf(view: PersistedView): Record<string, readonly NodeId[]> {
  const folds: Record<string, readonly NodeId[]> = { root: [...view.expandedIds].sort() }
  for (const [ownerId, ids] of Object.entries(view.starredExpandedIds ?? {}))
    folds[`starred:${ownerId}`] = [...ids].sort()
  return folds
}

/**
 * Makes the store save now and returns the saved view. Scrolling a keyword view marks no change (PRODUCT §20.16.4), so
 * there it returns the last save since `stepStart`, the save count before the step, or `undefined` without one.
 */
async function saveView(
  store: EditorStore,
  saves: readonly unknown[],
  stepStart: number,
): Promise<PersistedView | undefined> {
  const count = saves.length
  const inKeywordView = (store.getSnapshot() as ReadySnapshot).keywordView !== undefined
  store.noteViewportChange()
  await store.flushPersistence()
  if (inKeywordView) {
    if (saves.length === stepStart) return undefined
  } else {
    expect(saves.length).toBeGreaterThan(count)
  }

  return (saves.at(-1) as { view: PersistedView }).view
}

/**
 * A change of location, presentation or view closes search folds as Escape would just before it: the
 * view being left keeps only the path to the selection being left, and no other view gains a closed fold.
 */
function expectScopeLeft(before: ReadySnapshot, after: ReadySnapshot, owned: ReadonlySet<NodeId>): void {
  const left = escapeLeaves(before, owned)
  const previous = viewsOf(before.expansion)

  expect(viewsOf(after.expansion).get(before.expansion.viewOwnerId)).toEqual(left)

  for (const [ownerId, ids] of viewsOf(after.expansion)) {
    if (ownerId === before.expansion.viewOwnerId) continue
    for (const id of owned) {
      if (!left.has(id) && ids.has(id)) expect(previous.get(ownerId)?.has(id)).toBe(true)
    }
  }
}

async function checkTreeSearchFolds(
  shapes: readonly Shape[],
  expanded: readonly number[],
  steps: readonly TreeStep[],
): Promise<void> {
  const document = treeDocument(shapes)
  const ids = allIds(document)
  const expandedIds = [...new Set(expanded.map((index) => ids[index % ids.length]!))]
  const services = createServices(
    { version: 5, document, location: firstLocation(document), view: { expandedIds } },
    () => ({ kind: 'text', text: '' }),
  )
  const store = new EditorStore(services, freshIds())
  await store.initialize()
  const state = () => store.getSnapshot() as ReadySnapshot
  const owned = new Set<NodeId>()

  for (const step of steps) {
    const before = state()
    const stepStart = services.saves.length
    const rows = store.getVisibleRows()
    const selected = locateNode(before.document, before.location.selectedNodeId)!.node

    switch (step.kind) {
      case 'find':
      case 'repeat': {
        if (step.kind === 'find') {
          store.search.begin(store.searchOrigin(before.focus.cursor))
          store.search.edit('needle')
          store.search.confirm(step.a % 2 === 0 ? 1 : -1)
        } else {
          store.search.navigate(store.searchOrigin(before.focus.cursor), step.a % 2 === 0 ? 1 : -1, 1 + (step.b % 3))
        }
        await vi.runAllTimersAsync()
        const after = state()
        const path = pathTo(after.document, after.location.selectedNodeId)

        expect(scopeOf(after)).toBe(scopeOf(before))
        expect(after.expansion.otherViews).toEqual(before.expansion.otherViews)

        for (const id of before.expansion.expandedIds) expect(after.expansion.expandedIds.has(id)).toBe(true)
        for (const id of after.expansion.expandedIds) {
          if (before.expansion.expandedIds.has(id)) continue

          // A jump reveals only the destination's ancestor path.
          expect(path.has(id)).toBe(true)

          owned.add(id)
        }
        break
      }
      case 'escape': {
        // The renderer sends Escape to search only while its feedback is visible.
        if (!store.search.session.getSnapshot().visible) break
        store.hideSearch()

        expect(state().expansion.expandedIds).toEqual(escapeLeaves(before, owned))
        expect(state().expansion.otherViews).toEqual(before.expansion.otherViews)
        expect(state().location).toEqual(before.location)

        owned.clear()
        break
      }
      case 'click': {
        store.hideSearchAtPointer()
        if (rows.length > 0) store.selectNode(rows[step.a % rows.length]!.node.id, 0)

        expect(store.search.session.getSnapshot().visible).toBe(false)
        expect(state().expansion).toEqual(before.expansion)
        break
      }
      case 'select': {
        const pool = preferring(rows, (row) => owned.has(row.node.id), step.b)
        if (pool.length > 0) store.selectNode(pool[step.a % pool.length]!.node.id, 0)

        expect(state().expansion).toEqual(before.expansion)
        break
      }
      case 'edit': {
        store.editText(selected.id, step.a % 2 === 0 ? 'needle edited' : 'plain edited')
        store.endTextSession()

        expect(state().expansion).toEqual(before.expansion)
        break
      }
      case 'chevron': {
        const parents = preferring(
          rows.filter((row) => row.node.children.length > 0),
          (row) => owned.has(row.node.id),
          step.b,
        )
        if (parents.length === 0) break
        const node = parents[step.a % parents.length]!.node
        store.toggleExpansion(node.id)
        owned.delete(node.id)
        break
      }
      case 'fold': {
        // Fold commands act on the selected node's own fold or on every fold of the location.
        const operation = FOLDS[step.a % FOLDS.length]!
        if (operation.endsWith('-all')) {
          store.applyFold(operation)
          owned.clear()
        } else if (selected.children.length > 0 && selected.id !== before.location.currentParentId) {
          store.applyFold(operation, selected.id)
          for (const id of operation.endsWith('-recursive') ? subtreeIds(selected) : [selected.id]) owned.delete(id)
        }
        break
      }
      case 'keyword': {
        // Opening a keyword view leaves the Tree rows even at the root, where the location stays the same. Search in a
        // keyword view opens no Tree fold, so switching keywords or returning to Tree changes no Tree fold.
        store.openKeyword(step.a % 2 === 0 ? 'needle' : 'plain')

        expect(state().keywordView).toBeDefined()
        expectScopeLeft(before, state(), owned)

        owned.clear()
        break
      }
      default: {
        if (step.kind === 'enter') store.enter()
        else if (step.kind === 'leave') store.leave()
        else if (step.kind === 'root') store.navigateToAncestor(null)
        else store.toggleStarNode()
        const after = state()

        if (scopeOf(after) === scopeOf(before)) {
          expect(after.expansion).toEqual(before.expansion)
        } else {
          expectScopeLeft(before, after, owned)

          owned.clear()
        }
      }
    }

    await vi.runAllTimersAsync()
    const after = state()
    const saved = await saveView(store, services.saves, stepStart)
    const expected = serializeState(
      after.document,
      after.location,
      savedExpansionViews({ ...after.expansion, expandedIds: escapeLeaves(after, owned) }),
    ).view!

    expect(isDisplayed(store)).toBe(true)
    // Every save stores the folds Escape would leave, while the branches stay open on screen.
    if (saved !== undefined) expect(foldsOf(saved)).toEqual(foldsOf(expected))
    expect(state().expansion).toBe(after.expansion)
  }
}

// @requirement PRODUCT.md §20.2.26
// @requirement PRODUCT.md §20.2.31
describe('search-opened folds across generated command sequences', () => {
  it('saves what Escape would leave and closes Tree search folds whenever their location or view ends', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(shape(3), { minLength: 1, maxLength: 3 }),
        fc.array(fc.nat({ max: 1_000 }), { maxLength: 6 }),
        fc.array(treeStep, { minLength: 1, maxLength: 30 }),
        checkTreeSearchFolds,
      ),
      { numRuns: propertyRuns(150) },
    )
  })
})
