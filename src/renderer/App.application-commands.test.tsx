// @vitest-environment jsdom
import { act, fireEvent, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { Document } from '../domain/document'
import { dayNumberOf } from '../domain/calendar-date'
import { agendaDayId } from '../domain/document-agenda'
import { setSelectionRange } from './editor-dom'
import { createAppHarness } from './test/app-harness'

// Each application command of application-commands.ts runs here through every input path that reaches it
// (`docs/PRODUCT.md` §20.7) with the real App and store: the command panel, Leader, the editor shortcut and the
// browser menu. The Agenda date heading's own `Cmd+E` runs the view's day toggle, which its fold button shares; it is
// compared with Leader here. application-commands.test.ts owns the rules of each command.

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

// A multi-character selection kept when Vim editing is turned on stays in Normal mode (§20.2.3). Leader acts on the
// word at its start and the command on the whole selection. Which result both paths should give is an open owner
// question, so this records the current results.
// @requirement PRODUCT.md §20.16.1
it.each([
  ['Leader', ['call']],
  ['command panel', ['call Carol']],
] as const)('keeps the current result for a selection kept in Normal mode from the %s', async (path, expected) => {
  const f = await createAppHarness({ vimEnabled: false, document: document_ })
  const input = () => screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input(), 0)
  act(() => setSelectionRange(input(), 0, 10))
  await runPanelCommand(f, input(), 'toggle-vim-editing')

  expect(vimMode()).toBe('NORMAL')
  expect(f.selection(input())).toEqual({ start: 0, end: 10 })

  if (path === 'Leader') await pressLeader(f, input(), 't', 'k')
  else await runPanelCommand(f, input(), 'toggle-keyword')

  expect(keywords(f)).toEqual(expected)
})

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

// @requirement PRODUCT.md §23.5
it.each(['Leader', 'heading shortcut'] as const)('toggles the selected Agenda day fold from the %s', async (path) => {
  const today = dayNumberOf({ year: 2026, month: 10, day: 8 })
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: [{ id: 'tree', text: 'Tree origin', children: [] }],
      agendaDays: [
        { id: agendaDayId(today), text: '2026-10-08', children: [{ id: 'note', text: 'Note', children: [] }] },
      ],
    },
  })
  await f.toggleAgenda()
  const date = screen.getByRole('textbox', { name: 'Thu Oct 8' })
  expect(f.snapshot().agendaNotebook?.collapsedDays.has(today)).toBe(false)

  if (path === 'Leader') await pressLeader(f, date, 'e')
  else await f.press(date, 'e', { metaKey: true })

  expect(f.snapshot().agendaNotebook?.collapsedDays.has(today)).toBe(true)
  expect(f.snapshot().agendaNotebook?.headingSelected).toBe(true)
})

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

// @requirement PRODUCT.md §23.1
// @requirement PRODUCT.md §20.2.32
it.each(['command panel', 'Leader', 'browser menu'] as const)(
  'shows Agenda and returns to the Tree selection and caret from the %s',
  async (path) => {
    const f = await createAppHarness({
      vimEnabled: true,
      document: document_,
      location: { currentParentId: null, selectedNodeId: 'project' },
    })
    const tree = () => screen.getByRole('textbox', { name: 'Node 2' })
    await f.focus(tree(), 3)
    const show = async (view: 'agenda' | 'tree'): Promise<void> => {
      const from = document.activeElement as HTMLElement
      if (path === 'command panel') await runPanelCommand(f, from, `show-${view}`)
      else if (path === 'Leader') await pressLeader(f, from, 'p')
      else await f.toggleAgenda()
    }

    await show('agenda')

    expect(f.snapshot().agendaNotebook).toBeDefined()
    expect(screen.getByRole('textbox', { name: 'Thu Oct 8' })).toHaveFocus()

    await show('tree')

    expect(f.snapshot().agendaNotebook).toBeUndefined()
    expect(f.snapshot().location).toEqual({ currentParentId: null, selectedNodeId: 'project' })
    expect(tree()).toHaveFocus()
    expect(f.selection(tree()).start).toBe(3)
    expect(vimMode()).toBe('NORMAL')
  },
)

// @requirement PRODUCT.md §20.2.32
it.each(['Leader', 'browser menu'] as const)('leaves the shortcut reference for Agenda from the %s', async (path) => {
  const f = await createAppHarness({ vimEnabled: true, document: document_ })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input, 0)
  await pressLeader(f, input, 'h', 'h')
  const help = screen.getByRole('heading', { name: 'Vim shortcuts' })
  expect(help).toHaveFocus()

  if (path === 'Leader') await pressLeader(f, help, 'p')
  else await f.toggleAgenda()

  expect(screen.queryByRole('heading', { name: 'Vim shortcuts' })).toBeNull()
  expect(f.snapshot().agendaNotebook).toBeDefined()
})
