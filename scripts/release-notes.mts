import { execFileSync } from 'node:child_process'
import { parseReleaseNote } from './release-note.mts'

type Commit = { subject: string; body?: string; sha?: string }
type Lock = { packages: Record<string, { version?: string; dependencies?: Record<string, string> }> }
const sections = ['Breaking changes', 'Added', 'Improved', 'Fixed', 'Dependencies']
const internal =
  /^(?:ci|build|release|web-release|memory|tests?|smoke|e2e|perf-tests|tooling|docs|agents|security-audit)$/i

export function formatReleaseNotes(commits: Commit[], before: Lock | undefined, after: Lock, link: string) {
  const entries = new Map(sections.map((name) => [name, new Set<string>()]))
  for (const { subject, body = '', sha } of commits) {
    const match = /^(\w+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/.exec(subject)
    if (!match) continue
    const [, type, scope = '', breaking, text] = match
    // ADR 0047 retired folder backup before the keyword change shipped.
    const note = parseReleaseNote(
      sha === '97eee334cbd216f0f9c4b3746a49b6784e74723b'
        ? body.replace('importing, exporting or creating a folder backup of', 'importing or exporting')
        : body,
    )
    const warning = /^BREAKING[ -]CHANGE:\s*(.+)$/m.exec(body)?.[1]
    if (breaking || warning)
      entries.get('Breaking changes')!.add(warning ?? (note && 'text' in note ? note.text : text!))
    else if (note && 'reason' in note) continue
    else if (note || !internal.test(scope)) {
      const section = { feat: 'Added', fix: 'Fixed', perf: 'Improved' }[type!]
      if (section) entries.get(section)!.add(note && 'text' in note ? note.text : text!)
    }
  }
  if (before) {
    const names = new Set(['electron', ...Object.keys(after.packages['']?.dependencies ?? {})])
    for (const name of [...names].sort()) {
      const oldVersion = before.packages[`node_modules/${name}`]?.version
      const version = after.packages[`node_modules/${name}`]?.version
      if (version && oldVersion && version !== oldVersion)
        entries.get('Dependencies')!.add(`${name}: ${oldVersion} → ${version}.`)
    }
  }
  const blocks = sections.flatMap((name) => {
    const items = [...entries.get(name)!]
    return items.length ? [`## ${name}\n\n${items.map((item) => `- ${item}`).join('\n')}`] : []
  })
  return `${blocks.join('\n\n') || 'No notable user-facing changes detected.'}\n\n[Full changes](${link})`
}

export function releaseNotes(sha: string, previous?: string, cwd = process.cwd()) {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  if (!/^[a-f0-9]{40}$/.test(sha) || (previous && !/^v[0-9][0-9A-Za-z.+-]*$/.test(previous)))
    throw new Error('Invalid release notes range')
  if (previous) git('merge-base', '--is-ancestor', previous, sha)
  const output = git(
    'log',
    '--reverse',
    '--no-merges',
    '--format=%H%x00%s%x00%b%x00',
    previous ? `${previous}..${sha}` : sha,
  )
  const fields = output.split('\0')
  const commits: Commit[] = []
  for (let i = 0; i + 2 < fields.length; i += 3)
    commits.push({ sha: fields[i]!.trim(), subject: fields[i + 1]!.trim(), body: fields[i + 2]!.trim() })
  const lock = (ref: string) => JSON.parse(git('show', `${ref}:package-lock.json`)) as Lock
  const link = previous
    ? `https://github.com/abtv/tree/compare/${previous}...${sha}`
    : `https://github.com/abtv/tree/commits/${sha}`
  return formatReleaseNotes(commits, previous ? lock(previous) : undefined, lock(sha), link)
}
