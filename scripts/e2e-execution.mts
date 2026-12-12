import type { JSONReport, JSONReportSuite } from '@playwright/test/reporter'

// A failed worker can be replaced. Its successor keeps the same parallel slot.
export function executionTotals(report: Pick<JSONReport, 'suites'>) {
  const slots = new Map<number, number>()
  let attempts = 0
  let retries = 0
  let cases = 0
  let passed = 0
  function collect(suite: JSONReportSuite) {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests) {
        cases++
        for (const result of test.results) {
          attempts++
          if (result.retry > 0) retries++
          if (result.status === 'passed') passed++
          slots.set(result.parallelIndex, (slots.get(result.parallelIndex) ?? 0) + result.duration)
        }
      }
    }
    suite.suites?.forEach(collect)
  }

  report.suites.forEach(collect)
  return { slots, attempts, retries, cases, passed }
}

export function isCleanSample(
  report: Pick<JSONReport, 'stats' | 'errors'>,
  totals: ReturnType<typeof executionTotals>,
) {
  const { stats, errors } = report
  return (
    stats.expected > 0 &&
    stats.expected === totals.cases &&
    totals.attempts === totals.cases &&
    totals.passed === totals.cases &&
    totals.retries === 0 &&
    stats.unexpected === 0 &&
    stats.skipped === 0 &&
    stats.flaky === 0 &&
    errors.length === 0
  )
}
