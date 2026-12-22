import { expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { setCaret } from './editor-dom'
import { editorAt, renderApp } from './test/browser-harness'
import { syntheticImage } from './test/synthetic-image'

// @requirement PRODUCT.md §20.2.9
// Electron retains real file loading, image return geometry, preview and screenshot coverage.
async function renderImage(text: string, start: 'first' | 'middle' | 'last') {
  const image = await syntheticImage()
  vi.stubGlobal('treeApi', { ...window.treeApi, readAttachment: async () => image })
  const middle = { id: 'middle', text, children: [], attachment: { id: 'image', mimeType: 'image/png' as const } }
  const roots =
    start === 'middle'
      ? [middle]
      : [{ id: 'first', text: 'First', children: [] }, middle, { id: 'last', text: 'Last', children: [] }]
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots },
    location: { currentParentId: null, selectedNodeId: start },
  })
  await expect
    .poll(() => container.querySelector<HTMLImageElement>('[data-node-id="middle"] img')?.naturalWidth)
    .toBe(200)
  const row = (id: string) => container.querySelector<HTMLTextAreaElement>(`[data-node-id="${id}"] .node-input`)!
  const editor = row('middle')
  const origin = await editorAt(container, roots.findIndex(({ id }) => id === start) + 1)
  origin.focus()
  setCaret(origin, start === 'middle' ? 1 : 2)
  const onImage = () => editor.classList.contains('node-input-image-caret')
  return { container, editor, row, onImage }
}

// @requirement PRODUCT.md §15
// @requirement PRODUCT.md §20.2.28
it.each([false, true])(
  'shows a wrapping caption typed in Insert above an image-only node (heading %s)',
  async (heading) => {
    const image = await syntheticImage()
    vi.stubGlobal('treeApi', { ...window.treeApi, readAttachment: async () => image })
    const attachment = { id: 'image', mimeType: 'image/png' as const }
    const photo = { id: 'photo', text: '', attachment, children: [{ id: 'child', text: 'Child', children: [] }] }
    const { container } = await renderApp({
      vimEnabled: true,
      document: { roots: [photo] },
      location: { currentParentId: heading ? 'photo' : null, selectedNodeId: 'photo' },
    })
    const editor = await editorAt(container, 1)
    await expect.poll(() => container.querySelector('img')?.naturalWidth).toBe(200)
    expect(editor).toHaveFocus()
    const fontSize = Number.parseFloat(getComputedStyle(editor).fontSize)
    const collapsed = editor.getBoundingClientRect().height
    expect(collapsed).toBeLessThan(fontSize)

    await userEvent.keyboard('i')

    expect.soft(editor.getBoundingClientRect().height).toBeGreaterThanOrEqual(fontSize)

    await userEvent.keyboard('{Escape}')

    expect(editor.getBoundingClientRect().height).toBe(collapsed)

    const caption = 'Wide '.repeat(35)
    await userEvent.keyboard('i' + caption)

    expect(editor).toHaveValue(caption)
    const draft = editor.getBoundingClientRect()
    expect(draft.height).toBeGreaterThan(2 * fontSize)
    const imageTop = () => container.querySelector('img')!.getBoundingClientRect().top
    const top = imageTop()
    expect(top).toBeGreaterThan(draft.bottom)

    // A host menu can borrow focus without triggering a React render.
    const menu = document.createElement('button')
    menu.setAttribute('data-editor-focus-borrow', '')
    menu.style.position = 'fixed'
    container.append(menu)
    menu.focus({ preventScroll: true })

    expect(menu).toHaveFocus()
    expect.soft(editor.getBoundingClientRect().height).toBe(draft.height)
    expect.soft(imageTop()).toBe(top)

    editor.focus()
    await userEvent.keyboard('{Meta>}{Shift>}p{/Shift}{/Meta}')

    await expect.poll(() => document.activeElement?.getAttribute('role')).toBe('combobox')
    expect(editor.getBoundingClientRect().height).toBe(draft.height)
    expect(imageTop()).toBe(top)

    await userEvent.keyboard('{Escape}')

    await expect.poll(() => document.activeElement).toBe(editor)
    expect(editor).toHaveValue(caption)

    await userEvent.keyboard('{Escape}')

    expect(editor).toHaveValue(caption)
    expect(editor.getBoundingClientRect().height).toBe(draft.height)
  },
)

