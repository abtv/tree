import { lstatSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assertCurrent, checkedCandidate, checkedSource, git, identity, saveReport } from './check-release.mts'
import { bumpVersion } from './release-version.mts'
import { createValidationSnapshot } from './validation-snapshot.mts'

const paths = ['package.json', 'package-lock.json']

export function prepareRelease(cwd: string, args: string[]) {
  if (args.length === 1 && args[0] === 'verify') {
    const { candidate } = checkedCandidate(cwd)
    if (candidate.ready !== true) throw new Error('Run npm run check:release -- --candidate before approval')
    return candidate
  }

  const [bump] = args
  if (args.length !== 1 || (bump !== 'patch' && bump !== 'minor' && bump !== 'major'))
    throw new Error('Usage: npm run prepare:release -- patch|minor|major|verify')

  const data = checkedSource(cwd)
  const original = paths.map((path) => git(cwd, 'show', `HEAD:${path}`) + '\n')
  const next = bumpVersion(original, bump)
  const read = (index: number) => {
    const file = join(cwd, paths[index]!)
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.nlink !== 1) throw new Error('Expected regular package files')
    return readFileSync(file, 'utf8')
  }
  // Never increment an uncommitted version, including on a resumed preparation.
  const matches = (texts: string[]) => texts.every((text, index) => read(index) === text)
  const otherFiles = () => createValidationSnapshot({ rootDirectory: cwd, exclude: paths }).digest
  const before = otherFiles()
  assertCurrent(cwd, data.source)
  if (!matches(next.texts)) {
    if (!matches(original)) throw new Error('Unexpected package edits. Preserve them and inspect the candidate.')
    for (const [i, path] of paths.entries()) {
      if (read(i) !== original[i]) throw new Error(`${path} changed during preparation`)
      writeFileSync(join(cwd, path), next.texts[i]!)
    }
  }
  const snapshot = identity(cwd)
  assertCurrent(cwd, { ...data.source, digest: snapshot.digest })
  if (otherFiles() !== before || !matches(next.texts)) throw new Error('Files changed during preparation')
  data.candidate = { version: next.version, digest: snapshot.digest, ready: false }
  saveReport(cwd, data)
  return data.candidate
}

if (import.meta.main) {
  try {
    const candidate = prepareRelease(process.cwd(), process.argv.slice(2))
    console.log(`Version ${candidate.version} • ${candidate.digest}`)
    console.log(
      candidate.ready
        ? 'Candidate matches. Explicit owner approval required.'
        : 'Run npm run check:release -- --candidate',
    )
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
