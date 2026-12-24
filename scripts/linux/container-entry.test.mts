import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { beforeEach, expect, it, vi } from 'vitest'
import { run } from './container-entry.mts'

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }))
const spawn = vi.mocked(spawnSync)
beforeEach(() => {
  vi.restoreAllMocks()
  spawn.mockReset()
  spawn.mockReturnValue({ status: 0 } as ReturnType<typeof spawnSync>)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

it('rejects arbitrary container commands before starting a child', () => {
  for (const args of [
    [],
    ['sh'],
    ['smoke', '--config=other.ts'],
    ['web'],
    ['electron', 'sh'],
    ['memory', 'sh'],
    ['browser', 'sh'],
  ])
    expect(() => run(args)).toThrow('only smoke, electron, memory or browser')
  expect(spawn).not.toHaveBeenCalled()
})

it('runs only the browser suite with the CI timeout and propagates its result', () => {
  spawn.mockReturnValueOnce({ status: 7 } as ReturnType<typeof spawnSync>)

  expect(run(['browser'])).toBe(7)
  expect(spawn).toHaveBeenCalledExactlyOnceWith('npm', ['run', 'test:browser'], {
    stdio: 'inherit',
    env: expect.objectContaining({ CI: '1' }),
    timeout: 600_000,
    killSignal: 'SIGKILL',
  })
})

it.each([
  ['electron', 'linux'],
  ['memory', 'memory'],
])('builds Electron and runs only the %s config under bounded Xvfb', (mode, config) => {
  expect(run([mode])).toBe(0)
  expect(spawn.mock.calls[0]).toEqual(['npm', ['run', 'build'], { stdio: 'inherit' }])
  expect(spawn.mock.calls[1]).toEqual([
    'xvfb-run',
    [
      '--auto-servernum',
      'npx',
      '--no-install',
      'playwright',
      'test',
      '-c',
      `config/testing/playwright.${config}.config.ts`,
    ],
    expect.objectContaining({ env: expect.objectContaining({ CI: '1' }), timeout: 900_000, killSignal: 'SIGKILL' }),
  ])
})

it.each(['electron', 'memory'])('propagates Linux %s build, test and timeout failures', (mode) => {
  spawn.mockReturnValueOnce({ status: 4 } as ReturnType<typeof spawnSync>)

  expect(run([mode])).toBe(4)
  expect(spawn).toHaveBeenCalledTimes(1)

  spawn.mockReturnValueOnce({ status: 0 } as ReturnType<typeof spawnSync>)
  spawn.mockReturnValueOnce({ status: 5 } as ReturnType<typeof spawnSync>)

  expect(run([mode])).toBe(5)

  spawn.mockReturnValueOnce({ status: 0 } as ReturnType<typeof spawnSync>)
  spawn.mockReturnValueOnce({ status: null, error: new Error('timeout') } as ReturnType<typeof spawnSync>)

  expect(run([mode])).toBe(1)
})

it('builds Electron before checking it under bounded Xvfb', () => {
  expect(run(['smoke'])).toBe(0)
  expect(spawn.mock.calls.map(([command, args]) => [command, args])).toEqual([
    ['npm', ['run', 'build']],
    ['xvfb-run', ['--auto-servernum', 'npm', 'run', 'test:smoke:electron']],
  ])
  expect(spawn.mock.calls[1]![2]).toMatchObject({
    env: { CI: '1' },
    timeout: 35_000,
    killSignal: 'SIGKILL',
    stdio: 'inherit',
  })
})

it('stops before smoke execution if the production build fails', () => {
  spawn.mockReturnValueOnce({ status: 4 } as ReturnType<typeof spawnSync>)

  expect(run(['smoke'])).toBe(4)
  expect(spawn).toHaveBeenCalledTimes(1)
})

it('does not accept a failed smoke', () => {
  spawn
    .mockReturnValueOnce({ status: 0 } as ReturnType<typeof spawnSync>)
    .mockReturnValueOnce({ status: 3 } as ReturnType<typeof spawnSync>)

  expect(run(['smoke'])).toBe(3)
  expect(spawn).toHaveBeenCalledTimes(2)
})

it.each(['missing Xvfb', 'timed out'])('reports a failed Electron command (%s)', (message) => {
  spawn
    .mockReturnValueOnce({ status: 0 } as ReturnType<typeof spawnSync>)
    .mockReturnValueOnce({ status: null, error: new Error(message) } as ReturnType<typeof spawnSync>)

  expect(run(['smoke'])).toBe(1)
  expect(spawn).toHaveBeenCalledTimes(2)
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining(message))
})

it.each([
  [30_000, 0],
  [30_001, 1],
])('reports a successful child taking %i ms as status %i', (elapsed, status) => {
  vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValueOnce(0).mockReturnValueOnce(elapsed)

  expect(run(['smoke'])).toBe(status)
  if (status === 0) expect(console.error).not.toHaveBeenCalled()
  else expect(console.error).toHaveBeenCalledWith('Linux smoke exceeded the 30-second budget')
})

it('prepares the locked Electron binary in the owner-built dependency image', () => {
  const dockerfile = readFileSync(new URL('./container.Dockerfile', import.meta.url), 'utf8')

  expect(dockerfile).toContain('RUN npm ci --ignore-scripts --no-audit --no-fund')
  expect(dockerfile).toContain('RUN node node_modules/electron/install.js')
  expect(dockerfile).toContain('apt-get install -y --no-install-recommends xauth')
  expect(dockerfile).not.toContain('ELECTRON_SKIP_BINARY_DOWNLOAD=1')
  expect(dockerfile).toContain('scripts/linux/container-entry.mts')
  expect(dockerfile).toContain('CMD ["smoke"]')
})
