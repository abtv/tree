import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkReleaseNoteRange } from './check-release-notes.mts'
import { packageVersion } from './release-version.mts'
import { createValidationSnapshot } from './validation-snapshot.mts'

// These show windows on the real desktop, so they run last and only with --free-desktop.
const desktop = [
  ['test:e2e', 'runtime', '--', '--config=config/testing/playwright.system.config.ts'],
  ['test:perf', 'runtime', '--', '--project=electron'],
] as const
// Every local suite except mutation testing. GitHub runs no macOS functional tests, so this is their only gate.
const steps = [
  ['check', 'all'],
  ['test:browser:linux', 'browser'],
  ['audit', 'runtime', '--', '--audit-level=high'],
  ['test:smoke:electron', 'runtime'],
  ['test:smoke:linux', 'runtime'],
  ['test:e2e', 'runtime'],
  ['test:e2e:linux', 'runtime'],
  ['test:e2e:memory', 'runtime'],
  ['test:property', 'runtime'],
  ['test:performance', 'runtime'],
  ...desktop,
] as const
const about = ['test:e2e', '--', 'e2e/electron/about-window.spec.ts']
const report = '.scratch/release/checks.json'

export function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

export function identity(cwd: string) {
  const branch = git(cwd, 'branch', '--show-current')
  if (!branch || git(cwd, 'rev-parse', '--show-prefix')) throw new Error('Use a branch at the repository root')
  if (git(cwd, 'diff', '--cached', '--name-only', 'HEAD')) throw new Error('Preserve staged changes and stop')
  const base = git(cwd, 'rev-parse', '--verify', 'refs/remotes/origin/main')
  const environment = [process.platform, process.arch, process.version, process.env.npm_config_user_agent].join('/')
  const { head, digest } = createValidationSnapshot({ rootDirectory: cwd })
  return { branch, base, head, environment, digest }
}

type Snapshot = ReturnType<typeof identity>
type Result = { input: string; status: 'running' | 'passed' | 'failed'; at: string }
type Report = {
  source: Snapshot
  keys: ReturnType<typeof inputs>
  results: Record<string, Result>
  candidate?: { version: string; digest: string; ready: boolean }
}

export function saveReport(cwd: string, data: Report) {
  mkdirSync(join(cwd, '.scratch/release'), { recursive: true })
  const path = join(cwd, report)
  const temp = path + '.' + randomUUID()
  writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
  renameSync(temp, path)
}

function readReport(cwd: string): Report {
  return JSON.parse(readFileSync(join(cwd, report), 'utf8'))
}

function inputs(cwd: string, source: Snapshot) {
  const docs = ['docs/*.md', 'README.md']
  const digest = (exclude: string[]) => createValidationSnapshot({ rootDirectory: cwd, exclude }).digest
  return {
    all: source.digest,
    browser: digest(docs),
    runtime: digest([...docs, 'src/*.browser.test.ts', 'src/*.browser.test.tsx']),
  }
}

function sameContext(a: Snapshot, b: Snapshot) {
  return a.branch === b.branch && a.base === b.base && a.head === b.head && a.environment === b.environment
}

export function assertCurrent(cwd: string, expected: Snapshot) {
  const now = identity(cwd)
  if (!sameContext(now, expected) || now.digest !== expected.digest) throw new Error('Release inputs changed')
}

function requireResults({ source, keys, results }: Report) {
  if (results?.notes?.status !== 'passed' || results.notes.input !== source.base + '..' + source.head)
    throw new Error('Missing check: release notes')
  if (keys?.all !== source.digest) throw new Error('Missing check: source snapshot')
  for (const [name, scope, ...args] of steps) {
    const result = results[[name, ...args].join(' ')]
    if (result?.status !== 'passed' || !keys[scope] || result.input !== keys[scope])
      throw new Error(`Missing check: ${name}`)
  }
}

