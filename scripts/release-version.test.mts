import { expect, it } from 'vitest'
import { bumpVersion, compareVersions, parseVersion } from './release-version.mts'

const texts = (manifest: string, lock = manifest) => [
  JSON.stringify({ version: manifest }),
  JSON.stringify({ version: lock, packages: { '': { version: lock }, dependency: { version: '9.0.0' } } }),
]

it.each(['1.2', '01.2.3', '1.2.3-01', '1.2.3\n', '1.2.3;echo bad'])('rejects invalid version %j', (version) => {
  expect(() => parseVersion(version)).toThrow('Invalid semantic version')
})

it.each([
  ['patch', '1.2.4'],
  ['minor', '1.3.0'],
  ['major', '2.0.0'],
] as const)('bumps %s in every version field and leaves dependencies alone', (bump, expected) => {
  const candidate = bumpVersion(texts('1.2.3'), bump)
  const lock = JSON.parse(candidate.texts[1]!)

  expect(candidate.version).toBe(expected)
  expect(JSON.parse(candidate.texts[0]!).version).toBe(expected)
  expect(lock.version).toBe(expected)
  expect(lock.packages[''].version).toBe(expected)
  expect(lock.packages.dependency.version).toBe('9.0.0')
})

it('rejects inconsistent package versions', () => {
  expect(() => bumpVersion(texts('1.2.8', '1.2.3'), 'patch')).toThrow('versions must match')
})

it.each([
  ['1.2.10', '1.2.9', 1],
  ['2.0.0', '1.99.99', 1],
  ['1.2.3', '1.2.3-rc.1', 1],
  ['1.2.3+build', '1.2.3', 0],
  ['1.2.3-rc.9', '1.2.3-rc.10', -1],
  ['1.2.3-1', '1.2.3-alpha', -1],
  ['1.2.3-alpha', '1.2.3-alpha.1', -1],
  ['9007199254740992.0.0', '9007199254740991.0.0', 1],
])('compares %s and %s using semantic precedence', (a, b, expected) => {
  expect(compareVersions(a as string, b as string)).toBe(expected)
})
