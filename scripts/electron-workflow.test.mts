import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { expect, it } from 'vitest'
import { linuxCaptureArguments } from './capture-arguments.mts'

interface Step {
  run?: string
  if?: string
  env?: Record<string, string>
  with?: Record<string, unknown>
}
interface Job {
  name: string
  needs?: string | string[]
  if?: string
  'runs-on': string
  'timeout-minutes': number
  strategy?: { 'fail-fast': boolean; matrix: { shard: number[] } }
  steps: Step[]
}
interface Workflow {
  on: Record<string, unknown>
  permissions: Record<string, string>
  jobs: Record<string, Job>
}
const { load } = createRequire(import.meta.url)('js-yaml') as { load: (source: string) => Workflow }
const source = readFileSync('.github/workflows/run-electron-e2e-tests.yml', 'utf8')
const workflow = load(source)

it('runs reusable memory measurements on Linux with display dependencies and retained evidence', () => {
  const memorySource = readFileSync('.github/workflows/run-electron-memory-tests.yml', 'utf8')
  const memoryWorkflow = load(memorySource)
  const memory = memoryWorkflow.jobs.memory!

  expect(memoryWorkflow.on).toEqual({
    workflow_call: null,
    schedule: [{ cron: '0 4 * * 0' }],
    workflow_dispatch: null,
  })
  expect(memoryWorkflow.permissions).toEqual({ contents: 'read' })
  expect(memoryWorkflow.jobs.audit!.if).toBe(
    "github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'",
  )
  expect(memory.needs).toBe('audit')
  expect(memory.if).toBe("${{ !cancelled() && (needs.audit.result == 'success' || needs.audit.result == 'skipped') }}")
  expect(memory['runs-on']).toBe('ubuntu-24.04')
  expect(memory.steps).toContainEqual(expect.objectContaining({ run: 'npx playwright install-deps chromium' }))
  expect(memory.steps).toContainEqual(expect.objectContaining({ run: 'npm run build' }))
  expect(memory.steps).toContainEqual(
    expect.objectContaining({
      run: 'xvfb-run --auto-servernum npx playwright test -c config/testing/playwright.memory.config.ts --reporter=list,json',
      env: { PLAYWRIGHT_JSON_OUTPUT_NAME: 'reports/e2e-memory.json' },
    }),
  )
  expect(memory.steps).toContainEqual(
    expect.objectContaining({
      if: 'always()',
      with: expect.objectContaining({ path: 'reports/e2e-memory.json\ntest-results/\n' }),
    }),
  )
  expect(memorySource).not.toContain('continue-on-error')
})

it('runs the Linux Electron configuration without adding automatic suite executions', () => {
  expect(workflow.on).toEqual({
    workflow_call: null,
    schedule: [{ cron: '0 2 * * 0' }],
    workflow_dispatch: null,
  })
  expect(workflow.permissions).toEqual({ contents: 'read' })
  expect(source).not.toContain('continue-on-error')
  const linux = workflow.jobs.linux!

  expect(linux['runs-on']).toBe('ubuntu-24.04')
  expect(linux['timeout-minutes']).toBe(12)
  expect(linux.strategy).toEqual({ 'fail-fast': false, matrix: { shard: [1, 2] } })
  expect(linux.steps).toContainEqual(expect.objectContaining({ run: 'npx playwright install-deps chromium' }))
  expect(linux.steps).toContainEqual(
    expect.objectContaining({
      run: 'xvfb-run --auto-servernum npx playwright test -c config/testing/playwright.linux.config.ts --shard=${{ matrix.shard }}/2',
    }),
  )

  expect(linux.needs).toBe('audit')
  expect(linux.if).toBe("${{ !cancelled() && (needs.audit.result == 'success' || needs.audit.result == 'skipped') }}")
  expect(linux.steps).toContainEqual(expect.objectContaining({ run: 'npm ci' }))
  expect(linux.steps).toContainEqual(expect.objectContaining({ run: 'npm run build' }))
  const artifact = linux.steps.find((step) => step.with?.name?.toString().startsWith('playwright-report-'))!
  expect(artifact.if).toBe('always()')
  expect(artifact.with!.name).toBe('playwright-report-linux-${{ matrix.shard }}-${{ github.run_attempt }}')
})

it('checks the Linux Electron happy path after building on PRs and pushes', () => {
  const smokeSource = readFileSync('.github/workflows/run-smoke-tests.yml', 'utf8')
  const smoke = load(smokeSource).jobs.smoke!
  const build = smoke.steps.findIndex((step) => step.run === 'npm run build')
  const check = smoke.steps.findIndex((step) => step.run === 'xvfb-run --auto-servernum npm run test:smoke:electron')

  expect(smoke['runs-on']).toBe('ubuntu-24.04')
  expect(build).toBeGreaterThanOrEqual(0)
  expect(check).toBeGreaterThan(build)
  expect(smokeSource).not.toContain('continue-on-error')
})

it('requests hosted Macs only to sign and verify a release', () => {
  // A matrix can name the runner too. CodeQL's Swift branch stays unused while its matrix has no Swift entry.
  const macJobs = readdirSync('.github/workflows').flatMap((file) =>
    Object.entries(load(readFileSync(`.github/workflows/${file}`, 'utf8')).jobs)
      .filter(([, job]) => job['runs-on']?.startsWith('macos') || /macos|"swift"/.test(JSON.stringify(job.strategy)))
      .map(([id]) => `${file}: ${id}`),
  )

  expect(macJobs.sort()).toEqual(['publish-macos-release.yml: sign', 'publish-macos-release.yml: verify'])
})

it('captures the README media on a Linux virtual screen that holds the largest scaled window', () => {
  const generate = load(readFileSync('.github/workflows/publish-demo-video-and-screenshots.yml', 'utf8')).jobs.generate!
  const screen = 'xvfb-run --auto-servernum --server-args="-screen 0 2560x1600x24"'

  expect(generate['runs-on']).toBe('ubuntu-24.04')
  expect(generate.steps).toContainEqual(expect.objectContaining({ run: 'npx playwright install-deps chromium' }))
  expect(generate.steps).toContainEqual(expect.objectContaining({ run: `${screen} npm run demo:video` }))
  expect(generate.steps).toContainEqual(
    expect.objectContaining({ run: `${screen} node scripts/readme-screenshots.mts` }),
  )
  expect(linuxCaptureArguments('linux', 'true')).toEqual(['--no-sandbox', '--hide-scrollbars'])
  expect(linuxCaptureArguments('linux', '')).toEqual(['--hide-scrollbars'])
  expect(linuxCaptureArguments('darwin', 'true')).toEqual([])
})

it('executes the actual aggregate gate and rejects failed, cancelled or skipped shards', () => {
  const gate = workflow.jobs.e2e!
  expect(gate.name).toBe('Require all Electron E2E shards to pass')
  expect(gate.if).toBe('always()')
  expect(gate.needs).toBe('linux')
  const step = gate.steps[0]!
  expect(step.env).toEqual({ LINUX_RESULT: '${{ needs.linux.result }}' })

  for (const linux of ['success', 'failure', 'cancelled', 'skipped']) {
    // GitHub's default Bash runner exits on the first failed command.
    const result = spawnSync('bash', ['-e', '-c', step.run!], { env: { ...process.env, LINUX_RESULT: linux } })

    expect(result.error).toBeUndefined()
    expect(result.status === 0, linux).toBe(linux === 'success')
  }
})
