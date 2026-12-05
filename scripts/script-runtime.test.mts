import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const root = fileURLToPath(new URL('../', import.meta.url))

interface PackageJson {
  scripts: Record<string, string>
}

it('loads script libraries with native Node type stripping and no transpilation loader', () => {
  const modules = [
    './scripts/product-sections.mts',
    './scripts/perf-report.mts',
    './scripts/retire-file.mts',
    './scripts/retire-scratch.mts',
    './scripts/e2e-diagnose.mts',
    // It imports Tree's runner from the application source, a `.ts` file.
    './scripts/verify-claude-answers.mts',
    './scripts/web/static-server.mts',
    './scripts/web/container-entry.mts',
    './scripts/web/linux-smoke.mts',
    './scripts/web-release/prepare.mts',
    './scripts/web-release/publish.mts',
    './scripts/web-release/verify-target.mts',
  ]

  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', `for (const path of ${JSON.stringify(modules)}) await import(path)`, 'runtime-smoke'],
    { cwd: root, encoding: 'utf8' },
  )

  expect(result.error).toBeUndefined()
  expect(result.status, result.stderr).toBe(0)
})

it('loads the check of Claude answers with the Node flags of its package script and no warning', () => {
  const packageScripts = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as PackageJson).scripts
  // The words between `node` and the path of the script.
  const flags = packageScripts['verify:claude-answers']!.split(' ').slice(1, -1)

  // Loading the script does not start the check: only a direct run does.
  const result = spawnSync(
    process.execPath,
    [...flags, '--input-type=module', '-e', "await import('./scripts/verify-claude-answers.mts')", 'runtime-smoke'],
    { cwd: root, encoding: 'utf8' },
  )

  expect(result.error).toBeUndefined()
  expect(result.status, result.stderr).toBe(0)
  // Without the flag, Node warns that the application source, a `.ts` file, names no module type.
  expect(result.stderr).toBe('')
})

it.each(['cli', 'publish', 'verify-target'])('preserves the installed %s.mjs release entry point', (name) => {
  const run = (extension: string) =>
    spawnSync(process.execPath, [`scripts/web-release/${name}.${extension}`], { cwd: root, encoding: 'utf8' })
  const legacy = run('mjs')
  const migrated = run('mts')

  expect(legacy.error).toBeUndefined()
  expect(migrated.error).toBeUndefined()
  expect(migrated.status).toBe(1)
  expect(legacy.status).toBe(migrated.status)
  expect(legacy.stdout).toBe(migrated.stdout)
  expect(legacy.stderr).toBe(migrated.stderr)
})
