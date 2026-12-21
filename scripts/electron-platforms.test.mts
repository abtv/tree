import { spawnSync } from 'node:child_process'
import { basename } from 'node:path'
import { expect, it } from 'vitest'
import { linuxFiles, sharedClipboardTag, sharedFiles } from '../config/testing/electron-platforms.ts'
import { quickSuite } from './quick-test-scope.mts'

interface Spec {
  title: string
  tags: string[]
  file: string
  line: number
  tests: { expectedStatus: string }[]
}
interface Suite {
  title: string
  suites?: Suite[]
  specs?: Spec[]
}
interface Case extends Spec {
  key: string
}

function discover(config: string, mode: 'hidden' | 'visible' | 'ci' = 'hidden', shard?: 1 | 2 | 'focus'): Case[] {
  // --list loads the real configuration and parameterized tests without running
  // global setup, launching Electron, or touching the system clipboard.
  const result = spawnSync(
    process.execPath,
    [
      'node_modules/@playwright/test/cli.js',
      'test',
      '-c',
      `config/testing/playwright${config}.config.ts`,
      ...(shard === 'focus' ? ['--grep', '@native-focus'] : shard ? [`--shard=${shard}/2`] : []),
      ...(config === '.macos' && typeof shard === 'number' ? ['--grep-invert', '@native-focus'] : []),
      '--list',
      '--reporter=json',
    ],
    {
      encoding: 'utf8',
      timeout: 30_000,
      maxBuffer: 8 * 1024 * 1024,
      env: {
        ...process.env,
        CI: mode === 'ci' ? 'true' : undefined,
        GITHUB_ACTIONS: mode === 'ci' ? 'true' : undefined,
        TREE_E2E_VISIBLE: mode === 'visible' ? '1' : undefined,
      },
    },
  )

  expect(result.error).toBeUndefined()
  expect(result.status, result.stderr).toBe(0)
  const report = JSON.parse(result.stdout) as {
    config: { projects: { metadata: { nativeDesktop?: boolean } }[] }
    suites: Suite[]
    errors: unknown[]
  }
  expect(report.errors).toEqual([])
  for (const project of report.config.projects) {
    expect(project.metadata.nativeDesktop === true).toBe(
      config === '.system' ||
        (mode === 'ci' && (config === '.macos' || (config === '.linux' && process.platform === 'linux'))),
    )
  }
  const cases: Case[] = []
  const visit = (suite: Suite, parents: string[]) => {
    const path = [...parents, suite.title]
    for (const spec of suite.specs ?? []) {
      expect(spec.tests).toHaveLength(1)
      expect(spec.tests[0]!.expectedStatus).toBe('passed')
      cases.push({
        ...spec,
        tags: spec.tags.map((tag) => `@${tag}`),
        key: JSON.stringify([spec.file, ...path, spec.title]),
      })
    }
    for (const child of suite.suites ?? []) visit(child, path)
  }
  for (const suite of report.suites) visit(suite, [])
  expect(cases.length).toBeGreaterThan(0)
  expect(new Set(cases.map(({ key }) => key)).size).toBe(cases.length)
  return cases
}

