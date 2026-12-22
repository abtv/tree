// Keep JavaScript: ESLint's TypeScript config loader requires jiti or an unstable native-loading flag.
import js from '@eslint/js'
import { builtinModules } from 'node:module'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'

const nodeImports = [...builtinModules, ...builtinModules.map((name) => `node:${name}`)]

const platformImportRestrictions = {
  paths: [
    ...nodeImports.map((name) => ({
      name,
      message: 'Platform APIs belong outside the domain, application, and renderer layers.',
    })),
    {
      name: 'electron',
      message: 'Electron APIs must remain behind the main/preload process boundary.',
    },
  ],
}

// ADR 0022: async fflate APIs start blob-URL workers that the renderer CSP blocks, and fflate's
// archive readers trust local headers or scan for signatures. Tests may use them as oracles.
const archiveImportRestrictions = {
  paths: [
    {
      name: 'fflate',
      importNames: [
        'AsyncCompress',
        'AsyncDecompress',
        'AsyncDeflate',
        'AsyncGunzip',
        'AsyncGzip',
        'AsyncInflate',
        'AsyncUnzipInflate',
        'AsyncUnzlib',
        'AsyncZipDeflate',
        'AsyncZlib',
        'Unzip',
        'UnzipInflate',
        'UnzipPassThrough',
        'compress',
        'decompress',
        'deflate',
        'gunzip',
        'gzip',
        'inflate',
        'unzip',
        'unzipSync',
        'unzlib',
        'zip',
        'zlib',
      ],
      message: 'Use only synchronous fflate streams and the own archive reader (ADR 0022).',
    },
  ],
  patterns: [
    {
      group: ['fflate/*'],
      message: 'Import fflate only through its package entry so the restricted names apply (ADR 0022).',
    },
  ],
}

const testSources = ['src/**/*.test.{ts,tsx}', 'src/**/*-test-utils.ts']

export default tseslint.config(
  {
    ignores: [
      'coverage/**',
      'node_modules/**',
      'out/**',
      'reports/**',
      'test-results/**',
      'playwright-report/**',
      'blob-report/**',
      '.stryker-tmp/**',
      '.scratch/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.mjs'],
    ignores: [
      // These tool configurations retain their existing JavaScript loaders/discovery.
      'eslint.config.mjs',
      'config/testing/stryker.config.mjs',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'Program',
          message:
            'Use .mts instead of .mjs. A necessary tool or compatibility exception must be documented and explicitly listed in eslint.config.mjs.',
        },
      ],
    },
  },
  {
    files: [
      'config/build/*.ts',
      'eslint.config.mjs',
      'config/testing/vitest.config.mts',
      'config/testing/*.{ts,mts}',
      'scripts/**/*.{js,mjs,ts,mts}',
      'e2e/**/*.{ts,mts,cjs,mjs}',
      'perf/**/*.{ts,mts,mjs}',
      'src/electron/main/**/*.ts',
      'src/electron/preload/**/*.ts',
      'src/infrastructure/main/**/*.ts',
    ],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: ['e2e/electron/**/*.ts'],
    ignores: ['e2e/electron/platform-expect.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@playwright/test',
              importNames: ['expect'],
              message: 'Import expect from fixtures or platform-expect so Linux rejects snapshot assertions.',
            },
            {
              name: 'playwright/test',
              importNames: ['expect'],
              message: 'Import expect from fixtures or platform-expect so Linux rejects snapshot assertions.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['e2e/**/*.cjs'],
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  {
    files: ['config/testing/playwright.config.ts', 'config/testing/perf.config.ts', 'e2e/**/*.ts', 'perf/**/*.ts'],
    rules: {
      'no-empty-pattern': 'off',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: testSources,
    rules: {
      'no-restricted-imports': ['error', archiveImportRestrictions],
    },
  },
  {
    files: ['src/renderer/**/*.{ts,tsx}', 'src/infrastructure/renderer/**/*.ts'],
    languageOptions: {
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.flat.recommended.rules,
      ...reactRefresh.configs.vite.rules,
      'no-restricted-imports': ['error', platformImportRestrictions],
    },
  },
  {
    // A later rule entry replaces an earlier one, so production renderer code names both restrictions.
    files: ['src/renderer/**/*.{ts,tsx}', 'src/infrastructure/renderer/**/*.ts'],
    ignores: testSources,
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [...platformImportRestrictions.paths, ...archiveImportRestrictions.paths],
          patterns: archiveImportRestrictions.patterns,
        },
      ],
    },
  },
  {
    files: ['src/application/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          ...platformImportRestrictions,
          patterns: [
            {
              group: ['react', 'react/**', 'react-dom', 'react-dom/**', 'electron/**', 'fflate', 'fflate/**'],
              message: 'The application layer must remain independent of React, platform APIs and archive libraries.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/domain/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          ...platformImportRestrictions,
          patterns: [
            {
              group: [
                'react',
                'react/*',
                'fflate',
                'fflate/**',
                '../application/**',
                '../infrastructure/**',
                '../electron/**',
                '../renderer/**',
              ],
              message: 'The domain must not depend on UI, application orchestration, or infrastructure.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/shared/**/*.{ts,tsx}'],
    rules: {
      // Keep the fflate import restrictions above; this rule also covers dynamic imports.
      'no-restricted-syntax': [
        'error',
        ...[...nodeImports, 'electron'].map((source) => ({
          selector: `:matches(ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression)[source.value='${source}']`,
          message: 'Shared modules must not depend on Node or Electron APIs.',
        })),
        {
          selector:
            ':matches(ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression)[source.value=/^(electron\\/|.*\\/(electron|infrastructure\\/main)\\/)/]',
          message: 'Shared modules must not import desktop implementation modules.',
        },
      ],
    },
  },
  {
    files: ['src/shared/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['react', 'react/**', 'react-dom', 'react-dom/**', 'fflate', 'fflate/**'],
              message: 'Shared contracts and parsers must remain independent of UI and archive libraries.',
            },
            {
              regex: '(^|/)(renderer|application|infrastructure)(/|$)',
              allowTypeImports: true,
              message: 'Shared contracts and parsers must not depend on runtime adapters or orchestration.',
            },
          ],
        },
      ],
    },
  },
)
