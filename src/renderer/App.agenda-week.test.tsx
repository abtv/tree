// @vitest-environment jsdom
import { act, fireEvent, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { calendarDateOf, dayNumberOf, formatCanonicalDate } from '../domain/calendar-date'
import { agendaDayId } from '../domain/document-agenda'
import { createAppHarness, settleApp } from './test/app-harness'

// @requirement PRODUCT.md §23.9
// @requirement PRODUCT.md §23.13
it('moves left from the displayed Vim block at the end of a date', async () => {
  const f = await createAppHarness({ vimEnabled: true })
  await f.press(screen.getByRole('textbox', { name: 'Node 1' }), 'p', { metaKey: true })
  const date = screen.getByRole<HTMLInputElement>('textbox', { name: 'Thu Oct 8' })

  await f.press(date, '$', { shiftKey: true })
  const end = date.selectionStart
  await f.press(date, 'h')
  await f.press(date, 'v')

  expect(end).toBe(8)
  expect(date.value.slice(date.selectionStart!, date.selectionEnd!)).toBe(' ')
})

// @requirement PRODUCT.md §23.9
// @requirement PRODUCT.md §23.13
it('reads the argument of a Vim find or replace on a date as a character, not a command', async () => {
  const f = await createAppHarness({ vimEnabled: true })
  await f.press(screen.getByRole('textbox', { name: 'Node 1' }), 'p', { metaKey: true })
  const date = screen.getByRole<HTMLInputElement>('textbox', { name: 'Thu Oct 8' })
  const document = f.snapshot().document
  const notebook = f.snapshot().agendaNotebook
  const caretAfter = async (...keys: string[]): Promise<number | null> => {
    for (const key of keys) await f.press(date, key)
    return date.selectionStart
  }

  expect(await caretAfter('f', 'c')).toBe(5)
  expect(await caretAfter('r', 'o')).toBe(5)
  expect(await caretAfter('F', 'h')).toBe(1)
  expect(await caretAfter('t', 'j')).toBe(1)
  expect(await caretAfter('t', '8')).toBe(7)
  expect(await caretAfter('2', 'F', 'c')).toBe(7)
  expect(await caretAfter('T', 'o')).toBe(7)
  expect(await caretAfter('F', ' ')).toBe(3)
  expect(await caretAfter(',')).toBe(7)
  expect(await caretAfter('d', 'f', 'o')).toBe(7)
  expect(await caretAfter('y', 't', 'j')).toBe(7)

  expect(date).toHaveFocus()
  expect(f.snapshot().document).toBe(document)
  expect(f.snapshot().agendaNotebook).toEqual(notebook)
  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
})

// @requirement PRODUCT.md §23.9
// @requirement PRODUCT.md §23.13
it('extends a character Visual date selection with a find and refuses replace', async () => {
  const f = await createAppHarness({ vimEnabled: true })
  await f.press(screen.getByRole('textbox', { name: 'Node 1' }), 'p', { metaKey: true })
  const date = screen.getByRole<HTMLInputElement>('textbox', { name: 'Thu Oct 8' })
  const selected = (): string => date.value.slice(date.selectionStart!, date.selectionEnd!)
  await f.press(date, 'v')

  await f.press(date, 'r')
  await f.press(date, 'l')

  expect(selected()).toBe('Th')

  await f.press(date, 'f')
  await f.press(date, 'c')

  expect(selected()).toBe('Thu Oc')
  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('VISUAL')
})

// @requirement PRODUCT.md §20.2.16
// @requirement PRODUCT.md §20.2.32
it.each([
  { pending: 'g', next: 'd', result: 'keeps the week' },
  { pending: '3', next: 'j', result: 'moves one step' },
  { pending: 'z', next: 'a', result: 'keeps the day open' },
])('discards a pending date command at Space, so a later $next $result', async ({ pending, next }) => {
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
  await f.press(screen.getByRole('textbox', { name: 'Node 1' }), 'p', { metaKey: true })
  const date = screen.getByRole('textbox', { name: 'Thu Oct 8' })

  // As in Tree, Space does not start Leader while a command is pending, and `t m` is a find.
  for (const key of [pending, ' ', 't', 'm', next]) await f.press(date, key)

  const notebook = f.snapshot().agendaNotebook!
  expect(notebook.mode).toBe('week')
  expect(notebook.collapsedDays.has(today)).toBe(false)
  expect(f.snapshot().location.selectedNodeId).toBe(next === 'j' ? 'note' : agendaDayId(today))
})

// @requirement PRODUCT.md §20.2.16
// @requirement PRODUCT.md §23.13
it.each([
  { pending: '3', interruption: 'Copy' },
  { pending: 'f', interruption: 'Copy' },
  { pending: 'd', interruption: 'Copy' },
  { pending: '3', interruption: 'focus on another date' },
  { pending: 'f', interruption: 'focus on another date' },
  { pending: 'd', interruption: 'focus on another date' },
])(
  'ends a pending date command $pending at $interruption, so a later j moves one row',
  async ({ pending, interruption }) => {
    const today = dayNumberOf({ year: 2026, month: 10, day: 8 })
    const notes = (prefix: string) =>
      ['1', '2', '3', '4'].map((index) => ({ id: `${prefix}${index}`, text: `Note ${prefix}${index}`, children: [] }))
    const f = await createAppHarness({
      vimEnabled: true,
      document: {
        roots: [{ id: 'tree', text: 'Tree origin', children: [] }],
        agendaDays: [
          { id: agendaDayId(today), text: '2026-10-08', children: notes('a') },
          { id: agendaDayId(today + 1), text: '2026-10-09', children: notes('b') },
        ],
      },
    })
    await f.press(screen.getByRole('textbox', { name: 'Node 1' }), 'p', { metaKey: true })
    const thursday = screen.getByRole('textbox', { name: 'Thu Oct 8' })
    const friday = screen.getByRole('textbox', { name: 'Fri Oct 9' })
    await f.press(thursday, pending)

    let date = thursday
    if (interruption === 'Copy') await f.press(thursday, 'c', { metaKey: true })
    else {
      const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
      await f.focus(friday)
      hasFocus.mockRestore()
      date = friday
    }
    await f.press(date, 'j')

    expect(f.snapshot().location.selectedNodeId).toBe(date === thursday ? 'a1' : 'b1')
    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
  },
)

// @requirement PRODUCT.md §20.2.19
// @requirement PRODUCT.md §23.13
it('opens the day and enters a week note when Vim dot repeats a date heading o on it', async () => {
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
  await f.press(screen.getByRole('textbox', { name: 'Node 1' }), 'p', { metaKey: true })
  await f.press(screen.getByRole('textbox', { name: 'Thu Oct 8' }), 'o')
  await f.input(document.activeElement as HTMLElement, 'x')
  await f.press(document.activeElement as HTMLElement, 'Escape')
  await f.press(document.activeElement as HTMLElement, 'j')
  expect(f.snapshot().location.selectedNodeId).toBe('note')

  await f.press(document.activeElement as HTMLElement, '.')

  const { location, agendaNotebook } = f.snapshot()
  expect(agendaNotebook?.mode).toBe('day')
  expect(location.currentParentId).toBe('note')
  expect(f.node(location.selectedNodeId).text).toBe('x')
  expect(f.container.querySelector(`[data-node-id="${location.selectedNodeId}"] .node-input`)).toHaveFocus()
  await f.press(document.activeElement as HTMLElement, ',', { metaKey: true })
  await f.press(document.activeElement as HTMLElement, ',', { metaKey: true })
  expect(f.snapshot().agendaNotebook?.mode).toBe('week')
  expect(f.snapshot().location.selectedNodeId).toBe('note')
})

// @requirement PRODUCT.md §20.2.6
it.each([
  { command: 'Undo', key: 'z', mode: 'week' },
  { command: 'Open Day', key: '.', mode: 'day' },
])('ends character Visual on a date for $command', async ({ key, mode }) => {
  const f = await createAppHarness({ vimEnabled: true })
  await f.press(screen.getByRole('textbox', { name: 'Node 1' }), 'p', { metaKey: true })
  const date = screen.getByRole<HTMLInputElement>('textbox', { name: 'Thu Oct 8' })
  await f.press(date, 'v')
  await f.press(date, 'l')

  await f.press(date, key, { metaKey: true })

  expect(f.snapshot().agendaNotebook?.mode).toBe(mode)
  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
  expect(date.selectionStart).toBe(date.selectionEnd)
})

// @requirement PRODUCT.md §20.2.6
it('ends character Visual on a date for Return to Week', async () => {
  const f = await createAppHarness({ vimEnabled: true })
  await f.press(screen.getByRole('textbox', { name: 'Node 1' }), 'p', { metaKey: true })
  await f.press(screen.getByRole('textbox', { name: 'Thu Oct 8' }), '.', { metaKey: true })
  const date = screen.getByRole<HTMLInputElement>('textbox', { name: 'Thu Oct 8' })
  await f.press(date, 'v')
  await f.press(date, 'l')

  await f.press(date, ',', { metaKey: true })

  expect(f.snapshot().agendaNotebook?.mode).toBe('week')
  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
})

// @requirement PRODUCT.md §20.2.26
it('returns the backward Vim date selection after canceling Find', async () => {
  const f = await createAppHarness({ vimEnabled: true })
  await f.press(screen.getByRole('textbox', { name: 'Node 1' }), 'p', { metaKey: true })
  const date = screen.getByRole<HTMLInputElement>('textbox', { name: 'Thu Oct 8' })
  for (const key of ['3', 'l', 'v', '2', 'h']) await f.press(date, key)

  await f.press(date, 'f', { metaKey: true })
  const find = screen.queryByRole('textbox', { name: 'Search' })
  expect(find).toHaveFocus()
  await f.press(find!, 'Escape')

  expect(date).toHaveFocus()
  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('VISUAL')
  expect([date.selectionStart, date.selectionEnd, date.selectionDirection]).toEqual([1, 4, 'backward'])

  await f.press(date, 'f', { metaKey: true })
  const nextDate = screen.getByRole('textbox', { name: 'Fri Oct 9' })
  const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  await f.focus(nextDate)
  hasFocus.mockRestore()

  expect(nextDate).toHaveFocus()
  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
})

// @requirement PRODUCT.md §23.4
// @requirement PRODUCT.md §22.1
it('moves a large Vim count through empty days without publishing each intermediate date', async () => {
  const f = await createAppHarness({ vimEnabled: true })
  await f.press(screen.getByRole('textbox', { name: 'Node 1' }), 'p', { metaKey: true })
  const date = screen.getByRole('textbox', { name: 'Thu Oct 8' })
  const day = f.snapshot().agendaNotebook!.day
  const publish = vi.fn()
  const dispose = f.store.subscribe(publish)

  for (const key of ['4', '0', '0', 'j']) await f.press(date, key)
  dispose()

  expect(f.snapshot().agendaNotebook?.day).toBe(day + 400)
  expect(publish).toHaveBeenCalledTimes(1)
})

// @requirement PRODUCT.md §23.4
it('stops batching at a populated date and keeps each visible note as a motion step', async () => {
  const today = dayNumberOf({ year: 2026, month: 10, day: 8 })
  const populatedDate = today + 12
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: [{ id: 'tree', text: 'Tree origin', children: [] }],
      agendaDays: [
        {
          id: agendaDayId(populatedDate),
          text: formatCanonicalDate(calendarDateOf(populatedDate)),
          children: [{ id: 'calendar', text: 'Calendar note', children: [] }],
        },
      ],
    },
  })
  await f.press(screen.getByRole('textbox', { name: 'Node 1' }), 'p', { metaKey: true })
  const active = () => document.activeElement as HTMLElement

  for (const key of ['1', '3', 'j']) await f.press(active(), key)

  expect(active()).toHaveValue('Calendar note')
  expect(f.snapshot().agendaNotebook?.day).toBe(populatedDate)

  for (const key of ['1', '3', 'k']) await f.press(active(), key)

  expect(active()).toHaveValue('Thu Oct 8')
  expect(f.snapshot().agendaNotebook?.day).toBe(today)
})

