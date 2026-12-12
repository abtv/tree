import type { JSONReport, JSONReportSuite } from '@playwright/test/reporter'
import { executionTotals, isCleanSample } from './e2e-execution.mts'
import { readFileSync } from 'node:fs'

const reportPath = process.argv[2] ?? 'test-results/e2e-timing.json'
const report: JSONReport = JSON.parse(readFileSync(reportPath, 'utf8'))
const rows: { title: string; file: string; duration: number; launches: number }[] = []
const files = new Map<string, number>()
const modes = new Map<string, number>()
type Launch = Record<'cleanup' | 'electronLaunch' | 'firstWindow' | 'assertions' | 'total', number>
const launches: Launch[] = []
const teardowns: number[] = []
const resets: number[] = []
// Every call is recorded, including failed requests and calls made while the lock is already held.
const clipboardRequests: number[] = []
const totals = executionTotals(report)

function visit(suites: JSONReportSuite[] | undefined, parents: string[] = []) {
  for (const suite of suites ?? []) {
    const titles = [...parents, suite.title].filter(Boolean)
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        const title = [...titles, spec.title].join(' › ')
        const duration = (test.results ?? []).reduce((sum, result) => sum + result.duration, 0)
        const file = spec.file ?? suite.file ?? '(unknown file)'
        const mode = title.includes('[vim editing]')
          ? 'vim editing'
          : title.includes('[standard editing]')
            ? 'standard editing'
            : 'single mode'
        const annotations = test.results?.some((result) => result.annotations?.length)
          ? test.results.flatMap((result) => result.annotations ?? [])
          : (test.annotations ?? [])
        const ownLaunches = annotations
          .filter((annotation) => annotation.type === 'tree-launch-timing')
          .map((annotation) => JSON.parse(annotation.description!))
        launches.push(...ownLaunches)
        for (const { type, description } of annotations) {
          if (type === 'tree-reset-timing') resets.push(JSON.parse(description!).total)
          if (type === 'tree-clipboard-wait') clipboardRequests.push(JSON.parse(description!).duration)
        }
        teardowns.push(
          ...annotations
            .filter((annotation) => annotation.type === 'tree-teardown-timing')
            .map((annotation) => JSON.parse(annotation.description!).duration),
        )
        rows.push({ title, file, duration, launches: ownLaunches.length })
        files.set(file, (files.get(file) ?? 0) + duration)
        modes.set(mode, (modes.get(mode) ?? 0) + duration)
      }
    }
    visit(suite.suites, titles)
  }
}

visit(report.suites)
const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`
const summed = rows.reduce((sum, row) => sum + row.duration, 0)
console.log(`E2E timing: ${reportPath}`)
console.log(
  `Tests: ${rows.length}; expected: ${report.stats.expected}; unexpected: ${report.stats.unexpected}; flaky: ${report.stats.flaky}; skipped: ${report.stats.skipped}`,
)
console.log(
  `Wall time: ${seconds(report.stats.duration)}; summed test time: ${seconds(summed)}; mean: ${seconds(rows.length ? summed / rows.length : 0)}`,
)
console.log(`Attempts: ${totals.attempts}; retries: ${totals.retries}; runner errors: ${report.errors.length}`)
for (const [slot, duration] of [...totals.slots].sort(([a], [b]) => a - b)) {
  console.log(`  Worker slot ${slot}: ${seconds(duration)} summed test time`)
}
console.log('\nDuration buckets (summed attempts per test):')
for (const [label, min, max] of [
  ['under 1 s', 0, 1000],
  ['1–2 s', 1000, 2000],
  ['2–5 s', 2000, 5000],
  ['5–10 s', 5000, 10000],
  ['10 s or more', 10000, Infinity],
] as const) {
  console.log(`  ${label}: ${rows.filter((row) => row.duration >= min && row.duration < max).length}`)
}
for (const [heading, totals] of [
  ['Per-file totals', files],
  ['Per-editing-mode totals', modes],
] as const) {
  console.log(`\n${heading}:`)
  for (const [name, duration] of [...totals].sort((a, b) => b[1] - a[1])) console.log(`  ${seconds(duration)}  ${name}`)
}
console.log('\n20 slowest tests:')
for (const row of [...rows].sort((a, b) => b.duration - a.duration).slice(0, 20))
  console.log(`  ${seconds(row.duration)}  ${row.title}`)
console.log(`\nLaunches: ${launches.length}; per test: ${(rows.length ? launches.length / rows.length : 0).toFixed(3)}`)
const counts = new Map<number, number>()
for (const row of rows) counts.set(row.launches, (counts.get(row.launches) ?? 0) + 1)
for (const [count, tests] of [...counts].sort((a, b) => a[0] - b[0])) console.log(`  ${count} launches: ${tests} tests`)
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length === 0 ? 0 : sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}
console.log('\nLaunch phases (total / mean / median):')
for (const phase of ['cleanup', 'electronLaunch', 'firstWindow', 'assertions', 'total'] as const) {
  const values = launches.map((launch) => launch[phase])
  const total = values.reduce((sum, value) => sum + value, 0)
  console.log(
    `  ${phase}: ${seconds(total)} / ${seconds(values.length ? total / values.length : 0)} / ${seconds(median(values))}`,
  )
}
const discrepancies = launches.map((launch) => {
  const phases = launch.cleanup + launch.electronLaunch + launch.firstWindow + launch.assertions
  return launch.total > 0 ? Math.abs(launch.total - phases) / launch.total : 0
})
console.log(
  `Phase reconciliation: ${discrepancies.filter((value) => value > 0.1).length} launches outside 10%; maximum discrepancy ${(100 * Math.max(0, ...discrepancies)).toFixed(2)}%`,
)
console.log(
  `Fixture teardown: ${teardowns.length} samples; total ${seconds(teardowns.reduce((sum, value) => sum + value, 0))}; median ${seconds(median(teardowns))}`,
)
for (const [label, values] of [
  ['Reuse attempts (including controls)', resets],
  ['Clipboard lock requests (including repeated and failed calls)', clipboardRequests],
] as const) {
  const total = values.reduce((sum, duration) => sum + duration, 0)
  console.log(`${label}: ${values.length}; total ${seconds(total)}; median ${seconds(median(values))}`)
}
const launchTotal = launches.reduce((sum, launch) => sum + launch.total, 0)
console.log(`Launch share of summed test time: ${summed ? ((100 * launchTotal) / summed).toFixed(1) : 'n/a'}%`)
if (!isCleanSample(report, totals) || discrepancies.some((value) => value > 0.1)) process.exitCode = 1
