import { expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { getSelectionRange, setCaret } from './editor-dom'
import { editorAt, renderApp } from './test/browser-harness'
import './test/desktop-layout'
import './test/block-native-history'

function highlight(editor: Element) {
  const row = editor.closest('.node-row')!
  return getComputedStyle(row, '::after')
}

function lineTop(editor: Element) {
  return Number.parseFloat(highlight(editor).top)
}

// @requirement PRODUCT.md §2.1
it.each([false, true])(
  'keeps the last wrapped line active through an empty sibling, undo and resize (Vim %s)',
  async (vimEnabled) => {
    // The original 500px content area sits below the 46px desktop strip.
    await page.viewport(1157, 546)
    const text = 'word '.repeat(44) + 'end.'
    const { container } = await renderApp({
      vimEnabled,
      document: {
        roots: [
          {
            id: 'parent',
            text: 'Synthetic notes',
            children: [
              { id: 'plain', text: '', children: [] },
              { id: 'neighbor', text: 'Neighbor', children: [] },
            ],
          },
        ],
      },
      location: { currentParentId: 'parent', selectedNodeId: 'plain' },
    })
    const first = page.getByRole('textbox', { name: 'Node 1', exact: true })
    await expect.element(first).toHaveFocus()
    const input = first.element() as HTMLTextAreaElement
    const neighbor = page.getByRole('textbox', { name: 'Node 2', exact: true }).element()
    const rows = () => container.querySelectorAll('.node-list .node-row')
    const expectLastLine = () =>
      expect
        .poll(() => {
          const rect = input.getBoundingClientRect()
          const top = input.closest('.node-row')!.getBoundingClientRect().top
          return lineTop(input) - (rect.bottom - top - 20)
        })
        .toBe(0)
    if (vimEnabled) await userEvent.keyboard('i')

    await userEvent.keyboard(text)

    expect(input.getBoundingClientRect().height).toBeGreaterThan(20)
    await expectLastLine()

    await userEvent.keyboard('{Enter}')

    expect(rows()).toHaveLength(3)

    if (vimEnabled) await userEvent.keyboard('{Escape}i')
    await userEvent.keyboard('{Backspace}')

    await expect.element(input).toHaveFocus()
    expect(input).toHaveValue(text)
    expect(rows()).toHaveLength(2)
    await expectLastLine()

    if (vimEnabled) {
      await userEvent.keyboard('{Escape}')

      expect(input.selectionStart).toBe(text.length - 1)
      await expectLastLine()
    }
    expect(highlight(neighbor).content).toBe('none')

    await userEvent.keyboard('{Meta>}z{/Meta}')

    await expect.poll(rows).toHaveLength(3)
    const restored = page.getByRole('textbox', { name: 'Node 2', exact: true }).element()
    expect(restored).toHaveFocus()
    await expect.poll(() => lineTop(restored)).toBe(0)
    expect(highlight(input).content).toBe('none')

    await userEvent.keyboard('{Meta>}{Shift>}z{/Shift}{/Meta}')

    await expect.poll(rows).toHaveLength(2)
    expect(neighbor).toHaveFocus()
    await expect.poll(() => lineTop(neighbor)).toBe(0)

    input.focus()
    const offset = vimEnabled ? text.length - 1 : text.length
    input.setSelectionRange(offset, offset)

    await expectLastLine()
    for (const width of [780, 1157]) {
      await page.viewport(width, 546)
      await expectLastLine()
    }

    if (vimEnabled) {
      await userEvent.keyboard('0')
      await expect.poll(() => lineTop(input)).toBe(0)
      await userEvent.keyboard('$')
      await expectLastLine()
    }

    input.setSelectionRange(0, 150, 'backward')
    await expect.poll(() => lineTop(input)).toBe(0)

    input.setSelectionRange(0, 150, 'forward')
    await expectLastLine()
  },
)

// @requirement PRODUCT.md §2.1
it('highlights the empty final insertion line in plain and decorated editors', async () => {
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'plain', text: 'First\nSecond\n', children: [] },
        { id: 'rich', text: '2026-10-08 First\nSecond\n', children: [] },
      ],
    },
  })
  const plain = await editorAt(container, 1)
  await expect.element(plain).toHaveFocus()
  await userEvent.keyboard('i')

  for (const input of [plain, await editorAt(container, 2)]) {
    await userEvent.click(input)
    expect(input).toHaveFocus()
    const end = input instanceof HTMLTextAreaElement ? input.value.length : input.textContent!.length
    setCaret(input, end)

    await expect.poll(() => lineTop(input)).toBe(40)
    expect(getSelectionRange(input)).toEqual({ start: end, end })
    const style = highlight(input)
    const row = input.closest('.node-row')!.getBoundingClientRect()
    const viewport = container.querySelector('.scroll-viewport')!
    const left = row.left + Number.parseFloat(style.left)
    const edge = viewport.getBoundingClientRect().left
    expect(Number.parseFloat(style.height)).toBe(20)
    expect(row.height).toBeGreaterThan(20)
    expect(Math.abs(left - edge)).toBeLessThan(1)
    expect(Math.abs(left + Number.parseFloat(style.width) - edge - viewport.clientWidth)).toBeLessThan(1)
  }
})

