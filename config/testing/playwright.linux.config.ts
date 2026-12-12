import { defineConfig } from '@playwright/test'
import regression from './playwright.config'
import {
  linuxFiles,
  linuxTag,
  nativeFocusTag,
  sharedFiles,
  sharedClipboardTag,
  specPattern,
} from './electron-platforms'

export default defineConfig({
  ...regression,
  grepInvert: nativeFocusTag,
  workers: 4,
  retries: 0,
  projects: [
    {
      name: 'linux',
      testMatch: specPattern([...linuxFiles, ...sharedFiles]),
    },
    {
      name: 'linux-functional',
      testIgnore: specPattern([...linuxFiles, ...sharedFiles, 'shared-application-memory.spec.ts']),
      grep: linuxTag,
    },
    {
      name: 'linux-clipboard',
      testMatch: /\/clipboard\.spec\.ts$/,
      // Native image clipboard and pointer selection remain macOS-owned. This overlap
      // exercises real text clipboard ownership through both editor modes.
      grep: sharedClipboardTag,
    },
  ],
})
