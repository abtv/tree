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

/**
 * The Vim command a special key stands for in Normal and character Visual mode (`:help <Left>`,
 * `<S-Right>`, `<Home>`, `<End>`, `<BS>`, `<Del>`), so these keys reuse the command they name.
 */
function aliasFor(key: string, shiftKey: boolean): string | undefined {
  if (key === 'ArrowLeft') return shiftKey ? 'b' : 'h'
  if (key === 'ArrowRight') return shiftKey ? 'w' : 'l'
  if (key === 'Home') return '0'
  if (key === 'End') return '$'
  if (key === 'Backspace') return 'h'
  if (key === 'Delete') return 'x'
  return undefined
}

/**
 * Return the event to dispatch for a Vim key: an alias event whose `key` is the named command, the
 * original event when no alias applies, or `undefined` when the key was consumed here. Awaited
 * characters and keys after a prefix keep the original key, so `f` followed by
 * an arrow still cancels instead of finding `h`. `Delete` while a count is typed removes its last digit,
 * and `Home` ignores a typed count, as in Vim.
 */
export function aliasVimKeyEvent<E extends { key: string; shiftKey: boolean }>(
  event: E,
  mode: VimMode | undefined,
  state: VimCommandState | undefined,
): E | undefined {
  if (mode !== 'normal' && mode !== 'visual') return event
  const alias = aliasFor(event.key, event.shiftKey)
  if (alias === undefined || state === undefined) return event
  const pending = state.pending
  if (pending?.awaiting !== undefined) return event
  // After a prefix (`g`, `z`, a text-object `i`/`a`, or Leader) a special key is not a command, so
  // the raw key cancels it as in Vim.
  if (pending?.prefix !== undefined) return event
  // The count being typed is the motion count once an operator waits, and the command count before.
  const typing = pending?.operator === undefined ? 'count' : 'motionCount'
  if (event.key === 'Delete' && pending !== undefined && pending[typing] !== '') {
    state.pending = { ...pending, [typing]: pending[typing].slice(0, -1) }
    return undefined
  }
  if (event.key === 'Delete' && pending?.operator !== undefined) return event
  if (event.key === 'Home' && pending !== undefined) state.pending = { ...pending, count: '', motionCount: '' }
  return Object.create(event, { key: { value: alias, enumerable: true } }) as E
}
