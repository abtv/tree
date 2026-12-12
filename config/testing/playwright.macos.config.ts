import { defineConfig } from '@playwright/test'
import regression from './playwright.config'
import { linuxFiles, linuxTag, nativeFocusTag, specPattern } from './electron-platforms'

// A local run of this config still shares the developer's desktop. Only the hosted
// macOS shards can show tagged windows without opting the entire run into observation.
const nativeFocusCI = process.env['GITHUB_ACTIONS'] === 'true'
const allowFocus = nativeFocusCI || process.env['TREE_E2E_VISIBLE'] === '1'

export default defineConfig({
  ...regression,
  projects: regression.projects!.map((project) => ({
    ...project,
    testIgnore: [
      ...(Array.isArray(project.testIgnore) ? project.testIgnore : project.testIgnore ? [project.testIgnore] : []),
      specPattern(linuxFiles),
    ],
    grepInvert: allowFocus ? linuxTag : [linuxTag, nativeFocusTag],
    metadata: { nativeFocusCI },
  })),
})
