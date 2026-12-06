import {
  steppedWorkspaceTab,
  workspaceTabForDigit,
  workspaceTabForVim,
  type WorkspaceTabs,
} from '../application/workspace-tabs'
import type { WorkspaceTabCommand } from '../application/command-registry'
import type { VimPendingCommand } from './vim-keyboard-types'
import type { ShortcutProfile } from './shortcut-profile'

/** A workspace tab request from a key, a menu item or the tab strip (`docs/PRODUCT.md` §27). */
export type WorkspaceTabAction = 'open' | 'close' | 'pin' | { readonly select: number }

/** Whether `Cmd+W` and Close Tab have a tab to close: two tabs are open and the active one is not pinned. */
export function canCloseActiveWorkspaceTab(tabs: WorkspaceTabs): boolean {
  return tabs.tabs.length > 1 && tabs.tabs[tabs.active]?.pinned !== true
}

/**
 * The action of a menu or command panel tab command. Close and the previous/next commands need two tabs,
 * as their disabled menu items do, and Close also an unpinned active tab; otherwise they give undefined.
 */
export function workspaceTabCommandAction(
  command: WorkspaceTabCommand,
  tabs: WorkspaceTabs,
): WorkspaceTabAction | undefined {
  if (command === 'new-tab') return 'open'
  if (command === 'toggle-pin-tab') return 'pin'
  if (tabs.tabs.length < 2) return undefined
  if (command === 'close-tab') return canCloseActiveWorkspaceTab(tabs) ? 'close' : undefined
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
 * The action of an application shortcut (`docs/PRODUCT.md` §27.1, §27.2), or undefined when the key is
 * not a tab shortcut. `Cmd+1`…`Cmd+9` for a missing tab give undefined, so the key keeps its other use.
 */
export function workspaceTabShortcut(
  event: WorkspaceTabKeyEvent,
  shortcuts: Pick<ShortcutProfile, 'isPrimary'>,
  tabs: WorkspaceTabs,
): WorkspaceTabAction | undefined {
  const step = workspaceTabStep(event, shortcuts)
  if (step !== undefined) return { select: steppedWorkspaceTab(tabs, step) }
  if (event.isComposing || event.altKey || event.shiftKey || !shortcuts.isPrimary(event)) return undefined
  const key = event.key.toLowerCase()
  if (key === 't') return 'open'
  if (key === 'w') return 'close'
  const digit = /^Digit([1-9])$/.exec(event.code)?.[1]
  if (digit === undefined) return undefined
  const index = workspaceTabForDigit(tabs, Number(digit))
  return index === undefined ? undefined : { select: index }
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
