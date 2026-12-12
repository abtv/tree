import { describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { getSelectionRange, nodeText, setCaret } from './editor-dom'
import { editorAt, renderApp } from './test/browser-harness'
import type { RealStoreOptions } from './test/real-store-harness'

const undo = '{Meta>}z{/Meta}'
const redo = '{Meta>}{Shift>}z{/Shift}{/Meta}'

function field(row: number) {
  return document.querySelector<HTMLTextAreaElement>(`[aria-label="Node ${row}"]`)!
}

function rows() {
  return [...document.querySelectorAll<HTMLElement>('.node-list .node-input')].map(nodeText)
}

function expectCaret(offset: number) {
  expect(document.activeElement).toBe(field(1))
  expect(getSelectionRange(field(1))).toEqual({ start: offset, end: offset })
}

async function mount(vimEnabled: boolean, options: RealStoreOptions, selected: number) {
  const { container } = await renderApp({ ...options, vimEnabled })
  await editorAt(container, 1)
  await expect.poll(() => document.activeElement).toBe(field(selected))
  if (vimEnabled) await userEvent.keyboard('i')
}

describe.each([false, true])('structural history (Vim %s)', (vimEnabled) => {
  // @requirement PRODUCT.md §8.3
  it('removes the preceding blank at a nonempty row’s start without moving its caret', async () => {
    await mount(
      vimEnabled,
      {
        document: {
          roots: [
            { id: 'blank', text: '', children: [] },
            { id: 'current', text: 'Bugfixes', children: [{ id: 'child', text: 'Child', children: [] }] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'current' },
      },
      2,
    )
    await userEvent.click(document.querySelector('[aria-label="Expand node 2"]')!)
    field(2).focus()
    setCaret(field(2), 0)

    await userEvent.keyboard('{Backspace}')

    await expect.poll(rows).toEqual(['Bugfixes', 'Child'])
    expectCaret(0)

    await userEvent.keyboard(undo)

    await expect.poll(rows).toEqual(['', 'Bugfixes', 'Child'])

    await userEvent.keyboard(redo)

    await expect.poll(rows).toEqual(['Bugfixes', 'Child'])
    expectCaret(0)

    await userEvent.keyboard('X')

    expect(field(1)).toHaveValue('XBugfixes')
  })

  it('joins sibling text at its start after removing a blank, but keeps native text selection deletion', async () => {
    await mount(
      vimEnabled,
      {
        document: {
          roots: [
            { id: 'previous', text: 'Previous', children: [] },
            { id: 'blank', text: '', children: [] },
            { id: 'current', text: 'Current', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'current' },
      },
      3,
    )
    field(1).focus()
    setCaret(field(1), 0)

    await userEvent.keyboard('{Backspace}')

    expect(rows()).toEqual(['Previous', '', 'Current'])

    field(3).focus()
    setCaret(field(3), 0)
    await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}{Backspace}')

    await expect.poll(rows).toEqual(['Previous', '', 'urrent'])

    setCaret(field(3), 0)
    await userEvent.keyboard('{Backspace}')

    await expect.poll(rows).toEqual(['Previous', 'urrent'])

    await userEvent.keyboard('{Backspace}')

    await expect.poll(rows).toEqual(['Previousurrent'])
    expectCaret(8)

    await userEvent.keyboard(undo)

    await expect.poll(rows).toEqual(['Previous', 'urrent'])
    expectCaret(8)

    await userEvent.keyboard(redo)

    await expect.poll(rows).toEqual(['Previousurrent'])
    expectCaret(8)

    await userEvent.keyboard('X')

    expect(field(1)).toHaveValue('PreviousXurrent')

    await userEvent.keyboard(undo)

    expect(field(1)).toHaveValue('Previousurrent')
  })

  // @requirement PRODUCT.md §10
  it('undoes and redoes a text edit, a node creation and a split', async () => {
    await mount(vimEnabled, { document: { roots: [{ id: 'current', text: '', children: [] }] } }, 1)

    await userEvent.keyboard('Current')

    expect(field(1)).toHaveValue('Current')

    await userEvent.keyboard(undo)

    expect(field(1)).toHaveValue('')

    await userEvent.keyboard(redo)

    expect(field(1)).toHaveValue('Current')

    setCaret(field(1), 7)
    await userEvent.keyboard('!{Enter}')

    expect(rows()).toHaveLength(2)

    await userEvent.keyboard(undo)

    expect(rows()).toEqual(['Current!'])

    setCaret(field(1), 3)
    await userEvent.keyboard('{Enter}')

    expect(rows()).toEqual(['Cur', 'rent!'])

    await userEvent.keyboard(undo)

    expect(rows()).toEqual(['Current!'])

    await userEvent.keyboard(redo)

    expect(rows()).toEqual(['Cur', 'rent!'])
  })

  it('reveals the changed line after leaving its parent and after scrolling away', async () => {
    const lines = 70
    const prefix = 'Before the change\n'.repeat(lines)
    await mount(
      vimEnabled,
      {
        document: {
          roots: [
            {
              id: 'branch',
              text: 'Edited branch',
              children: [{ id: 'edited', text: prefix + 'Target', children: [] }],
            },
            { id: 'elsewhere', text: 'Another node', children: [] },
          ],
        },
        location: { currentParentId: 'branch', selectedNodeId: 'edited' },
      },
      1,
    )

    function changedLineVisible() {
      const input = field(1)
      const area = input.closest('.scroll-viewport')!.getBoundingClientRect()
      const style = getComputedStyle(input)
      const height = Number.parseFloat(style.lineHeight)
      const top =
        input.getBoundingClientRect().top + Number.parseFloat(style.paddingTop) + lines * height - input.scrollTop
      return top >= area.top - 1 && top + height <= area.bottom + 1
    }

    setCaret(field(1), prefix.length)
    await userEvent.keyboard('New ')

    expect(field(1)).toHaveValue(prefix + 'New Target')

    if (vimEnabled) await userEvent.keyboard('{Escape}')
    await userEvent.keyboard('{Meta>},{/Meta}')
    await userEvent.keyboard(vimEnabled ? 'j' : '{ArrowDown}')

    expect(document.activeElement).toBe(field(2))
    expect(document.querySelector('[data-node-id="edited"]')).toBeNull()

    await userEvent.keyboard(vimEnabled ? 'u' : undo)

    await expect.poll(() => field(1)?.value).toBe(prefix + 'Target')
    expect(document.activeElement).toBe(field(1))
    await expect.poll(changedLineVisible).toBe(true)

    document.querySelector('.scroll-viewport')!.scrollTop = 0

    await expect.poll(changedLineVisible).toBe(false)

    await userEvent.keyboard(vimEnabled ? '{Control>}r{/Control}' : redo)

    await expect.poll(() => field(1)?.value).toBe(prefix + 'New Target')
    expect(document.activeElement).toBe(field(1))
    await expect.poll(changedLineVisible).toBe(true)
  })
})

// @requirement PRODUCT.md §18
it('undoes and redoes node and subtree deletion with stable IDs', async () => {
  await mount(
    true,
    {
      document: {
        roots: [
          { id: 'a', text: 'A', children: [] },
          { id: 'b', text: 'B', children: [] },
          { id: 'c', text: 'C', children: [{ id: 'work', text: 'Work', children: [] }] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'b' },
    },
    2,
  )
  const rowId = (row: number) => field(row).closest('.node-row')!.getAttribute('data-node-id')

  await userEvent.keyboard('{Meta>}{Backspace}{/Meta}')

  expect(rows()).toEqual(['A', 'C'])

  await userEvent.keyboard(undo)

  expect(rows()).toEqual(['A', 'B', 'C'])
  expect(rowId(2)).toBe('b')

  await userEvent.keyboard(redo)

  expect(rows()).toEqual(['A', 'C'])

  await userEvent.keyboard(undo)

  expect(rows()).toEqual(['A', 'B', 'C'])

  field(3).focus()
  await userEvent.keyboard('{Meta>}{Backspace}{/Meta}')

  expect(rows()).toEqual(['A', 'B'])

  await userEvent.keyboard(undo)

  expect(rows()).toEqual(['A', 'B', 'C'])
  expect(rowId(3)).toBe('c')

  field(3).focus()
  await userEvent.keyboard('{Meta>}.{/Meta}')

  expect(field(1)).toHaveValue('Work')
  expect(rowId(1)).toBe('work')

  await userEvent.keyboard('{Meta>},{/Meta}')
  await userEvent.keyboard(redo)

  expect(rows()).toEqual(['A', 'B'])
})
