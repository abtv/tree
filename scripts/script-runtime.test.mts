import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const root = fileURLToPath(new URL('../', import.meta.url))

it('loads script libraries with native Node type stripping and no transpilation loader', () => {
  const modules = [
    './scripts/product-sections.mts',
    './scripts/perf-report.mts',
    './scripts/retire-file.mts',
    './scripts/retire-scratch.mts',
    './scripts/e2e-diagnose.mts',
    './scripts/linux/container-entry.mts',
    './scripts/linux/smoke.mts',
    './scripts/publication.mts',
  ]

  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', `for (const path of ${JSON.stringify(modules)}) await import(path)`, 'runtime-smoke'],
    { cwd: root, encoding: 'utf8' },
  )

  expect(result.error).toBeUndefined()
  expect(result.status, result.stderr).toBe(0)
})
