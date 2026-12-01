import { expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { editorAt, renderApp } from './test/browser-harness'

// Keyword-view pointer cases that need a trusted press: the press focuses the editor before its click, and a Cmd+press
// on read-only Agenda text must not activate the row before the click arrives. They moved here from
// e2e/electron/keywords.spec.ts; App.keywords.test.tsx owns the same rules through focus() and synthetic clicks.
const vimMode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()

const keywordTexts = (element: Element | null | undefined): (string | null)[] =>
  [...(element?.querySelectorAll('.keyword-text') ?? [])].map((span) => span.textContent)

// @requirement PRODUCT.md §20.16.4
it('gives the selection back to the row the heading left when that row is clicked', async () => {
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'bob', text: 'Call Bob now', children: [] }], keywords: ['Bob'] },
    location: { currentParentId: null, selectedNodeId: 'bob' },
  })
  const row = () => container.querySelector<HTMLElement>('.node-row[data-node-id="bob"] .node-input')!
  const heading = () => container.querySelector<HTMLElement>('.keyword-heading-text')
  await editorAt(container, 1)
  row().focus()
  await userEvent.keyboard('{Escape}')
  await expect.poll(vimMode).toBe('NORMAL')

  await userEvent.keyboard(' s')
  await expect.poll(() => container.querySelector('.global-search-popup')).not.toBeNull()
  await userEvent.keyboard('{Enter}')
  await expect.poll(heading).not.toBeNull()
  await userEvent.keyboard('k')
  await expect.poll(() => document.activeElement === heading()).toBe(true)

  // The press at the start of the first word focuses the row before its click places the caret there.
  await userEvent.click(row(), { position: { x: 4, y: 8 } })

  await expect.poll(() => document.activeElement === row()).toBe(true)

  await userEvent.keyboard(' tk')

  await expect.poll(() => keywordTexts(row())).toEqual(['Call', 'Bob'])
  expect(heading()).not.toBeNull()
})

// @requirement PRODUCT.md §20.16.2
// @requirement PRODUCT.md §20.16.4
it.each([false, true])(
  'opens the clicked keyword from a read-only Agenda row with a hand pointer (Vim %s)',
  async (vimEnabled) => {
    const { container } = await renderApp({
      vimEnabled,
      document: {
        roots: [{ id: 'entry', text: 'Team asks Alex 2000-01-01', marked: true, children: [] }],
        keywords: ['Alex', 'Team'],
      },
      location: { currentParentId: null, selectedNodeId: 'entry' },
    })
    const editor = await editorAt(container, 1)
    editor.focus()
    await userEvent.keyboard('{Meta>}p{/Meta}')
    const row = () => container.querySelector<HTMLElement>('.agenda-row[data-node-id="entry"]')
    await vi.waitFor(() => {
      if (row() === null) throw new Error('The marked node is not listed under Today yet')
    })
    const occurrences = () => [...row()!.querySelectorAll<HTMLElement>('.agenda-text .keyword-text')]

    expect(row()!.querySelector('.node-input')).toBeNull()
    expect(occurrences().map((span) => span.textContent)).toEqual(['Team', 'Alex'])

    await userEvent.keyboard('{Meta>}')

    await expect.poll(() => getComputedStyle(occurrences()[1]!).cursor).toBe('pointer')

    await userEvent.click(occurrences()[1]!, { modifiers: ['Meta'] })
    await userEvent.keyboard('{/Meta}')

    await expect.poll(() => container.querySelector('.location-bar')?.textContent).toMatch(/^Keyword\s*›\s*Alex$/)
  },
)
