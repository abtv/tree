import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'

const dependencyFields = ['dependencies', 'devDependencies', 'optionalDependencies'] as const

type Manifest = Partial<Record<(typeof dependencyFields)[number], Record<string, string>>>

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as Manifest & {
  overrides?: Record<string, string>
}
const lockfile = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8')) as {
  packages: Record<string, Manifest & { version?: string; dev?: boolean }>
}

it('declares exact versions for every direct dependency under ADR 0006', () => {
  for (const field of dependencyFields) {
    for (const [name, version] of Object.entries(manifest[field] ?? {})) {
      expect(version, `${field}.${name} must use an exact version`).toMatch(
        /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/,
      )
    }
  }
})

it('keeps direct dependency declarations and resolved lockfile versions synchronized', () => {
  for (const field of dependencyFields) {
    expect(lockfile.packages['']?.[field] ?? {}, `lockfile ${field}`).toEqual(manifest[field] ?? {})

    for (const [name, version] of Object.entries(manifest[field] ?? {})) {
      expect(lockfile.packages[`node_modules/${name}`]?.version, `locked ${name}`).toBe(version)
    }
  }
})

it.runIf(manifest.overrides?.['tar@^7']?.startsWith('8.'))(
  'does not require the node-gyp header downloader while tar uses the v8 API',
  () => {
    const nativePackages = Object.entries(lockfile.packages)
      .filter(([path, pkg]) => !pkg.dev && existsSync(resolve(import.meta.dirname, '..', path, 'binding.gyp')))
      .map(([path]) => path || '.')

    expect(nativePackages).toEqual([])
  },
)

it('keeps the CommonJS plist XML API used by the macOS packaging tools', () => {
  const require = createRequire(import.meta.url)
  const builder = createRequire(require.resolve('app-builder-lib'))
  const xml = readFileSync(new URL('../config/build/entitlements.mac.plist', import.meta.url), 'utf8')

  for (const consumer of ['app-builder-lib', '@electron/osx-sign', '@electron/universal']) {
    const { parse, build } = createRequire(builder.resolve(consumer))('plist') as {
      parse: (xml: string) => Record<string, unknown>
      build: (data: Record<string, unknown>) => string
    }

    const entitlements = parse(xml)
    const rebuilt = build(entitlements)

    expect(entitlements['com.apple.security.cs.allow-jit']).toBe(true)
    expect(rebuilt).toContain('<plist')
    expect(parse(rebuilt)).toEqual(entitlements)
  }
})
