import { describe, expect, it } from 'vitest'
import { APPLE_SHORTCUTS, isNativeCtrlCaretKey, matchesShortcut } from './shortcut-profile'

interface Flags {
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
}

const allFlagCombinations: Flags[] = Array.from({ length: 16 }, (_, bits) => ({
  metaKey: (bits & 1) !== 0,
  ctrlKey: (bits & 2) !== 0,
  altKey: (bits & 4) !== 0,
  shiftKey: (bits & 8) !== 0,
}))

describe('apple shortcut profile', () => {
  it.each(allFlagCombinations)('treats the primary modifier as metaKey for %o', (flags) => {
    expect(APPLE_SHORTCUTS.isPrimary(flags)).toBe(flags.metaKey)
  })

  it.each(allFlagCombinations)('reports any Ctrl as non-primary for %o', (flags) => {
    expect(APPLE_SHORTCUTS.hasNonPrimaryCtrl(flags)).toBe(flags.ctrlKey)
  })

  it('names Cmd keys and the Ctrl context-menu click', () => {
    expect(APPLE_SHORTCUTS.bareModifierKey).toBe('Meta')
    expect(APPLE_SHORTCUTS.leftModifierCode).toBe('MetaLeft')
    expect(APPLE_SHORTCUTS.isContextMenuClick({ ctrlKey: true })).toBe(true)
    expect(APPLE_SHORTCUTS.isContextMenuClick({ ctrlKey: false })).toBe(false)
  })

  it('takes word motion from Option alone', () => {
    expect(APPLE_SHORTCUTS.isWordMotion({ altKey: true, ctrlKey: false })).toBe(true)
    expect(APPLE_SHORTCUTS.isWordMotion({ altKey: false, ctrlKey: true })).toBe(false)
  })

  it('formats shortcut labels with the Command symbol', () => {
    expect(APPLE_SHORTCUTS.format({ key: 'Q' })).toBe('⌘Q')
    expect(APPLE_SHORTCUTS.format({ key: 'p', shift: true })).toBe('⇧⌘P')
  })

  // @requirement PRODUCT.md §20.2.30
  it.each([{ key: 'L', control: true }])('rejects Cmd+$key when the shortcut requires Control', (shortcut) => {
    const event = {
      key: shortcut.key.toLowerCase(),
      code: `Key${shortcut.key}`,
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
    }

    expect(matchesShortcut(APPLE_SHORTCUTS, event, shortcut)).toBe(false)
  })

  it('matches a Cmd shortcut only with exactly its Shift and without Option or Ctrl', () => {
    const press = (flags: Partial<Flags & { key: string }>) => ({
      key: 'f',
      code: 'KeyF',
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      ...flags,
    })

    expect(matchesShortcut(APPLE_SHORTCUTS, press({}), { key: 'f' })).toBe(true)
    expect(matchesShortcut(APPLE_SHORTCUTS, press({ shiftKey: true, key: 'F' }), { key: 'f', shift: true })).toBe(true)
    expect(matchesShortcut(APPLE_SHORTCUTS, press({ shiftKey: true, key: 'F' }), { key: 'f' })).toBe(false)
    expect(matchesShortcut(APPLE_SHORTCUTS, press({}), { key: 'f', shift: true })).toBe(false)
    expect(matchesShortcut(APPLE_SHORTCUTS, press({ altKey: true }), { key: 'f' })).toBe(false)
    expect(matchesShortcut(APPLE_SHORTCUTS, press({ ctrlKey: true }), { key: 'f' })).toBe(false)
    expect(matchesShortcut(APPLE_SHORTCUTS, press({ metaKey: false }), { key: 'f' })).toBe(false)
  })

  it('lets the layout character decide a letter and falls back to the physical key for a non-Latin character', () => {
    const press = (key: string, code: string) => ({
      key,
      code,
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
    })

    // Dvorak reports its own letter on another physical key.
    expect(matchesShortcut(APPLE_SHORTCUTS, press('f', 'KeyY'), { key: 'f' })).toBe(true)
    expect(matchesShortcut(APPLE_SHORTCUTS, press('u', 'KeyF'), { key: 'f' })).toBe(false)
    // A Russian layout reports Cyrillic, so the physical key decides.
    expect(matchesShortcut(APPLE_SHORTCUTS, press('а', 'KeyF'), { key: 'f' })).toBe(true)
    expect(matchesShortcut(APPLE_SHORTCUTS, press('а', 'KeyG'), { key: 'f' })).toBe(false)
    // A shortcut on a non-letter key matches only its character.
    expect(matchesShortcut(APPLE_SHORTCUTS, press('.', 'Period'), { key: '.' })).toBe(true)
    expect(matchesShortcut(APPLE_SHORTCUTS, press('ю', 'Period'), { key: '.' })).toBe(false)
  })

  // @requirement PRODUCT.md §20.2.30
  it('labels the line-number shortcut with Control', () => {
    expect(APPLE_SHORTCUTS.format({ key: 'l', control: true })).toBe('⌃L')
  })

  it('names the Control keys that move the caret of a text field by themselves', () => {
    const press = (key: string, flags = {}) => ({ key, ctrlKey: true, metaKey: false, altKey: false, ...flags })

    for (const key of ['a', 'b', 'e', 'f', 'n', 'p', 'v']) expect(isNativeCtrlCaretKey(press(key)), key).toBe(true)

    // Shift extends the selection with the same keys.
    expect(isNativeCtrlCaretKey(press('N'))).toBe(true)
    expect(isNativeCtrlCaretKey(press('c'))).toBe(false)
    expect(isNativeCtrlCaretKey(press('ArrowDown'))).toBe(false)
    expect(isNativeCtrlCaretKey(press('n', { ctrlKey: false }))).toBe(false)
    expect(isNativeCtrlCaretKey(press('n', { metaKey: true }))).toBe(false)
    expect(isNativeCtrlCaretKey(press('n', { altKey: true }))).toBe(false)
  })
})