it('stops counted j on the image of an intervening sibling', async () => {
  const { editor, row, onImage } = await renderImage('Middle', 'first')

  await userEvent.keyboard('2j')

  await expect.poll(onImage).toBe(true)
  expect(document.activeElement).toBe(editor)

  await userEvent.keyboard('j')

  await expect.poll(() => document.activeElement).toBe(row('last'))
  expect(row('last').selectionStart).toBe(0)
})

it('stops counted k on the text of an image-bearing sibling before moving past it', async () => {
  const { editor, row, onImage } = await renderImage('Middle', 'last')

  await userEvent.keyboard('2k')

  await expect.poll(() => document.activeElement).toBe(editor)
  expect(onImage()).toBe(false)

  await userEvent.keyboard('k')

  await expect.poll(() => document.activeElement).toBe(row('first'))
  expect(row('first').classList.contains('node-input-image-caret')).toBe(false)
  expect(row('first').selectionStart).toBe(nearestLetter(row('last'), row('first')))
})

// The headings and body can have different fonts. Measure the closest column independently.
function nearestLetter(from: HTMLTextAreaElement, to: HTMLTextAreaElement) {
  const widths = (input: HTMLTextAreaElement) => {
    const metrics = getComputedStyle(input)
    const context = document.createElement('canvas').getContext('2d')!
    context.font = metrics.fontWeight + ' ' + metrics.fontSize + ' ' + metrics.fontFamily
    context.fontKerning = 'none'
    return [...input.value].map((char) => context.measureText(char).width)
  }
  const origin = widths(from)
    .slice(0, 2)
    .reduce((a, b) => a + b, 0)
  let x = 0
  let nearest = 0
  let distance = Infinity
  for (const [index, width] of widths(to).entries()) {
    if (Math.abs(origin - x) < distance) {
      distance = Math.abs(origin - x)
      nearest = index
    }
    x += width
  }
  return nearest
}

it('keeps the image caret at the last-node boundary and applies counted h on exit', async () => {
  const { container, editor, onImage } = await renderImage('Last', 'middle')

  await userEvent.keyboard('jj')

  await expect.poll(onImage).toBe(true)
  expect(container.querySelectorAll('[data-node-id="middle"] .attachment-image-caret')).toHaveLength(1)

  await userEvent.keyboard('2h')

  expect([editor.selectionStart, editor.selectionEnd]).toEqual([0, 1])
})

it('returns to text after an oversized counted l enters the image', async () => {
  const { editor, onImage } = await renderImage('Abcd', 'middle')

  await userEvent.keyboard('9l')

  await expect.poll(onImage).toBe(true)
  expect(editor.selectionStart).toBe(4)

  await userEvent.keyboard('h')

  await expect.poll(onImage).toBe(false)
  expect([editor.selectionStart, editor.selectionEnd]).toEqual([3, 4])
})

// @requirement PRODUCT.md §20.2.9
it('treats an image-only node as one character and crosses its row in both directions', async () => {
  const image = await syntheticImage()
  vi.stubGlobal('treeApi', { ...window.treeApi, readAttachment: async () => image })
  const attachment = { id: 'image-only-attachment', mimeType: 'image/png' as const }
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'previous', text: 'Previous', children: [] },
        { id: 'image-only', text: '', attachment, children: [] },
        { id: 'next', text: 'Next', children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'image-only' },
  })
  const previous = await editorAt(container, 1)
  const middle = await editorAt(container, 2)
  const next = await editorAt(container, 3)
  await expect.poll(() => container.querySelector<HTMLImageElement>('img')?.naturalWidth).toBe(200)
  const expectImage = () => {
    expect(document.activeElement).toBe(middle)
    expect(middle).toHaveClass('node-input-image-caret')
    expect(container.querySelectorAll('.attachment-image-caret')).toHaveLength(1)
  }
  expectImage()

  for (const key of ['0', '$']) {
    await userEvent.keyboard(key)

    expectImage()
    expect(middle).toHaveProperty('selectionStart', 0)
  }

  await userEvent.keyboard('h')

  expect(document.activeElement).toBe(previous)
  expect(previous).toHaveProperty('selectionStart', 7)

  await userEvent.keyboard('l')

  expectImage()

  for (const key of ['l', 'j']) {
    await userEvent.keyboard(key)

    expect(document.activeElement).toBe(next)
    expect(next).toHaveProperty('selectionStart', 0)

    if (key === 'l') await userEvent.keyboard('h')
    else middle.focus()

    await expect.poll(() => middle.classList.contains('node-input-image-caret')).toBe(true)
    expectImage()
  }

  await userEvent.keyboard('k')

  expect(document.activeElement).toBe(previous)
  expect(previous).not.toHaveClass('node-input-image-caret')
})
