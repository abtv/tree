import { expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { caretOffset, renderApp } from './test/browser-harness'
import { syntheticImage } from './test/synthetic-image'
import { characterEdges, elementEdges, type ViewportEdges } from './test/viewport-edges'
import type { Document } from '../domain/document'

// One single-line row is 25 px; a pixel is left for rounding.
const CONTEXT = 24

// About forty wrapped lines: taller than the content area of the 680 x 420 window.
const TALL = 'Synthetic words fill a note taller than the window. '.repeat(45).trim()

const painted = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

function plain(id: string, text = `Row ${id}`) {
  return { id, text, children: [] }
}

function rows(prefix: string, count: number) {
  return Array.from({ length: count }, (_, index) => plain(prefix + index))
}

function field(id: string) {
  return document.querySelector<HTMLTextAreaElement>(`.node-row[data-node-id="${id}"] .node-input`)!
}

async function mount(roots: Document['roots'], selectedNodeId: string) {
  await page.viewport(680, 420)
  const image = await syntheticImage()
  vi.stubGlobal('treeApi', { ...window.treeApi, readAttachment: async () => image })
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots },
    location: { currentParentId: null, selectedNodeId },
  })
  await expect
    .poll(() => document.activeElement?.closest<HTMLElement>('.node-row')?.dataset['nodeId'])
    .toBe(selectedNodeId)
  if (roots.some((node) => node.attachment))
    await expect.poll(() => container.querySelector<HTMLImageElement>('.attachment-button img')?.naturalWidth).toBe(200)
  await painted()
  return container.querySelector<HTMLElement>('.scroll-viewport')!
}

function onImage(): boolean {
  return document.activeElement!.classList.contains('node-input-image-caret')
}

/** The Normal block, the image under the image caret, or the given character. */
function caretEdges(offset?: number): ViewportEdges {
  const input = document.activeElement as HTMLTextAreaElement
  if (onImage()) return elementEdges(input.closest('.node-row')!.querySelector('.attachment-button')!)
  return characterEdges(input, offset ?? input.selectionStart)
}

function expectInView(viewport: HTMLElement, caret: ViewportEdges, step: string) {
  const scroll = viewport.scrollTop
  const max = viewport.scrollHeight - viewport.clientHeight
  const state = JSON.stringify({ step, caret, scroll, max })

  expect(caret.top >= CONTEXT || scroll === 0, state).toBe(true)
  expect(caret.bottom >= CONTEXT || scroll >= max - 1, state).toBe(true)
}

// @requirement PRODUCT.md §20.8
it('keeps the caret in view while j and k cross the image of a node taller than the window', async () => {
  const tall = { ...plain('tall', TALL), attachment: { id: 'tall-image', mimeType: 'image/png' as const } }
  const viewport = await mount([...rows('a', 2), tall, ...rows('b', 12)], 'a0')
  let previous = viewport.scrollTop

  for (const key of ['j', 'k']) {
    let reachedImage = false
    for (let step = 0; step < 60; step += 1) {
      await userEvent.keyboard(key)
      await painted()

      expectInView(viewport, caretEdges(), `${key} ${step}`)
      const delta = viewport.scrollTop - previous
      // The content never scrolls against the direction of the move.
      expect(key === 'j' ? delta : -delta, `${key} ${step}`).toBeGreaterThanOrEqual(-1)

      previous = viewport.scrollTop
      reachedImage ||= onImage()
    }
    expect(reachedImage).toBe(true)
  }
})

// @requirement PRODUCT.md §20.8
it.each(['normal', 'visual'])(
  'keeps the caret in view after %s motions inside a node taller than the window',
  async (mode) => {
    const viewport = await mount([plain('a0'), plain('tall', TALL), ...rows('b', 12)], 'tall')
    const input = field('tall')
    // A Visual range from the first character has its active end on its last character.
    const active = () => (mode === 'visual' ? input.selectionEnd - 1 : input.selectionStart)
    const press = async (keys: string, step: string) => {
      await userEvent.keyboard(keys)
      await painted()

      expect(document.activeElement).toBe(input)
      expectInView(viewport, caretEdges(active()), step)
    }
    await userEvent.keyboard('0')
    if (mode === 'visual') await userEvent.keyboard('v')

    await press('$', 'end')

    expect(active()).toBe(TALL.length - 1)

    await press('0', 'start')

    expect(active()).toBe(0)

    await press('f.', 'first sentence')
    let previous = viewport.scrollTop
    for (const key of [';', ',']) {
      for (let step = 0; step < 50; step += 1) {
        await press(key, `${key} ${step}`)

        const delta = viewport.scrollTop - previous
        expect(key === ';' ? delta : -delta, `${key} ${step}`).toBeGreaterThanOrEqual(-1)
        previous = viewport.scrollTop
      }
      // The walk ended beyond the first screen of the node and came back.
      expect(active()).toBe(key === ';' ? TALL.length - 1 : TALL.indexOf('.'))
    }
  },
)

