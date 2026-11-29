import { afterEach, expect, it, vi } from 'vitest'

const platform = process.platform

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform })
  vi.resetModules()
})

it.each(['darwin', 'linux'])('isolates the longer Electron budget on %s', async (target) => {
  Object.defineProperty(process, 'platform', { value: target })
  vi.resetModules()

  const { default: electron } = await import('../config/testing/playwright.smoke-electron.config')
  const { default: browser } = await import('../config/testing/playwright.smoke.config')

  expect(electron.timeout).toBe(target === 'darwin' ? 55_000 : 25_000)
  expect(electron.globalTimeout).toBe(target === 'darwin' ? 70_000 : 30_000)
  expect(electron.projects).toEqual([{ name: 'electron' }])
  expect(electron.retries).toBe(0)
  expect(browser.timeout).toBe(25_000)
  expect(browser.globalTimeout).toBe(30_000)
})
