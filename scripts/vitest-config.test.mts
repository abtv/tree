import { fileURLToPath } from 'node:url'
import { createFilter } from 'vite'
import { describe, expect, it } from 'vitest'
import 'vitest/config'
import { resolveConfig } from 'vitest/node'

const repositoryRoot = fileURLToPath(new URL('..', import.meta.url))

describe('vitest configuration', () => {
  it('does not collect specs parked in the test-results scratch directory', async () => {
    const { test: vitestConfig } = await resolveConfig({
      root: repositoryRoot,
      config: 'config/testing/vitest.config.mts',
    })
    const isCollected = createFilter(vitestConfig.include, vitestConfig.exclude, { resolve: false })

    expect(isCollected('test-results/_layout-screenshots.spec.ts')).toBe(false)
    expect(isCollected('test-results/trace-unpacked/_probe.spec.ts')).toBe(false)
    expect(isCollected('e2e/smoke/happy-path.spec.mts')).toBe(false)
    expect(isCollected('perf/electron/typing.spec.ts')).toBe(false)
    expect(isCollected('src/domain/document.test.ts')).toBe(true)
    expect(isCollected('src/test/regex-resources.test.ts')).toBe(true)
    expect(isCollected('src/domain/emoji-completion.performance.test.ts')).toBe(false)
    expect(isCollected('src/test/regex-resources.performance.test.ts')).toBe(false)
  })
})
