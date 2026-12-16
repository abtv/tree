/** A key press as the marks pane reads it. */
export interface MarksPaneKeyEvent {
  readonly key: string
  readonly metaKey: boolean
  readonly ctrlKey: boolean
  readonly altKey: boolean
  readonly isComposing: boolean
}

/** An unfinished Vim command in the pane: a typed count and a pending `g`. */
export interface MarksPaneKeyState {
  readonly count: number | undefined
  readonly g: boolean
}

export const MARKS_PANE_IDLE: MarksPaneKeyState = { count: undefined, g: false }

export type MarksPaneKeyAction =
  /** Move the cursor to this item. */
  | { readonly kind: 'move'; readonly index: number }
  /** Open the item under the cursor. */
  | { readonly kind: 'open' }
  /** Open Search. */
  | { readonly kind: 'search' }
  /** Open the command panel. */
  | { readonly kind: 'commands' }
  /** Claim the key and do nothing else, such as a count digit or `Escape`. */
  | { readonly kind: 'none' }
  /** Leave the key to the browser, such as `PageDown`, after it ended an unfinished command. */
  | { readonly kind: 'pass' }

export interface MarksPaneKeyResult {
  readonly action: MarksPaneKeyAction
  readonly state: MarksPaneKeyState
}

// A count beyond any list length still clamps to the last item.
const COUNT_LIMIT = 99_999
const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn'])

/**
 * The marks pane keys (`docs/PRODUCT.md` §27.4). Both editing modes move with the arrows, `Home` and `End`, open the
 * item under the cursor with `Enter` and open Search with `/`; `Tab` does nothing. With Vim editing enabled, `j`, `k`, `gg`, `G` and
 * counts move as in Normal mode, and `:` opens the command panel. Moves stop at the ends of the list. `Escape` only
 * clears an unfinished command, so focus stays in the pane. Undefined leaves the key to the rest of the
 * application, such as a `Cmd` shortcut.
 */
export function marksPaneKey(
  event: MarksPaneKeyEvent,
  state: MarksPaneKeyState,
  context: { readonly vim: boolean; readonly cursor: number; readonly length: number },
): MarksPaneKeyResult | undefined {
  if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return undefined
  const { key } = event
  const done = (action: MarksPaneKeyAction): MarksPaneKeyResult => ({ action, state: MARKS_PANE_IDLE })
  const step = state.count ?? 1
  const move = (index: number): MarksPaneKeyResult =>
    done(
      context.length === 0
        ? { kind: 'none' }
        : { kind: 'move', index: Math.max(0, Math.min(context.length - 1, index)) },
    )

  switch (key) {
    // `Tab` would move focus to an arbitrary control and leave the tree's borrowed focus behind.
    case 'Tab':
    case 'Escape':
    case ' ':
      return done({ kind: 'none' })
    case 'Enter':
      return done({ kind: 'open' })
    case '/':
      return done({ kind: 'search' })
    case 'ArrowDown':
      return move(context.cursor + step)
    case 'ArrowUp':
      return move(context.cursor - step)
    case 'Home':
      return move(0)
    case 'End':
      return move(context.length - 1)
  }
  if (!context.vim) return undefined
  // A modifier on its own, such as the Shift of `G`, keeps the command going. Any other named key ends it.
  if (MODIFIERS.has(key)) return undefined
  if (key.length !== 1) return done({ kind: 'pass' })
  // Vim discards `g` followed by any key but `g`, with the count.
  if (state.g) return key === 'g' ? move((state.count ?? 1) - 1) : done({ kind: 'none' })
  if (/^[1-9]$/.test(key) || (key === '0' && state.count !== undefined)) {
    const count = Math.min(COUNT_LIMIT, (state.count ?? 0) * 10 + Number(key))
    return { action: { kind: 'none' }, state: { count, g: false } }
  }
  switch (key) {
    case 'j':
      return move(context.cursor + step)
    case 'k':
      return move(context.cursor - step)
    case 'G':
      return move(state.count === undefined ? context.length - 1 : state.count - 1)
    case 'g':
      return { action: { kind: 'none' }, state: { count: state.count, g: true } }
    case ':':
      return done({ kind: 'commands' })
    default:
      // Any other key ends an unfinished command, as an unknown command does in Vim.
      return done({ kind: 'none' })
  }
}
