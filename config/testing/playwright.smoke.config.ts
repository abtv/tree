import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: '../../e2e/smoke',
  testMatch: '*.spec.mts',
  outputDir: '../../test-results/smoke',
  workers: 1,
  retries: 0,
  // Hosted macOS startup and restart need more time than the Linux smoke.
  timeout: process.platform === 'darwin' ? 55_000 : 25_000,
  globalTimeout: process.platform === 'darwin' ? 70_000 : 30_000,
  forbidOnly: true,
  reporter: 'list',
  use: { actionTimeout: 3000, navigationTimeout: 5000, trace: 'off', screenshot: 'off', video: 'off' },
  projects: [{ name: 'electron' }],
})
