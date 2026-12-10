import {
  canCloseWorkspaceTab,
  steppedWorkspaceTab,
  workspaceTabForDigit,
  workspaceTabForVim,
  type WorkspaceTabs,
} from '../application/workspace-tabs'
import type { WorkspaceTabCommand } from '../application/command-registry'
import type { VimPendingCommand } from './vim-keyboard-types'
import type { ShortcutProfile } from './shortcut-profile'

/**
 * A workspace tab request from a key, a menu item or the tab column (`docs/PRODUCT.md` §27). `sidebar` hides
 * or shows the tab column (§27.4).
 */
export type WorkspaceTabAction = 'close' | 'pin' | 'sidebar' | { readonly select: number }

/**
 * The action of a menu or command panel tab command. Close, the previous/next commands and the sidebar
 * command need two tabs, as their disabled menu items do, and Close also an unpinned active tab; otherwise
 * they give undefined.
 */
export function workspaceTabCommandAction(
  command: WorkspaceTabCommand,
  tabs: WorkspaceTabs,
): WorkspaceTabAction | undefined {
  if (command === 'toggle-pin-tab') return 'pin'
  if (tabs.tabs.length < 2) return undefined
  if (command === 'toggle-sidebar') return 'sidebar'
  if (command === 'close-tab') return canCloseWorkspaceTab(tabs) ? 'close' : undefined
  return { select: steppedWorkspaceTab(tabs, command === 'next-tab' ? 'next' : 'previous') }
}

export interface WorkspaceTabKeyEvent {
  readonly key: string
  readonly code: string
  readonly metaKey: boolean
  readonly ctrlKey: boolean
  readonly shiftKey: boolean
  readonly altKey: boolean
  readonly isComposing: boolean
  getModifierState?: ((key: 'AltGraph') => boolean) | undefined
}

/**
 * The direction of a next or previous tab shortcut (`docs/PRODUCT.md` §27.2): `Ctrl+Tab`, `Cmd+Shift+]` and
 * their `Shift` or `[` counterparts. Undefined for any other key.
 */
export function workspaceTabStep(
  event: WorkspaceTabKeyEvent,
  shortcuts: Pick<ShortcutProfile, 'isPrimary'>,
): 'next' | 'previous' | undefined {
  if (event.isComposing || event.altKey) return undefined
  if (event.key === 'Tab' && event.ctrlKey && !event.metaKey) return event.shiftKey ? 'previous' : 'next'
  if (!shortcuts.isPrimary(event) || !event.shiftKey) return undefined
  if (event.code === 'BracketLeft') return 'previous'
  if (event.code === 'BracketRight') return 'next'
  return undefined
}

/**
 * The action of an application shortcut (`docs/PRODUCT.md` §27.1, §27.2, §27.4), or undefined when the key
 * is not a tab shortcut. `Cmd+1`…`Cmd+9` for a missing tab give undefined, so the key keeps its other use, and
 * so does `Ctrl+Cmd+S` with one tab.
 */
export function workspaceTabShortcut(
  event: WorkspaceTabKeyEvent,
  shortcuts: Pick<ShortcutProfile, 'isPrimary'>,
  tabs: WorkspaceTabs,
): WorkspaceTabAction | undefined {
  const step = workspaceTabStep(event, shortcuts)
  if (step !== undefined) return { select: steppedWorkspaceTab(tabs, step) }
  if (isSidebarShortcut(event)) return tabs.tabs.length > 1 ? 'sidebar' : undefined
  if (event.isComposing || event.altKey || event.shiftKey || !shortcuts.isPrimary(event)) return undefined
  const key = event.key.toLowerCase()
  if (key === 'w') return 'close'
  const digit = /^Digit([1-9])$/.exec(event.code)?.[1]
  if (digit === undefined) return undefined
  const index = workspaceTabForDigit(tabs, Number(digit))
  return index === undefined ? undefined : { select: index }
}

/**
 * `Ctrl+Cmd+S`, the macOS shortcut that hides or shows a sidebar (`docs/PRODUCT.md` §27.4). A layout without
 * Latin letters, such as Russian, reports another character, so the physical S key counts there, as macOS
 * key equivalents do.
 */
function isSidebarShortcut(event: WorkspaceTabKeyEvent): boolean {
  if (!event.metaKey || !event.ctrlKey || event.shiftKey || event.altKey || event.isComposing) return false
  const key = event.key.toLowerCase()
  return key === 's' || (!/^[a-z]$/.test(key) && event.code === 'KeyS')
}

/**
 * Whether a Normal-mode key completes Vim's `gt` or `gT` (`docs/PRODUCT.md` §27.2): a plain `t` or `T`
 * after a pending `g` without an operator. Returns the selected tab, `null` for a consumed key that
 * selects nothing, or undefined when the key is not a tab command.
 */
export function workspaceTabVimCommand(
  event: Pick<WorkspaceTabKeyEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'isComposing'>,
  pending: VimPendingCommand | undefined,
  tabs: WorkspaceTabs,
): number | null | undefined {
  if (event.key !== 't' && event.key !== 'T') return undefined
  if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return undefined
  if (pending?.prefix !== 'g' || pending.operator !== undefined) return undefined
  const count = pending.count === '' ? undefined : Number(pending.count)
  return workspaceTabForVim(tabs, event.key, count) ?? null
}
