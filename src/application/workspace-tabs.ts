import {
  buildNodeIndex,
  locateNode,
  type Document,
  type LocatedNode,
  type Location,
  type NodeId,
  type PersistedWorkspaceTab,
  type PersistedWorkspaceTabs,
  type TreeNode,
} from '../domain/document'
import { showsTreeRoot } from './displayed-place'
import type { NodeFlag } from './starred-nodes'
import { ReturnPositions } from './return-positions'

/** Where an inactive workspace tab stands (`docs/PRODUCT.md` §27.3); the active tab shows the editor snapshot. */
export interface WorkspaceTabPlace {
  readonly location: Location
  readonly cursor: number
  /** The selected row's distance from the top of the window when the tab was left. */
  readonly rowTop?: number
  /** The Tree viewport before leaving, used when Search selects a different row on return. */
  readonly viewportTop?: number
  readonly returnPositions: ReturnPositions
  /** Grows each time a tab is left, so the largest value marks the most recently active inactive tab. */
  readonly leftOrder?: number
}

/** The active tab has no stored place; every inactive tab has one. */
export interface WorkspaceTab {
  readonly id: number
  readonly trash?: true
  readonly place?: WorkspaceTabPlace
  /** Derived from the node named by the tab, including for the active tab. */
  readonly flag?: NodeFlag
}

export interface WorkspaceTabs {
  readonly tabs: readonly WorkspaceTab[]
  readonly active: number
}

export const SINGLE_WORKSPACE_TAB: WorkspaceTabs = { tabs: [{ id: 0 }], active: 0 }

export function workspaceTabGroup(tab: WorkspaceTab): number {
  return tab.flag === 'starred' ? 0 : tab.flag === 'marked' ? 1 : 2
}

/** An unopened destination can reuse an ordinary tab unless history just restored its flag. */
export function tabForNewPlace(state: WorkspaceTabs, restoredParent?: TreeNode): number | undefined {
  if (restoredParent?.starred || restoredParent?.marked) return undefined
  const ordinary = (tab: WorkspaceTab): boolean => !tab.flag && !tab.trash
  if (ordinary(state.tabs[state.active]!)) return state.active
  const index = state.tabs.findIndex(ordinary)
  return index < 0 ? undefined : index
}

export function hasWorkspaceTabColumn(state: WorkspaceTabs): boolean {
  return state.tabs.length > 1 || state.tabs[0]?.flag !== undefined
}

export function groupWorkspaceTabs(
  state: WorkspaceTabs,
  document: Document,
  flags: ReadonlyMap<NodeId, NodeFlag>,
  activeParent: NodeId | null,
  createTabId: () => number,
): WorkspaceTabs {
  if (state.tabs.length === 1 && !flags.size && !state.tabs[0]?.flag) return state
  const missing = new Map(flags)
  let previousGroup = -1
  let changed = false
  const tabs: WorkspaceTab[] = []
  const activeId = state.tabs[state.active]!.id
  state.tabs.forEach((tab, index) => {
    const parent = tab.trash ? undefined : index === state.active ? activeParent : tab.place?.location.currentParentId
    if (index !== state.active && parent != null && !buildNodeIndex(document).has(parent)) {
      changed = true
      return
    }
    const flag = parent == null ? undefined : flags.get(parent)
    if (parent != null) missing.delete(parent)
    let next = tab
    if (flag !== tab.flag) {
      const place = tab.place === undefined ? { id: tab.id } : { id: tab.id, place: tab.place }
      next = flag ? { ...place, flag } : place
    }
    const group = workspaceTabGroup(next)
    changed ||= next !== tab || group < previousGroup
    previousGroup = group
    tabs.push(next)
  })
  if (!changed && !missing.size) return state
  for (const [id, flag] of missing) {
    tabs.push({
      id: createTabId(),
      flag,
      place: {
        location: { currentParentId: id, selectedNodeId: id },
        cursor: 0,
        returnPositions: new ReturnPositions(),
      },
    })
  }
  tabs.sort((left, right) => workspaceTabGroup(left) - workspaceTabGroup(right))
  return { tabs, active: tabs.findIndex((tab) => tab.id === activeId) }
}

/** Opens a tab right after the active one and activates it; the left tab keeps `leaving`. */
export function openWorkspaceTab(
  state: WorkspaceTabs,
  id: number,
  leaving: WorkspaceTabPlace,
  trash = false,
): WorkspaceTabs {
  const tabs = [...state.tabs]
  tabs[state.active] = { ...tabs[state.active]!, place: leaving }
  tabs.splice(state.active + 1, 0, trash ? { id, trash: true } : { id })
  return { tabs, active: state.active + 1 }
}

/**
 * Activates the tab at `index`. Returns the next list and the place to show, or undefined when the
 * tab is already active or does not exist.
 */
