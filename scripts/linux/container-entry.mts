import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const SMOKE_BUDGET_MS = 30_000
const SMOKE_KILL_TIMEOUT_MS = SMOKE_BUDGET_MS + 5_000

function command(executable: string, args: string[], suite?: 'smoke' | 'browser') {
  const smoke = suite === 'smoke'
  const started = performance.now()
  const result = spawnSync(executable, args, {
    stdio: 'inherit',
    ...(suite
      ? {
          env: { ...process.env, CI: '1' },
          timeout: smoke ? SMOKE_KILL_TIMEOUT_MS : 600_000,
          killSignal: 'SIGKILL' as const,
        }
      : {}),
  })
  if (result.error) console.error(`${executable} ${args.join(' ')}: ${result.error.message}`)
  if (smoke) {
    const elapsed = performance.now() - started
    console.log(`${args.at(-1)} including runner startup and cleanup: ${(elapsed / 1000).toFixed(2)}s`)
    if (elapsed > SMOKE_BUDGET_MS) {
      console.error(`Linux smoke exceeded the ${SMOKE_BUDGET_MS / 1000}-second budget`)
      return 1
    }
  }
  return result.error ? 1 : (result.status ?? 1)
}

export function run(args: string[]) {
  if (args.length !== 1 || !['smoke', 'electron', 'memory', 'browser'].includes(args[0]!))
    throw new Error('The Linux test container accepts only smoke, electron, memory or browser')

  if (args[0] === 'browser') return command('npm', ['run', 'test:browser'], 'browser')

  if (args[0] === 'electron' || args[0] === 'memory') {
    const build = command('npm', ['run', 'build'])
    if (build !== 0) return build
    const result = spawnSync(
      'xvfb-run',
      [
        '--auto-servernum',
        'npx',
        '--no-install',
        'playwright',
        'test',
        '-c',
        `config/testing/playwright.${args[0] === 'memory' ? 'memory' : 'linux'}.config.ts`,
      ],
      {
        stdio: 'inherit',
        env: { ...process.env, CI: '1' },
        timeout: 15 * 60_000,
        killSignal: 'SIGKILL',
      },
    )
    if (result.error) console.error(result.error.message)
    return result.error ? 1 : (result.status ?? 1)
  }

  const build = command('npm', ['run', 'build'])
  if (build !== 0) return build
  // On a hard timeout descendants remain isolated here; exiting this container's PID 1
  // after the bounded invocation destroys all remaining processes before --rm.
  return command('xvfb-run', ['--auto-servernum', 'npm', 'run', 'test:smoke:electron'], 'smoke')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = run(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
