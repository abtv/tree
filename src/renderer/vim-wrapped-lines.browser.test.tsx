import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { setCaret } from './editor-dom'
import { caretOffset, editorAt, renderApp } from './test/browser-harness'

async function mountWrapped(rich: boolean, base: string, neighbor: string) {
  const url = 'https://example.test'
  // An address as the last word makes the node a rich editor (PRODUCT §13). The plain ending has its length.
  const text = base + (rich ? url : 'example-plain-ending')
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'wrapped', text, children: [] },
        { id: 'next', text: neighbor, children: [] },
      ],
    },
  })
  const first = await editorAt(container, 1)
  expect(first instanceof HTMLTextAreaElement).toBe(!rich)
  first.focus()
  return {
    text,
    first,
    next: await editorAt(container, 2),
    viewport: container.querySelector<HTMLElement>('.scroll-viewport')!,
  }
}

// @requirement PRODUCT.md §20.2.9
// @requirement PRODUCT.md §20.2.20
describe.each([false, true])('wrapped lines (rich %s)', (rich) => {
  it('extends character Visual across wrapped lines without leaving the node', async () => {
    await page.viewport(640, 640)
    const { text, first, next, viewport } = await mountWrapped(
      rich,
      'A synthetic note with enough words to wrap over several visible lines. '.repeat(30),
      'Unselected neighbor',
    )
    const selected = () =>
      first instanceof HTMLTextAreaElement
        ? first.value.slice(first.selectionStart, first.selectionEnd)
        : (window.getSelection()?.toString() ?? '')
    setCaret(first, 4)
    await userEvent.keyboard('j')
    const secondLine = caretOffset(first)
    expect(secondLine).toBeGreaterThan(4)

    await userEvent.keyboard('kvj')

    await expect.poll(selected).toBe(text.slice(4, secondLine + 1))

    await userEvent.keyboard('k')

    await expect.poll(selected).toBe(text.slice(4, 5))

    await userEvent.keyboard('jj')

    expect(selected().length).toBeGreaterThan(secondLine - 3)

    await userEvent.keyboard('oj')

    await expect.poll(() => caretOffset(first)).toBe(secondLine)

    await userEvent.keyboard('{Escape}')

    await expect.poll(() => caretOffset(first)).toBe(secondLine)

    await userEvent.keyboard('v{Shift>}JJJJJJ{/Shift}')
    const clamped = selected()
    await userEvent.keyboard('j')

    expect(document.activeElement).toBe(first)
    expect(selected()).toBe(clamped)
    await expect.poll(() => viewport.scrollTop).toBeGreaterThan(0)

    await userEvent.keyboard('{Shift>}KKKKKK{/Shift}')
    const top = selected()
    await userEvent.keyboard('k')

    expect(selected()).toBe(top)
    expect(document.activeElement).toBe(first)
    await expect.poll(() => viewport.scrollTop).toBe(0)
    expect(next).toHaveValue('Unselected neighbor')
  })

  it('walks wrapped visual lines before leaving the node with j and k', async () => {
    await page.viewport(640, 640)
    const { first, next } = await mountWrapped(
      rich,
      'A long synthetic note with several words that wrap across visible lines. '.repeat(4),
      'Next node',
    )
    const offset = () => caretOffset(first)
    const width = () => first.getBoundingClientRect().width
    setCaret(first, 0)

    await userEvent.keyboard('j')

    expect(document.activeElement).toBe(first)
    const secondLine = offset()
    expect(secondLine).toBeGreaterThan(0)

    await userEvent.keyboard('{ArrowUp}')

    await expect.poll(offset).toBe(0)

    await userEvent.keyboard('{ArrowDown}')

    await expect.poll(offset).toBe(secondLine)

    await userEvent.keyboard('k')

    await expect.poll(offset).toBe(0)
    const narrowWidth = width()

    await page.viewport(1100, 640)

    await expect.poll(width).toBeGreaterThan(narrowWidth)

    await userEvent.keyboard('j')

    expect(offset()).toBeGreaterThan(secondLine)

    await userEvent.keyboard('k')

    await expect.poll(offset).toBe(0)

    await page.viewport(640, 640)

    await expect.poll(width).toBe(narrowWidth)

    await userEvent.keyboard('j')

    await expect.poll(offset).toBe(secondLine)

    await userEvent.keyboard('k')
    setCaret(first, 10)
    await userEvent.keyboard('j')

    expect(offset()).toBeGreaterThan(secondLine)

    await userEvent.keyboard('k')

    await expect.poll(offset).toBe(10)

    setCaret(first, 0)
    await userEvent.keyboard('jj')

    expect(document.activeElement).toBe(first)
    expect(offset()).toBeGreaterThan(secondLine)

    await userEvent.keyboard('kk')

    await expect.poll(offset).toBe(0)

    // The node wraps into fewer lines than this, and the next node is the last one.
    await userEvent.keyboard('j'.repeat(9))

    expect(document.activeElement).toBe(next)

    await userEvent.keyboard('k')

    expect(document.activeElement).toBe(first)
    expect(offset()).toBeGreaterThan(secondLine)
  })
})

