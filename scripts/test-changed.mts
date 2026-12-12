import { execFileSync, spawnSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { selectQuickTests } from './quick-test-scope.mts'

function git(args: string[]) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: 'pipe' })
}

const paths = (output: string) => output.split('\0').filter(Boolean)

function changedFiles(base: string) {
  const revision = git(['rev-parse', '--verify', '--end-of-options', base + '^{commit}']).trim()
  const tracked = paths(git(['diff', '--name-only', '--no-renames', '-z', revision, '--']))
  const untracked = paths(git(['ls-files', '--others', '--exclude-standard', '-z']))
  return [...new Set([...tracked, ...untracked])].sort()
}

export function quickOptions(args: string[]) {
  let base: string | undefined
  let list = false
  const files: string[] = []
  for (const arg of args) {
    if (arg === '--list') list = true
    else if (arg.startsWith('--only-changed=') && base === undefined) base = arg.slice('--only-changed='.length)
    else if (arg.startsWith('-') || !arg || posix.isAbsolute(arg) || arg.split('/').includes('..')) {
      throw new Error('Expected --quick [--list] [--only-changed=<commit> | repository paths]')
    } else files.push(posix.normalize(arg))
  }
  if (base === '' || (base !== undefined && files.length))
    throw new Error('Use either --only-changed=<commit> or paths')
  return { list, base: base ?? 'HEAD', files }
}

function plan(options: ReturnType<typeof quickOptions>) {
  const changes = options.files.length ? options.files : changedFiles(options.base)
  const files = paths(
    git(['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', 'src', 'scripts', 'e2e/electron']),
  ).filter((file) => lstatSync(file, { throwIfNoEntry: false })?.isFile())
  const inputs = changes.filter((path) => !path.endsWith('.md'))
  return selectQuickTests(inputs, new Set(files), (file) => readFileSync(file, 'utf8'))
}

function execute(command: string, args: string[], env: NodeJS.ProcessEnv) {
  const result = spawnSync(command, args, { stdio: 'inherit', env })
  if (result.error) throw result.error
  return result.status ?? 1
}

export function runChanged(args: string[], run = execute, select = plan, log = console.log) {
  if (!args.includes('--quick')) {
    const forwarded = ['--only-changed=HEAD', ...args]
    // Playwright loads specs on discovery. It only needs the compiled app to execute them.
    if (args.includes('--list')) {
      const cli = fileURLToPath(import.meta.resolve('@playwright/test/cli'))
      return run(
        process.execPath,
        [cli, 'test', '-c', 'config/testing/playwright.config.ts', ...forwarded],
        process.env,
      )
    }
    return run('npm', ['run', 'test:e2e', '--', ...forwarded], process.env)
  }

  const started = performance.now()
  const options = quickOptions(args.filter((arg) => arg !== '--quick'))
  const { unit, browser, electron, gaps } = select(options)
  const commands: string[][] = []
  if (unit.length) commands.push(['test', '--', ...unit])
  if (browser.length) commands.push(['run', 'test:browser', '--', ...browser])
  if (electron.length)
    commands.push(['run', 'test:e2e', '--', ...electron.map((file) => file.replaceAll('.', '\\.') + '$')])

  log('Quick feedback only. Full validation requirements still apply (docs/DEVELOPMENT.md §9).')
  if (electron.length) log('Hidden Electron only. Native desktop cases are excluded.')
  for (const file of gaps) log('No quick check for ' + JSON.stringify(file))
  if (gaps.length) log('Selection incomplete. Check the paths above separately before relying on the result.')
  if (!commands.length) log('No tests selected. No checks ran. Pass source paths or --only-changed=<commit>.')
  for (const cmd of commands) log('npm ' + cmd.map((arg) => (arg.includes('\\') ? "'" + arg + "'" : arg)).join(' '))
  if (options.list) return 0

  const env: NodeJS.ProcessEnv = { ...process.env, TREE_E2E_VISIBLE: '0' }
  delete env.PWDEBUG
  for (const command of commands) {
    const status = run('npm', command, env)
    if (status !== 0) return status
  }
  if (commands.length) log('Quick checks finished in ' + ((performance.now() - started) / 1000).toFixed(1) + 's.')
  return commands.length && !gaps.length ? 0 : 2
}

if (import.meta.main) {
  try {
    process.exitCode = runChanged(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
