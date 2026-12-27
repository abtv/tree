import { afterEach, expect, it } from 'vitest'
import { cdp } from 'vitest/browser'
import './test/desktop-layout'

const root = document.documentElement
const setColorScheme = (value: string) =>
  cdp().send('Emulation.setEmulatedMedia', { features: value ? [{ name: 'prefers-color-scheme', value }] : [] })

afterEach(async () => {
  await setColorScheme('')
})

/** Every custom property that the shared and desktop stylesheets give the document. */
async function palette(scheme: 'light' | 'dark'): Promise<Record<string, string>> {
  await setColorScheme(scheme)
  await expect.poll(() => matchMedia(`(prefers-color-scheme: ${scheme})`).matches).toBe(true)
  return Object.fromEntries(
    [...root.computedStyleMap()]
      .filter(([name]) => name.startsWith('--'))
      .map(([name, value]) => [name, String(value)] as const),
  )
}

// A change between Dark and Gray or White can paint a frame while the dark scheme still applies.
// @requirement PRODUCT.md §20.5
it.each(['gray', 'white'])('gives %s one palette under either scheme', async (appearance) => {
  root.dataset.appearance = appearance

  const light = await palette('light')
  const dark = await palette('dark')

  expect(light['--color-text']).toBe('#3d2b5a')
  expect(light['--workspace-match']).toBe('#ffe49b')
  expect(dark).toEqual(light)
})

// @requirement PRODUCT.md §20.5
it.each(['system', 'dark'])('gives %s the dark palette under the dark scheme', async (appearance) => {
  root.dataset.appearance = appearance

  const dark = await palette('dark')

  expect(dark['--color-background']).toBe('#3f3f3f')
  expect(dark['--workspace-match']).toBe('#84662e')
  expect(dark['--workspace-star']).toBe('#f0dfaf')
})
