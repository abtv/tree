import { beforeEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { setCaret } from './editor-dom'
import { renderApp } from './test/browser-harness'
import './test/desktop-layout'

// The windowed node list with real row layout, focus, caret and trusted keys in standard editing, which Vim Insert
// shares. These cases moved from e2e/electron/windowed-list.spec.ts, which keeps the drag, window resize and
// attachment cases. Row labels count visible rows, so "Node 61" is the 61st row wherever the window starts.
const wrappedRowText = 'The quick brown fox jumps over the lazy dog. '.repeat(6).trim()

async function renderChildren(
  count: number,
  text: (index: number) => string = (index) => `Child ${index}`,
  vimEnabled = false,
) {
  const rendered = await renderApp({
    vimEnabled,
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
  // One driver call, still a separate trusted keydown and keyup for every step.
  await userEvent.keyboard(key.repeat(times))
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

// @requirement PRODUCT.md §20.1
it.each([1000, 340])('keeps the wrapping of the focused row scrolled out of range (%i px window)', async (width) => {
  await page.viewport(width, 700)
  const text = (index: number) => (index === 0 ? wrappedRowText.repeat(20) : `Child ${index}`)
  const { mounted, row, viewport, rowHeight } = await renderChildren(600, text, true)
  const editor = await mounted(1)
  editor.focus()
  const editorWidth = editor.getBoundingClientRect().width
  const height = rowHeight(1)
  const contentHeight = viewport().scrollHeight

  viewport().scrollTop = 5000

  await expect.poll(() => row(1)?.closest('.node-row-pinned') ?? null).not.toBeNull()
  // Height observers report after the frame that pins the row.
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  expect(row(1)?.getBoundingClientRect().width).toBe(editorWidth)
  expect(rowHeight(1)).toBe(height)
  expect(viewport().scrollHeight).toBe(contentHeight)
})

// @requirement PRODUCT.md §20.2.9
it('counts the same lines through a branch whether its heavier text is mounted or not', async () => {
  // Near the wrap boundary at desktop size. The exact line count depends on the system font.
  const roots = Array.from({ length: 600 }, (_, index) => ({
    id: `n${index}`,
    text: index === 101 ? 'i'.repeat(247) : `Row ${index}`,
    children: index === 101 ? [{ id: 'child', text: 'Child', children: [] }] : [],
  }))
  const { container, snapshot } = await renderApp({
    vimEnabled: true,
    document: { roots },
    location: { currentParentId: null, selectedNodeId: 'n100' },
  })
  const editor = (id: string) => container.querySelector<HTMLElement>(`[data-node-id="${id}"] .node-input`)
  const start = () => editor('n100')
  await expect.poll(() => document.activeElement === start()).toBe(true)
  expect(editor('n101')).not.toBeNull()

  await press('j', 10)
  const destination = snapshot().location.selectedNodeId
  expect(document.activeElement).toBe(editor(destination))
  await press('k', 10)
  expect(document.activeElement).toBe(start())

  container.querySelector<HTMLElement>('.scroll-viewport')!.scrollTop = 0
  await expect.poll(() => editor('n101')).toBeNull()
  expect(document.activeElement).toBe(start())

  await userEvent.keyboard('{Shift>}J{/Shift}')

  expect(snapshot().location.selectedNodeId).toBe(destination)
  expect(document.activeElement).toBe(editor(destination))
  expect(container.querySelector('.node-row[aria-hidden="true"]')).toBeNull()
})

it('keyboard navigation reaches and types into an off-screen row', async () => {
  const { mounted, focusedOn, row } = await renderChildren(200)
  ;(await mounted(1)).focus()

  await press('{ArrowDown}', 60)

  await focusedOn(61)
  // The row window follows native scroll delivery, which can trail the focus by a frame.
  await expect.poll(() => row(1)).toBeNull()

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

  await press('{ArrowDown}', 60)
  await focusedOn(101)
  await expect.poll(() => row(41)).toBeNull()

  await userEvent.keyboard('{Meta>}z{/Meta}')

  await expect.poll(() => row(41)?.value).toBe('Child 40')
  await focusedOn(41)
  await expect.poll(() => inViewport(41)).toBe(true)

  viewport().scrollTop = viewport().scrollHeight
  await expect.poll(() => inViewport(41)).toBe(false)

  await userEvent.keyboard('{Meta>}{Shift>}z{/Shift}{/Meta}')

  await expect.poll(() => row(41)?.value).toMatch(/y/)
  await focusedOn(41)
  await expect.poll(() => inViewport(41)).toBe(true)
})

// @requirement PRODUCT.md §10
it.each([
  { mode: 'standard', vimEnabled: false, undo: '{Meta>}z{/Meta}', redo: '{Meta>}{Shift>}z{/Shift}{/Meta}' },
  { mode: 'Vim Normal', vimEnabled: true, undo: 'u', redo: '{Control>}r{/Control}' },
])('reveals the changed line of a tall note in $mode', async ({ vimEnabled, undo, redo }) => {
  const leadIn = 'Line before the edit\n'.repeat(90)
  const original = `${leadIn}before`
  const { mounted, focusedOn, viewport, store } = await renderChildren(1, () => original, vimEnabled)
  const editor = await mounted(1)
  // Fixed, short lines let the test locate the last line independently of the reveal code.
  const changedLineVisible = () => {
    const area = viewport().getBoundingClientRect()
    const bounds = editor.getBoundingClientRect()
    const style = getComputedStyle(editor)
    const lineHeight = Number.parseFloat(style.lineHeight)
    const top = bounds.top + Number.parseFloat(style.paddingTop) + 90 * lineHeight - editor.scrollTop
    return top >= area.top - 1 && top + lineHeight <= area.bottom + 1
  }
  store.editText('c0', `${leadIn}after`)
  await expect.poll(() => editor.value).toBe(`${leadIn}after`)
  await focusedOn(1)
  expect(changedLineVisible()).toBe(false)

  await userEvent.keyboard(undo)

  await expect.poll(() => editor.value).toBe(original)
  expect(editor.selectionStart).toBe(leadIn.length)
  await expect.poll(changedLineVisible).toBe(true)

  viewport().scrollTop = 0
  await expect.poll(changedLineVisible).toBe(false)
  await userEvent.keyboard(redo)

  await expect.poll(() => editor.value).toBe(`${leadIn}after`)
  expect(editor.selectionStart).toBe(leadIn.length)
  await expect.poll(changedLineVisible).toBe(true)

  viewport().scrollTop = 0
  await expect.poll(changedLineVisible).toBe(false)
  await userEvent.keyboard(redo)

  expect(editor.value).toBe(`${leadIn}after`)
  expect(editor.selectionStart).toBe(leadIn.length)
  expect(viewport().scrollTop).toBe(0)
})

it('leaves viewport corrections to editing after the user types following undo', async () => {
  const leadIn = 'Before the edit\n'.repeat(24)
  const tail = '\nAfter the edit'.repeat(65)
  const original = `${leadIn}A${tail}`
  const { mounted, focusedOn, viewport, store } = await renderChildren(1, () => original)
  const editor = await mounted(1)
  store.editText('c0', `${leadIn}B${tail}`)
  await expect.poll(() => editor.value).toBe(`${leadIn}B${tail}`)
  await focusedOn(1)
  await userEvent.keyboard('{Meta>}z{/Meta}')
  await expect.poll(() => editor.value).toBe(original)

  await userEvent.keyboard('X')
  await expect.poll(() => editor.value).toBe(`${leadIn}XA${tail}`)
  expect(viewport().scrollTop).toBe(0)
  await page.viewport(1000, 380)
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

  expect(viewport().scrollTop).toBe(0)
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

// @requirement PRODUCT.md §20.2.19
it('ends recording when leaving a pinned Insert row that can unmount before blur', async () => {
  const { row, focusedOn, viewport, snapshot } = await renderChildren(200, (i) => 'Row ' + i, true)
  row(1)!.focus()
  await userEvent.keyboard('GoX')
  await focusedOn(201)
  expect(row(201)!.value).toBe('X')
  viewport().scrollTop = 0
  await expect.poll(() => !!row(201)?.closest('.node-row-pinned') && row(200) === null).toBe(true)
  expect(row(201)).toHaveFocus()
  expect(row(200)).toBeNull()

  await userEvent.keyboard('{ArrowUp}')
  await focusedOn(200)
  await userEvent.keyboard('{ArrowDown}')
  await focusedOn(201)
  await userEvent.keyboard('{Escape}.')

  const children = snapshot().document.roots[0]!.children
  expect(children).toHaveLength(201)
  expect(children.at(-1)?.text).toBe('X')
  await focusedOn(201)
})
