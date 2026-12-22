import { ESLint } from 'eslint'
import { expect, it } from 'vitest'

const eslint = new ESLint()

it.each([
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  'electron',
  'electron/main',
  'fs',
  'fs/promises',
  'node:fs',
  'node:fs/promises',
  'node:path',
])('rejects application imports and re-exports of %s', async (source) => {
  for (const statement of [`import '${source}'`, `export * from '${source}'`]) {
    const [result] = await eslint.lintText(statement, { filePath: 'src/application/nested/example.ts' })

    expect(result!.messages).toEqual([expect.objectContaining({ ruleId: 'no-restricted-imports', severity: 2 })])
  }
})

it.each(['src/application/example.tsx', 'src/application/example.test.ts'])('guards %s', async (filePath) => {
  const [result] = await eslint.lintText("import 'react'", { filePath })

  expect(result!.messages).toEqual([expect.objectContaining({ ruleId: 'no-restricted-imports', severity: 2 })])
})

it('allows domain, application, and shared contracts', async () => {
  const [result] = await eslint.lintText(
    "export * from '../domain/document'\nexport * from './editor-store-types'\nexport * from '../shared/ipc'",
    { filePath: 'src/application/example.ts' },
  )

  expect(result!.messages).toEqual([])
})

it('keeps platform imports available to infrastructure', async () => {
  const [result] = await eslint.lintText("import 'node:fs/promises'", {
    filePath: 'src/infrastructure/main/example.ts',
  })

  expect(result!.messages).toEqual([])
})

it.each(['../electron/main/bootstrap', '../renderer/editor-dom'])(
  'keeps platform source %s out of the domain',
  async (source) => {
    const [result] = await eslint.lintText(`export * from '${source}'`, { filePath: 'src/domain/example.ts' })

    expect(result!.messages).toEqual([expect.objectContaining({ ruleId: 'no-restricted-imports', severity: 2 })])
  },
)

it.each([
  ['src/shared/example.ts', '../electron/main/ipc-security'],
  ['src/shared/nested/example.ts', '../../infrastructure/main/clipboard'],
  ['src/shared/nested/example.test.ts', '../../electron/main/ipc-security'],
  ['src/shared/example.tsx', 'node:fs/promises'],
  ['src/shared/example.ts', 'fs'],
  ['src/shared/example.ts', 'electron'],
  ['src/shared/example.ts', 'electron/main'],
])('rejects desktop imports in %s from %s', async (filePath, source) => {
  for (const statement of [`import '${source}'`, `export * from '${source}'`, `void import('${source}')`]) {
    const [result] = await eslint.lintText(statement, { filePath })

    expect(result!.messages).toContainEqual(expect.objectContaining({ ruleId: 'no-restricted-syntax', severity: 2 }))
  }
})

it.each([
  '../infrastructure/renderer/electron-services',
  '../renderer/editor-dom',
  '../application/editor-store',
  'react',
  'fflate',
])('keeps shared parsers independent of %s', async (source) => {
  const [result] = await eslint.lintText(`export * from '${source}'`, { filePath: 'src/shared/example.ts' })

  expect(result!.messages).toContainEqual(expect.objectContaining({ ruleId: 'no-restricted-imports', severity: 2 }))
})

it('allows shared parsers in both processes and keeps archive restrictions', async () => {
  for (const filePath of ['src/renderer/example.ts', 'src/electron/main/example.ts']) {
    const [result] = await eslint.lintText("export * from '../shared/clipboard-links'", { filePath })

    expect(result!.messages).toEqual([])
  }

  const [result] = await eslint.lintText("export { unzip } from 'fflate'", {
    filePath: 'src/infrastructure/archive/example.ts',
  })

  expect(result!.messages).toContainEqual(expect.objectContaining({ ruleId: 'no-restricted-imports', severity: 2 }))
})

// ADR 0022 restricts fflate in every production module; the renderer has its own platform restrictions as well.
it.each(['src/renderer/example.ts', 'src/renderer/nested/example.tsx', 'src/infrastructure/renderer/example.ts'])(
  'keeps both the archive and the platform restrictions in %s',
  async (filePath) => {
    for (const statement of [
      "export { unzip } from 'fflate'",
      "export { unzipSync } from 'fflate'",
      "export { deflateSync } from 'fflate/browser'",
      "export { readFileSync } from 'node:fs'",
      "export { app } from 'electron'",
    ]) {
      const [result] = await eslint.lintText(statement, { filePath })

      expect(result!.messages).toEqual([expect.objectContaining({ ruleId: 'no-restricted-imports', severity: 2 })])
    }

    const [allowed] = await eslint.lintText("export { deflateSync } from 'fflate'", { filePath })

    expect(allowed!.messages).toEqual([])
  },
)

it('lets renderer tests use fflate as an oracle but keeps their platform restrictions', async () => {
  const filePath = 'src/renderer/example.test.ts'
  const [oracle] = await eslint.lintText("export { unzipSync } from 'fflate'", { filePath })
  const [platform] = await eslint.lintText("export * from 'node:fs'", { filePath })

  expect(oracle!.messages).toEqual([])
  expect(platform!.messages).toEqual([expect.objectContaining({ ruleId: 'no-restricted-imports', severity: 2 })])
})

it('preserves type-only application contracts in shared IPC declarations', async () => {
  const [result] = await eslint.lintText(
    "export type { NotesSummary } from '../application/notes-archive/export-notes'",
    { filePath: 'src/shared/example.ts' },
  )

  expect(result!.messages).toEqual([])
})
