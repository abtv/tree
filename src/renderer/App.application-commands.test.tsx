// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { Document } from '../domain/document'
import { createAppHarness } from './test/app-harness'

// Each application command of application-commands.ts runs here through every input path that reaches it
// (`docs/PRODUCT.md` §20.7) with the real App and store: the command panel and the editor shortcut.
// application-commands.test.ts owns the rules of each command.

type Harness = Awaited<ReturnType<typeof createAppHarness>>

const document_: Document = {
  roots: [
    { id: 'meet', text: 'call Carol now', children: [] },
    { id: 'project', text: 'Project', children: [{ id: 'task', text: 'ask carol', children: [] }] },
  ],
}

const vimMode = () => screen.getByLabelText('Vim mode').textContent

// The shortcut opens the panel in every mode, character Visual included.
async function runPanelCommand(f: Harness, from: HTMLElement, name: string): Promise<void> {
  await f.press(from, 'p', { metaKey: true, shiftKey: true })
  const command = screen.getByRole('combobox', { name: 'Command' })
  fireEvent.change(command, { target: { value: name } })
  await f.press(command, 'Enter')
}

// @requirement PRODUCT.md §9.1
// @requirement PRODUCT.md §20.15
it.each(['command panel', 'shortcut'] as const)('reports a rejected quit request from the %s', async (path) => {
  const quit = vi.fn(async () => {
    throw new Error('Synthetic quit failure')
  })
  Object.assign(window.treeApi, { quit })
  const f = await createAppHarness({ vimEnabled: true, document: document_ })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input, 0)

  if (path === 'command panel') await runPanelCommand(f, input, 'quit')
  else await f.press(input, 'q', { metaKey: true })

  expect(quit).toHaveBeenCalledOnce()
  expect(screen.getByRole('alert')).toHaveTextContent('Operation failed: Synthetic quit failure')
})

// @requirement PRODUCT.md §2.4
it('toggles the selected Tree node fold and keeps the mode and caret from the shortcut', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: document_,
    location: { currentParentId: null, selectedNodeId: 'project' },
  })
  const input = () => screen.getByRole('textbox', { name: 'Node 2' })
  await f.focus(input(), 3)
  const fold = () => screen.getByRole('button', { name: /^(Expand|Collapse) node 2$/ })
  expect(fold()).toHaveAttribute('aria-expanded', 'false')

  await f.press(input(), 'e', { metaKey: true })

  expect(fold()).toHaveAttribute('aria-expanded', 'true')
  expect(vimMode()).toBe('NORMAL')
  expect(input()).toHaveFocus()
  expect(f.selection(input()).start).toBe(3)
})
