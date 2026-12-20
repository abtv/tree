import { configDefaults, defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  root: fileURLToPath(new URL('../..', import.meta.url)),
  test: {
    environment: 'node',
    setupFiles: ['src/test/fast-check-setup.ts'],
    exclude: [
      ...configDefaults.exclude,
      'e2e/**',
      'perf/**/*.spec.{ts,mts,mjs}',
      'test-results/**',
      '.scratch/**',
      '.stryker-tmp/**',
      // Timing guards run in their own serial invocation (config/testing/vitest.performance.config.mts); see
      // docs/DEVELOPMENT.md §12.
      'src/**/*.performance.test.ts',
      // The browser tier runs in Chrome through config/testing/vitest.browser.config.mts.
      'src/**/*.browser.test.{ts,tsx}',
    ],
    // Stylesheet tests read these files as text; an import outside this list is empty.
    css: { include: [/styles\.css/, /desktop-workspace\.css/, /gray\.css/] },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      thresholds: {
        statements: 91,
        branches: 83,
        functions: 92,
        lines: 93,
        'src/domain/document-operations.ts': { branches: 80 },
        'src/application/editor-save-scheduler.ts': { branches: 80 },
        'src/application/editor-store.ts': { branches: 80 },
        'src/electron/main/ipc-security.ts': {
          statements: 90,
          branches: 85,
          functions: 100,
          lines: 95,
        },
        'src/shared/png-validation.ts': {
          statements: 90,
          branches: 85,
          functions: 100,
          lines: 95,
        },
        'src/electron/main/ipc-handlers.ts': {
          statements: 95,
          branches: 80,
          functions: 100,
          lines: 95,
        },
        'src/infrastructure/main/file-services.ts': {
          statements: 90,
          branches: 80,
          functions: 95,
          lines: 95,
        },
        // Renderer interaction-state owners: regression guards measured when the ownership refactor
        // completed, set just below measurement; restore coverage rather than lower a floor.
        'src/renderer/link-caret.ts': {
          statements: 99,
          branches: 99,
          functions: 99,
          lines: 99,
        },
        'src/renderer/vim-edit-session.ts': {
          statements: 99,
          branches: 99,
          functions: 99,
          lines: 99,
        },
        'src/renderer/vim-command-state.ts': {
          statements: 99,
          branches: 99,
          functions: 99,
          lines: 99,
        },
        'src/renderer/caret-projection-state.ts': {
          statements: 99,
          branches: 99,
          functions: 99,
          lines: 99,
        },
        'src/renderer/held-press.ts': {
          statements: 99,
          branches: 99,
          functions: 99,
          lines: 99,
        },
        // The input bindings hook and the modules extracted from it: module floors sit just below
        // measurement; the hook's floor was rebased below its measurement as covered code moved out.
        'src/renderer/use-node-input-bindings.ts': {
          statements: 98.5,
          branches: 93.2,
          functions: 96.6,
          lines: 99.1,
        },
        'src/renderer/node-input-pointer-handlers.ts': {
          statements: 99.9,
          branches: 97.9,
          functions: 99.9,
          lines: 99.9,
        },
        'src/renderer/node-input-text-handlers.ts': {
          statements: 99.9,
          branches: 99.9,
          functions: 99.9,
          lines: 99.9,
        },
        'src/renderer/vim-keyboard-state.ts': {
          statements: 99.9,
          branches: 99.9,
          functions: 99.9,
          lines: 99.9,
        },
        'src/renderer/vim-session-finish.ts': {
          statements: 99.9,
          branches: 96.9,
          functions: 99.9,
          lines: 99.9,
        },
        'src/renderer/caret-projection-rules.ts': {
          statements: 99.9,
          branches: 99.9,
          functions: 99.9,
          lines: 99.9,
        },
        'src/renderer/vim-node-visual-commands.ts': {
          statements: 99.2,
          branches: 97.1,
          functions: 99.9,
          lines: 99.9,
        },
        'src/renderer/vim-structural-repeat.ts': {
          statements: 99.9,
          branches: 99.9,
          functions: 99.9,
          lines: 99.9,
        },
        'src/renderer/vim-viewport-motion.ts': {
          statements: 99.9,
          branches: 99.9,
          functions: 99.9,
          lines: 99.9,
        },
        'src/renderer/use-scroll-restoration.ts': {
          statements: 98,
          branches: 90,
          functions: 99,
          lines: 99,
        },
      },
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/*.test.{ts,tsx}',
        'src/**/*.d.ts',
        'src/renderer/test/**',
        'src/application/test/**',
        'src/shared/test/**',
        'src/test/**',
        'src/electron/main/index.ts',
        'src/renderer/main.tsx',
      ],
    },
  },
})