export function switchWorkspaceTab(
  state: WorkspaceTabs,
  index: number,
  leaving: WorkspaceTabPlace,
): { readonly tabs: WorkspaceTabs; readonly show: WorkspaceTabPlace } | undefined {
  if (index === state.active || !Number.isInteger(index) || index < 0 || index >= state.tabs.length) return undefined
  const target = state.tabs[index]!
  const tabs = [...state.tabs]
  tabs[state.active] = { ...tabs[state.active]!, place: leaving }
  tabs[index] = target.trash ? { id: target.id, trash: true } : { id: target.id }
  return { tabs: { tabs, active: index }, show: target.place! }
}

/**
 * Whether the tab at `index`, by default the active one, can close: it exists, another tab stays open, and it
 * shows an ordinary place. `Cmd+W`, Close Tab and the close commands all use this rule.
 */
export function canCloseWorkspaceTab(state: WorkspaceTabs, index = state.active): boolean {
  if (state.tabs.length < 2 || !Number.isInteger(index) || index < 0 || index >= state.tabs.length) return false
  return workspaceTabGroup(state.tabs[index]!) === 2
}

/**
 * Closes the tab at `index`. Closing the active tab activates its right neighbor, or its left one at
 * the end, and returns that tab's place to show. A tab that `canCloseWorkspaceTab` refuses stays open.
 */
export function closeWorkspaceTab(
  state: WorkspaceTabs,
  index: number,
): { readonly tabs: WorkspaceTabs; readonly show?: WorkspaceTabPlace } | undefined {
  if (!canCloseWorkspaceTab(state, index)) return undefined
  const tabs = state.tabs.filter((_, position) => position !== index)
  if (index !== state.active) return { tabs: { tabs, active: index < state.active ? state.active - 1 : state.active } }

  const active = Math.min(index, tabs.length - 1)
  const show = tabs[active]!.place!
  const target = tabs[active]!
  tabs[active] = target.trash ? { id: target.id, trash: true } : { id: target.id }
  return { tabs: { tabs, active }, show }
}

/**
 * The tabs as the document file keeps them (`docs/PRODUCT.md` §27.1), or undefined for a single
 * tab, which the saved location alone describes.
 */
export function persistedWorkspaceTabs(state: WorkspaceTabs): PersistedWorkspaceTabs | undefined {
  if (state.tabs.length === 1 && !state.tabs[0]!.trash) return undefined
  const seen = new Set<NodeId | null>()
  const duplicates = new Set<NodeId | null>()
  for (const { place } of state.tabs) {
    if (!place) continue
    const parent = place.location.currentParentId
    if (seen.has(parent)) duplicates.add(parent)
    seen.add(parent)
  }
  const ordered = state.tabs
    .filter(({ place }) => place?.leftOrder !== undefined && duplicates.has(place.location.currentParentId))
    .sort((a, b) => a.place!.leftOrder! - b.place!.leftOrder!)
  const ranks = new Map(ordered.map((tab, rank) => [tab.id, rank]))
  const list = state.tabs.map(({ id, place, trash }, index): PersistedWorkspaceTab => {
    const kind = trash ? { trash } : {}
    if (index === state.active || place === undefined) return kind
    // Rounded and kept non-negative as the active tab's row position is, so the save validators accept it.
    const rowTop = place.rowTop === undefined ? {} : { selectedRowTop: Math.max(0, Math.round(place.rowTop)) }
    const leftOrder = ranks.get(id)
    return { ...kind, location: place.location, ...rowTop, ...(leftOrder === undefined ? {} : { leftOrder }) }
  })
  return { active: state.active, list }
}

/**
 * The tabs a launch reopens from the document file. Tab ids restart at 0; every tab begins without Back
 * positions and with the caret at the start of the text (`docs/PRODUCT.md` §16.1).
 */
export function restoredWorkspaceTabs(saved: PersistedWorkspaceTabs): WorkspaceTabs {
  const tabs = saved.list.map(({ location, selectedRowTop, leftOrder, trash }, id): WorkspaceTab => {
    const kind = trash ? { trash } : {}
    if (id === saved.active || location === undefined) return { id, ...kind }
    const shown = { location, ...(selectedRowTop === undefined ? {} : { rowTop: selectedRowTop }) }
    return {
      id,
      ...kind,
      place: {
        ...shown,
        ...(leftOrder === undefined ? {} : { leftOrder }),
        cursor: 0,
        returnPositions: new ReturnPositions(),
      },
    }
  })
  return { tabs, active: saved.active }
}

