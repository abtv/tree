import { expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { dayNumberOf, formatCanonicalDate } from '../domain/calendar-date'
import { agendaDayId } from '../domain/document-agenda'
import { editorAt, renderApp } from './test/browser-harness'

// Use trusted presses to exercise focus before click and the primary modifier on a rendered keyword.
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
  await userEvent.keyboard('{ArrowUp}{Enter}')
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
  'opens the clicked keyword from an Agenda note with a hand pointer (Vim %s)',
  async (vimEnabled) => {
    const date = { year: 2026, month: 10, day: 8 }
    const today = dayNumberOf(date)
    const { container, store } = await renderApp({
      vimEnabled,
      services: { today: () => today },
      document: {
        roots: [{ id: 'entry', text: 'Call Alex', children: [] }],
        agendaDays: [
          {
            id: agendaDayId(today),
            text: formatCanonicalDate(date),
            children: [{ id: 'calendar-entry', text: 'Team asks Alex', children: [] }],
          },
        ],
        keywords: ['Alex', 'Team'],
      },
      location: { currentParentId: null, selectedNodeId: 'entry' },
    })
    const editor = await editorAt(container, 1)
    editor.focus()
    // The View menu's Agenda command; Agenda has no keyboard shortcut outside Vim (`docs/PRODUCT.md` §23.1).
    store.openAgenda(0)
    const row = () => container.querySelector<HTMLElement>('.node-row[data-node-id="calendar-entry"]')
    await vi.waitFor(() => {
      if (row() === null) throw new Error('The Calendar note is not visible yet')
    })
    const occurrences = () => [...row()!.querySelectorAll<HTMLElement>('.node-input .keyword-text')]

    expect(row()!.querySelector('.node-input')).not.toBeNull()
    expect(occurrences().map((span) => span.textContent)).toEqual(['Team', 'Alex'])

    await userEvent.keyboard('{Meta>}')

    await expect.poll(() => getComputedStyle(occurrences()[1]!).cursor).toBe('pointer')

    await userEvent.click(occurrences()[1]!, { modifiers: ['Meta'] })
    await userEvent.keyboard('{/Meta}')

    await expect.poll(() => container.querySelector('.location-bar')?.textContent).toMatch(/^Keyword\s*›\s*Alex$/)
  },
)
