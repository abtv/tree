import type { JSONReport } from '@playwright/test/reporter'
import { expect, it } from 'vitest'
import { executionTotals, isCleanSample } from './e2e-execution.mts'

function sample() {
  return {
    stats: { expected: 1, skipped: 0, flaky: 0, unexpected: 0 },
    errors: [],
    suites: [
      {
        specs: [],
        suites: [
          { specs: [{ tests: [{ results: [{ parallelIndex: 2, retry: 0, duration: 21, status: 'passed' }] }] }] },
        ],
      },
    ],
  } as unknown as JSONReport
}

it('accepts only a complete clean timing sample', () => {
  const report = sample()
  const totals = executionTotals(report)

  expect(totals.slots.get(2)).toBe(21)
  expect(isCleanSample(report, totals)).toBe(true)
  expect(isCleanSample(report, executionTotals({ suites: [] }))).toBe(false)
  for (const field of ['unexpected', 'skipped', 'flaky'] as const) {
    expect(isCleanSample({ ...report, stats: { ...report.stats, [field]: 1 } }, totals)).toBe(false)
  }
  expect(isCleanSample({ ...report, errors: [{ message: 'runner failed' }] }, totals)).toBe(false)
})

it('counts both the failed attempt and the replacement worker in the same slot', () => {
  const report = sample()
  const results = report.suites[0]!.suites![0]!.specs[0]!.tests[0]!.results
  results[0]!.status = 'failed'
  results.push({ ...results[0]!, retry: 1, workerIndex: 9, duration: 34, status: 'passed' })

  const totals = executionTotals(report)

  expect(totals).toMatchObject({ attempts: 2, retries: 1, cases: 1, passed: 1 })
  expect(totals.slots.get(2)).toBe(55)
  expect(isCleanSample(report, totals)).toBe(false)
})