// @requirement PRODUCT.md §2.1
it('moves the active line to the newly wrapped rich-text caret before another keystroke', async () => {
  await page.viewport(1000, 746)
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'origin', text: 'Previous row', children: [] },
        { id: 'rich', text: 'Wordtag 2026-10-09 ', children: [] },
      ],
    },
  })
  const origin = await editorAt(container, 1)
  await expect.element(origin).toHaveFocus()
  await userEvent.keyboard('i')
  await document.fonts.ready
  const editor = await editorAt(container, 2)
  expect(editor.isContentEditable).toBe(true)
  editor.focus()
  setCaret(editor, 0)
  const prefix = 'abcdefghij'.repeat(14)

  await userEvent.keyboard(prefix)

  expect(editor.textContent?.trim()).toBe(prefix + 'Wordtag 2026-10-09')
  expect(editor).toHaveFocus()
  await expect.poll(() => lineTop(editor)).toBe(20)

  // A modifier and a layout refresh must leave the band on the same line.
  await userEvent.keyboard('{Shift}')
  editor.dispatchEvent(new Event('scroll', { bubbles: true }))
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

  expect(lineTop(editor)).toBe(20)

  await userEvent.keyboard('a')

  expect(editor.textContent?.trim()).toBe(prefix + 'aWordtag 2026-10-09')
  await expect.poll(() => lineTop(editor)).toBe(20)
})

// @requirement PRODUCT.md §20.8
it.each([false, true])(
  'keeps the cursor on a clicked empty final line of a clipped Tree node (Vim %s)',
  async (vimEnabled) => {
    await page.viewport(640, 466)
    const text = 'Synthetic text line.\n'.repeat(60)
    const { container } = await renderApp({
      vimEnabled,
      document: {
        roots: [
          { id: 'first', text: 'First node', children: [] },
          { id: 'long', text, children: [] },
          { id: 'last', text: 'Last node', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'first' },
    })
    await expect.element(await editorAt(container, 1)).toHaveFocus()
    if (vimEnabled) await userEvent.keyboard('i')
    const input = await editorAt(container, 2)
    if (!(input instanceof HTMLTextAreaElement)) throw new Error('Expected a plain editor')
    expect(input).not.toHaveFocus()
    const viewport = input.closest('.scroll-viewport')!
    const style = getComputedStyle(input)
    const bottom = () => input.getBoundingClientRect().bottom - Number.parseFloat(style.paddingBottom)
    const gap = () => viewport.getBoundingClientRect().bottom - bottom()
    viewport.scrollTop += 5 - gap()
    const before = viewport.scrollTop
    expect(input.getBoundingClientRect().top).toBeLessThan(viewport.getBoundingClientRect().top)
    expect(gap()).toBeCloseTo(5, 0)
    const coords = {
      x: input.getBoundingClientRect().left + Number.parseFloat(style.paddingLeft) + 4,
      y: bottom() - Number.parseFloat(style.lineHeight) / 2,
    }

    await userEvent.pointer({ coords, keys: '[MouseLeft]' })
    await expect.element(input).toHaveFocus()
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

    expect([input.selectionStart, input.selectionEnd]).toEqual([text.length, text.length])
    expect(viewport.scrollTop).toBeLessThan(before)
    expect(gap()).toBeGreaterThanOrEqual(0)
  },
)
