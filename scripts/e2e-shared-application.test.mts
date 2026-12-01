import { afterEach, expect, it, vi } from 'vitest'
// The fixture module relies on the test-owned main-process globals that the e2e TypeScript project declares.
import type {} from '../e2e/electron/ipc-test-control'
import { sharedApplicationAdopted } from '../e2e/electron/fixtures'

afterEach(() => {
  vi.unstubAllEnvs()
})

// ADR 0021: adopted owners reuse a hidden application by reload, while visible runs and the explicit fresh control
// always launch fresh processes.
it('adopted selector preserves visible and explicit fresh controls', () => {
  for (const visible of ['0', '1']) {
    for (const reset of ['off', 'reload', 'window']) {
      vi.stubEnv('TREE_E2E_VISIBLE', visible)
      vi.stubEnv('TREE_E2E_SHARED_RESET', reset)

      expect(sharedApplicationAdopted()).toBe(visible === '1' || reset === 'off' ? 'off' : 'reload')
    }
  }
  vi.stubEnv('TREE_E2E_VISIBLE', undefined)
  vi.stubEnv('TREE_E2E_SHARED_RESET', undefined)

  expect(sharedApplicationAdopted()).toBe('reload')
})
