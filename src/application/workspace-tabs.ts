import {
  locateNode,
  type Document,
  type Location,
  type NodeId,
  type PersistedWorkspaceTab,
  type PersistedWorkspaceTabs,
} from '../domain/document'
import type { AgendaNotebook } from './agenda-notebook'
import type { KeywordViewState } from './keyword-view'
import { ReturnPositions } from './return-positions'

/** Where an inactive workspace tab stands (`docs/PRODUCT.md` §27.3); the active tab shows the editor snapshot. */
export interface WorkspaceTabPlace {
  readonly location: Location
  readonly cursor: number
  readonly agendaNotebook?: AgendaNotebook
  /** Search-opened keyword views stay in their tab and reopen after a restart. The tab's location remains its Tree origin. */
  readonly keyword?: {
    readonly view: KeywordViewState
    readonly selectedNodeId: NodeId
    readonly cursor: number
    readonly rowTop: number | undefined
  }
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
  readonly place?: WorkspaceTabPlace
  /** A pinned tab does not close until it is unpinned (`docs/PRODUCT.md` §27.5). Absent means not pinned. */
  readonly pinned?: true
}

export interface WorkspaceTabs {
  readonly tabs: readonly WorkspaceTab[]
  readonly active: number
}

export const SINGLE_WORKSPACE_TAB: WorkspaceTabs = { tabs: [{ id: 0 }], active: 0 }

/** Opens a tab right after the active one and activates it; the left tab keeps `leaving`. */
export function openWorkspaceTab(state: WorkspaceTabs, id: number, leaving: WorkspaceTabPlace): WorkspaceTabs {
  const tabs = [...state.tabs]
  tabs[state.active] = leftWorkspaceTab(tabs[state.active]!, leaving)
  tabs.splice(state.active + 1, 0, { id })
  return { tabs, active: state.active + 1 }
}

/** The tab as an inactive tab that keeps `place`; its pin stays. */
function leftWorkspaceTab(tab: WorkspaceTab, place: WorkspaceTabPlace): WorkspaceTab {
  return { id: tab.id, place, ...(tab.pinned === true ? { pinned: true as const } : {}) }
}

/** The tab as the active tab, which has no stored place; its pin stays. */
function enteredWorkspaceTab(tab: WorkspaceTab): WorkspaceTab {
  return { id: tab.id, ...(tab.pinned === true ? { pinned: true as const } : {}) }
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
  tabs[state.active] = leftWorkspaceTab(tabs[state.active]!, leaving)
  tabs[index] = enteredWorkspaceTab(target)
  return { tabs: { tabs, active: index }, show: target.place! }
}

/**
 * Whether the tab at `index`, by default the active one, can close: it exists, another tab stays open, and it
 * is not pinned (`docs/PRODUCT.md` §27.1, §27.5). `Cmd+W`, Close Tab and the close commands all use this rule.
 */
export function canCloseWorkspaceTab(state: WorkspaceTabs, index = state.active): boolean {
  if (state.tabs.length < 2 || !Number.isInteger(index) || index < 0 || index >= state.tabs.length) return false
  return state.tabs[index]!.pinned !== true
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
  tabs[active] = enteredWorkspaceTab(tabs[active]!)
  return { tabs: { tabs, active }, show }
}

/** Pins the tab at `index`, or unpins it when it is pinned. A missing tab gives the same state. */
export function toggleWorkspaceTabPin(state: WorkspaceTabs, index: number): WorkspaceTabs {
  if (!Number.isInteger(index) || index < 0 || index >= state.tabs.length) return state
  const tabs = [...state.tabs]
  const tab = tabs[index]!
  const place = tab.place === undefined ? {} : { place: tab.place }
  tabs[index] = tab.pinned === true ? { id: tab.id, ...place } : { id: tab.id, ...place, pinned: true }
  return { tabs, active: state.active }
}

/**
 * The tabs as the document file keeps them (`docs/PRODUCT.md` §27.1), or undefined for a single unpinned
 * Tree tab, which the saved location alone describes. A tab in Agenda keeps the Tree place Agenda was opened from,
 * which `agendaOrigin` gives; its Agenda day is not kept. A tab in a keyword view that Search opened keeps its
 * origin and the keyword; the view's rows and selection are not kept. `active` names what the active tab shows
 * beyond the saved location.
 */
