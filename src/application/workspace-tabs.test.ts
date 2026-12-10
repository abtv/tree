import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { propertyRuns } from '../test/property-runs'
import type { Document, TreeNode } from '../domain/document'
import { ReturnPositions } from './return-positions'
import {
  canCloseWorkspaceTab,
  closeWorkspaceTab,
  moveWorkspaceTab,
  openWorkspaceTab,
  persistedWorkspaceTabs,
  recentWorkspacePlace,
  restoredWorkspaceTabs,
  SINGLE_WORKSPACE_TAB,
  steppedWorkspaceTab,
  switchWorkspaceTab,
  toggleWorkspaceTabPin,
  workspaceTabForDigit,
  workspaceTabForVim,
  workspaceTabShortcutDigit,
  workspaceTabTitle,
  type WorkspaceTabPlace,
  type WorkspaceTabs,
} from './workspace-tabs'

function place(selectedNodeId: string): WorkspaceTabPlace {
  return { location: { currentParentId: null, selectedNodeId }, cursor: 0, returnPositions: new ReturnPositions() }
}

/** Tabs with ids 0…count-1, each inactive tab standing at a node named after its id. */
function tabs(count: number, active: number): WorkspaceTabs {
  return {
    tabs: Array.from({ length: count }, (_, id) => (id === active ? { id } : { id, place: place(`at-${id}`) })),
    active,
  }
}

const ids = (state: WorkspaceTabs) => state.tabs.map(({ id }) => id)

// @requirement PRODUCT.md §27.1
describe('opening and closing workspace tabs', () => {
  it('opens a tab right after the active one, activates it and stores the left place', () => {
    const leaving = place('here')

    const opened = openWorkspaceTab(tabs(3, 1), 7, leaving)

    expect(ids(opened)).toEqual([0, 1, 7, 2])
    expect(opened.active).toBe(2)
    expect(opened.tabs[1]!.place).toBe(leaving)
    expect(opened.tabs[2]!.place).toBeUndefined()
  })

  it.each([
    [3, 1, [0, 2], 1, 'at-2'],
    [3, 2, [0, 1], 1, 'at-1'],
    [3, 0, [1, 2], 0, 'at-1'],
  ])(
    'closing active tab %#: shows the right neighbor, or the left one at the end',
    (count, active, left, next, shown) => {
      const closed = closeWorkspaceTab(tabs(count, active), active)!

      expect(ids(closed.tabs)).toEqual(left)
      expect(closed.tabs.active).toBe(next)
      expect(closed.show?.location.selectedNodeId).toBe(shown)
      expect(closed.tabs.tabs[next]!.place).toBeUndefined()
    },
  )

  it('closes an inactive tab without changing the shown place and keeps the same tab active', () => {
    expect(closeWorkspaceTab(tabs(3, 2), 0)).toEqual({ tabs: { tabs: tabs(3, 2).tabs.slice(1), active: 1 } })
    expect(closeWorkspaceTab(tabs(3, 0), 2)).toEqual({ tabs: { tabs: tabs(3, 0).tabs.slice(0, 2), active: 0 } })
  })

  it.each([
    [SINGLE_WORKSPACE_TAB, 0],
    [tabs(2, 0), 2],
    [tabs(2, 0), -1],
    [tabs(2, 0), 0.5],
  ] as const)('never closes the last tab or a missing one (%#)', (state, index) => {
    expect(canCloseWorkspaceTab(state, index)).toBe(false)
    expect(closeWorkspaceTab(state, index)).toBeUndefined()
  })
})