// @requirement PRODUCT.md §20.8
it('keeps the caret in view after an edit shortens a node taller than the window', async () => {
  const viewport = await mount([plain('a0'), plain('tall', TALL), ...rows('b', 40)], 'tall')
  const input = field('tall')
  await userEvent.keyboard('$')
  await painted()

  expect(viewport.scrollTop).toBeGreaterThan(0)

  await userEvent.keyboard('d0')
  await painted()

  expect(input.value).toBe('.')
  expectInView(viewport, caretEdges(), 'd0')
})

// @requirement PRODUCT.md §20.8
it.each([
  { keys: '$c0', left: '.' },
  { keys: '$S', left: '' },
  // The range runs from twenty lines above the end to the end, with its active end at the end.
  { keys: '$vKKoc', left: undefined },
  { keys: '$vKKoy', left: TALL },
  { keys: '$y0', left: TALL },
])('shows the caret that $keys leaves far from the lines in view', async ({ keys, left }) => {
  const viewport = await mount([plain('a0'), plain('tall', TALL), ...rows('b', 40)], 'tall')
  const input = field('tall')

  await userEvent.keyboard(keys)
  await painted()

  expect(document.activeElement).toBe(input)
  if (left !== undefined) expect(input.value).toBe(left)
  expect(input.value.length).toBeLessThanOrEqual(TALL.length)
  expect(input.selectionStart).toBeLessThan(TALL.length - 500)
  // An emptied node has no character to measure; its editor is the caret line.
  expectInView(viewport, input.value === '' ? elementEdges(input) : caretEdges(), keys)
})

// @requirement PRODUCT.md §20.8
// @requirement PRODUCT.md §20.2.24
it.each([
  { direction: 'backward', range: '$v0', end: 0, deeper: '{Tab}', back: '{Shift>}{Tab}{/Shift}' },
  { direction: 'backward', range: '$v0', end: 0, deeper: '>', back: '<' },
  { direction: 'forward', range: '0v$', end: TALL.length - 1, deeper: '{Tab}', back: '{Shift>}{Tab}{/Shift}' },
  { direction: 'forward', range: '0v$', end: TALL.length - 1, deeper: '>', back: '<' },
])(
  'keeps the active end of a $direction Visual range in view when $deeper moves its node',
  async ({ range, end, deeper, back }) => {
    const viewport = await mount([plain('a0'), plain('tall', TALL), ...rows('b', 40)], 'tall')
    await userEvent.keyboard(range)
    await painted()

    for (const key of [deeper, back]) {
      await userEvent.keyboard(key)
      await painted()

      const input = field('tall')
      expect(document.activeElement).toBe(input)
      expect([input.selectionStart, input.selectionEnd]).toEqual([0, TALL.length])
      expect(input.closest('.node-row')!.getAttribute('data-depth')).toBe(key === deeper ? '1' : '0')
      expectInView(viewport, caretEdges(end), `${range} ${key}`)
    }
  },
)

// @requirement PRODUCT.md §20.8
it('shows the image that o makes the active end of a Visual range in a node taller than the window', async () => {
  const tall = { ...plain('tall', TALL), attachment: { id: 'tall-image', mimeType: 'image/png' as const } }
  const viewport = await mount([plain('a0'), tall, ...rows('b', 12)], 'tall')
  const image = () => elementEdges(field('tall').closest('.node-row')!.querySelector('.attachment-button')!)
  // The range starts on the image; `0` takes its active end to the first character.
  await userEvent.keyboard('$lv0')
  await painted()

  expect(image().top).toBeGreaterThan(viewport.clientHeight)

  await userEvent.keyboard('o')
  await painted()

  expect(document.activeElement).toBe(field('tall'))
  expectInView(viewport, image(), 'o')
})

