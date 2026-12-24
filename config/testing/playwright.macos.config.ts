import { defineConfig } from '@playwright/test'
import regression from './playwright.config'
import { desktopOnlyTag, linuxFiles, linuxTag, specPattern } from './electron-platforms'

// A local run of this config still shares the developer's desktop. No workflow runs it since ADR 0053;
// on a disposable Actions Mac it could show tagged windows without opting the entire run into observation.
const nativeDesktop = process.env['GITHUB_ACTIONS'] === 'true'
const allowDesktop = nativeDesktop || process.env['TREE_E2E_VISIBLE'] === '1'

export default defineConfig({
  ...regression,
  projects: regression.projects!.map((project) => ({
    ...project,
    testIgnore: [
      ...(Array.isArray(project.testIgnore) ? project.testIgnore : project.testIgnore ? [project.testIgnore] : []),
      specPattern(linuxFiles),
    ],
    grepInvert: allowDesktop ? linuxTag : [linuxTag, desktopOnlyTag],
    metadata: { nativeDesktop },
  })),
})