// @requirement PRODUCT.md §27.2
describe('choosing a workspace tab', () => {
  it('stores the left place and shows the chosen tab', () => {
    const leaving = place('here')

    const switched = switchWorkspaceTab(tabs(3, 0), 2, leaving)!

    expect(switched.show.location.selectedNodeId).toBe('at-2')
    expect(switched.tabs.active).toBe(2)
    expect(switched.tabs.tabs[0]!.place).toBe(leaving)
    expect(switched.tabs.tabs[2]!.place).toBeUndefined()
  })

  it.each([0, 3, -1, 1.5])('ignores the active tab and missing tab %s', (index) => {
    expect(switchWorkspaceTab(tabs(3, 0), index, place('here'))).toBeUndefined()
  })

  it('finds the most recently left matching tab, counting an unstamped place as the oldest', () => {
    const left = (id: number, leftOrder?: number) => ({
      id,
      place: { ...place('shared'), ...(leftOrder === undefined ? {} : { leftOrder }) },
    })
    const state: WorkspaceTabs = {
      tabs: [left(0), left(1, 0), { id: 2 }, left(3, 2), left(4, 1), { id: 5, place: place('other') }],
      active: 2,
    }
    const shared = (candidate: WorkspaceTabPlace) => candidate.location.selectedNodeId === 'shared'

    expect(recentWorkspacePlace(state, shared)).toBe(3)
    expect(recentWorkspacePlace({ tabs: [left(0), { id: 1 }, left(2, 0)], active: 1 }, shared)).toBe(2)
    expect(recentWorkspacePlace({ tabs: [left(0, 4), { id: 1 }, left(2, 4)], active: 1 }, shared)).toBe(0)
    expect(recentWorkspacePlace({ tabs: [{ id: 0 }, left(1), left(2)], active: 0 }, shared)).toBe(1)
    expect(recentWorkspacePlace(state, (candidate) => candidate.location.selectedNodeId === 'missing')).toBeUndefined()
  })

  it.each([
    [0, 'next', 1],
    [2, 'next', 0],
    [0, 'previous', 2],
    [1, 'previous', 0],
  ] as const)('steps from tab %s to the %s tab, wrapping', (active, direction, expected) => {
    expect(steppedWorkspaceTab(tabs(3, active), direction)).toBe(expected)
  })

  it.each([
    [3, 1, 0],
    [3, 3, 2],
    [3, 4, undefined],
    [3, 8, undefined],
    [3, 9, 2],
    [10, 8, 7],
    [10, 9, 9],
    [3, 0, undefined],
  ])('with %s tabs Cmd+%s selects %s', (count, digit, expected) => {
    expect(workspaceTabForDigit(tabs(count, 0), digit)).toBe(expected)
  })

  it.each([
    ['t', undefined, 1, 2],
    ['t', undefined, 3, 0],
    ['T', undefined, 0, 3],
    ['t', 1, 2, 0],
    ['t', 4, 0, 3],
    ['t', 5, 0, undefined],
    ['t', 0, 0, undefined],
    ['T', 1, 0, 3],
    ['T', 2, 3, 1],
    ['T', 6, 1, 3],
  ] as const)('Vim g%s with count %s from tab %s selects %s of four', (key, count, active, expected) => {
    expect(workspaceTabForVim(tabs(4, active), key, count)).toBe(expected)
  })

  it.each([
    [0, 3, 1],
    [7, 10, 8],
    [8, 10, undefined],
    [9, 10, 9],
    [8, 9, 9],
  ])('tab %s of %s shows the digit %s', (index, count, digit) => {
    expect(workspaceTabShortcutDigit(index, count)).toBe(digit)
  })
})

describe('moving a workspace tab', () => {
  it('moves the tab and keeps the same tab active', () => {
    const moved = moveWorkspaceTab(tabs(4, 1), 1, 3)

    expect(ids(moved)).toEqual([0, 2, 3, 1])
    expect(moved.active).toBe(3)
    expect(ids(moveWorkspaceTab(tabs(4, 1), 3, 0))).toEqual([3, 0, 1, 2])
    expect(moveWorkspaceTab(tabs(4, 1), 3, 0).active).toBe(2)
  })

  it.each([
    [1, 1],
    [-1, 2],
    [0, 4],
  ])('returns the same list for move %s to %s', (from, to) => {
    const state = tabs(4, 1)

    expect(moveWorkspaceTab(state, from, to)).toBe(state)
  })
})

// @requirement PRODUCT.md §27.4
describe('workspace tab titles', () => {
  const note = (id: string, text: string, children: TreeNode[] = []): TreeNode => ({ id, text, children })
  const document: Document = { roots: [note('a', '  Projects  ', [note('b', '   ')])] }

  it.each([
    [{ currentParentId: null }, { kind: 'root' }],
    [{ currentParentId: 'a' }, { kind: 'text', text: 'Projects' }],
    [{ currentParentId: 'b' }, { kind: 'text', text: 'Untitled' }],
    [{ currentParentId: 'gone' }, { kind: 'root' }],
  ] as const)('titles %j as %j', (active, title) => {
    expect(workspaceTabTitle(document, active)).toEqual(title)
  })
})

