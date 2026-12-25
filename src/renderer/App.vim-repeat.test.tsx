// @vitest-environment jsdom

import { act, fireEvent, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { nodeLinks } from '../domain/document'
import { createAppHarness, settleApp } from './test/app-harness'

// @requirement PRODUCT.md §8.2
// @requirement PRODUCT.md §20.2.19
it('does not repeat the neighboring text when Backspace removes the Insert editor', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'a', text: 'ABC', children: [] },
        { id: 'empty', text: '', children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'empty' },
  })
  const empty = screen.getByRole('textbox', { name: 'Node 2' })
  const previous = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(empty)

  for (const key of ['i', 'Backspace']) await f.press(empty, key)

  expect(previous).toHaveFocus()
  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('INSERT')
  expect(f.selection(previous)).toEqual({ start: 3, end: 3 })

  await f.press(previous, 'Escape')

  expect(f.snapshot().document.roots).toEqual([{ id: 'a', text: 'ABC', children: [] }])
  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
  expect(f.selection(previous)).toEqual({ start: 2, end: 3 })
})

it.each(['o', 'O', 'c', 's'])('preserves dot when Backspace removes the node created by %s', async (command) => {
  const visual = command === 'c' || command === 's'
  const roots = [{ id: 'a', text: 'ABC', children: [] }]
  if (visual) roots.push({ id: 'b', text: 'row', children: [] })
  const f = await createAppHarness({ vimEnabled: true, document: { roots } })
  const active = () => document.activeElement as HTMLElement
  await f.focus(screen.getByRole('textbox', { name: 'Node 1' }), 0)
  await f.press(active(), 'x')
  if (visual) {
    await f.press(active(), 'j')
    await f.press(active(), 'V', { shiftKey: true })
  }
  await f.press(active(), command, { shiftKey: command === 'O' })

  expect(active()).toHaveValue('')
  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('INSERT')

  for (const key of ['Backspace', 'Escape', '0', '.']) await f.press(active(), key)

  expect(f.snapshot().document.roots).toEqual([{ id: 'a', text: 'C', children: [] }])
  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')
})

it('keeps Insert recording when Backspace cannot remove the only root', async () => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: { roots: [{ id: 'a', text: '', children: [] }] },
  })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input)

  for (const key of ['i', 'Backspace']) await f.press(input, key)
  await f.input(input, 'Z', 1)
  for (const key of ['Escape', '.']) await f.press(input, key)

  expect(f.node('a').text).toBe('ZZ')
})

// @requirement PRODUCT.md §20.2.19
it.each(['create sibling', 'toggle strikethrough'])('ends Insert capture on %s at the same node', async (action) => {
  const f = await createAppHarness({
    vimEnabled: true,
    document: { roots: [{ id: 'a', text: 'abc', children: [] }] },
  })
  const input = screen.getByRole('textbox', { name: 'Node 1' })
  await f.focus(input)
  for (const key of ['x', 'i']) await f.press(input, key)
  await f.input(input, 'Zbc', 1)
  await f.focus(input, 0)

  await f.press(input, 'Enter', { metaKey: action === 'toggle strikethrough' })

  expect(f.snapshot().location.selectedNodeId).toBe('a')
  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('INSERT')
  if (action === 'toggle strikethrough') expect(f.node('a').struckThrough).toBe(true)
  else expect(f.snapshot().document.roots.map(({ text }) => text)).toEqual(['', 'Zbc'])
  const active = document.activeElement as HTMLElement
  await f.press(active, 'Escape')
  expect(f.node('a').text).toBe('Zbc')
  await f.press(active, '0')
  await f.press(active, '.')
  expect(f.node('a').text).toBe('bc')
})

// @requirement PRODUCT.md §13
// @requirement PRODUCT.md §20.2.19
it.each(['o', 'O', 'c', 's'])('repeats the hyperlink of a URL typed after structural %s', async (command) => {
  const visual = command === 'c' || command === 's'
  const text = 'see https://example.com/a'
  const links = [{ start: 4, end: 25, url: 'https://example.com/a' }]
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'a', text: 'first', children: [] },
        { id: 'b', text: 'second', children: [] },
      ],
    },
  })
  const active = () => document.activeElement as HTMLElement
  await f.focus(screen.getByRole('textbox', { name: 'Node 1' }), 0)
  if (visual) await f.press(active(), 'V', { shiftKey: true })
  await f.press(active(), command, { shiftKey: command === 'O' })
  await f.input(active(), text)
  await f.press(active(), 'Escape')
  const typedId = f.snapshot().location.selectedNodeId

  expect(f.node(typedId).text).toBe(text)
  expect(nodeLinks(f.node(typedId))).toEqual(links)

  if (visual) await f.press(active(), 'j')
  await f.press(active(), '.')
  const repeatedId = f.snapshot().location.selectedNodeId

  expect(repeatedId).not.toBe(typedId)
  expect(f.node(repeatedId).text).toBe(text)
  expect(nodeLinks(f.node(repeatedId))).toEqual(links)
})

