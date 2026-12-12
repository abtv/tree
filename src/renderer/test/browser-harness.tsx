import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, vi } from 'vitest'
import { App } from '../App'
import { createRealStoreHarness, type RealStoreOptions } from './real-store-harness'
import '../styles.css'

// The browser tier (docs/DEVELOPMENT.md §8) renders the real App and store in Chrome with the production
// stylesheet and bundled font. Only host services are substituted; layout, focus, caret and input are real.
let mounted: { root: Root; container: HTMLElement } | undefined

beforeEach(() => {
  vi.stubGlobal('treeApi', {
    getAlwaysOnTop: async () => false,
    setAlwaysOnTop: async () => undefined,
    getAppearance: async () => 'system',
    setAppearance: async () => undefined,
    getCommandHistory: async () => [],
    setCommandHistory: async () => undefined,
    setVimEnabled: async () => undefined,
    quit: async () => undefined,
    quitWithoutSaving: async () => undefined,
  })
})

afterEach(() => {
  mounted?.root.unmount()
  mounted?.container.remove()
  mounted = undefined
  vi.unstubAllGlobals()
})

export async function renderApp(options: RealStoreOptions & { vimEnabled: boolean; workspaceTabsAvailable?: boolean }) {
  await document.fonts.load('15px "JetBrains Mono"')
  const workspaceTabs = options.workspaceTabsAvailable ?? true
  // The store has workspace tabs exactly when App renders the desktop editor, as in the shipped builds.
  const harness = await createRealStoreHarness({ ...options, services: { workspaceTabs, ...options.services } })
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  mounted = { root, container }
  root.render(
    <App store={harness.store} initialVimEnabled={options.vimEnabled} workspaceTabsAvailable={workspaceTabs} />,
  )
  return { ...harness, container }
}

/** The editor of the visible row at a one-based position, once it is rendered. */
export async function editorAt(container: HTMLElement, row: number): Promise<HTMLElement> {
  // A React commit usually lands before the next frame. Keep the full timeout for slow workers.
  return vi.waitFor(
    () => {
      const editor = container.querySelectorAll<HTMLElement>('.node-input')[row - 1]
      if (editor === undefined) throw new Error(`Row ${row} has no editor yet`)
      return editor
    },
    { interval: 10 },
  )
}

/** The caret offset the user sees, for both a textarea and the rich editor. */
export function caretOffset(editor: HTMLElement): number {
  if (editor instanceof HTMLTextAreaElement) return editor.selectionStart
  const selection = editor.ownerDocument.getSelection()
  if (selection === null || selection.rangeCount === 0) return -1
  const range = editor.ownerDocument.createRange()
  range.selectNodeContents(editor)
  range.setEnd(selection.anchorNode ?? editor, selection.anchorOffset)
  return range.toString().length
}

/** Text for `userEvent.keyboard`, with its descriptor characters typed literally. */
export function literalKeys(text: string): string {
  return text.replace(/[{[]/g, (character) => character + character)
}