type Operation =
  | { kind: 'open' }
  | { kind: 'close'; index: number }
  | { kind: 'switch'; index: number }
  | { kind: 'move'; from: number; to: number }

const operation: fc.Arbitrary<Operation> = fc.oneof(
  fc.constant({ kind: 'open' as const }),
  fc.record({ kind: fc.constant('close' as const), index: fc.integer({ min: -1, max: 6 }) }),
  fc.record({ kind: fc.constant('switch' as const), index: fc.integer({ min: -1, max: 6 }) }),
  fc.record({
    kind: fc.constant('move' as const),
    from: fc.integer({ min: -1, max: 6 }),
    to: fc.integer({ min: -1, max: 6 }),
  }),
)

// @requirement PRODUCT.md §27.3
it('returns every tab to the place it was left at and keeps one active tab without a stored place', () => {
  fc.assert(
    fc.property(fc.array(operation, { maxLength: 40 }), (operations) => {
      let state = SINGLE_WORKSPACE_TAB
      let nextId = 1
      // The model: the place each inactive tab was left at, by tab identity, and the shown place.
      const stored = new Map<number, string>()
      let shown = 'start'
      const activeId = () => state.tabs[state.active]!.id

      for (const step of operations) {
        const before = state
        if (step.kind === 'open') {
          stored.set(activeId(), shown)
          state = openWorkspaceTab(state, nextId, place(shown))
          shown = `opened-${nextId++}`

          expect(state.tabs).toHaveLength(before.tabs.length + 1)
        } else if (step.kind === 'switch') {
          const leftId = activeId()
          const switched = switchWorkspaceTab(state, step.index, place(shown))
          if (switched !== undefined) {
            stored.set(leftId, shown)
            state = switched.tabs
            shown = switched.show.location.selectedNodeId

            expect(shown).toBe(stored.get(activeId()))
            stored.delete(activeId())
          }
        } else if (step.kind === 'close') {
          const closedId = before.tabs[step.index]?.id
          const closed = closeWorkspaceTab(state, step.index)
          if (closed === undefined) {
            expect(before.tabs.length < 2 || closedId === undefined).toBe(true)
          } else {
            state = closed.tabs
            stored.delete(closedId!)
            if (closed.show !== undefined) {
              shown = closed.show.location.selectedNodeId

              expect(shown).toBe(stored.get(activeId()))
              stored.delete(activeId())
            }

            expect(state.tabs).toHaveLength(before.tabs.length - 1)
            expect(ids(state)).not.toContain(closedId)
          }
        } else {
          state = moveWorkspaceTab(state, step.from, step.to)

          expect(activeId()).toBe(before.tabs[before.active]!.id)
          expect([...ids(state)].sort()).toEqual([...ids(before)].sort())
        }

        expect(new Set(ids(state)).size).toBe(state.tabs.length)
        expect(state.tabs[state.active]!.place).toBeUndefined()
        expect(
          state.tabs.flatMap((tab, index) =>
            index === state.active ? [] : [[tab.id, tab.place?.location.selectedNodeId]],
          ),
        ).toEqual(state.tabs.flatMap((tab, index) => (index === state.active ? [] : [[tab.id, stored.get(tab.id)]])))
        expect(steppedWorkspaceTab({ ...state, active: steppedWorkspaceTab(state, 'next') }, 'previous')).toBe(
          state.active,
        )
      }
    }),
    { numRuns: propertyRuns(200) },
  )
})

// @requirement PRODUCT.md §16.1
// @requirement PRODUCT.md §27.1
it('reopens saved inactive places at the start of the text and stores no place for the active tab', () => {
  const at = (selectedNodeId: string) => ({ currentParentId: null, selectedNodeId })

  const restored = restoredWorkspaceTabs({
    active: 1,
    list: [{ location: at('first'), selectedRowTop: 40, pinned: true }, {}, { location: at('third') }],
  })

  expect(restored.active).toBe(1)
  expect(restored.tabs[1]).toEqual({ id: 1 })
  expect(restored.tabs[0]).toMatchObject({
    id: 0,
    pinned: true,
    place: { location: at('first'), rowTop: 40, cursor: 0 },
  })
  expect(restored.tabs[2]).toMatchObject({ id: 2, place: { location: at('third'), cursor: 0 } })
})