it('allocates every discovered Electron case with only the declared platform overlap', () => {
  const hidden = discover('')
  expect(hidden.filter((spec) => basename(spec.file) === 'shortcut.spec.ts')).toEqual([])
  const visible = discover('', 'visible')
  const hiddenFiles = new Set(hidden.map((spec) => basename(spec.file)))
  for (const file of new Set(visible.map((spec) => basename(spec.file)))) {
    expect(quickSuite('e2e/electron/' + file) === 'electron', file).toBe(hiddenFiles.has(file))
  }
  const system = discover('.system')
  const linux = discover('.linux', 'ci')
  const macos = discover('.macos', 'ci')
  const keys = (cases: Case[]) => new Set(cases.map(({ key }) => key))
  const linuxKeys = keys(linux)
  const macosKeys = keys(macos)
  const first = discover('.linux', 'ci', 1)
  const second = discover('.linux', 'ci', 2)

  expect(first.length + second.length).toBe(linux.length)
  expect(keys([...first, ...second])).toEqual(linuxKeys)
  for (const spec of system) expect(macosKeys.has(spec.key), spec.key).toBe(true)

  // These tests transfer real desktop focus. The quit-confirmation case in the same file stays hidden on Linux.
  const needsFocus = (spec: Case) => spec.tags.includes('@native-focus')
  const nativeFocus = visible.filter(needsFocus)

  const serial = discover('.macos', 'ci', 'focus')
  const parallel = [...discover('.macos', 'ci', 1), ...discover('.macos', 'ci', 2)]

  expect(nativeFocus).toHaveLength(3)
  expect(keys(serial)).toEqual(keys(nativeFocus))
  expect(parallel.filter(needsFocus)).toEqual([])
  expect(parallel.length + serial.length).toBe(macos.length)
  expect(keys([...parallel, ...serial])).toEqual(macosKeys)
  expect(hidden.filter(needsFocus)).toEqual([])
  const needsDesktop = (spec: Case) =>
    needsFocus(spec) || spec.tags.includes('@native-clipboard') || spec.tags.includes('@native-shortcut')
  const usesBoth = (spec: Case) => spec.tags.includes('@clipboard-pixels')
  expect(system.filter((spec) => spec.tags.includes('@native-shortcut'))).toHaveLength(3)
  expect(system.some((spec) => spec.tags.includes('@native-clipboard'))).toBe(true)
  expect(system.some(usesBoth)).toBe(true)
  expect(keys(discover('.macos'))).toEqual(keys(macos.filter((spec) => !needsDesktop(spec))))
  for (const spec of nativeFocus) {
    expect(basename(spec.file)).toBe('selection-interruptions.spec.ts')
    expect(macosKeys.has(spec.key), spec.key).toBe(true)
    expect(linuxKeys.has(spec.key), spec.key).toBe(false)
  }

  // Visible observation omits hidden-only reset probes. Combine by key to preserve both inventories.
  const full = [...new Map([...hidden, ...visible].map((spec) => [spec.key, spec])).values()]
  expect(keys(hidden)).toEqual(keys(full.filter((spec) => !needsDesktop(spec))))
  expect(keys(system)).toEqual(keys(full.filter((spec) => needsDesktop(spec) || usesBoth(spec))))
  expect(keys([...hidden, ...system])).toEqual(keys(full))
  const hiddenKeys = keys(hidden)
  expect(keys(system.filter((spec) => hiddenKeys.has(spec.key)))).toEqual(keys(full.filter(usesBoth)))

  const importDialog = full.filter((spec) => basename(spec.file) === 'notes-import-dialog.spec.ts')
  const importPresentation = importDialog.filter((spec) => spec.tags.includes('@render'))
  expect(importPresentation).toHaveLength(1)
  expect(importDialog.filter((spec) => spec.tags.includes('@boundary'))).toHaveLength(2)
  for (const spec of importDialog) {
    expect(linuxKeys.has(spec.key), spec.key).toBe(spec.tags.includes('@boundary'))
    expect(macosKeys.has(spec.key), spec.key).toBe(spec.tags.includes('@render'))
  }

  const searchPresentation = full.filter(
    (spec) => basename(spec.file) === 'global-search.spec.ts' && spec.title.startsWith('presents separated results'),
  )
  expect(searchPresentation).toHaveLength(2)
  for (const spec of searchPresentation) {
    expect(linuxKeys.has(spec.key), spec.key).toBe(false)
    expect(macosKeys.has(spec.key), spec.key).toBe(true)
  }
  for (const spec of full.filter(
    (spec) => basename(spec.file) === 'global-search.spec.ts' && !searchPresentation.includes(spec),
  )) {
    expect(linuxKeys.has(spec.key), spec.key).toBe(true)
    expect(macosKeys.has(spec.key), spec.key).toBe(false)
  }

  // Both native text-clipboard boundaries must keep both editing modes, even if
  // their human-readable titles change or a selector accidentally matches none.
  for (const tag of ['@shared-clipboard-text', '@shared-clipboard-link']) {
    const selected = full.filter((spec) => spec.tags.includes(tag))
    expect(selected, tag).toHaveLength(2)
    for (const mode of ['vim', 'standard']) {
      expect(
        selected.filter(({ key }) => key.includes(`[${mode} editing]`)),
        `${tag}: ${mode}`,
      ).toHaveLength(1)
    }
    for (const spec of selected) {
      expect(basename(spec.file)).toBe('clipboard.spec.ts')
      expect(linuxKeys.has(spec.key), spec.key).toBe(true)
      expect(macosKeys.has(spec.key), spec.key).toBe(true)
    }
  }

  for (const file of [...linuxFiles, ...sharedFiles]) {
    expect(
      linux.some((spec) => basename(spec.file) === file),
      `Unmatched platform file: ${file}`,
    ).toBe(true)
  }
  expect(new Set([...linuxKeys, ...macosKeys])).toEqual(keys(full))
  const overlap = full.filter(({ key }) => linuxKeys.has(key) && macosKeys.has(key))
  const expectedOverlap = full.filter(
    ({ file, tags }) =>
      (sharedFiles.includes(basename(file)) && !tags.includes('@linux')) ||
      (basename(file) === 'clipboard.spec.ts' && tags.some((tag) => sharedClipboardTag.test(tag))),
  )
  expect(keys(overlap)).toEqual(keys(expectedOverlap))

  // Linux cannot expose a broken macOS activation handler or native Control-key binding.
  for (const [file, title, count] of [
    ['renderer-failures.spec.ts', 'quits when a new window cannot load', 1],
    ['undo-sessions.spec.ts', 'ends the edit session on cursor movement', 2],
    ['vim-counters.spec.ts', 'changes numbers through real keys', 1],
  ] as const) {
    const boundary = overlap.filter((spec) => basename(spec.file) === file)
    expect(boundary, file).toHaveLength(count)
    for (const spec of boundary) expect(spec.title).toContain(title)
  }
  console.info(
    `Electron allocation: ${full.length} total, ${linux.length} Linux (${first.length} + ${second.length}), ` +
      `${macos.length} macOS, ${overlap.length} shared, ${hidden.length} private, ${system.length} system`,
  )
}, 120_000)