/** Moves a tab to another position; the same tab stays active. */
export function moveWorkspaceTab(state: WorkspaceTabs, from: number, to: number): WorkspaceTabs {
  const count = state.tabs.length
  if (from === to || ![from, to].every((index) => Number.isInteger(index) && index >= 0 && index < count)) return state
  if (workspaceTabGroup(state.tabs[from]!) !== workspaceTabGroup(state.tabs[to]!)) return state
  const activeId = state.tabs[state.active]!.id
  const tabs = [...state.tabs]
  const [moved] = tabs.splice(from, 1)
  tabs.splice(to, 0, moved!)
  return { tabs, active: tabs.findIndex(({ id }) => id === activeId) }
}

/**
 * The most recently active inactive tab whose place matches; undefined when none does. A place without
 * `leftOrder` counts as older than every stamped place, and the first of equally old places wins.
 */
export function recentWorkspacePlace(
  state: WorkspaceTabs,
  matches: (place: WorkspaceTabPlace) => boolean,
): number | undefined {
  let found: { readonly index: number; readonly order: number } | undefined
  state.tabs.forEach(({ place, trash }, index) => {
    if (trash || place === undefined || !matches(place)) return
    const order = place.leftOrder ?? -1
    if (found === undefined || order > found.order) found = { index, order }
  })
  return found?.index
}

/** The live notes location belongs to the active tab only when that tab displays notes. */
function matchingNotesTab(
  state: WorkspaceTabs,
  current: Location | undefined,
  matches: (location: Location) => boolean,
): number | undefined {
  if (current && !state.tabs[state.active]!.trash && matches(current)) return state.active
  return recentWorkspacePlace(state, (place) => matches(place.location))
}

export function workspaceRootTab(state: WorkspaceTabs, document: Document, current: Location): number | undefined {
  return matchingNotesTab(state, current, (location) => showsTreeRoot({ document, location }))
}

/** Level changes and history need an inactive destination. Search can stay in the current tab. */
export function workspaceTabForParent(
  state: WorkspaceTabs,
  parent: NodeId | null,
  current?: Location,
): number | undefined {
  return matchingNotesTab(state, current, (location) => location.currentParentId === parent)
}

/** A leaf's own open tab takes priority over its parent, even after removal of the leaf's flag. */
export function searchResultDestination(
  { node, parent }: LocatedNode,
  current: Location,
  tabs?: WorkspaceTabs,
): { location: Location; tab: number | undefined } {
  const own = tabs && workspaceTabForParent(tabs, node.id, current)
  if (node.children.length > 0 || own !== undefined)
    return { location: { currentParentId: node.id, selectedNodeId: node.id }, tab: own }

  const currentParentId = parent?.id ?? null
  return {
    location: { currentParentId, selectedNodeId: node.id },
    tab: tabs && workspaceTabForParent(tabs, currentParentId, current),
  }
}

/** The next or previous tab, wrapping at both ends. */
export function steppedWorkspaceTab(state: WorkspaceTabs, direction: 'next' | 'previous'): number {
  const count = state.tabs.length
  return (state.active + (direction === 'next' ? 1 : count - 1)) % count
}

/** `Cmd+1`…`Cmd+8` select a tab by position and `Cmd+9` the last tab; a missing tab gives undefined. */
export function workspaceTabForDigit(state: WorkspaceTabs, digit: number): number | undefined {
  if (!Number.isInteger(digit) || digit < 1 || digit > 9) return undefined
  const index = digit === 9 ? state.tabs.length - 1 : digit - 1
  return index < state.tabs.length ? index : undefined
}

/**
 * The tab a Vim `gt` or `gT` selects: without a count the next or previous tab, wrapping; `{N}gt` tab N;
 * `{N}gT` N tabs back, wrapping. A count past the last tab gives undefined.
 */
export function workspaceTabForVim(state: WorkspaceTabs, key: 't' | 'T', count?: number): number | undefined {
  if (count === undefined) return steppedWorkspaceTab(state, key === 't' ? 'next' : 'previous')
  const tabs = state.tabs.length
  if (key === 'T') return (((state.active - count) % tabs) + tabs) % tabs
  return count >= 1 && count <= tabs ? count - 1 : undefined
}

export type WorkspaceTabTitle = { readonly kind: 'root' } | { readonly kind: 'text'; readonly text: string }

/** What a tab shows as its title (`docs/PRODUCT.md` §27.4). */
export function workspaceTabTitle(
  document: Document,
  place: { readonly currentParentId: NodeId | null },
): WorkspaceTabTitle {
  if (place.currentParentId === null) return { kind: 'root' }
  const found = locateNode(document, place.currentParentId)
  // A tab whose parent was deleted shows the top level when it is activated, so it is titled that way.
  if (found === undefined) return { kind: 'root' }
  const text = found.node.text.trim()
  return { kind: 'text', text: text === '' ? 'Untitled' : text }
}
