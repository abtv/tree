import { createRequire } from 'node:module'
import { posix } from 'node:path'

// App harnesses and the built Electron renderer hide these relationships from import-based selection.
// Keep these samples small. This is a development loop, never a coverage or validation boundary.
function renderer(...names: string[]) {
  return names.map((name) => 'src/renderer/' + name)
}

function browser(...names: string[]) {
  return renderer(...names.map((name) => name + '.browser.test.tsx'))
}

function app(name: string) {
  return 'src/renderer/App.' + name + '.test.tsx'
}

export const samples: { sources: string[]; tests: string[] }[] = [
  {
    sources: [...renderer('use-command-panel', 'CommandPanel'), 'src/application/command-registry'],
    tests: [app('command-panel'), ...browser('command-panel')],
  },
  {
    sources: renderer('global-search-session', 'GlobalSearchPopup', 'search-result-window', 'search-destinations'),
    tests: [app('global-search'), ...browser('global-search-results', 'global-search-window')],
  },
  {
    sources: renderer('use-completion', 'CompletionPopup', 'completion-controller'),
    tests: [app('completion'), ...browser('emoji-completion', 'completion-links')],
  },
  {
    sources: renderer('shortcut-profile'),
    tests: [
      app('command-shortcuts'),
      ...renderer('GlobalSearchPopup.test.tsx', 'editor-input-handlers.shortcuts.test.ts'),
    ],
  },
  {
    sources: renderer('editor-input-handlers'),
    tests: [app('structure'), app('command-shortcuts'), ...browser('key-precedence')],
  },
  {
    sources: [
      ...renderer('use-workspace-sidebar', 'sidebar-column', 'sidebar-width', 'workspace-keys'),
      ...renderer('MarksPane', 'use-stable-marked-node-items', 'marks-pane-keys'),
      'src/application/workspace-place',
      'src/application/marked-nodes',
    ],
    tests: [
      app('archive-view'),
      app('marks-pane'),
      ...renderer(
        'workspace-keys.test.ts',
        'use-workspace-sidebar.test.tsx',
        'MarksPane.test.tsx',
        'marks-pane-keys.test.ts',
      ),
      'src/application/editor-store-archive-view.test.ts',
    ],
  },
  {
    sources: [...renderer('node-drag', 'use-node-list-drag', 'drag-caret-freeze'), 'src/application/drop-targets'],
    tests: browser('row-drag', 'breadcrumb-drag'),
  },
  {
    sources: renderer('text-cell-hit', 'node-input-pointer-handlers'),
    tests: browser('vim-pointer', 'pointer-cursor'),
  },
  {
    sources: renderer('NodeInput', 'node-input-text-handlers', 'editor-composition'),
    tests: [app('input-guards'), ...browser('typed-input', 'editing')],
  },
  { sources: renderer('NodeList', 'list-window', 'node-list-layout'), tests: browser('windowed-list') },
  { sources: renderer('NodeRow'), tests: renderer('NodeList.test.tsx', 'inline-expansion.browser.test.tsx') },
  {
    sources: renderer('use-scroll-restoration', 'scroll-viewport', 'viewport-reveal'),
    tests: browser('scroll-selection', 'scroll-edges'),
  },
  { sources: renderer('active-line-highlight', 'use-active-line-highlight'), tests: browser('active-line') },
  { sources: renderer('styles'), tests: browser('image-preview', 'pointer-cursor', 'active-line') },
  {
    sources: renderer('desktop-workspace'),
    tests: [...renderer('styles.test.ts'), ...browser('sticky-bars', 'windowed-list')],
  },
  {
    sources: renderer('AttachmentPreview', 'image-preview-transform', 'use-image-preview-transform'),
    tests: browser('image-preview'),
  },
  {
    sources: [...renderer('search-thumbnail-layout'), 'src/shared/search-thumbnail-dimensions'],
    tests: renderer('AttachmentPreview.test.tsx', 'GlobalSearchPopup.test.tsx'),
  },
  { sources: renderer('SearchPendingLabel'), tests: renderer('GlobalSearchPopup.test.tsx') },
  {
    sources: renderer('ReadOnlyOutline', 'row-text-keys'),
    tests: [app('archive-view'), ...renderer('read-only-outline-navigation.test.ts')],
  },
  { sources: renderer('StatusBar', 'StatusToggle', 'AlwaysOnTopToggle'), tests: browser('sticky-bars') },
  { sources: renderer('QuitWithoutSavingPrompt'), tests: renderer('App.test.tsx') },
  { sources: renderer('inline-modal-dialog'), tests: renderer('about-dialog.test.ts', 'agent-tools-dialog.test.ts') },
  { sources: ['src/shared/note-size'], tests: renderer('note-size.test.ts') },
  {
    sources: renderer('vim-viewport-motion', 'vim-vertical-navigation'),
    tests: browser('vim-viewport', 'vim-wrapped-lines'),
  },
  {
    sources: renderer('vim-keyboard-handler', 'vim-keyboard-state', 'vim-command-state'),
    tests: [
      ...renderer('editor-input-handlers.test.ts', 'use-node-input-bindings.test.tsx'),
      ...browser('vim-normal-keys', 'vim-interruptions'),
    ],
  },
  { sources: renderer('vim-edit-session', 'vim-session-finish', 'vim-structural-repeat'), tests: [app('vim-repeat')] },
  {
    sources: renderer('vim-editing'),
    tests: [...renderer('vim-text-commands.test.ts'), ...browser('vim-text-editing')],
  },
  {
    sources: renderer('vim-text-commands', 'vim-edit-session'),
    tests: [app('vim-text-editing'), ...browser('vim-text-editing')],
  },
  {
    sources: renderer('caret-projection-state', 'caret-projection-rules', 'row-caret'),
    tests: browser('vim-image-caret', 'emoji-caret'),
  },
  { sources: renderer('external-drop'), tests: ['e2e/electron/external-drop.spec.ts'] },
  { sources: renderer('about'), tests: ['e2e/electron/about-window.spec.ts'] },
  {
    sources: ['src/application/editor-runtime-state'],
    tests: ['src/application/editor-store.property.test.ts', 'src/application/editor-store-archive-view.test.ts'],
  },
  {
    sources: ['src/domain/document-operations'],
    tests: [
      'src/domain/document.property.test.ts',
      'src/domain/document-move.test.ts',
      'src/domain/document-join.test.ts',
      'src/domain/document-shift.test.ts',
    ],
  },
  {
    sources: ['src/electron/main/menu-icons', 'src/electron/main/application-menu'],
    tests: ['e2e/electron/menu-icons.spec.ts'],
  },
  { sources: ['src/electron/main/renderer-protocol'], tests: ['e2e/electron/csp.spec.ts'] },
]