// @requirement PRODUCT.md §20.8
it('keeps the caret of a tall node with a link in view', async () => {
  const url = 'https://example.com'
  const text = `${url} ${TALL}`
  const linked = { ...plain('tall', text), links: [{ start: 0, end: url.length, url }] }
  const viewport = await mount([plain('a0'), linked, ...rows('b', 40)], 'b0')
  const input = () => document.activeElement as HTMLElement
  /** The character at the caret, measured with a range independently of the reveal policy. */
  const caret = (): ViewportEdges => {
    const walker = document.createTreeWalker(input(), NodeFilter.SHOW_TEXT)
    let remaining = Math.min(caretOffset(input()), input().textContent!.length - 1)
    let node = walker.nextNode()!
    while (remaining >= node.textContent!.length) {
      remaining -= node.textContent!.length
      node = walker.nextNode()!
    }
    const range = document.createRange()
    range.setStart(node, remaining)
    range.setEnd(node, remaining + 1)
    const rect = range.getBoundingClientRect()
    const bounds = viewport.getBoundingClientRect()
    return { top: Math.round(rect.top - bounds.top), bottom: Math.round(bounds.bottom - rect.bottom) }
  }

  for (const [keys, expected] of [
    ['h', text.length - 1],
    ['0', 0],
    ['$', text.length - 1],
    ['{Tab}', text.length - 1],
    ['{Shift>}{Tab}{/Shift}', text.length - 1],
    ['I', 0],
    ['{Escape}A', text.length],
    ['{Escape}c0', 0],
  ] as const) {
    await userEvent.keyboard(keys)
    await painted()

    expect(input().closest<HTMLElement>('.node-row')?.dataset['nodeId']).toBe('tall')
    expect(input().isContentEditable).toBe(true)
    expect(caretOffset(input()), keys).toBe(expected)
    if (input().textContent !== '') expectInView(viewport, caret(), keys)
  }
})

// @requirement PRODUCT.md §20.8
it.each(['normal', 'insert'])(
  'leaves the caret in view when Tab and Shift+Tab move a node taller than the window in %s mode',
  async (mode) => {
    const viewport = await mount([plain('a0'), plain('tall', TALL), ...rows('b', 40)], 'tall')
    const input = () => field('tall')
    const caret = () => caretEdges(mode === 'insert' ? TALL.length - 1 : undefined)
    await userEvent.keyboard(mode === 'insert' ? 'A' : '$')
    await painted()

    expect(viewport.scrollTop).toBeGreaterThan(0)

    for (const key of ['{Tab}', '{Shift>}{Tab}{/Shift}']) {
      await userEvent.keyboard(key)
      await painted()

      expect(document.activeElement).toBe(input())
      expectInView(viewport, caret(), key)
      // The content did not return to the start of the node, which is the second row.
      expect(viewport.scrollTop, key).toBeGreaterThan(0)
    }
  },
)

// @requirement PRODUCT.md §20.8
it('shows the editing caret that an arrow or a join brings to the end of a node taller than the window', async () => {
  const viewport = await mount([plain('a0'), plain('tall', TALL), plain('b0', 'tail'), ...rows('c', 40)], 'b0')
  const input = field('tall')
  await userEvent.keyboard('0i')

  await userEvent.keyboard('{ArrowLeft}')
  await painted()

  expect(document.activeElement).toBe(input)
  expect(input.selectionStart).toBe(TALL.length)
  expectInView(viewport, caretEdges(TALL.length - 1), 'ArrowLeft')

  // Back at the start of the next node, Backspace joins it to the tall one.
  await userEvent.keyboard('{ArrowRight}')
  await painted()

  expect(document.activeElement).toBe(field('b0'))

  await userEvent.keyboard('{Backspace}')
  await painted()

  expect(document.activeElement).toBe(field('tall'))
  expect(field('tall').value).toBe(`${TALL}tail`)
  expect(field('tall').selectionStart).toBe(TALL.length)
  expectInView(viewport, caretEdges(TALL.length - 1), 'Backspace')
})

// @requirement PRODUCT.md §20.8
it('shows the caret when h enters the end of a node taller than the window and when A and I jump in it', async () => {
  const viewport = await mount([plain('a0'), plain('tall', TALL), ...rows('b', 12)], 'b0')
  const input = field('tall')

  await userEvent.keyboard('h')
  await painted()

  expect(document.activeElement).toBe(input)
  expect(input.selectionStart).toBe(TALL.length - 1)
  expectInView(viewport, caretEdges(), 'h')

  await userEvent.keyboard('I')
  await painted()

  expect(input.selectionStart).toBe(0)
  expectInView(viewport, caretEdges(0), 'I')

  await userEvent.keyboard('{Escape}A')
  await painted()

  expect(input.selectionStart).toBe(TALL.length)
  expectInView(viewport, caretEdges(TALL.length - 1), 'A')
})
