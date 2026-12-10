// @vitest-environment jsdom
import { act, fireEvent, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { Document } from '../domain/document'
import { setSelectionRange } from './editor-dom'
import { createAppHarness } from './test/app-harness'

// Each application command of application-commands.ts runs here through every input path that reaches it
// (`docs/PRODUCT.md` §20.7) with the real App and store: the command panel, Leader and the editor shortcut.
// application-commands.test.ts owns the rules of each command.

type Harness = Awaited<ReturnType<typeof createAppHarness>>

const document_: Document = {
  roots: [
    { id: 'meet', text: 'call Carol now', children: [] },
    { id: 'project', text: 'Project', children: [{ id: 'task', text: 'ask carol', children: [] }] },
  ],
}

const vimMode = () => screen.getByLabelText('Vim mode').textContent
const keywords = (f: Harness) => f.snapshot().document.keywords

// The shortcut opens the panel in every mode, character Visual included.
async function runPanelCommand(f: Harness, from: HTMLElement, name: string): Promise<void> {
  await f.press(from, 'p', { metaKey: true, shiftKey: true })
  const command = screen.getByRole('combobox', { name: 'Command' })
  fireEvent.change(command, { target: { value: name } })
  await f.press(command, 'Enter')
}

async function pressLeader(f: Harness, from: HTMLElement, ...keys: string[]): Promise<void> {
  for (const key of [' ', ...keys]) await f.press(from, key)
}

// @requirement PRODUCT.md §9.1
// @requirement PRODUCT.md §20.15
it.each(['command panel', 'Leader', 'shortcut'] as const)(
  'reports a rejected quit request from the %s',
  async (path) => {
    const quit = vi.fn(async () => {
      throw new Error('Synthetic quit failure')
    })
    Object.assign(window.treeApi, { quit })
    const f = await createAppHarness({ vimEnabled: true, document: document_ })
    const input = screen.getByRole('textbox', { name: 'Node 1' })
    await f.focus(input, 0)

    if (path === 'command panel') await runPanelCommand(f, input, 'quit')
    else if (path === 'Leader') await pressLeader(f, input, 'q')
    else await f.press(input, 'q', { metaKey: true })

    expect(quit).toHaveBeenCalledOnce()
    expect(screen.getByRole('alert')).toHaveTextContent('Operation failed: Synthetic quit failure')
  },
)

// @requirement PRODUCT.md §20.16.1
// @requirement PRODUCT.md §20.2.28
it.each(['Leader', 'command panel'] as const)(
  'marks the character Visual selection extended to whole words and returns to Normal from the %s',
  async (path) => {
    const f = await createAppHarness({ vimEnabled: true, document: document_ })
    const input = () => screen.getByRole('textbox', { name: 'Node 1' })
    await f.focus(input(), 6)
    await f.press(input(), 'v')
    for (const key of ['l', 'l', 'l', 'l', 'l']) await f.press(input(), key)

    if (path === 'Leader') await pressLeader(f, input(), 't', 'k')
    else await runPanelCommand(f, input(), 'toggle-keyword')

    expect(keywords(f)).toEqual(['Carol now'])
    expect(vimMode()).toBe('NORMAL')
    expect(input()).toHaveFocus()
  },
)

// @requirement PRODUCT.md §20.16.1
it.each(['Leader', 'command panel'] as const)('marks the word under the Normal caret from the %s', async (path) => {
  const f = await createAppHarness({ vimEnabled: true, document: document_ })
  const input = () => screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input(), 7)

  if (path === 'Leader') await pressLeader(f, input(), 't', 'k')
  else await runPanelCommand(f, input(), 'toggle-keyword')

  expect(keywords(f)).toEqual(['Carol'])
  expect(vimMode()).toBe('NORMAL')
})

// A multi-character selection kept when Vim editing is turned on stays in Normal mode (§20.2.3).
// @requirement PRODUCT.md §20.16.1
it.each(['Leader', 'command panel'] as const)(
  'marks a selection kept in Normal mode extended to whole words from the %s',
  async (path) => {
    const f = await createAppHarness({ vimEnabled: false, document: document_ })
    const input = () => screen.getByRole('textbox', { name: 'Node 1' })
    await f.focus(input(), 0)
    act(() => setSelectionRange(input(), 0, 10))
    await runPanelCommand(f, input(), 'toggle-vim-editing')

    expect(vimMode()).toBe('NORMAL')
    expect(f.selection(input())).toEqual({ start: 0, end: 10 })

    if (path === 'Leader') await pressLeader(f, input(), 't', 'k')
    else await runPanelCommand(f, input(), 'toggle-keyword')

    expect(keywords(f)).toEqual(['call Carol'])
  },
)

// @requirement PRODUCT.md §20.16.1
it('marks the selection extended to whole words from the command panel in standard editing', async () => {
  const f = await createAppHarness({ vimEnabled: false, document: document_ })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input, 0)
  act(() => setSelectionRange(input, 6, 12))

  await runPanelCommand(f, input, 'toggle-keyword')

  expect(keywords(f)).toEqual(['Carol now'])
})

// @requirement PRODUCT.md §20.16.4
it.each(['Leader', 'command panel'] as const)(
  'removes the keyword of the selected keyword heading from the %s',
  async (path) => {
    const f = await createAppHarness({ vimEnabled: true, document: { ...document_, keywords: ['Bob', 'Carol'] } })
    act(() => f.store.openKeyword('bob'))
    const heading = screen.getByRole('heading', { name: 'Bob' })
    await f.focus(heading)

    if (path === 'Leader') await pressLeader(f, heading, 't', 'k')
    else await runPanelCommand(f, heading, 'toggle-keyword')

    expect(keywords(f)).toEqual(['Carol'])
    expect(f.snapshot().keywordView?.headingSelected).toBe(true)
  },
)

// @requirement PRODUCT.md §2.4
// @requirement PRODUCT.md §20.2.32
it.each(['Leader', 'shortcut'] as const)(
  'toggles the selected Tree node fold and keeps the mode and caret from the %s',
  async (path) => {
    const f = await createAppHarness({
      vimEnabled: true,
      document: document_,
      location: { currentParentId: null, selectedNodeId: 'project' },
    })
    const input = () => screen.getByRole('textbox', { name: 'Node 2' })
    await f.focus(input(), 3)
    const fold = () => screen.getByRole('button', { name: /^(Expand|Collapse) node 2$/ })
    expect(fold()).toHaveAttribute('aria-expanded', 'false')

    if (path === 'Leader') await pressLeader(f, input(), 'e')
    else await f.press(input(), 'e', { metaKey: true })

    expect(fold()).toHaveAttribute('aria-expanded', 'true')
    expect(vimMode()).toBe('NORMAL')
    expect(input()).toHaveFocus()
    expect(f.selection(input()).start).toBe(3)
  },
)

// @requirement PRODUCT.md §20.16.4
it('leaves the folds unchanged with Leader e on the selected keyword heading', async () => {
  const f = await createAppHarness({ vimEnabled: true, document: { ...document_, keywords: ['Carol'] } })
  act(() => {
    f.store.openKeyword('carol')
    f.store.selectKeywordHeading()
  })
  const heading = screen.getByRole('heading', { name: 'Carol' })
  await f.focus(heading)
  expect(f.snapshot().keywordView?.headingSelected).toBe(true)
  const applyFold = vi.spyOn(f.store, 'applyFold')

  await pressLeader(f, heading, 'e')

  expect(applyFold).not.toHaveBeenCalled()
  expect(f.snapshot().keywordView?.headingSelected).toBe(true)
})