// @requirement PRODUCT.md §20.2.9
// @requirement PRODUCT.md §22.2
it('moves native focus directly to the destination of a ten-line motion through linked notes', async () => {
  const text = 'Follow https://example.test for details'
  const roots = Array.from({ length: 11 }, (_, index) => ({ id: String(index), text, children: [] }))
  const { container } = await renderApp({ vimEnabled: true, document: { roots } })
  const first = await editorAt(container, 1)
  const last = await editorAt(container, 11)
  await expect.element(first).toHaveFocus()
  expect(first).toHaveAttribute('contenteditable', 'true')
  setCaret(first, 12)
  const focused: EventTarget[] = []
  container.addEventListener('focusin', (event) => focused.push(event.target!))

  await userEvent.keyboard('{Shift>}J{/Shift}')

  expect(last).toHaveFocus()
  expect(caretOffset(last)).toBe(12)
  expect(focused).toEqual([last])

  await userEvent.keyboard('{Shift>}K{/Shift}')

  expect(first).toHaveFocus()
  expect(caretOffset(first)).toBe(12)
  expect(focused).toEqual([last, first])
})

// @requirement PRODUCT.md §20.2.9
it('keeps a grapheme column through shorter rows, a search return and a ten-line reversal', async () => {
  const text = 'Review 👩🏽‍🚀 schedule'
  const roots = Array.from({ length: 11 }, (_, index) => ({
    id: String(index),
    text: index === 3 ? 'Hi' : index === 6 ? '' : text,
    children: [],
  }))
  const { container } = await renderApp({ vimEnabled: true, document: { roots } })
  const first = await editorAt(container, 1)
  const last = await editorAt(container, 11)
  await expect.element(first).toHaveFocus()
  const start = text.indexOf('👩')
  setCaret(first, start)

  await userEvent.keyboard('{Shift>}J{/Shift}')

  expect(last).toHaveFocus()
  expect(caretOffset(last)).toBe(start)
  await userEvent.keyboard('/')
  await expect.element(page.getByRole('searchbox')).toHaveFocus()
  await userEvent.keyboard('{Escape}')
  await expect.element(last).toHaveFocus()
  expect(caretOffset(last)).toBe(start)

  await userEvent.keyboard('{Shift>}K{/Shift}')

  expect(first).toHaveFocus()
  expect(caretOffset(first)).toBe(start)
  await userEvent.keyboard('x')
  await expect.element(first).toHaveValue('Review  schedule')
  await expect.element(last).toHaveValue(text)
})

// @requirement PRODUCT.md §20.2.9
it.each([
  ['abc אבגדהוזחט xyz', 5],
  ['abc é 👩🏽‍🚀 xyz', 7],
  ['Plan — 👩🏽‍🚀 xyz', 7],
  ['Plan — 👩🏽‍🚀 https://example.test', 7],
  ['abc אבגדהוזחט https://example.test', 5],
] as const)('keeps the visual column across single-line notes containing %s', async (line, offset) => {
  const roots = ['first', 'second'].map((id) => ({ id, text: line, children: [] }))
  const { container } = await renderApp({ vimEnabled: true, document: { roots } })
  const first = await editorAt(container, 1)
  const second = await editorAt(container, 2)
  await expect.element(first).toHaveFocus()
  setCaret(first, offset)

  await userEvent.keyboard('j')

  expect(second).toHaveFocus()
  expect(caretOffset(second)).toBe(offset)

  await userEvent.keyboard('k')

  expect(first).toHaveFocus()
  expect(caretOffset(first)).toBe(offset)
})

// @requirement PRODUCT.md §20.2.9
it('keeps the measured first column through a different inset and a shorter line', async () => {
  const roots = ['First', 'Some text', 'x', 'More text'].map((text, index) => ({
    id: String(index),
    text,
    children: [],
  }))
  const { container } = await renderApp({ vimEnabled: true, document: { roots } })
  const first = await editorAt(container, 1)
  const second = await editorAt(container, 2)
  const short = await editorAt(container, 3)
  const last = await editorAt(container, 4)
  for (const editor of [first, second, short, last]) editor.style.fontFamily = 'monospace'
  first.style.paddingLeft = 'calc(6px + 3ch)'
  last.style.textIndent = '1ch'
  await expect.element(first).toHaveFocus()
  await document.fonts.ready

  await userEvent.keyboard('j')

  expect(second).toHaveFocus()
  expect(caretOffset(second)).toBe(3)

  await userEvent.keyboard('j')

  expect(short).toHaveFocus()
  expect(caretOffset(short)).toBe(0)

  await userEvent.keyboard('j')

  expect(last).toHaveFocus()
  expect(caretOffset(last)).toBe(2)

  await userEvent.keyboard('kk')

  expect(second).toHaveFocus()
  expect(caretOffset(second)).toBe(3)
})