// @requirement PRODUCT.md §27.1
it('saves an inactive row position rounded, and no position for a row that was not measured', () => {
  const state: WorkspaceTabs = {
    tabs: [{ id: 0 }, { id: 1, place: { ...place('measured'), rowTop: 12.6 } }, { id: 2, place: place('unmeasured') }],
    active: 0,
  }

  expect(persistedWorkspaceTabs(state)).toEqual({
    active: 0,
    list: [
      {},
      { location: { currentParentId: null, selectedNodeId: 'measured' }, selectedRowTop: 13 },
      { location: { currentParentId: null, selectedNodeId: 'unmeasured' } },
    ],
  })
})

// @requirement PRODUCT.md §27.5
describe('pinned workspace tabs', () => {
  const pinnedAt = (state: WorkspaceTabs, ...indexes: number[]): WorkspaceTabs =>
    indexes.reduce(toggleWorkspaceTabPin, state)

  it('pins a tab and unpins it again without touching its place or the others', () => {
    const state = tabs(3, 0)

    const pinned = toggleWorkspaceTabPin(state, 1)

    expect(pinned.tabs.map((tab) => tab.pinned === true)).toEqual([false, true, false])
    expect(pinned.tabs[1]!.place).toBe(state.tabs[1]!.place)
    expect(pinned.active).toBe(0)
    expect(toggleWorkspaceTabPin(pinned, 1)).toEqual(state)
    expect('pinned' in toggleWorkspaceTabPin(pinned, 1).tabs[1]!).toBe(false)
  })

  it.each([-1, 3, 0.5])('leaves the tabs as they are for the missing tab %s', (index) => {
    const state = tabs(3, 0)

    expect(toggleWorkspaceTabPin(state, index)).toBe(state)
  })

  it('refuses to close a pinned tab, active or inactive, and closes it after it is unpinned', () => {
    const state = pinnedAt(tabs(3, 1), 0, 1)

    expect(closeWorkspaceTab(state, 0)).toBeUndefined()
    expect(closeWorkspaceTab(state, 1)).toBeUndefined()
    expect(closeWorkspaceTab(state, 2)).toBeDefined()
    expect(closeWorkspaceTab(toggleWorkspaceTabPin(state, 1), 1)).toBeDefined()
    // The active tab is the default, as `Cmd+W` and Close Tab ask.
    expect([0, 1, 2].map((index) => canCloseWorkspaceTab(state, index))).toEqual([false, false, true])
    expect(canCloseWorkspaceTab(state)).toBe(false)
    expect(canCloseWorkspaceTab(toggleWorkspaceTabPin(state, 1))).toBe(true)
  })

  it('keeps the pin when its tab is left, chosen, or a neighbor closes', () => {
    const left = switchWorkspaceTab(pinnedAt(tabs(3, 0), 0, 2), 2, place('here'))!.tabs

    expect(left.tabs.map((tab) => tab.pinned === true)).toEqual([true, false, true])
    expect(left.tabs[0]!.place).toBeDefined()
    expect(left.tabs[2]!.place).toBeUndefined()

    const opened = openWorkspaceTab(pinnedAt(tabs(2, 0), 0), 9, place('here'))

    expect(opened.tabs.map((tab) => tab.pinned === true)).toEqual([true, false, false])

    const closed = closeWorkspaceTab(pinnedAt(tabs(3, 0), 1, 2), 0)!

    expect(closed.tabs.tabs.map((tab) => tab.pinned === true)).toEqual([true, true])
    expect(closed.tabs.tabs[closed.tabs.active]!.place).toBeUndefined()
  })

  it('keeps the pin when a tab moves', () => {
    const moved = moveWorkspaceTab(pinnedAt(tabs(3, 0), 0), 0, 2)

    expect(moved.tabs.map((tab) => [tab.id, tab.pinned === true])).toEqual([
      [1, false],
      [2, false],
      [0, true],
    ])
  })
})