export function persistedWorkspaceTabs(
  state: WorkspaceTabs,
  active: Pick<PersistedWorkspaceTab, 'agenda' | 'keyword'>,
  agendaOrigin: (notebook: AgendaNotebook) => Location,
): PersistedWorkspaceTabs | undefined {
  const activeView = active.agenda === true || active.keyword !== undefined
  if (state.tabs.length === 1 && state.tabs[0]!.pinned !== true && !activeView) return undefined
  const list = state.tabs.map(({ place, pinned }, index): PersistedWorkspaceTab => {
    const pin = pinned === true ? { pinned: true as const } : {}
    if (index === state.active) return { ...active, ...pin }
    if (place === undefined) return pin
    if (place.agendaNotebook !== undefined)
      return { location: agendaOrigin(place.agendaNotebook), agenda: true, ...pin }
    // Rounded and kept non-negative as the active tab's row position is, so the save validators accept it.
    const rowTop = place.rowTop === undefined ? {} : { selectedRowTop: Math.max(0, Math.round(place.rowTop)) }
    const keyword = place.keyword === undefined ? {} : { keyword: place.keyword.view.label }
    return { location: place.location, ...rowTop, ...keyword, ...pin }
  })
  return { active: state.active, list }
}

/**
 * The tabs a launch reopens from the document file. Tab ids restart at 0; every tab begins without Back
 * positions and with the caret at the start of the text (`docs/PRODUCT.md` §16.1). `agendaPlace` gives the
 * Agenda that a tab which showed Agenda opens with, from its saved Tree origin. `keywordPlace` gives the keyword
 * view a tab reopens, or undefined when the document no longer has its keyword; the tab then shows its origin.
 */
export function restoredWorkspaceTabs(
  saved: PersistedWorkspaceTabs,
  agendaPlace: (origin: Location) => Pick<WorkspaceTabPlace, 'location' | 'agendaNotebook'>,
  keywordPlace: (origin: Location, keyword: string) => WorkspaceTabPlace['keyword'],
): WorkspaceTabs {
  const tabs = saved.list.map(({ location, selectedRowTop, agenda, keyword, pinned }, id): WorkspaceTab => {
    const pin = pinned === true ? { pinned: true as const } : {}
    if (id === saved.active || location === undefined) return { id, ...pin }
    const view = keyword === undefined ? undefined : keywordPlace(location, keyword)
    const shown =
      agenda === true
        ? agendaPlace(location)
        : {
            location,
            ...(selectedRowTop === undefined ? {} : { rowTop: selectedRowTop }),
            ...(view === undefined ? {} : { keyword: view }),
          }
    return { id, place: { ...shown, cursor: 0, returnPositions: new ReturnPositions() }, ...pin }
  })
  return { tabs, active: saved.active }
}

/** Moves a tab to another position; the same tab stays active. */
export function moveWorkspaceTab(state: WorkspaceTabs, from: number, to: number): WorkspaceTabs {
  const count = state.tabs.length
  if (from === to || ![from, to].every((index) => Number.isInteger(index) && index >= 0 && index < count)) return state
  const activeId = state.tabs[state.active]!.id
  const tabs = [...state.tabs]
  const [moved] = tabs.splice(from, 1)
  tabs.splice(to, 0, moved!)
  return { tabs, active: tabs.findIndex(({ id }) => id === activeId) }
}

/**
 * The most recently active inactive tab that shows Agenda, or any other view when `agenda` is false
 * (`docs/PRODUCT.md` §23.1); undefined when no inactive tab matches. A place without `leftOrder`
 * counts as older than every stamped place, and the first of equally old places wins.
 */
export function recentWorkspaceTab(state: WorkspaceTabs, agenda: boolean): number | undefined {
  return recentWorkspacePlace(state, (place) => (place.agendaNotebook !== undefined) === agenda)
}

export function recentWorkspacePlace(
  state: WorkspaceTabs,
  matches: (place: WorkspaceTabPlace) => boolean,
): number | undefined {
  let found: { readonly index: number; readonly order: number } | undefined
  state.tabs.forEach(({ place }, index) => {
    if (place === undefined || !matches(place)) return
    const order = place.leftOrder ?? -1
    if (found === undefined || order > found.order) found = { index, order }
  })
  return found?.index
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

/** The digit of the shortcut hint a tab shows: 1…8 by position and 9 for the last tab; other tabs show none. */
export function workspaceTabShortcutDigit(index: number, count: number): number | undefined {
  if (index < 8) return index + 1
  return index === count - 1 ? 9 : undefined
}

export type WorkspaceTabTitle =
  { readonly kind: 'root' } | { readonly kind: 'agenda' } | { readonly kind: 'text'; readonly text: string }

/** What a tab shows as its title (`docs/PRODUCT.md` §27.4). */
export function workspaceTabTitle(
  document: Document,
  place: {
    readonly currentParentId: NodeId | null
    readonly agenda: boolean
    readonly keywordLabel?: string | undefined
  },
): WorkspaceTabTitle {
  if (place.agenda) return { kind: 'agenda' }
  if (place.keywordLabel !== undefined) return { kind: 'text', text: place.keywordLabel }
  if (place.currentParentId === null) return { kind: 'root' }
  const found = locateNode(document, place.currentParentId)
  // A tab whose parent was deleted shows the top level when it is activated, so it is titled that way.
  if (found === undefined) return { kind: 'root' }
  const text = found.node.text.trim()
  return { kind: 'text', text: text === '' ? 'Untitled' : text }
}