// @requirement PRODUCT.md §20.2.9
it.each([
  ['ab\tЖёлтый текст', 4],
  ['abc אבגדהוזחט xyz', 5],
  ['abc é 👩🏽‍🚀 xyz', 7],
] as const)('keeps the exact character between identical plain lines containing %s', async (line, offset) => {
  await page.viewport(680, 640)
  const { first } = await mountWrapped(false, line + '\n' + line + '\n', 'Next')
  setCaret(first, offset)

  await userEvent.keyboard('j')

  expect(caretOffset(first)).toBe(line.length + 1 + offset)

  await userEvent.keyboard('k')

  expect(caretOffset(first)).toBe(offset)
})

it('keeps the visual column across wrapped bidirectional text', async () => {
  await page.viewport(680, 640)
  const url = 'https://example.com'
  const text = 'אבגדהוזחט '.repeat(20) + url
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [{ id: 'bidi', text, children: [] }],
    },
  })
  const element = await editorAt(container, 1)
  element.focus()

  // Measure the nearest glyph on the next line independently of the motion handler.
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const positions: { left: number; top: number }[] = []
  let child = walker.nextNode()
  while (child !== null) {
    for (let index = 0; index < (child.textContent?.length ?? 0); index += 1) {
      const range = document.createRange()
      range.setStart(child, index)
      range.setEnd(child, index + 1)
      const { left, top } = range.getBoundingClientRect()
      positions.push({ left, top })
    }
    child = walker.nextNode()
  }

  const start = 3
  const origin = positions[start]!
  const nextTop = positions.find((position) => position.top > origin.top + 1)!.top
  const candidates = positions
    .map((position, offset) => ({ ...position, offset }))
    .filter((position) => Math.abs(position.top - nextTop) < 1)
    .sort((a, b) => Math.abs(a.left - origin.left) - Math.abs(b.left - origin.left))

  setCaret(element, start)
  await userEvent.keyboard('j')

  await expect.poll(() => caretOffset(element)).toBe(candidates[0]!.offset)

  await userEvent.keyboard('k')

  await expect.poll(() => caretOffset(element)).toBe(start)
})

it('counts wrapped lines in unmounted destinations with the same offsets as mounted rows', async () => {
  await page.viewport(680, 640)
  const roots = Array.from({ length: 600 }, (_, index) => ({
    id: `n${index}`,
    text: index === 100 ? 'A wrapped destination with synthetic words. '.repeat(20) : `Row ${index}`,
    children: [],
  }))
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots },
    location: { currentParentId: null, selectedNodeId: 'n95' },
  })
  const row = (number: number) => container.querySelector<HTMLElement>(`[aria-label="Node ${number}"]`)
  await expect.poll(() => document.activeElement?.getAttribute('aria-label')).toBe('Node 96')
  // Scrolling away unmounts the rows around the active one, which stays mounted.
  container.querySelector<HTMLElement>('.scroll-viewport')!.scrollTop = 0
  await expect.poll(() => row(101)).toBeNull()
  expect(document.activeElement).toBe(row(96))

  let live = 0
  let peak = 0
  const countRows = (nodes: NodeList): number =>
    [...nodes].filter((entry) => entry instanceof Element && entry.matches('.node-row[aria-hidden="true"]')).length
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      live += countRows(record.addedNodes) - countRows(record.removedNodes)
      peak = Math.max(peak, live)
    }
  })
  observer.observe(document.querySelector('.node-list')!, { childList: true, subtree: true })

  try {
    // Five steps reach the wrapped row and five more go down its lines.
    await userEvent.keyboard('{Shift>}J{/Shift}')

    await expect.poll(() => document.activeElement).toBe(row(101))
    expect({ live, peak }).toEqual({ live: 0, peak: 1 })
  } finally {
    observer.disconnect()
  }
  const sixthLine = caretOffset(row(101)!)
  expect(sixthLine).toBeGreaterThan(0)

  await userEvent.keyboard('kkkkk')

  await expect.poll(() => caretOffset(row(101)!)).toBe(0)

  await userEvent.keyboard('k')

  expect(document.activeElement).toBe(row(100))

  await userEvent.keyboard('jjjjjj')

  expect(document.activeElement).toBe(row(101))
  await expect.poll(() => caretOffset(row(101)!)).toBe(sixthLine)
  expect(container.querySelector('.node-list [aria-hidden="true"].node-row')).toBeNull()
})

it('walks the current-parent heading before moving to its first child and back', async () => {
  await page.viewport(680, 640)
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        {
          id: 'heading',
          text: 'A long synthetic current parent heading. '.repeat(5),
          children: [{ id: 'child', text: 'Child', children: [] }],
        },
      ],
    },
    location: { currentParentId: 'heading', selectedNodeId: 'heading' },
  })
  const heading = await editorAt(container, 1)
  expect(heading).toHaveAccessibleName('Current parent')
  heading.focus()
  setCaret(heading, 0)

  await userEvent.keyboard('j')

  expect(document.activeElement).toBe(heading)
  expect(caretOffset(heading)).toBeGreaterThan(0)

  await userEvent.keyboard('k')

  await expect.poll(() => caretOffset(heading)).toBe(0)

  await userEvent.keyboard('j'.repeat(9))

  expect(document.activeElement).toBe(await editorAt(container, 2))

  await userEvent.keyboard('k')

  expect(document.activeElement).toBe(heading)
  expect(caretOffset(heading)).toBeGreaterThan(0)
})