export function quickSuite(path: string) {
  if (/^e2e\/electron\/[\w-]+\.spec\.ts$/.test(path)) {
    // Checked against real Playwright discovery in electron-platforms.test.mts.
    if (/\/(clipboard|shortcut|shared-application-memory)\.spec\.ts$/.test(path)) return
    return 'electron'
  }
  if (!/^(src|scripts)\/[\w./-]+\.test\.(tsx?|mts)$/.test(path) || path.includes('.performance.test.')) return
  return path.includes('.browser.test.') ? 'browser' : 'unit'
}

const moduleName = (file: string) => file.replace(/\.(?:tsx?|mts|css)$/, '')

// Use direct relative imports only when a source has no focused test of its own.
// Following the whole App graph would select unrelated editor flows for a single hook change.
function directTests(files: string[], read: (file: string) => string) {
  // Keep the compiler off the common path, including Playwright discovery.
  const { preProcessFile } = createRequire(import.meta.url)('typescript') as typeof import('typescript')
  const bySource = new Map<string, Set<string>>()
  for (const file of files) {
    const { importedFiles } = preProcessFile(read(file))
    for (const { fileName } of importedFiles) {
      if (!fileName.startsWith('.')) continue
      const source = moduleName(posix.join(posix.dirname(file), fileName.replace(/\?.*$/, '')))
      const tests = bySource.get(source) ?? new Set<string>()
      tests.add(file)
      bySource.set(source, tests)
    }
  }
  return bySource
}

export function selectQuickTests(changes: string[], files: Set<string>, read: (path: string) => string) {
  const selected = { unit: new Set<string>(), browser: new Set<string>(), electron: new Set<string>() }
  const gaps = new Set<string>()
  const tests = [...files].filter(quickSuite)
  let imports: ReturnType<typeof directTests> | undefined

  for (const file of changes) {
    const suite = quickSuite(file)
    if (!files.has(file)) {
      gaps.add(file)
    } else if (suite) {
      selected[suite].add(file)
    } else if (/^(src|scripts)\/.*\.(tsx?|mts|css)$/.test(file) && !/\.(test|spec)\.|\/test\//.test(file)) {
      const source = moduleName(file)
      // Split suites use both App.structure.test.tsx and editor-store-archive-view.test.ts.
      const matches = tests.filter((test) => test.startsWith(source + '.') || test.startsWith(source + '-'))
      for (const sample of samples) {
        if (sample.sources.includes(source)) matches.push(...sample.tests)
      }
      if (matches.length === 0) {
        imports ??= directTests(
          tests.filter((test) => quickSuite(test) !== 'electron'),
          read,
        )
        matches.push(...(imports.get(source) ?? []))
      }
      if (matches.length === 0) gaps.add(file)
      for (const test of matches) {
        const target = quickSuite(test)
        if (target && files.has(test)) selected[target].add(test)
        else gaps.add(test)
      }
    } else {
      gaps.add(file)
    }
  }

  return {
    unit: [...selected.unit].sort(),
    browser: [...selected.browser].sort(),
    electron: [...selected.electron].sort(),
    gaps: [...gaps].sort(),
  }
}
