import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { checkRelease, git } from './check-release.mts'
import { prepareRelease } from './prepare-release.mts'
import { packageVersion } from './release-version.mts'

// Every release step takes several real Git snapshots, so a complete pass exceeds the default 5 s on a loaded machine.
vi.setConfig({ testTimeout: 20_000, hookTimeout: 20_000 })

const fixture = mkdtempSync(join(tmpdir(), 'tree-release-fixture-'))
let cwd: string
const write = (file: string, text: string) => writeFileSync(join(cwd, file), text)
const version = () =>
  packageVersion(['package.json', 'package-lock.json'].map((p) => readFileSync(join(cwd, p), 'utf8'))).version
const full = ['--free-desktop']
const pass = () => true
const notes = () => []

beforeAll(() => {
  cwd = fixture
  git(cwd, 'init', '-q', '-b', 'main')
  git(cwd, 'config', 'user.name', 'Test')
  git(cwd, 'config', 'user.email', 'test@example.invalid')
  git(cwd, 'config', 'commit.gpgSign', 'false')
  mkdirSync(join(cwd, 'src'))
  write('.gitignore', '.scratch/\n')
  write('src/app.ts', 'original')
  write('package.json', JSON.stringify({ version: '1.2.3' }, null, 2) + '\n')
  write(
    'package-lock.json',
    JSON.stringify({ version: '1.2.3', packages: { '': { version: '1.2.3' } } }, null, 2) + '\n',
  )
  git(cwd, 'add', '.')
  git(cwd, 'commit', '-qm', 'fixture')
  git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
  write('src/app.ts', 'corrected')
  write('src/new.ts', 'regression')
  checkRelease(cwd, full, pass, notes)
})

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'tree-release-checks-'))
  cpSync(fixture, cwd, { recursive: true })
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(cwd, { recursive: true, force: true })
})
afterAll(() => rmSync(fixture, { recursive: true, force: true }))

it('stops on a failed check, resumes the missing work and waits for an available desktop', () => {
  const commands: string[] = []
  const record = (_cwd: string, args: string[]) => {
    commands.push(args.join(' '))
    return commands.length !== 2
  }

  expect(() => checkRelease(cwd, [], record, notes)).toThrow('test:browser:linux')
  expect(() => prepareRelease(cwd, ['patch'])).toThrow('Missing check')
  expect(() => checkRelease(cwd, ['--resume'], record, notes)).toThrow('Desktop checks pending')
  expect(() => prepareRelease(cwd, ['patch'])).toThrow('Missing check')
  expect(version()).toBe('1.2.3')

  checkRelease(cwd, ['--resume', ...full], record, notes)

  expect(commands).toEqual([
    'check',
    'test:browser:linux',
    'test:browser:linux',
    'audit -- --audit-level=high',
    'build',
    'test:smoke:electron',
    'test:smoke:linux',
    'test:e2e',
    'test:e2e:linux',
    'test:e2e:memory',
    'test:property',
    'test:performance',
    'test:e2e -- --config=config/testing/playwright.system.config.ts',
    'test:perf -- --project=electron',
  ])
})

it.each(['test:property', 'test:performance', 'test:perf -- --project=electron'])(
  'refuses a version while %s has not passed',
  (key) => {
    const file = '.scratch/release/checks.json'
    const data = JSON.parse(readFileSync(join(cwd, file), 'utf8'))

    data.results[key].status = 'failed'
    write(file, JSON.stringify(data))

    expect(() => prepareRelease(cwd, ['patch'])).toThrow(`Missing check: ${key.split(' ')[0]}`)
    expect(version()).toBe('1.2.3')
  },
)

it.each([
  ['patch', '1.2.4'],
  ['minor', '1.3.0'],
  ['major', '2.0.0'],
] as const)('prepares %s with fixes but no stage, commit, tag or second bump', (bump, expected) => {
  prepareRelease(cwd, [bump])

  expect(version()).toBe(expected)
  expect(() => prepareRelease(cwd, [bump])).toThrow('inputs changed')
  expect(git(cwd, 'diff', '--cached')).toBe('')
  expect(git(cwd, 'rev-list', '--count', 'HEAD')).toBe('1')
  expect(git(cwd, 'tag')).toBe('')
  expect(readFileSync(join(cwd, 'src/app.ts'), 'utf8')).toBe('corrected')
})

it('requires the displayed version check and invalidates approval after an edit', () => {
  const prepared = prepareRelease(cwd, ['minor'])
  expect(() => prepareRelease(cwd, ['verify'])).toThrow('before approval')
  expect(() => checkRelease(cwd, ['--candidate'], () => false)).toThrow('version check failed')
  expect(() => prepareRelease(cwd, ['verify'])).toThrow('before approval')

  checkRelease(cwd, ['--candidate'], (_, args) => args.join(' ') === 'test:e2e -- e2e/electron/about-window.spec.ts')

  expect(prepareRelease(cwd, ['verify'])).toEqual({ ...prepared, ready: true })
  write('src/new.ts', 'changed')
  expect(() => prepareRelease(cwd, ['verify'])).toThrow('inputs changed')
})

