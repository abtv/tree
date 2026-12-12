import { defineConfig } from '@playwright/test'
import { clipboardPixelsTag, desktopOnlyTag } from './electron-platforms'
import regression from './playwright.config'

// Explicit free-desktop run. Only @native-focus windows are shown. Both clipboard paths of
// @clipboard-pixels run, once with local data in regression and once with the native service here.
export default defineConfig({
  ...regression,
  grep: [desktopOnlyTag, clipboardPixelsTag],
  grepInvert: [],
  metadata: { nativeDesktop: true },
  // Only the private run on the capturing Mac compares the pixel baselines (ADR 0039).
  ignoreSnapshots: true,
  workers: 1,
  retries: 0,
})
