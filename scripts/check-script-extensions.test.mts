import { ESLint } from 'eslint'
import { expect, it } from 'vitest'

const eslint = new ESLint()
const source = 'export const value = 1\n'

it.each([
  'new-config.mjs',
  'scripts/nested/helper.mjs',
  'e2e/smoke/example.spec.mjs',
  'perf/electron/example.spec.mjs',
  'nested/eslint.config.mjs',
  'scripts/linux/nested/cli.mjs',
])('rejects an unapproved JavaScript module at %s', async (filePath) => {
  const [result] = await eslint.lintText(source, { filePath })

  expect(result!.messages).toEqual([
    expect.objectContaining({
      ruleId: 'no-restricted-syntax',
      severity: 2,
      message: expect.stringContaining('Use .mts'),
    }),
  ])
})

it('rejects an empty unapproved JavaScript module', async () => {
  const [result] = await eslint.lintText('', { filePath: 'scripts/empty.mjs' })

  expect(result!.messages).toEqual([expect.objectContaining({ ruleId: 'no-restricted-syntax', severity: 2 })])
})

it.each([
  'eslint.config.mjs',
  'config/testing/stryker.config.mjs',
  'scripts/nested/helper.mts',
  'e2e/smoke/example.spec.mts',
  'perf/electron/example.spec.mts',
])('allows an approved exception or TypeScript module at %s', async (filePath) => {
  const [result] = await eslint.lintText(source, { filePath })

  expect(result!.messages).toEqual([])
})