it('keeps the candidate launch hidden even when the parent shell requests a visible debugger', () => {
  prepareRelease(cwd, ['patch'])
  const bin = join(cwd, '.git/bin')
  mkdirSync(bin)
  writeFileSync(
    join(bin, 'npm'),
    [
      '#!/bin/sh',
      'test "$*" = "run test:e2e -- e2e/electron/about-window.spec.ts" || exit 1',
      'test "$TREE_E2E_VISIBLE" = "0" || exit 2',
      'test -z "$PWDEBUG"',
    ].join('\n'),
    { mode: 0o755 },
  )
  vi.stubEnv('PATH', bin + ':' + process.env.PATH)
  vi.stubEnv('TREE_E2E_VISIBLE', '1')
  vi.stubEnv('PWDEBUG', '1')

  checkRelease(cwd, ['--candidate'])

  expect(prepareRelease(cwd, ['verify']).ready).toBe(true)
})

it('requires complete evidence even after the About check passed', () => {
  prepareRelease(cwd, ['minor'])
  checkRelease(cwd, ['--candidate'], pass)
  const file = '.scratch/release/checks.json'
  const data = JSON.parse(readFileSync(join(cwd, file), 'utf8'))

  data.results['test:browser:linux'].status = 'failed'
  write(file, JSON.stringify(data))
  expect(() => prepareRelease(cwd, ['verify'])).toThrow('Missing check: test:browser:linux')

  data.results['test:browser:linux'].status = 'passed'
  delete data.results['test:e2e -- --config=config/testing/playwright.system.config.ts']
  write(file, JSON.stringify(data))
  expect(() => checkRelease(cwd, ['--candidate'], pass)).toThrow('Missing check: test:e2e')
  expect(() => prepareRelease(cwd, ['verify'])).toThrow('Missing check: test:e2e')
})

it('keeps the intended version after revalidation', () => {
  prepareRelease(cwd, ['minor'])
  write('src/new.ts', 'changed')

  checkRelease(cwd, full, pass, notes)

  expect(prepareRelease(cwd, ['minor']).version).toBe('1.3.0')
})

it('invalidates only affected groups for a browser test change, including new files', () => {
  write('src/app.browser.test.tsx', 'test')
  const calls: string[] = []

  checkRelease(
    cwd,
    ['--resume'],
    (_, args) => {
      calls.push(args.join(' '))
      return true
    },
    notes,
  )

  expect(calls).toEqual(['check', 'test:browser:linux'])
})

it('rejects stale results after source, branch or index changes', () => {
  git(cwd, 'switch', '-qc', 'other')

  expect(() => prepareRelease(cwd, ['patch'])).toThrow('inputs changed')

  git(cwd, 'switch', '-q', 'main')
  write('src/app.ts', 'edited')
  expect(() => prepareRelease(cwd, ['patch'])).toThrow('inputs changed')
  git(cwd, 'add', 'src/app.ts')
  expect(() => checkRelease(cwd, full, pass, notes)).toThrow('staged')
  expect(version()).toBe('1.2.3')
})

it('preserves independent package edits and rejects invalid choices before writing', () => {
  write('package.json', '{"version":"1.2.3","description":"keep"}')
  checkRelease(cwd, full, pass, notes)

  for (const args of [[], ['--force'], ['minor', '--commit']]) expect(() => prepareRelease(cwd, args)).toThrow('Usage')
  expect(() => prepareRelease(cwd, ['patch'])).toThrow('Unexpected package edits')
  expect(readFileSync(join(cwd, 'package.json'), 'utf8')).toContain('keep')
})

it('blocks a bad release note, a concurrent edit or unsupported commands', () => {
  expect(() => checkRelease(cwd, ['--resume'], pass, () => ['missing note'])).toThrow('missing note')
  expect(() => prepareRelease(cwd, ['patch'])).toThrow('Missing check')
  expect(() => checkRelease(cwd, ['--skip'], pass, notes)).toThrow('Usage')
  expect(() =>
    checkRelease(
      cwd,
      full,
      () => {
        write('src/app.ts', 'new')
        return true
      },
      notes,
    ),
  ).toThrow('inputs changed')

  expect(version()).toBe('1.2.3')
})

it('loads the verification CLI with native Node and refuses missing evidence', () => {
  rmSync(join(cwd, '.scratch/release/checks.json'))
  const cli = new URL('./prepare-release.mts', import.meta.url).pathname
  expect(() => execFileSync(process.execPath, [cli, 'verify'], { cwd, stdio: 'pipe' })).toThrow('checks.json')
  expect(version()).toBe('1.2.3')
})
