import { createRequire } from 'node:module'

// Tests never start a real agent CLI (docs/DEVELOPMENT.md §12, "Agent processes in tests"). The
// guard is CommonJS so that the Electron test entry can install the same code before the
// application loads.
const load = createRequire(import.meta.url)
const { installAgentProcessGuard } = load('../../e2e/electron/agent-process-guard.cjs') as {
  installAgentProcessGuard(): void
}

installAgentProcessGuard()
