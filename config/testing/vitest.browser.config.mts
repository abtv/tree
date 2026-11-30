import { playwright } from '@vitest/browser-playwright'
import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

// The browser tier of docs/DEVELOPMENT.md §8 and docs/decisions/0033-browser-component-test-tier.md: renderer
// components with the real store in headless Chrome, without Electron. Use the installed Chrome on macOS and
// Playwright's full Chromium elsewhere, as config/testing/playwright.web.config.ts does.
const channel = process.platform === 'darwin' ? 'chrome' : 'chromium'

export default defineConfig({
  root: fileURLToPath(new URL('../..', import.meta.url)),
  test: {
    include: ['src/**/*.browser.test.{ts,tsx}'],
    setupFiles: ['src/renderer/test/setup.ts'],
    browser: {
      enabled: true,
      headless: true,
      screenshotFailures: false,
      provider: playwright({ launchOptions: { channel } }),
      instances: [{ browser: 'chromium' }],
    },
  },
})
