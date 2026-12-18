// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createRef, type ComponentProps } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { MarksPane, type MarksPaneControl } from './MarksPane'
import { NOTE_SIZE_COMMAND } from './note-size'

afterEach(cleanup)

const many = Array.from({ length: 500 }, (_, i) => ({ id: `n${i}`, title: `Marked node ${i}`, struck: i === 1 }))

function pane(props: Partial<ComponentProps<typeof MarksPane>> = {}) {
  const control = createRef<MarksPaneControl>()
  const handlers = {
    onOpen: vi.fn(),
    onSearch: vi.fn(),
    onCommands: vi.fn(),
    onRemovedWithFocus: vi.fn(),
    onResize: vi.fn(),
  }
  const element = (overrides: Partial<ComponentProps<typeof MarksPane>>) => (
    <MarksPane
      items={many.slice(0, 5)}
      currentId={undefined}
      vimEnabled={false}
      control={control}
      {...handlers}
      {...props}
      {...overrides}
    />
  )
  const view = render(element({}))
  return { ...handlers, control, rerender: (overrides: typeof props) => view.rerender(element(overrides)) }
}

const list = () => screen.getByRole('listbox', { name: 'Marked nodes' })
const cursorTitle = () => document.getElementById(list().getAttribute('aria-activedescendant') ?? '')?.textContent

// @requirement PRODUCT.md §27.4
// @requirement PRODUCT.md §22.1
it('draws only a window of a long list and keeps each item position for assistive technology', () => {
  pane({ items: many })

  const options = screen.getAllByRole('option')

  expect(options.length).toBeLessThan(100)
  expect(options[0]).toHaveAttribute('aria-posinset', '1')
  expect(options[0]).toHaveAttribute('aria-setsize', '500')
  expect(options[0]).toHaveAttribute('title', 'Marked node 0')
})

// @requirement PRODUCT.md §20.3
// @requirement PRODUCT.md §27.4
it('reveals the highlighted item by the item height of a changed text size', () => {
  pane({ items: many, currentId: 'n100' })
  const assigned: number[] = []
  Object.defineProperty(list(), 'clientHeight', { configurable: true, value: 100 })
  Object.defineProperty(list(), 'scrollTop', { configurable: true, get: () => 0, set: (top) => assigned.push(top) })
  document.documentElement.style.setProperty('--note-size', '20px')

  try {
    act(() => {
      window.dispatchEvent(new CustomEvent(NOTE_SIZE_COMMAND, { detail: true }))
    })

    // Items are 40px high with a 2px gap: item 100 ends at 4240px, shown at the bottom of a 100px list.
    expect(assigned.at(-1)).toBe(4140)
  } finally {
    document.documentElement.style.removeProperty('--note-size')
  }
})

// @requirement PRODUCT.md §27.4
it('opens an item on a primary click only and never takes focus on press', () => {
  const f = pane({ items: many.slice(0, 2), currentId: 'n1' })
  const second = screen.getByRole('option', { name: 'Marked node 1' })

  const pressed = fireEvent.mouseDown(second)
  // A middle press keeps its native behavior, such as autoscroll.
  const middle = fireEvent.mouseDown(second, { button: 1 })
  fireEvent.click(second, { button: 1 })
  fireEvent.click(second)

  expect(pressed).toBe(false)
  expect(middle).toBe(true)
  expect(f.onOpen).toHaveBeenCalledExactlyOnceWith('n1')
  expect(second).toHaveAttribute('aria-selected', 'true')
  // A struck-through node is drawn as in Search (§2.5).
  expect(second.querySelector('.marks-pane-title')).toHaveClass('node-text-struck')
  expect(screen.getByRole('option', { name: 'Marked node 0' }).querySelector('.node-text-struck')).toBeNull()
})

// @requirement PRODUCT.md §27.4
it('takes focus only on request, with the cursor on the highlighted item, else the last cursor, else the first', () => {
  const f = pane({ currentId: 'n3' })

  expect(list()).toHaveAttribute('tabindex', '-1')

  act(() => f.control.current!.focus())

  expect(list()).toHaveFocus()
  expect(f.control.current!.hasFocus()).toBe(true)
  expect(cursorTitle()).toBe('Marked node 3')

  fireEvent.keyDown(list(), { key: 'ArrowDown' })
  f.rerender({ currentId: undefined })
  act(() => f.control.current!.focus())

  expect(cursorTitle()).toBe('Marked node 4')
})

