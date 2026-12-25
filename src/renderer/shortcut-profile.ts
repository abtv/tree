/**
 * The macOS modifier conventions for keyboard and pointer shortcuts: Cmd is the primary modifier
 * (`docs/ARCHITECTURE.md` §8). The profile is a module constant that callers receive, so no key event
 * allocates or reads global state.
 */

/** The modifier state a primary-shortcut test reads. */
export interface ShortcutModifierEvent {
  metaKey: boolean
  ctrlKey: boolean
}

/** A shortcut as data: the key, whether Shift joins the primary modifier, and whether Control replaces it. */
export interface ShortcutLabelSource {
  key: string
  shift?: boolean
  control?: boolean
}

export interface ShortcutProfile {
  /** The `key` value of a keydown that presses the primary modifier alone. */
  readonly bareModifierKey: 'Meta'
  /** The `code` of the left primary-modifier key, which marks link-open mode. */
  readonly leftModifierCode: 'MetaLeft'
  /** Whether the event carries the primary modifier, Cmd. */
  isPrimary(event: ShortcutModifierEvent): boolean
  /**
   * Whether Ctrl is held: Ctrl is never the primary modifier. Text-key handlers that leave Ctrl combinations to native
   * behavior bail out on it.
   */
  hasNonPrimaryCtrl(event: ShortcutModifierEvent): boolean
  /** Whether a press with this event is the context-menu gesture, Ctrl+click. */
  isContextMenuClick(event: { ctrlKey: boolean }): boolean
  /** Whether the event carries the word-motion modifier, Option. */
  isWordMotion(event: { altKey: boolean; ctrlKey: boolean }): boolean
  /** The command-panel label of a shortcut. */
  format(shortcut: ShortcutLabelSource): string
}

export const APPLE_SHORTCUTS: ShortcutProfile = {
  bareModifierKey: 'Meta',
  leftModifierCode: 'MetaLeft',
  isPrimary: (event) => event.metaKey,
  hasNonPrimaryCtrl: (event) => event.ctrlKey,
  isContextMenuClick: (event) => event.ctrlKey,
  isWordMotion: (event) => event.altKey,
  // Modifiers in the macOS order: Shift, then Control or Command.
  format: (shortcut) =>
    `${shortcut.shift === true ? '⇧' : ''}${shortcut.control ? '⌃' : '⌘'}${shortcut.key.toUpperCase()}`,
}

/** The keydown parts that `matchesShortcut` reads. */
export interface ShortcutKeyEvent extends ShortcutModifierEvent {
  key: string
  code: string
  shiftKey: boolean
  altKey: boolean
}

/** The macOS text-system Ctrl bindings that move the caret: line edges, characters, lines and page. */
const APPLE_CTRL_CARET_KEYS: ReadonlySet<string> = new Set(['a', 'b', 'e', 'f', 'n', 'p', 'v'])

/** Whether macOS moves the caret of a text field for this key by itself, as it does for an arrow key. */
export function isNativeCtrlCaretKey(event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }) {
  return event.ctrlKey && !event.metaKey && !event.altKey && APPLE_CTRL_CARET_KEYS.has(event.key.toLowerCase())
}

/** Shared by desktop text sizing, image zoom and menus that keep their current selection. */
export function isZoomShortcut(profile: ShortcutProfile, event: KeyboardEvent): boolean {
  return (
    !event.isComposing &&
    !event.altKey &&
    profile.isPrimary(event) &&
    !profile.hasNonPrimaryCtrl(event) &&
    ['+', '=', '-'].includes(event.key)
  )
}

/**
 * Whether a keydown presses a primary-modifier shortcut with exactly its Shift and without Option (Alt). The
 * reported character decides when it is a Latin letter, so a layout such as Dvorak keeps its own letters. Only when
 * the layout reports another character does a letter shortcut match by its physical key.
 */
export function matchesShortcut(
  profile: ShortcutProfile,
  event: ShortcutKeyEvent,
  shortcut: ShortcutLabelSource,
): boolean {
  if (shortcut.control === true) return false
  if (!profile.isPrimary(event) || profile.hasNonPrimaryCtrl(event)) return false
  if (event.shiftKey !== (shortcut.shift === true) || event.altKey) return false
  const key = shortcut.key.toLowerCase()
  const pressed = event.key.toLowerCase()
  if (pressed === key) return true

  return /^[a-z]$/.test(key) && !/^[a-z]$/.test(pressed) && event.code === `Key${key.toUpperCase()}`
}
