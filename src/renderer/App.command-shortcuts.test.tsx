// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { commandRegistry, type CommandShortcut } from '../application/command-registry'
import type { Document } from '../domain/document'
import { createAppHarness, settleApp } from './test/app-harness'

// The command registry holds each application shortcut once: the command panel shows it and the native menu
// derives its accelerator from it (`docs/architecture/command-panel.md` §7.2). The renderer's key handlers match
// the key themselves. Each case presses the key that the registry names, in the real App with a real store, and
// expects the effect of that command (`docs/PRODUCT.md` §20.2.30). The last test fails when a registry shortcut
// has no case. The rules of each command and its other input paths keep their own tests.

type Harness = Awaited<ReturnType<typeof createAppHarness>>

const notes: Document = {
  roots: [
    { id: 'start', text: 'start', children: [] },
    { id: 'one', text: 'apple one', children: [] },
    { id: 'two', text: 'apple two', children: [] },
    { id: 'three', text: 'apple three', children: [] },
  ],
}

// The `code` of each symbol key on a US keyboard and the character it types with Shift.
const SYMBOL_KEYS: Readonly<Record<string, { code: string; shifted: string }>> = {
  ';': { code: 'Semicolon', shifted: ':' },
  '[': { code: 'BracketLeft', shifted: '{' },
  ']': { code: 'BracketRight', shifted: '}' },
}

/** The keydown that a US keyboard sends on an Apple platform for a registry shortcut. */
function shortcutKeydown(shortcut: CommandShortcut): KeyboardEventInit & { key: string } {
  const symbol = SYMBOL_KEYS[shortcut.key]
  if (symbol === undefined && !/^[A-Z]$/.test(shortcut.key)) throw new Error(`No key model for ${shortcut.key}`)
  const shiftKey = shortcut.shift === true

  return {
    key: symbol === undefined ? shortcut.key.toLowerCase() : shiftKey ? symbol.shifted : shortcut.key,
    code: symbol?.code ?? `Key${shortcut.key}`,
    metaKey: shortcut.control !== true,
    ctrlKey: shortcut.control === true || shortcut.withControl === true,
    shiftKey,
  }
}

async function pressShortcut(f: Harness, name: string): Promise<void> {
  const shortcut = commandRegistry.find((command) => command.name === name)?.shortcut
  if (shortcut === undefined) throw new Error(`Missing shortcut for ${name}`)
  const { key, ...modifiers } = shortcutKeydown(shortcut)

  await f.press(document.activeElement as HTMLElement, key, modifiers)
}

const editor = (row: number) => screen.getByRole('textbox', { name: `Node ${row}` })
const findDraft = (f: Harness) => f.store.search.session.getSnapshot().draft
const findCount = () => document.querySelector('.search-count')?.textContent
const searchPopup = () => screen.queryByRole('searchbox', { name: 'Search query' })

/** Opens workspace tabs until `count` exist, then activates the tab at `active`. */
async function openTabs(f: Harness, count: number, active: number): Promise<void> {
  for (let open = 1; open < count; open += 1) f.store.openWorkspaceTab(0)
  f.store.switchWorkspaceTab(active, 0)
  await settleApp()
}

/**
 * Confirms a Find query and closes its prompt, so the first match after the first row is current. Returns the
 * match count that the confirmed query showed.
 */
async function confirmFind(f: Harness, query: string): Promise<string | null | undefined> {
  await pressShortcut(f, 'find')
  const prompt = screen.getByRole('textbox', { name: 'Search' })
  fireEvent.change(prompt, { target: { value: query } })
  await settleApp()
  await f.press(prompt, 'Enter')
  const confirmed = findCount()
  await f.press(prompt, 'Escape')

  return confirmed
}

// Each case arranges its state, presses the shortcut of its command through `press`, and checks the effect.
const CASES: Readonly<Record<string, (f: Harness, press: () => Promise<void>) => Promise<void>>> = {
  quit: async (_f, press) => {
    const quit = vi.spyOn(window.treeApi, 'quit')

    await press()

    expect(quit).toHaveBeenCalledOnce()
  },
  find: async (f, press) => {
    expect(findDraft(f)).toBeUndefined()

    await press()

    expect(findDraft(f)).toBe('')
    expect(screen.getByRole('textbox', { name: 'Search' })).toHaveFocus()
  },
  'find-next': async (f, press) => {
    expect(await confirmFind(f, 'apple')).toBe('1 / 3')

    await press()

    expect(findCount()).toBe('2 / 3')
  },
  'find-previous': async (f, press) => {
    expect(await confirmFind(f, 'apple')).toBe('1 / 3')

    await press()

    expect(findCount()).toBe('3 / 3')
  },
  'search-all-nodes': async (_f, press) => {
    expect(searchPopup()).toBeNull()

    await press()

    expect(searchPopup()).not.toBeNull()
  },
  'close-tab': async (f, press) => {
    await openTabs(f, 2, 1)

    await press()

    expect(f.store.getWorkspaceTabs().tabs).toHaveLength(1)
  },
  'show-previous-tab': async (f, press) => {
    await openTabs(f, 3, 1)

    await press()

    expect(f.store.getWorkspaceTabs().active).toBe(0)
  },
  'show-next-tab': async (f, press) => {
    await openTabs(f, 3, 1)

    await press()

    expect(f.store.getWorkspaceTabs().active).toBe(2)
  },
  'toggle-sidebar': async (f, press) => {
    await openTabs(f, 2, 1)

    await press()

    expect(f.store.isTabColumnHidden()).toBe(true)
  },
  'toggle-line-numbers': async (_f, press) => {
    const setLineNumbers = vi.fn(async () => undefined)
    Object.assign(window.treeApi, { setLineNumbers })

    await press()

    expect(setLineNumbers).toHaveBeenCalledExactlyOnceWith(true)
  },
}

// @requirement PRODUCT.md §20.2.30
it.each(Object.keys(CASES))('runs %s when the key of its registry shortcut is pressed', async (name) => {
  const f = await createAppHarness({ vimEnabled: false, document: notes })
  await f.focus(editor(1), 0)

  await CASES[name]!(f, () => pressShortcut(f, name))
})

it('has a case for every shortcut of the command registry', () => {
  const withShortcut = commandRegistry.filter((command) => command.shortcut !== undefined).map(({ name }) => name)

  expect(Object.keys(CASES).sort()).toEqual(withShortcut.sort())
})
