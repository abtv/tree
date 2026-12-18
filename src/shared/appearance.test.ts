import { describe, expect, it } from 'vitest'
import {
  appearanceBackgroundColor,
  appearanceColorScheme,
  appearanceThemeSource,
  isAppearancePreference,
} from './appearance'

describe('appearance preference', () => {
  // @requirement PRODUCT.md §20.5
  it.each([
    ['system', 'system', 'light dark'],
    ['light', 'light', 'light'],
    ['dark', 'dark', 'dark'],
    ['gray', 'light', 'light'],
    ['white', 'light', 'light'],
  ] as const)('gives %s the %s native controls and the %s color scheme', (appearance, themeSource, colorScheme) => {
    expect(appearanceThemeSource(appearance)).toBe(themeSource)
    expect(appearanceColorScheme(appearance)).toBe(colorScheme)
  })

  // @requirement PRODUCT.md §20.5
  it('keeps the Gray and White window surfaces whatever the system appearance is', () => {
    for (const dark of [false, true]) {
      expect(appearanceBackgroundColor(dark, 'gray')).toBe('#dddddd')
      expect(appearanceBackgroundColor(dark, 'white')).toBe('#ffffff')
    }
    expect(appearanceBackgroundColor(true, 'system')).toBe('#3f3f3f')
    expect(appearanceBackgroundColor(false, 'system')).toBe('#fbf8f1')
  })

  it('accepts only the five appearance choices', () => {
    for (const value of ['system', 'light', 'dark', 'gray', 'white']) expect(isAppearancePreference(value)).toBe(true)
    for (const value of ['auto', 'Gray', '', undefined, null, 1]) expect(isAppearancePreference(value)).toBe(false)
  })
})
