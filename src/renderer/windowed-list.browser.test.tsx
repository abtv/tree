import { beforeEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { setCaret } from './editor-dom'
import { renderApp } from './test/browser-harness'

// The windowed node list with real row layout, focus, caret and trusted keys in standard editing, which Vim Insert
// shares. These cases moved from e2e/electron/windowed-list.spec.ts, which keeps the drag, window resize and
// attachment cases. Row labels count visible rows, so "Node 61" is the 61st row wherever the window starts.
const wrappedRowText = 'The quick brown fox jumps over the lazy dog. '.repeat(6).trim()

async function renderChildren(count: number, text: (index: number) => string = (index) => `Child ${index}`) {
  const rendered = await renderApp({
    vimEnabled: false,
    document: {
      roots: [
        {
          id: 'root',
          text: 'Root',
          children: Array.from({ length: count }, (_, index) => ({ id: `c${index}`, text: text(index), children: [] })),
        },
      ],
    },
    location: { currentParentId: 'root', selectedNodeId: 'c0' },
  })
  const { container } = rendered
  const row = (index: number) => container.querySelector<HTMLTextAreaElement>(`[aria-label="Node ${index}"]`)
  const mounted = (index: number) =>
    vi.waitFor(() => {
      const element = row(index)
      if (element === null) throw new Error(`Node ${index} is not rendered`)
      return element
    })
  const focusedOn = (index: number) => expect.poll(() => document.activeElement === row(index)).toBe(true)
  const viewport = () => container.querySelector<HTMLElement>('.scroll-viewport')!
  const inViewport = (index: number) => {
    const element = row(index)
    if (element === null) return false
    const bounds = element.getBoundingClientRect()
    const area = viewport().getBoundingClientRect()
    return bounds.top >= area.top && bounds.bottom <= area.bottom
  }
  const rowHeight = (index: number) => row(index)?.closest('.node-row')?.getBoundingClientRect().height ?? 0
  const tilingProblems = () => {
    const boxes = [...container.querySelectorAll<HTMLElement>('.node-row')]
      .filter((element) => !element.classList.contains('node-row-pinned'))
      .map((element) => {
        const bounds = element.getBoundingClientRect()
        return { id: element.dataset['nodeId'] ?? '', top: bounds.top, bottom: bounds.bottom }
      })
      .sort((left, right) => left.top - right.top)
    const problems: string[] = []
    for (let index = 1; index < boxes.length; index += 1) {
      const gap = boxes[index]!.top - boxes[index - 1]!.bottom
      if (Math.abs(gap) > 1) problems.push(`${boxes[index - 1]!.id}->${boxes[index]!.id} gap ${gap.toFixed(1)}`)
    }
    return problems
  }
  await mounted(1)
  return { ...rendered, row, mounted, focusedOn, viewport, inViewport, rowHeight, tilingProblems }
}

async function press(key: string, times: number): Promise<void> {
  for (let pressed = 0; pressed < times; pressed += 1) await userEvent.keyboard(key)
}

beforeEach(async () => {
  await page.viewport(1000, 700)
})

// @requirement PRODUCT.md §20.1
it('preserves text, focus and caret while splitting and merging across 100 rows', async () => {
  const { container, mounted, focusedOn, row } = await renderChildren(100)
  const list = () => container.querySelector('.node-list')!
  const first = await mounted(1)
  first.focus()
  setCaret(first, first.value.length)

  for (let index = 0; index < 3; index += 1) {
    expect(container.querySelectorAll('.node-row')).toHaveLength(100)

    await userEvent.keyboard('{Enter}')

    await expect.poll(() => list().classList.contains('node-list-windowed')).toBe(true)
    expect(container.querySelectorAll('.node-row').length).toBeLessThan(100)
    await focusedOn(2)
    expect(row(2)?.value).toBe('')

    await userEvent.keyboard('{Backspace}')

    await expect.poll(() => list().classList.contains('node-list-windowed')).toBe(false)
    await focusedOn(1)
    expect(row(1)?.value).toBe('Child 0')
    expect([row(1)?.selectionStart, row(1)?.selectionEnd]).toEqual([7, 7])
  }

  await userEvent.keyboard('!')

  await expect.poll(() => row(1)?.value).toBe('Child 0!')
  expect(container.querySelector<HTMLTextAreaElement>('[aria-label="Current parent"] .node-input')?.value).toBe('Root')
})

it('keyboard navigation reaches and types into an off-screen row', async () => {
  const { mounted, focusedOn, row } = await renderChildren(200)
  ;(await mounted(1)).focus()

  await press('{ArrowDown}', 60)

  await focusedOn(61)
  expect(row(1)).toBeNull()

  await userEvent.keyboard('x')

  await expect.poll(() => row(61)?.value).toMatch(/x/)
})

it('undo and redo while scrolled restore the edited row', async () => {
  const { mounted, focusedOn, row, viewport, inViewport } = await renderChildren(600)
  ;(await mounted(1)).focus()

  await press('{ArrowDown}', 40)

  await focusedOn(41)
  await expect.poll(() => inViewport(41)).toBe(true)
  expect(viewport().scrollTop).toBeGreaterThan(0)

  await userEvent.keyboard('y')

  await expect.poll(() => row(41)?.value).toMatch(/y/)

  await userEvent.keyboard('{Meta>}z{/Meta}')

  await expect.poll(() => row(41)?.value).toBe('Child 40')
  await focusedOn(41)

  await userEvent.keyboard('{Meta>}{Shift>}z{/Shift}{/Meta}')

  await expect.poll(() => row(41)?.value).toMatch(/y/)
  await focusedOn(41)
})

it('editing a row to wrapped text grows the row and the list height', async () => {
  const { mounted, focusedOn, viewport, inViewport, rowHeight, tilingProblems } = await renderChildren(600)
  const listHeightBefore = viewport().scrollHeight
  const baseRowHeight = rowHeight(1)

  await userEvent.fill(await mounted(3), wrappedRowText)

  await expect.poll(() => rowHeight(3)).toBeGreaterThan(30)
  await expect
    .poll(() => Math.abs(viewport().scrollHeight - listHeightBefore - (rowHeight(3) - baseRowHeight)))
    .toBeLessThan(1)

  ;(await mounted(3)).focus()
  await press('{ArrowDown}', 60)

  await focusedOn(63)
  await expect.poll(() => inViewport(63)).toBe(true)
  expect(tilingProblems()).toEqual([])
})
