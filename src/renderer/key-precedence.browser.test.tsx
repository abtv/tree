import { describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { installAboutDialog } from './about-dialog'
import { renderApp } from './test/browser-harness'

// Which listener owns a key while a surface is open (`docs/architecture/interaction.md` §8.12). Global keydown
// listeners run by target and phase (window capture, document capture, the React root, the target, window bubble),
// and within one target in registration order, so the owner of a key is decided by the guards listed below rather
// than by one dispatcher. The table runs the real App in Chrome with real key events; a changed guard or a new
// listener changes a row here.

type Role = 'owner' | 'observer'

/**
 * Every `keydown` registration in the renderer and the browser entry, by module: each literal
 * `addEventListener('keydown', …)` and each event-name array containing `'keydown'` that a module registers in a loop.
 */
const LISTENERS: { module: string; registrations: number; role: Role; covers: string }[] = [
  { module: 'renderer/renderer-input-lock.ts', registrations: 1, role: 'owner', covers: 'every key while locked' },
  { module: 'renderer/use-workspace-tabs.ts', registrations: 1, role: 'owner', covers: 'tab shortcuts and gt' },
  { module: 'renderer/vim-leader-keys.ts', registrations: 1, role: 'owner', covers: 'Leader key repeats' },
  { module: 'renderer/use-node-list-drag.ts', registrations: 1, role: 'owner', covers: 'Escape during a drag' },
  { module: 'renderer/use-command-panel.ts', registrations: 1, role: 'owner', covers: 'the command panel' },
  { module: 'renderer/GlobalSearchPopup.tsx', registrations: 1, role: 'owner', covers: 'Global Search' },
  { module: 'renderer/use-local-search.ts', registrations: 1, role: 'owner', covers: 'Find' },
  { module: 'renderer/use-line-numbers.ts', registrations: 1, role: 'owner', covers: 'Ctrl+L' },
  { module: 'renderer/QuitWithoutSavingPrompt.tsx', registrations: 1, role: 'owner', covers: 'the quit prompt' },
  { module: 'renderer/AttachmentPreview.tsx', registrations: 2, role: 'owner', covers: 'the image preview' },
  { module: 'renderer/use-image-preview-transform.ts', registrations: 1, role: 'owner', covers: 'preview zoom' },
  { module: 'renderer/use-popup-navigation.ts', registrations: 1, role: 'owner', covers: 'Vim popup buttons' },
  { module: 'web/menu-focus.ts', registrations: 1, role: 'owner', covers: 'the browser menu' },
  { module: 'renderer/use-node-input-bindings.ts', registrations: 2, role: 'observer', covers: 'pointer state' },
  { module: 'renderer/active-line-highlight.ts', registrations: 1, role: 'observer', covers: 'the typed caret' },
  { module: 'renderer/viewport-reveal.ts', registrations: 1, role: 'observer', covers: 'a deferred reveal' },
  { module: 'renderer/use-left-command-key.ts', registrations: 1, role: 'observer', covers: 'the left Cmd key' },
  { module: 'renderer/App.tsx', registrations: 1, role: 'observer', covers: 'stopping the Agenda alignment' },
  { module: 'renderer/use-scroll-restoration.ts', registrations: 1, role: 'observer', covers: 'user scrolling' },
  { module: 'web/services.ts', registrations: 1, role: 'observer', covers: 'the save status' },
]

const sources = import.meta.glob(
  ['./**/*.{ts,tsx}', '../web/**/*.{ts,tsx}', '!./**/*.test.{ts,tsx}', '!../web/**/*.test.{ts,tsx}', '!./test/**'],
  { query: '?raw', import: 'default', eager: true },
) as Record<string, string>

it('declares every keydown listener of the renderer and the browser entry', () => {
  // A module that names the event only in another form appears with zero registrations and fails the comparison. An
  // extra registration in another form inside a module that is already declared is not detected.
  const registered = Object.entries(sources)
    .filter(([, source]) => /['"`]keydown['"`]/.test(source))
    .map(([path, source]) => ({
      module: path.replace(/^\.\//, 'renderer/').replace(/^\.\.\//, ''),
      registrations:
        (source.match(/addEventListener\(\s*['"]keydown['"]/g)?.length ?? 0) +
        (source.match(/\[[^\]]*['"]keydown['"][^\]]*\]/g)?.length ?? 0),
    }))
    .sort((a, b) => a.module.localeCompare(b.module))

  expect(registered).toEqual(
    LISTENERS.map(({ module, registrations }) => ({ module, registrations })).sort((a, b) =>
      a.module.localeCompare(b.module),
    ),
  )
})

type Surface = 'command panel' | 'Search' | 'Find' | 'image preview' | 'quit prompt' | 'About' | 'Vim help'
type Key = 'Escape' | 'Cmd+F' | 'Cmd+1' | 'Leader s'

const KEYS: Record<Key, string[]> = {
  Escape: ['{Escape}'],
  'Cmd+F': ['{Meta>}f{/Meta}'],
  'Cmd+1': ['{Meta>}1{/Meta}'],
  'Leader s': [' ', 's'],
}

async function syntheticImage(): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(40, 30)
  const context = canvas.getContext('2d')!
  context.fillStyle = '#808080'
  context.fillRect(0, 0, canvas.width, canvas.height)
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
}

const present = (selector: string) => document.querySelector(selector) !== null
const OPEN: Record<Surface, () => boolean> = {
  'command panel': () => present('.action-palette'),
  Search: () => present('[aria-label="Search query"]'),
  Find: () => present('.search-input-line, .local-search-panel'),
  'image preview': () => present('[aria-label="Close image preview"]'),
  'quit prompt': () => present('dialog[open][role="alertdialog"]'),
  About: () => present('dialog[open]#app-about-dialog'),
  'Vim help': () => present('.vim-help-view'),
}

async function setUp(surface: Surface | 'notes') {
  const image = await syntheticImage()
  vi.stubGlobal('treeApi', { ...window.treeApi, readAttachment: async () => image })
  // The quit prompt appears only after saving has stopped (PRODUCT.md §16.2).
  const failingSave =
    surface === 'quit prompt'
      ? {
          save: async () => {
            throw new Error('Synthetic save failure')
          },
        }
      : {}
  const app = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'one', text: 'alpha', attachment: { id: 'precedence-image', mimeType: 'image/png' }, children: [] },
        { id: 'two', text: 'beta', children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'one' },
    services: failingSave,
  })
  // Two tabs, the second active, so Cmd+1 has a tab to choose.
  app.store.openWorkspaceTab(0)
  if (surface === 'quit prompt') {
    for (const text of ['beta one', 'beta two', 'beta three']) {
      app.store.editText('two', text)
      await app.store.flushPersistence().catch(() => undefined)
    }
    await expect.poll(() => app.store.getSnapshot()).toMatchObject({ persistenceLocked: true })
  }
  const editor = await vi.waitFor(() => {
    const input = app.container.querySelector<HTMLElement>('[aria-label="Node 1"]')
    if (input === null || app.container.querySelector('[aria-label="Open image preview"]') === null)
      throw new Error('The editor is not rendered yet')
    return input
  })
  editor.focus()
  await expect.poll(() => document.querySelector('[aria-label="Vim mode"]')?.textContent).toBe('NORMAL')
  return app
}

let about: ReturnType<typeof installAboutDialog> | undefined

async function open(surface: Surface | 'notes', app: Awaited<ReturnType<typeof renderApp>>): Promise<void> {
  if (surface === 'notes') return
  if (surface === 'command panel') await userEvent.keyboard('{Meta>}{Shift>}p{/Shift}{/Meta}')
  else if (surface === 'Search') await userEvent.keyboard('{Meta>};{/Meta}')
  else if (surface === 'Find') await userEvent.keyboard('{Meta>}f{/Meta}')
  else if (surface === 'image preview') await userEvent.keyboard('{Meta>}y{/Meta}')
  else if (surface === 'quit prompt') app.store.requestQuitWithoutSavingPrompt()
  else if (surface === 'About') {
    // About stands for the native modal dialogs: Claude Tool Access and the import and backup confirmations also
    // open with `showModal()` and focus a button.
    about = installAboutDialog('1.0.0')
    about.show()
  } else for (const key of [' ', 'h', 'h']) await userEvent.keyboard(key)
  await expect.poll(OPEN[surface]).toBe(true)
}

/** What a key leads to: the surfaces open afterwards, the active tab and the text of the focused note. */
interface Outcome {
  open: Surface[]
  tab: 0 | 1
  text: string
}

const outcome = (open: Surface[], tab: 0 | 1 = 1, text = 'alpha'): Outcome => ({ open, tab, text })
const stays = (surface: Surface): Outcome => outcome([surface])

// Each row: the surface that is open, the key, and what follows. The command panel, Search, the image preview, the
// quit prompt and About keep the shortcuts; Find yields a tab change, and Vim help yields Find and Search.
// The image preview, the quit prompt and About focus a button (Close, Cancel, Close). Space activates the focused
// button, as for any button, so the Leader key closes them and the following `s` reaches the note: Vim `s` replaces
// the character under the caret, except in the quit prompt, where the locked store refuses the edit (PRODUCT.md §16.2).
const TABLE: [Surface | 'notes', Key, Outcome][] = [
  ['notes', 'Escape', outcome([])],
  ['notes', 'Cmd+F', outcome(['Find'])],
  ['notes', 'Cmd+1', outcome([], 0)],
  ['notes', 'Leader s', outcome(['Search'])],
  ['command panel', 'Escape', outcome([])],
  ['command panel', 'Cmd+F', stays('command panel')],
  ['command panel', 'Cmd+1', stays('command panel')],
  ['command panel', 'Leader s', stays('command panel')],
  ['Search', 'Escape', outcome([])],
  ['Search', 'Cmd+F', stays('Search')],
  ['Search', 'Cmd+1', stays('Search')],
  ['Search', 'Leader s', stays('Search')],
  ['Find', 'Escape', outcome([])],
  ['Find', 'Cmd+F', stays('Find')],
  ['Find', 'Cmd+1', outcome([], 0)],
  ['Find', 'Leader s', stays('Find')],
  ['image preview', 'Escape', outcome([])],
  ['image preview', 'Cmd+F', stays('image preview')],
  ['image preview', 'Cmd+1', stays('image preview')],
  ['image preview', 'Leader s', outcome([], 1, 'lpha')],
  ['quit prompt', 'Escape', outcome([])],
  ['quit prompt', 'Cmd+F', stays('quit prompt')],
  ['quit prompt', 'Cmd+1', stays('quit prompt')],
  ['quit prompt', 'Leader s', outcome([])],
  ['About', 'Escape', outcome([])],
  ['About', 'Cmd+F', stays('About')],
  ['About', 'Cmd+1', stays('About')],
  ['About', 'Leader s', outcome([], 1, 'lpha')],
  ['Vim help', 'Escape', outcome([])],
  ['Vim help', 'Cmd+F', outcome(['Find', 'Vim help'])],
  ['Vim help', 'Cmd+1', stays('Vim help')],
  ['Vim help', 'Leader s', outcome(['Search', 'Vim help'])],
]

describe('key precedence', () => {
  // @requirement PRODUCT.md §20.7
  it.each(TABLE)('with %s open, %s gives the expected owner', async (surface, key, expected) => {
    const app = await setUp(surface)
    await open(surface, app)

    for (const step of KEYS[key]) await userEvent.keyboard(step)

    await expect
      .poll(() => ({
        open: (Object.keys(OPEN) as Surface[]).filter((name) => OPEN[name]()),
        tab: app.store.getWorkspaceTabs().active,
        text: app.node('one').text,
      }))
      .toEqual(expected)
    about?.dispose()
    document.getElementById('app-about-dialog')?.remove()
    about = undefined
  })
})
