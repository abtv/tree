import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BASELINE_PATH, checkReasons, findDeclarations, runChecks } from './check-e2e-reasons.mts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const titles = (content: string) => findDeclarations('e2e/electron/a.spec.ts', content)

describe('declaration discovery', () => {
  it('collects tags from details, titles and enclosing describe groups', () => {
    const content = [
      "test('plain', async () => {})",
      "test('string tag', { tag: '@render' }, async () => {})",
      "test('array tag', { tag: ['@linux', '@input'] }, async () => {})",
      "test('title tag @boundary', async () => {})",
      "test.describe('group', { tag: '@input' }, () => {",
      "  test.describe.serial('nested', () => {",
      "    test('inherits', async () => {})",
      '  })',
      '})',
    ].join('\n')

    expect(titles(content)).toEqual([
      { line: 1, title: 'plain', tags: [] },
      { line: 2, title: 'string tag', tags: ['@render'] },
      { line: 3, title: 'array tag', tags: ['@linux', '@input'] },
      { line: 4, title: 'title tag @boundary', tags: ['@boundary'] },
      { line: 7, title: 'inherits', tags: ['@input'] },
    ])
  })

  it('counts title-taking modifiers and template titles but not other test calls', () => {
    const content = [
      'for (const mode of modes) {',
      '  test(`opens $' + '{mode} view`, async () => {',
      "    test.skip(process.platform !== 'darwin', 'macOS only')",
      "    await test.step('acts', async () => {})",
      '  })',
      '}',
      "test.skip('skipped', async () => {})",
      "test.fixme('broken', async () => {})",
      "test.describe.configure({ mode: 'parallel' })",
      "test.use({ editingMode: 'vim' })",
    ].join('\n')

    expect(titles(content).map(({ title }) => title)).toEqual(['opens   view', 'skipped', 'broken'])
  })

  it('counts computed titles, including modifiers, without treating runtime annotations as tests', () => {
    const content = [
      'test(title, run)',
      "test.describe(group, { tag: '@boundary' }, () => {",
      "  test.only(makeName(), { tag: '@linux' }, run)",
      '})',
      'test.skip(name, async () => {})',
      'test.skip(condition, reason)',
      'test.fail(() => true, reason)',
      'test.fixme()',
    ].join('\n')

    expect(titles(content)).toEqual([
      { line: 1, title: 'title', tags: [] },
      { line: 3, title: 'makeName()', tags: ['@boundary', '@linux'] },
      { line: 5, title: 'name', tags: [] },
    ])
  })

  it('ignores a tag that is not a literal', () => {
    expect(titles("test('variable', { tag: TAG }, async () => {})")).toEqual([{ line: 1, title: 'variable', tags: [] }])
  })
})

describe('baseline ratchet', () => {
  const file = (path: string, ...bodies: string[]) => ({ path, content: bodies.join('\n') })

  it('passes tagged declarations and untagged ones within the baseline', () => {
    const files = [
      file('e2e/electron/a.spec.ts', "test('a', { tag: '@boundary' }, async () => {})", "test('b', async () => {})"),
      file('e2e/electron/b.spec.ts', "test('c', { tag: '@render' }, async () => {})"),
    ]

    expect(checkReasons({ files, baseline: { 'e2e/electron/a.spec.ts': 1 } })).toEqual({
      issues: [],
      specCount: 2,
      declarationCount: 3,
      untaggedCount: 1,
    })
  })

  it('fails a new untagged declaration and lists every untagged one', () => {
    const files = [file('e2e/electron/a.spec.ts', "test('old', async () => {})", "test('new', async () => {})")]

    expect(checkReasons({ files, baseline: { 'e2e/electron/a.spec.ts': 1 } }).issues).toEqual([
      `e2e/electron/a.spec.ts: 2 E2E declarations have no reason tag (@boundary, @render, @input); ${BASELINE_PATH} allows 1. ` +
        'Tag the new case or move it to a lower level. Untagged: e2e/electron/a.spec.ts:1 "old"; e2e/electron/a.spec.ts:2 "new"',
    ])
  })

  it('does not accept an unrelated tag as a reason', () => {
    const files = [file('e2e/electron/a.spec.ts', "test('a', { tag: '@linux' }, async () => {})")]

    expect(checkReasons({ files, baseline: {} }).issues).toHaveLength(1)
  })

  it('requires the baseline to fall when untagged declarations are removed or tagged', () => {
    const files = [file('e2e/electron/a.spec.ts', "test('a', { tag: '@input' }, async () => {})")]

    expect(checkReasons({ files, baseline: { 'e2e/electron/a.spec.ts': 1 } }).issues).toEqual([
      `e2e/electron/a.spec.ts: ${BASELINE_PATH} allows 1 untagged declarations, but 0 remain; lower it`,
    ])
    expect(checkReasons({ files, baseline: { 'e2e/electron/a.spec.ts': 0 } }).issues).toEqual([
      `${BASELINE_PATH}: e2e/electron/a.spec.ts needs a positive integer count`,
    ])
  })

  it('rejects stale and invalid baseline entries', () => {
    expect(checkReasons({ files: [], baseline: { 'e2e/electron/gone.spec.ts': 2, 'x.spec.ts': 1.5 } }).issues).toEqual([
      `${BASELINE_PATH}: e2e/electron/gone.spec.ts is not an Electron spec; remove it`,
      `${BASELINE_PATH}: x.spec.ts needs a positive integer count`,
      `${BASELINE_PATH}: x.spec.ts is not an Electron spec; remove it`,
    ])
  })
})

describe('repository discovery', () => {
  it('scans Electron specs with the repository baseline and skips diagnostics and other targets', () => {
    const root = mkdtempSync(join(tmpdir(), 'tree-e2e-reasons-'))

    roots.push(root)
    const write = (path: string, content: string) => {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), content)
    }

    write('e2e/electron/a.spec.ts', "test('a', async () => {})\n")
    write('e2e/electron/nested/b.spec.ts', "test('b', { tag: '@render' }, async () => {})\n")
    write('e2e/electron/_diagnostic.spec.ts', "test('d', async () => {})\n")
    write('e2e/electron/fixtures.ts', "test('helper', async () => {})\n")
    write('e2e/smoke/c.spec.mts', "test('c', async () => {})\n")
    write(BASELINE_PATH, JSON.stringify({ 'e2e/electron/a.spec.ts': 1 }))

    expect(runChecks({ rootDirectory: root })).toEqual({
      issues: [],
      specCount: 2,
      declarationCount: 2,
      untaggedCount: 1,
    })
  })
})
