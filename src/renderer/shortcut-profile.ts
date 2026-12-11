/**
 * The platform's primary-modifier convention for keyboard and pointer shortcuts. Apple platforms use
 * Cmd where every other platform uses Ctrl (`docs/ARCHITECTURE.md` §8). A profile is a module
 * constant that the composition root injects, so no key event allocates or reads global state.
 */
export type ShortcutPlatform = 'apple' | 'other'

/** The modifier state a primary-shortcut test reads. Test doubles may omit `getModifierState`. */
export interface ShortcutModifierEvent {
  metaKey: boolean
  ctrlKey: boolean
  getModifierState?: ((key: 'AltGraph') => boolean) | undefined
}

/**
 * A shortcut as data: the key, whether Shift joins the primary modifier, whether Control replaces it, and
 * whether Control joins it.
 */
export interface ShortcutLabelSource {
  key: string
  shift?: boolean
  control?: boolean
  withControl?: boolean
}

export interface ShortcutProfile {
  readonly platform: ShortcutPlatform
  /** The `key` value of a keydown that presses the primary modifier alone. */
  readonly bareModifierKey: 'Meta' | 'Control'
  /** The `code` of the left primary-modifier key, which marks link-open mode. */
  readonly leftModifierCode: 'MetaLeft' | 'ControlLeft'
  /** Whether the event carries the primary modifier of this platform. */
  isPrimary(event: ShortcutModifierEvent): boolean
  /**
   * Whether Ctrl is held for a purpose other than the primary modifier: any Ctrl on Apple platforms,
   * Ctrl with Meta or AltGr elsewhere. Text-key handlers that leave Ctrl combinations to native
   * behavior bail out on it.
   */
  hasNonPrimaryCtrl(event: ShortcutModifierEvent): boolean
  /** Whether primary+Left/Right move to the line start/end (Cmd on Apple); elsewhere Home/End do. */
  readonly primaryArrowToLineEdge: boolean
  /** Whether a press with this event is the platform's context-menu gesture (Ctrl+click on macOS). */
  isContextMenuClick(event: { ctrlKey: boolean }): boolean
  /** Whether the event carries the word-motion modifier (Option on Apple platforms, Ctrl elsewhere). */
  isWordMotion(event: { altKey: boolean; ctrlKey: boolean }): boolean
  /** The command-panel label of a shortcut. */
  format(shortcut: ShortcutLabelSource): string
}

export const APPLE_SHORTCUTS: ShortcutProfile = {
  platform: 'apple',
  bareModifierKey: 'Meta',
  leftModifierCode: 'MetaLeft',
  isPrimary: (event) => event.metaKey,
  hasNonPrimaryCtrl: (event) => event.ctrlKey,
  primaryArrowToLineEdge: true,
  isContextMenuClick: (event) => event.ctrlKey,
  isWordMotion: (event) => event.altKey,
  // Modifiers in the macOS order: Control, Shift, Command.
  format: (shortcut) => {
    const modifiers = `${shortcut.withControl === true ? '⌃' : ''}${shortcut.shift === true ? '⇧' : ''}`
    return `${modifiers}${shortcut.control ? '⌃' : '⌘'}${shortcut.key.toUpperCase()}`
  },
}

export const OTHER_SHORTCUTS: ShortcutProfile = {
  platform: 'other',
  bareModifierKey: 'Control',
  leftModifierCode: 'ControlLeft',
  // Windows reports AltGr as Ctrl+Alt; AltGraph state marks that press as character entry.
  isPrimary: (event) => event.ctrlKey && !event.metaKey && event.getModifierState?.('AltGraph') !== true,
  hasNonPrimaryCtrl: (event) => event.ctrlKey && !OTHER_SHORTCUTS.isPrimary(event),
  primaryArrowToLineEdge: false,
  isContextMenuClick: () => false,
  isWordMotion: (event) => event.ctrlKey,
  format: (shortcut) => {
    const modifiers = `${shortcut.withControl === true ? 'Super+' : ''}${shortcut.shift === true ? 'Shift+' : ''}`
    return `Ctrl+${modifiers}${shortcut.key.toUpperCase()}`
  },
}

/**
 * Keys that stay Vim commands under Ctrl in Normal mode (half-page down/up, leave node, redo). The
 * app has no Cmd+D/U/O/R, so they never collide with a primary shortcut (PRODUCT §1.5).
 */
export function isVimCtrlKey(key: string): boolean {
  return ['d', 'u', 'o', 'r'].includes(key.toLowerCase())
}

/** Keys of the application commands that the primary modifier runs; other Ctrl keys stay unmapped. */
export function isMappedPrimaryKey(key: string): boolean {
  return ['a', 'c', 'x', 'v', 'z', 'y', 'e', 'p', 'q', '0', '.', ',', 'enter', 'backspace'].includes(key.toLowerCase())
}

/** The keydown parts that `matchesShortcut` reads. */
export interface ShortcutKeyEvent extends ShortcutModifierEvent {
  key: string
  code: string
  shiftKey: boolean
  altKey: boolean
}

/**
 * Whether a keydown presses a primary-modifier shortcut with exactly its Shift and Option (Alt). The reported
 * character decides when it is a Latin letter, so a layout such as Dvorak keeps its own letters. Only when Option
 * changes the character (`Option+F` gives `ƒ` on macOS) does a letter shortcut match by its physical key.
 */
export function matchesShortcut(
  profile: ShortcutProfile,
  event: ShortcutKeyEvent,
  shortcut: ShortcutLabelSource & { alt?: boolean },
): boolean {
  if (shortcut.control === true || shortcut.withControl === true) return false
  if (!profile.isPrimary(event) || profile.hasNonPrimaryCtrl(event)) return false
  if (event.shiftKey !== (shortcut.shift === true) || event.altKey !== (shortcut.alt === true)) return false
  const key = shortcut.key.toLowerCase()
  const pressed = event.key.toLowerCase()
  if (pressed === key) return true

  return /^[a-z]$/.test(key) && !/^[a-z]$/.test(pressed) && event.code === `Key${key.toUpperCase()}`
}

export function shortcutProfile(platform: ShortcutPlatform): ShortcutProfile {
  return platform === 'apple' ? APPLE_SHORTCUTS : OTHER_SHORTCUTS
}
