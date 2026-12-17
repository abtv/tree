import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { quickSuite, samples, selectQuickTests } from './quick-test-scope.mts'
import { quickOptions, runChanged } from './test-changed.mts'

const empty = { unit: [], browser: [], electron: [], gaps: [] }
const command = 'src/renderer/use-command-panel.ts'
const hook = 'src/renderer/use-command-panel.test.tsx'
const integration = 'src/renderer/App.command-panel.test.tsx'
const component = 'src/renderer/command-panel.browser.test.tsx'
const spec = 'e2e/electron/external-drop.spec.ts'

afterEach(() => {
  vi.unstubAllEnvs()
})

it('finds the pending-colon regression through the app harness and adds the real editor only once', () => {
  const files = new Set([command, hook, component, integration, 'src/renderer/App.test.tsx'])

  const result = selectQuickTests([command], files, vi.fn())

  expect(result).toEqual({ ...empty, unit: [integration, hook], browser: [component] })
  expect(selectQuickTests([command, hook, component], files, vi.fn())).toEqual(result)
})

it('checks image focus and pointer styles in Chromium and builds Electron only for the drop boundary', () => {
  const css = 'src/renderer/styles.css'
  const drop = 'src/renderer/external-drop.ts'
  const unit = 'src/renderer/styles.test.ts'
  const browser = ['active-line', 'image-preview', 'pointer-cursor'].map(
    (name) => 'src/renderer/' + name + '.browser.test.tsx',
  )
  const files = new Set([css, drop, unit, ...browser, spec])

  expect(selectQuickTests([css], files, vi.fn())).toEqual({ ...empty, unit: [unit], browser })
  expect(selectQuickTests([drop], files, vi.fn())).toEqual({ ...empty, electron: [spec] })
})

it('uses colocated rule and property tests without pulling in dependent apps or serial performance guards', () => {
  const source = 'src/domain/emoji-completion.ts'
  const unit = ['src/domain/emoji-completion.property.test.ts', 'src/domain/emoji-completion.test.ts']
  const files = new Set([
    source,
    ...unit,
    'src/domain/emoji-completion.performance.test.ts',
    'src/renderer/App.test.tsx',
  ])
  const read = vi.fn()

  const result = selectQuickTests([source], files, read)

  expect(result).toEqual({ ...empty, unit })
  expect(read).not.toHaveBeenCalled()
})

it('includes split store suites and follows shortcut dispatch through the app and Search', () => {
  const store = 'src/application/editor-store.ts'
  const split = 'src/application/editor-store-archive-view.test.ts'
  const profile = 'src/renderer/shortcut-profile.ts'
  const shortcuts = [
    'src/renderer/App.command-shortcuts.test.tsx',
    'src/renderer/GlobalSearchPopup.test.tsx',
    'src/renderer/editor-input-handlers.shortcuts.test.ts',
  ]
  const files = new Set([store, split, profile, ...shortcuts, 'src/application/editor-storehouse.test.ts'])

  const result = selectQuickTests([store, profile], files, vi.fn())

  expect(result).toEqual({ ...empty, unit: [split, ...shortcuts] })
})

it('finds direct relative imports for unpaired files without matching comments, other folders or Electron fixtures', () => {
  const css = 'src/workspace/styles.css'
  const helper = 'scripts/linux/helper.mts'
  const styleTest = 'src/renderer/styles.test.ts'
  const helperTest = 'scripts/linux/example.test.mts'
  const files = new Set([css, helper, styleTest, helperTest, hook, spec])
  const read = (file: string) => {
    if (file === styleTest) return "import styles from '../workspace/styles.css?raw'"
    if (file === helperTest) return "import { helper } from './helper.mts'"
    if (file === hook) return "import styles from './styles.css'\n// import '../workspace/styles.css'"
    throw new Error(file)
  }

  const result = selectQuickTests([css, helper], files, read)

  expect(result).toEqual({ ...empty, unit: [helperTest, styleTest] })
})

it('keeps every named development sample tied to real sources and runnable tests', () => {
  for (const { sources, tests } of samples) {
    for (const source of sources) {
      expect(
        ['.ts', '.tsx', '.css'].some((extension) => existsSync(source + extension)),
        source,
      ).toBe(true)
    }
    for (const test of tests) {
      expect(existsSync(test), test).toBe(true)
      expect(quickSuite(test), test).toBeDefined()
    }
  }
})

it('reports deleted sources, missing samples and unsupported suites even alongside selected checks', () => {
  const others = [
    'src/removed.ts',
    'src/test/setup.ts',
    'src/domain/emoji-completion.performance.test.ts',
    'e2e/smoke/app.spec.ts',
    'e2e/electron/clipboard.spec.ts',
    'e2e/electron/shortcut.spec.ts',
    'e2e/electron/shared-application-memory.spec.ts',
    'e2e/electron/fixtures.ts',
  ]
  const files = new Set([command, hook, integration, spec, ...others.slice(1)])

  const result = selectQuickTests([command, spec, ...others], files, vi.fn())

  expect(result).toEqual({
    unit: [integration, hook],
    browser: [],
    electron: [spec],
    gaps: [...others, component].sort(),
  })
})

