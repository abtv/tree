import type { VimMode } from './vim-editing'
import type { VimCommandState } from './vim-command-state'

/**
 * A standalone Shift, lock key, or input-method intermediate event is not a Vim command key.
 * Keep a pending command intact until the actual key arrives, even before compositionstart.
 */
export function isNeutralKeydown(key: string): boolean {
  return (
    key === 'Shift' ||
    key === 'CapsLock' ||
    key === 'NumLock' ||
    key === 'ScrollLock' ||
    key === 'Fn' ||
    key === 'FnLock' ||
    key === 'AltGraph' ||
    key === 'Dead' ||
    key === 'Compose' ||
    key === 'Process' ||
    key === 'Unidentified'
  )
}

/** A digit that is not awaited has no command, so it does not reset the desired column either. */
export function isIgnoredDigit(key: string): boolean {
  return /^[1-9]$/u.test(key)
}

/**
 * The keys that edit text or move the caret natively when `Option` or `Cmd` is held. Outside Insert mode such a
 * combination only cancels an unfinished command unless it is an application shortcut (`docs/PRODUCT.md` §20.2.27).
 */
export const NATIVE_KEYS: ReadonlySet<string> = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Enter',
  'Backspace',
  'Delete',
])

/**
 * The Vim command a special key stands for in Normal and character Visual mode (`:help <Left>`,
 * `<S-Right>`, `<Home>`, `<End>`, `<BS>`, `<Space>`, `<Del>`), so these keys reuse the command they name.
 */
function aliasFor(key: string, shiftKey: boolean): string | undefined {
  if (key === 'ArrowLeft') return shiftKey ? 'b' : 'h'
  if (key === 'ArrowRight') return shiftKey ? 'w' : 'l'
  if (key === ' ') return 'l'
  if (key === 'Home') return '0'
  if (key === 'End') return '$'
  if (key === 'Backspace') return 'h'
  if (key === 'Delete') return 'x'
  return undefined
}

/**
 * Return the event to dispatch for a Vim key: an alias event whose `key` is the named command, the
 * original event when no alias applies. Awaited characters and keys after a prefix keep the original
 * key, so `f` followed by an arrow still cancels instead of finding `h`.
 */
export function aliasVimKeyEvent<E extends { key: string; shiftKey: boolean }>(
  event: E,
  mode: VimMode | undefined,
  state: VimCommandState | undefined,
): E {
  if (mode !== 'normal' && mode !== 'visual') return event
  const alias = aliasFor(event.key, event.shiftKey)
  if (alias === undefined || state === undefined) return event
  const pending = state.pending
  if (pending?.awaiting !== undefined) return event
  // After a prefix (`g`, `z`, or a text-object `i`/`a`) a special key is not a command, so
  // the raw key cancels it as in Vim.
  if (pending?.prefix !== undefined) return event
  if (event.key === 'Delete' && pending?.operator !== undefined) return event
  return Object.create(event, { key: { value: alias, enumerable: true } }) as E
}
