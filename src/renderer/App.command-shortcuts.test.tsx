// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { commandRegistry, type CommandShortcut } from '../application/command-registry'
import type { Document } from '../domain/document'
import { createAppHarness } from './test/app-harness'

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

/** The keydown that a US keyboard sends on an Apple platform for a registry shortcut. */
function shortcutKeydown(shortcut: CommandShortcut): KeyboardEventInit & { key: string } {
  if (!/^[A-Z]$/.test(shortcut.key)) throw new Error(`No key model for ${shortcut.key}`)

  return {
    key: shortcut.key.toLowerCase(),
    code: `Key${shortcut.key}`,
    metaKey: shortcut.control !== true,
    ctrlKey: shortcut.control === true,
    shiftKey: shortcut.shift === true,
  }
}

async function pressShortcut(f: Harness, name: string): Promise<void> {
  const shortcut = commandRegistry.find((command) => command.name === name)?.shortcut
  if (shortcut === undefined) throw new Error(`Missing shortcut for ${name}`)
  const { key, ...modifiers } = shortcutKeydown(shortcut)

  await f.press(document.activeElement as HTMLElement, key, modifiers)
}

const editor = (row: number) => screen.getByRole('textbox', { name: `Node ${row}` })
const searchPopup = () => screen.queryByRole('searchbox', { name: 'Search query' })

// Each case arranges its state, presses the shortcut of its command through `press`, and checks the effect.
const CASES: Readonly<Record<string, (f: Harness, press: () => Promise<void>) => Promise<void>>> = {
  quit: async (_f, press) => {
    const quit = vi.spyOn(window.treeApi, 'quit')

    await press()

    expect(quit).toHaveBeenCalledOnce()
  },
  'search-all-nodes': async (_f, press) => {
    expect(searchPopup()).toBeNull()

    await press()

    expect(searchPopup()).toHaveFocus()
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
