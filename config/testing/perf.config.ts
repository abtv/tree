import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: '../..',
  testMatch: '**/*.spec.ts',
  outputDir: '../../test-results',
  fullyParallel: false,
  // Release preparation gates on this suite, so a stray .only must not shrink it.
  forbidOnly: true,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  projects: [{ name: 'electron', testDir: '../../perf/electron' }],
})
