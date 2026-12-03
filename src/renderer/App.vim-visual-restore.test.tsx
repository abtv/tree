// @vitest-environment jsdom

import { act, fireEvent, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { dayNumberOf } from '../domain/calendar-date'
import { agendaDayId } from '../domain/document-agenda'
import { createAppHarness, settleApp } from './test/app-harness'

const today = dayNumberOf({ year: 2026, month: 10, day: 8 })

// @requirement PRODUCT.md §20.2.25
// @requirement PRODUCT.md §23.13
it.each(['Agenda', 'keyword'])('restores a displayed node from the %s heading', async (view) => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: [{ id: 'a', text: 'Alex', children: [] }],
      agendaDays: [
        {
          id: agendaDayId(today),
          text: '2026-10-08',
          children: [{ id: 'note', text: 'Calendar note', children: [] }],
        },
      ],
      keywords: ['Alex'],
    },
  })
  if (view === 'Agenda') {
    act(() => f.store.openAgenda())
    await settleApp()
  }
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input)
  for (const key of ['0', 'v', 'l', 'Escape']) await f.press(input, key)
  act(() => {
    if (view === 'Agenda') f.store.selectNotebookDay(today)
    else {
      f.store.openKeyword('alex')
      f.store.selectKeywordHeading()
    }
  })
  await settleApp()
  const heading = document.activeElement as HTMLElement
  expect(heading).not.toHaveClass('node-input')

  if (view === 'Agenda') {
    for (const key of ['d', 'v']) await f.press(heading, key)
    expect(heading).toHaveFocus()
    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
  }
  await f.press(heading, 'g')
  await f.press(heading, 'v')

  const restored = screen.getByRole('textbox', { name: 'Node 1' })
  expect(restored).toHaveFocus()
  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('VISUAL')
  expect(f.selection(restored)).toEqual({ start: 0, end: 2 })
})

// @requirement PRODUCT.md §23.14
it('keeps a whole-node Visual range within one day and excludes headings', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: [{ id: 'tree', text: 'Tree', children: [] }],
      agendaDays: [
        {
          id: agendaDayId(today),
          text: '2026-10-08',
          children: [
            { id: 'first', text: 'First', children: [] },
            { id: 'second', text: 'Second', children: [] },
          ],
        },
        { id: agendaDayId(today + 1), text: '2026-10-09', children: [{ id: 'next', text: 'Next', children: [] }] },
      ],
    },
  })
  act(() => f.store.openAgenda())
  await settleApp()
  const heading = screen.getByRole('textbox', { name: 'Thu Oct 8' })

  await f.press(heading, 'V', { shiftKey: true })
  expect(heading).toHaveFocus()
  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')

  const input = f.container.querySelector<HTMLElement>('[data-node-id="first"] .node-input')!
  await f.focus(input)
  await f.press(input, 'V', { shiftKey: true })
  await f.press(input, 'j')
  const second = f.container.querySelector<HTMLElement>('[data-node-id="second"] .node-input')!
  await f.press(second, 'j')

  expect(second).toHaveFocus()
  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('VISUAL NODE')
  expect(f.snapshot().agendaNotebook?.day).toBe(today)

  await f.press(second, 'd')

  expect(f.container.querySelector('[data-node-id="first"]')).toBeNull()
  expect(f.container.querySelector('[data-node-id="second"]')).toBeNull()
  expect(f.container.querySelector('[data-node-id="next"]')).not.toBeNull()
})

// @requirement PRODUCT.md §23.5
it.each(['v', 'V'])('only clears %s when folding the day containing the selection', async (key) => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: [{ id: 'tree', text: 'Tree', children: [] }],
      agendaDays: [
        { id: agendaDayId(today), text: '2026-10-08', children: [{ id: 'note', text: 'Calendar note', children: [] }] },
        { id: agendaDayId(today + 1), text: '2026-10-09', children: [{ id: 'next', text: 'Next', children: [] }] },
      ],
    },
  })
  act(() => f.store.openAgenda())
  await settleApp()
  const input = f.container.querySelector<HTMLElement>('[data-node-id="note"] .node-input')!
  await f.focus(input)
  await f.press(input, key, { shiftKey: key === 'V' })
  const mode = screen.getByLabelText('Vim mode')

  fireEvent.click(screen.getByRole('button', { name: 'Collapse Fri Oct 9' }))

  expect(mode).toHaveTextContent(key === 'V' ? 'VISUAL NODE' : 'VISUAL')
  expect(input).toHaveFocus()

  fireEvent.click(screen.getByRole('button', { name: 'Collapse Thu Oct 8' }))

  expect(mode).toHaveTextContent('NORMAL')
  expect(screen.getByRole('textbox', { name: 'Thu Oct 8' })).toHaveFocus()
  expect(input).not.toBeInTheDocument()
})