// @requirement PRODUCT.md §23.1
// @requirement PRODUCT.md §23.3
// @requirement PRODUCT.md §23.4
// @requirement PRODUCT.md §20.2.26
it.each([false, true])(
  'switches weeks from headings and editors, limits search and reopens Today (Vim %s)',
  async (vimEnabled) => {
    const day = dayNumberOf({ year: 2026, month: 10, day: 8 })
    const f = await createAppHarness({
      vimEnabled,
      document: {
        roots: [{ id: 'tree-root', text: 'Tree location', children: [] }],
        agendaDays: [
          {
            id: agendaDayId(day),
            text: '2026-10-08',
            children: [{ id: 'current', text: '2026-10-08 needle current', children: [] }],
          },
          {
            id: agendaDayId(day + 10),
            text: '2026-10-18',
            children: [{ id: 'next', text: '2026-10-18 needle next', children: [] }],
          },
        ],
      },
    })
    Object.defineProperty(f.container.querySelector('.scroll-viewport'), 'scrollTo', { value: vi.fn() })
    const tree = screen.getByRole('textbox', { name: 'Node 1' })
    await f.focus(tree, 0)
    const labels = () =>
      [...f.container.querySelectorAll<HTMLInputElement>('.agenda-notebook-heading')].map((label) => label.value)
    const selected = () =>
      f.container.querySelector<HTMLInputElement>('.agenda-notebook-heading[data-selected="true"]')!
    const today = () => f.container.querySelector<HTMLElement>('.agenda-notebook-heading[aria-current="date"]')
    const nodeRow = (id: string) => f.container.querySelector(`.agenda-notebook .node-row[data-node-id="${id}"]`)
    const heading = (name: string) => screen.getByRole('textbox', { name })

    await f.press(tree, 'p', { metaKey: true })

    expect(labels()).toEqual([
      'Mon Oct 5',
      'Tue Oct 6',
      'Wed Oct 7',
      'Thu Oct 8',
      'Fri Oct 9',
      'Sat Oct 10',
      'Sun Oct 11',
    ])
    expect(today()).toHaveFocus()
    expect(nodeRow('next')).toBeNull()

    await f.press(today()!, 'f', { metaKey: true })
    fireEvent.change(screen.getByRole('textbox', { name: 'Search' }), { target: { value: 'needle' } })
    await settleApp()

    expect(f.container.querySelector('.search-count')).toHaveTextContent('1')

    await f.press(screen.getByRole('textbox', { name: 'Search' }), 'Escape')
    await f.focus(heading('Sun Oct 11'))
    await f.press(heading('Sun Oct 11'), 'ArrowDown')

    expect(selected()).toHaveValue('Mon Oct 12')
    expect(selected()).toHaveFocus()
    expect(nodeRow('current')).toBeNull()

    await f.focus(heading('Sun Oct 18'))
    await f.press(heading('Sun Oct 18'), 'ArrowDown')
    const editor = screen.getByRole('textbox', { name: 'Node 1' })

    expect(editor).toHaveFocus()

    if (vimEnabled) await f.press(editor, 'A')
    await f.input(editor, '2026-10-18 needle next edited')
    await f.press(editor, 'ArrowDown')

    expect(selected()).toHaveValue('Mon Oct 19')
    expect(selected()).toHaveFocus()
    expect(f.container.querySelectorAll('.agenda-notebook-heading')).toHaveLength(7)
    expect(f.container.querySelectorAll('.agenda-notebook .node-row')).toHaveLength(0)

    await f.press(selected(), 'ArrowUp')

    expect(nodeRow('next')).toHaveTextContent('edited')
    expect(f.node('next').text).toBe('2026-10-18 needle next edited')
    expect(screen.getByRole('textbox', { name: 'Node 1' })).toHaveFocus()

    await f.press(screen.getByRole('textbox', { name: 'Node 1' }), 'p', { metaKey: true })

    expect(f.snapshot().agendaNotebook).toBeUndefined()

    await f.press(screen.getByRole('textbox', { name: 'Node 1' }), 'p', { metaKey: true })

    expect(today()).toHaveFocus()
    expect(nodeRow('current')).not.toBeNull()

    await f.press(today()!, ']', { metaKey: true })
    expect(today()).toHaveFocus()

    await f.press(today()!, '.', { metaKey: true })

    expect(f.container.querySelectorAll('.agenda-notebook-heading')).toHaveLength(1)

    await f.press(selected(), 'ArrowUp')

    expect(selected()).toHaveValue('Thu Oct 8')
    expect(f.container.querySelectorAll('.agenda-notebook-heading')).toHaveLength(1)

    await f.press(selected(), ',', { metaKey: true })

    expect(f.container.querySelectorAll('.agenda-notebook-heading')).toHaveLength(7)
    expect(today()).toHaveFocus()
  },
)