// @requirement PRODUCT.md §20.2.10
// @requirement PRODUCT.md §20.2.19
it.each([
  { command: 'o', children: [] },
  { command: 'o', children: ['kept'] },
  { command: 'O', children: [] },
  { command: 'O', children: ['kept'] },
])('repeats $command on the current-parent heading as the direct command (children: $children)', async (example) => {
  const { command } = example
  const children = example.children.map((id) => ({ id, text: id, children: [] }))
  const f = await createAppHarness({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'a', text: 'a', children: [] },
        { id: 'b', text: 'b', children },
      ],
    },
  })
  const active = () => document.activeElement as HTMLElement
  await f.focus(screen.getByRole('textbox', { name: 'Node 1' }), 0)
  await f.press(active(), command, { shiftKey: command === 'O' })
  await f.input(active(), 'new')
  for (const key of ['Escape', 'j', ...(command === 'O' ? ['j'] : []), 'g', 'd']) await f.press(active(), key)
  // `gd` on a node with children selects the first child.
  if (children.length > 0) await f.press(active(), 'k')

  expect(f.snapshot().location).toEqual({ currentParentId: 'b', selectedNodeId: 'b' })

  const before = f.snapshot()

  await f.press(active(), '.')

  expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')

  if (command === 'O') expect(f.snapshot()).toBe(before)
  else {
    const { currentParentId, selectedNodeId } = f.snapshot().location

    expect(currentParentId).toBe('b')
    expect(f.node('b').children).toEqual([{ id: selectedNodeId, text: 'new', children: [] }, ...children])
    expect(f.snapshot().document.roots).toHaveLength(before.document.roots.length)
    expect(active()).toHaveValue('new')
  }

  await act(() => f.store.flushPersistence())

  expect(f.snapshot().saveError).toBeUndefined()
  expect(f.saves.at(-1)).toMatchObject({ location: f.snapshot().location })

  if (command === 'o') {
    await f.press(active(), 'u')

    expect(f.snapshot().document).toEqual(before.document)
  }
})

// @requirement PRODUCT.md §20.2.19
it.each(['o', 'O', 'c', 's'])(
  'keeps the previous dot change when a pointer interrupts structural %s',
  async (command) => {
    const f = await createAppHarness({
      vimEnabled: true,
      document: { roots: [{ id: 'a', text: 'ABC', children: [] }] },
    })
    const selected = (): HTMLElement => screen.getByRole('textbox', { name: command === 'o' ? 'Node 2' : 'Node 1' })
    const first = screen.getByRole('textbox', { name: 'Node 1' })
    await f.focus(first)
    await f.press(first, 'x')

    expect(f.node('a').text).toBe('BC')

    if (command === 'c' || command === 's') await f.press(first, 'V', { shiftKey: true })
    await f.press(first, command, { shiftKey: command === 'O' })
    const editedId = f.snapshot().location.selectedNodeId
    await f.input(selected(), 'Opened')
    act(() => {
      fireEvent.mouseDown(selected(), { button: 0 })
      fireEvent.mouseUp(selected(), { button: 0 })
      fireEvent.click(selected(), { button: 0 })
    })
    await settleApp()

    expect(selected()).toHaveFocus()
    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('INSERT')

    await f.press(selected(), 'Escape')
    await f.focus(selected(), 0)
    await f.press(selected(), '.')

    const roots = () => f.snapshot().document.roots.map(({ id, text, children }) => ({ id, text, children }))
    const expected =
      command === 'o'
        ? [
            { id: 'a', text: 'BC', children: [] },
            { id: editedId, text: 'pened', children: [] },
          ]
        : command === 'O'
          ? [
              { id: editedId, text: 'pened', children: [] },
              { id: 'a', text: 'BC', children: [] },
            ]
          : [{ id: editedId, text: 'pened', children: [] }]

    expect(roots()).toEqual(expected)
    expect(selected()).toHaveValue('pened')
    expect(selected()).toHaveFocus()
    expect(f.selection(selected())).toEqual({ start: 0, end: 1 })
    expect(screen.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')

    await f.press(selected(), 'u')

    expect(roots()).toEqual(expected.map((node) => (node.text === 'pened' ? { ...node, text: 'Opened' } : node)))
    expect(selected()).toHaveValue('Opened')
  },
)