// @requirement PRODUCT.md §27.4
it.each([false, true])('moves the cursor, opens it with Enter and keeps focus on Escape (Vim %s)', (vimEnabled) => {
  const f = pane({ vimEnabled })
  act(() => f.control.current!.focus())

  fireEvent.keyDown(list(), { key: 'End' })
  fireEvent.keyDown(list(), { key: 'ArrowUp' })
  const escape = fireEvent.keyDown(list(), { key: 'Escape' })
  fireEvent.keyDown(list(), { key: 'Enter' })

  expect(escape).toBe(false)
  expect(list()).toHaveFocus()
  expect(f.onOpen).toHaveBeenCalledExactlyOnceWith('n3')
})

// @requirement PRODUCT.md §27.4
it('reads j, k, G, gg, counts, / and : with Vim editing', () => {
  const f = pane({ vimEnabled: true })
  act(() => f.control.current!.focus())
  const keys = (...pressed: string[]) => {
    for (const key of pressed) fireEvent.keyDown(list(), { key })
  }

  keys('G')
  expect(cursorTitle()).toBe('Marked node 4')
  keys('2', 'k')
  expect(cursorTitle()).toBe('Marked node 2')
  keys('g', 'g', 'j')
  expect(cursorTitle()).toBe('Marked node 1')
  keys('/', ':')

  expect(f.onSearch).toHaveBeenCalledOnce()
  expect(f.onCommands).toHaveBeenCalledOnce()
})

// @requirement PRODUCT.md §27.4
// @requirement PRODUCT.md §22.1
it('keeps the cursor among the drawn items of a long list as it moves to either end', () => {
  const f = pane({ items: many, vimEnabled: true })
  act(() => f.control.current!.focus())

  fireEvent.keyDown(list(), { key: 'G' })

  expect(cursorTitle()).toBe('Marked node 499')

  fireEvent.keyDown(list(), { key: 'g' })
  fireEvent.keyDown(list(), { key: 'g' })

  expect(cursorTitle()).toBe('Marked node 0')
})

// @requirement PRODUCT.md §27.4
it('starts on the first item after an item is added before the first one, and keeps Tab in the pane', () => {
  const f = pane()
  f.rerender({ items: [{ id: 'new', title: 'New first', struck: false }, ...many.slice(0, 5)] })

  act(() => f.control.current!.focus())
  const tab = fireEvent.keyDown(list(), { key: 'Tab' })

  expect(cursorTitle()).toBe('New first')
  expect(tab).toBe(false)
  expect(list()).toHaveFocus()
})

// @requirement PRODUCT.md §27.4
it('leaves letters alone with Vim editing off', () => {
  const f = pane()
  act(() => f.control.current!.focus())

  const j = fireEvent.keyDown(list(), { key: 'j' })

  expect(j).toBe(true)
  expect(cursorTitle()).toBe('Marked node 0')
  expect(f.onCommands).not.toHaveBeenCalled()
})

// @requirement PRODUCT.md §27.4
it('moves the cursor to the next item when its item goes, and to the previous one at the end', () => {
  const f = pane()
  act(() => f.control.current!.focus())
  fireEvent.keyDown(list(), { key: 'ArrowDown' })

  f.rerender({ items: [many[0]!, ...many.slice(2, 5)] })

  expect(cursorTitle()).toBe('Marked node 2')

  fireEvent.keyDown(list(), { key: 'End' })
  f.rerender({ items: [many[0]!, many[2]!, many[3]!] })

  expect(cursorTitle()).toBe('Marked node 3')
})

// @requirement PRODUCT.md §27.4
it('reports a list that leaves the page with focus, and not one that leaves without it', async () => {
  const f = pane()
  act(() => f.control.current!.focus())

  f.rerender({ items: [] })
  await act(async () => undefined)

  expect(screen.getByText('No marked nodes')).toBeInTheDocument()
  expect(f.onRemovedWithFocus).toHaveBeenCalledOnce()

  f.rerender({ items: many.slice(0, 2) })
  f.rerender({ items: [] })
  await act(async () => undefined)

  expect(f.onRemovedWithFocus).toHaveBeenCalledOnce()
})