// @requirement PRODUCT.md §23.4
// @requirement PRODUCT.md §20.2.9
it('opens a day with gd and keeps counted motions equivalent across headings', async () => {
  const today = dayNumberOf({ year: 2026, month: 10, day: 8 })
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: [{ id: 'tree', text: 'Tree origin', children: [] }],
      agendaDays: [
        { id: agendaDayId(today), text: '2026-10-08', children: [{ id: 'first', text: 'First', children: [] }] },
        { id: agendaDayId(today + 1), text: '2026-10-09', children: [{ id: 'next', text: 'Next', children: [] }] },
      ],
    },
  })
  const tree = screen.getByRole('textbox', { name: 'Node 1' })
  await f.press(tree, 'p', { metaKey: true })
  const heading = () => screen.getByRole('textbox', { name: 'Thu Oct 8' })
  const editor = (id: string) => f.container.querySelector<HTMLElement>(`[data-node-id="${id}"] .node-input`)!

  await f.press(heading(), 'g')
  await f.press(heading(), 'd')

  expect(screen.getByLabelText('Agenda day')).toBeVisible()
  await f.press(heading(), '2')
  await f.press(heading(), 'Control', { ctrlKey: true })
  await f.press(heading(), 'o', { ctrlKey: true })
  expect(screen.getByLabelText('Agenda day')).toBeVisible()
  await f.press(heading(), 'o', { ctrlKey: true })
  expect(heading()).toHaveFocus()

  await f.press(heading(), '3')
  await f.press(heading(), 'j')

  expect(editor('next')).toHaveFocus()
  await f.press(editor('next'), '2')
  await f.press(editor('next'), 'k')

  expect(editor('first')).toHaveFocus()
  await f.press(editor('first'), '2')
  await f.press(editor('first'), 'j')

  expect(editor('next')).toHaveFocus()

  fireEvent.click(heading())
  await f.press(heading(), '3')
  await f.press(heading(), 'ArrowDown')

  expect(editor('next')).toHaveFocus()

  act(() => {
    f.store.editText('first', 'Edited')
    f.store.selectNotebookDay(today)
  })
  await f.press(heading(), '2')
  await f.press(heading(), 'u')

  expect(f.node('first').text).toBe('Edited')
  await f.press(heading(), 'u')
  expect(f.node('first').text).toBe('First')
  act(() => f.store.selectNotebookDay(today))
  await f.press(heading(), '2')
  await f.press(heading(), 'Control', { ctrlKey: true })
  await f.press(heading(), 'r', { ctrlKey: true })
  expect(f.node('first').text).toBe('First')
})