it('previews staged, unstaged, deleted and untracked changes from Git without starting any suite', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'tree-quick-checks-'))
  const git = (...args: string[]) => execFileSync('git', args, { cwd })
  const write = (file: string, value = '') => writeFileSync(join(cwd, file), value)
  const cli = fileURLToPath(new URL('./test-changed.mts', import.meta.url))
  const preview = (...args: string[]) =>
    execFileSync(process.execPath, [cli, '--quick', '--list', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' })

  try {
    mkdirSync(join(cwd, 'src'))
    git('init', '--quiet')
    write('.gitignore', 'src/ignored.test.ts\n')
    write('src/a.ts')
    write('src/a.test.ts')
    write('src/b.test.ts')
    write('src/old.ts')
    git('add', '.')
    git('-c', 'user.email=tests@example.com', '-c', 'user.name=Tests', 'commit', '--quiet', '-m', 'fixture')
    expect(preview()).toContain('No tests selected')

    write('src/a.ts', 'export const a = 1')
    git('add', 'src/a.ts')
    write('src/b.test.ts', 'throw Error()')
    renameSync(join(cwd, 'src/old.ts'), join(cwd, 'src/new.browser.test.tsx'))
    symlinkSync('b.test.ts', join(cwd, 'src/link.test.ts'))
    write('src/ignored.test.ts')
    const log = preview('--only-changed=HEAD')

    expect(log).toContain('npm test -- src/a.test.ts src/b.test.ts')
    expect(log).toContain('npm run test:browser -- src/new.browser.test.tsx')
    expect(log).toContain('No quick check for "src/old.ts"')
    expect(log).toContain('No quick check for "src/link.test.ts"')
    expect(log).not.toContain('ignored.test.ts')
    expect(preview('src/a.ts')).not.toContain('src/b.test.ts')
    expect(() => preview('--only-changed=unknown-commit')).toThrow()
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

it('accepts explicit repository paths and refuses unsafe or ambiguous quick options', () => {
  expect(quickOptions(['--list', './src/a.ts'])).toEqual({ files: ['src/a.ts'], list: true, base: 'HEAD' })
  for (const args of [
    ['--config=config/testing/playwright.system.config.ts'],
    ['--headed'],
    ['../other'],
    ['/tmp/x'],
    ['--only-changed='],
    ['--only-changed=HEAD', 'src/a.ts'],
  ]) {
    expect(() => quickOptions(args)).toThrow()
  }
})

it('prints the plan without running it and signals an empty or incomplete run', () => {
  const run = vi.fn(() => 0)
  const log = vi.fn()
  const select = () => ({ ...empty, unit: [hook], gaps: ['unknown.ts'] })

  expect(runChanged(['--quick', '--list'], run, select, log)).toBe(0)
  expect(log).toHaveBeenCalledWith('npm test -- ' + hook)
  expect(runChanged(['--quick'], run, () => empty, log)).toBe(2)
  expect(run).not.toHaveBeenCalled()

  expect(runChanged(['--quick'], run, select, log)).toBe(2)
  expect(run).toHaveBeenCalledTimes(1)
})

it('runs only selected suites in order, never inherits desktop access, and stops at the first failure', () => {
  vi.stubEnv('TREE_E2E_VISIBLE', '1')
  vi.stubEnv('PWDEBUG', '1')
  const select = () => ({ ...empty, unit: [hook], browser: [component], electron: [spec] })
  const commands: string[][] = []
  const run = (bin: string, args: string[], env: NodeJS.ProcessEnv) => {
    expect(env.TREE_E2E_VISIBLE).toBe('0')
    expect(env.PWDEBUG).toBeUndefined()
    commands.push([bin, ...args])
    return 0
  }

  expect(runChanged(['--quick'], run, select, vi.fn())).toBe(0)
  expect(commands).toEqual([
    ['npm', 'test', '--', hook],
    ['npm', 'run', 'test:browser', '--', component],
    ['npm', 'run', 'test:e2e', '--', 'e2e/electron/external-drop\\.spec\\.ts$'],
  ])
  expect(process.env.TREE_E2E_VISIBLE).toBe('1')

  const fail = vi.fn(() => 7)
  expect(runChanged(['--quick'], fail, select, vi.fn())).toBe(7)
  expect(fail).toHaveBeenCalledTimes(1)
})

it('preserves Playwright changed filtering, builds for execution and skips the build on discovery', () => {
  const run = vi.fn(() => 3)
  const filters = ['--only-changed=HEAD~1', spec]

  expect(runChanged(filters, run)).toBe(3)
  expect(run).toHaveBeenCalledWith('npm', ['run', 'test:e2e', '--', '--only-changed=HEAD', ...filters], process.env)

  expect(runChanged([...filters, '--list'], run)).toBe(3)
  expect(run).toHaveBeenLastCalledWith(
    process.execPath,
    [
      expect.stringContaining('playwright/test/cli.js'),
      'test',
      '-c',
      'config/testing/playwright.config.ts',
      '--only-changed=HEAD',
      ...filters,
      '--list',
    ],
    process.env,
  )
  expect(run).toHaveBeenCalledTimes(2)
})