export function checkedSource(cwd: string) {
  const data = readReport(cwd)
  assertCurrent(cwd, data.source)
  requireResults(data)
  const keys = inputs(cwd, data.source)
  if (keys.browser !== data.keys.browser || keys.runtime !== data.keys.runtime)
    throw new Error('Release inputs changed')
  return data
}

export function checkedCandidate(cwd: string) {
  const data = readReport(cwd)
  if (!data.candidate) throw new Error('No prepared candidate')
  requireResults(data)
  const expected = { ...data.source, digest: data.candidate.digest }
  assertCurrent(cwd, expected)
  const texts = ['package.json', 'package-lock.json'].map((path) => readFileSync(join(cwd, path), 'utf8'))
  if (packageVersion(texts).version !== data.candidate.version) throw new Error('Candidate version changed')
  return { data, expected, candidate: data.candidate }
}

function run(cwd: string, args: string[]) {
  // Only the desktop steps, which select it themselves, can use the real desktop.
  const env: NodeJS.ProcessEnv = { ...process.env, TREE_E2E_VISIBLE: '0' }
  delete env.PWDEBUG
  const result = spawnSync('npm', ['run', ...args], { cwd, stdio: 'inherit', env })
  if (result.error) console.error(result.error.message)
  return result.status === 0
}

export function checkRelease(cwd: string, args: string[], execute = run, notes = checkReleaseNoteRange) {
  if (args.length === 1 && args[0] === '--candidate') {
    const { data, expected, candidate } = checkedCandidate(cwd)
    candidate.ready = false
    saveReport(cwd, data)
    if (!execute(cwd, about)) throw new Error('Candidate version check failed')
    assertCurrent(cwd, expected)
    candidate.ready = true
    saveReport(cwd, data)
    console.log(`Version ${candidate.version} checked. Awaiting owner approval. ${expected.digest}`)
    return
  }

  if (args.some((arg) => !['--resume', '--free-desktop'].includes(arg)))
    throw new Error('Usage: npm run check:release -- [--resume] [--free-desktop] | --candidate')
  const source = identity(cwd)
  const previous = args.includes('--resume') && existsSync(join(cwd, report)) ? readReport(cwd) : undefined
  const results = previous && sameContext(previous.source, source) ? previous.results : {}
  const keys = inputs(cwd, source)
  const data = { source, keys, results }
  results.notes = { input: source.base + '..' + source.head, status: 'running', at: new Date().toISOString() }
  saveReport(cwd, data)
  const violations = notes(source.base, source.head, cwd)
  results.notes.status = violations.length ? 'failed' : 'passed'
  saveReport(cwd, data)
  if (violations.length) throw new Error(violations.join('\n'))

  let built = false
  for (const step of steps) {
    const [name, scope, ...extra] = step
    const command = [name, ...extra]
    const key = command.join(' ')
    const input = keys[scope]
    if (results[key]?.status === 'passed' && results[key].input === input) {
      console.log(`Reusing npm run ${key}`)
      continue
    }
    if (desktop.some((item) => item === step) && !args.includes('--free-desktop'))
      throw new Error('Desktop checks pending. On a free Mac run npm run check:release -- --resume --free-desktop')

    // Smoke consumes out/. A resumed run may follow a different build in the same checkout.
    if (name === 'test:smoke:electron' && !built && !execute(cwd, ['build'])) throw new Error('Rebuild failed')
    const result: Result = { input, status: 'running', at: new Date().toISOString() }
    results[key] = result
    saveReport(cwd, data)
    const passed = execute(cwd, command)
    assertCurrent(cwd, source)
    result.status = passed ? 'passed' : 'failed'
    saveReport(cwd, data)
    if (!passed) throw new Error(`Failed: npm run ${key}`)
    if (name === 'check') built = true
  }
  console.log('Release checks passed. No version edits or commits.')
}

if (import.meta.main) {
  try {
    if (process.platform !== 'darwin') throw new Error('Release checks require macOS')
    checkRelease(process.cwd(), process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
