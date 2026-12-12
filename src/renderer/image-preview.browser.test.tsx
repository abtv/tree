import { afterEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { attachmentImageCache } from '../infrastructure/renderer/electron-services'
import { editorAt, renderApp } from './test/browser-harness'
import './test/desktop-layout'

// Fresh stores generate the same attachment IDs. Discard decoded pixels before the next mount.
afterEach(() => attachmentImageCache.clear())

// preview.spec.ts keeps native image reads, zoom, pan, pinch and the zoomed screenshot.
// Use a real PNG through the store and decode it before testing focus and the caret here.
async function mount(vimEnabled: boolean) {
  await page.viewport(1000, 700)
  const { container, attachments, clipboard } = await renderApp({
    vimEnabled,
    document: { roots: [{ id: 'start', text: '', children: [] }] },
  })
  vi.stubGlobal('treeApi', {
    ...window.treeApi,
    readAttachment: async (id: string) => {
      const png = attachments.get(id)
      if (!png) throw new Error(`Missing image ${id}`)
      return png
    },
  })
  const first = await editorAt(container, 1)
  await expect.element(first).toHaveFocus()
  if (vimEnabled) await userEvent.keyboard('i')
  async function paste(editor: HTMLElement, width: number, height: number) {
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d')!
    context.fillStyle = '#808080'
    context.fillRect(0, 0, width, height)
    const png = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
    clipboard.current = { kind: 'image', png }
    editor.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true }))
    const image = page.getByAltText('Attached image', { exact: true })
    await expect.element(image).toBeVisible()
    await expect.element(image).toHaveProperty('naturalWidth', width)
    expect(image.element()).toHaveProperty('naturalHeight', height)
  }
  return { first, paste, container }
}

const open = () => page.getByRole('button', { name: 'Open image preview' }).click()
const close = () => page.getByRole('button', { name: 'Close image preview' })
const preview = () => page.getByRole('dialog', { name: 'Image preview' })

async function clickBackdrop() {
  const target = document.elementFromPoint(5, 300)!
  const rect = target.getBoundingClientRect()
  expect(target.tagName).not.toBe('IMG')
  await userEvent.click(target, { position: { x: 5 - rect.left, y: 300 - rect.top } })
}

// @requirement PRODUCT.md §20.7
it('keeps the same focus ring and traps Tab after opening an image with the pointer or keyboard', async () => {
  const { first, paste } = await mount(true)
  await paste(first, 400, 200)
  const ring = () => {
    const style = getComputedStyle(close().element())
    return [style.outlineStyle, style.outlineWidth, style.outlineColor]
  }

  await open()

  await expect.element(close()).toHaveFocus()
  const mouse = ring()
  expect(mouse.slice(0, 2)).toEqual(['solid', '2px'])

  await userEvent.keyboard('{Escape}')
  first.focus()
  await userEvent.keyboard('{Meta>}y{/Meta}')

  await expect.element(close()).toHaveFocus()
  expect(ring()).toEqual(mouse)

  await userEvent.keyboard('{Tab}')

  expect(close().element()).toHaveFocus()

  await userEvent.keyboard('{Shift>}{Tab}{/Shift}')

  expect(close().element()).toHaveFocus()
})

// @requirement PRODUCT.md §17.1
it('routes Normal keys back to the editor after a backdrop click', async () => {
  const { container, first, paste } = await mount(true)
  await userEvent.keyboard('test{Escape}o')
  const second = await editorAt(container, 2)
  await paste(second, 400, 200)
  await userEvent.keyboard('{Escape}')
  expect(second).toHaveFocus()

  await open()

  await expect.element(preview()).toBeVisible()

  await clickBackdrop()

  expect(preview().query()).toBeNull()

  await userEvent.keyboard('k')

  await expect.element(first).toHaveFocus()
})

// @requirement PRODUCT.md §17.1
it('restores the exact caret and resumes typing after every preview dismissal in standard editing', async () => {
  const { first, paste } = await mount(false)
  const input = first as HTMLTextAreaElement
  await userEvent.keyboard('ab')
  await paste(input, 80, 80)
  const selection = () => [input.selectionStart, input.selectionEnd]
  let text = 'ab'

  for (const action of ['button', 'Escape', 'backdrop', 'image']) {
    input.focus()
    input.setSelectionRange(1, 1)
    expect(selection()).toEqual([1, 1])
    await open()
    await expect.element(preview()).toBeVisible()

    if (action === 'button') await close().click()
    else if (action === 'Escape') await userEvent.keyboard('{Escape}')
    else if (action === 'backdrop') await clickBackdrop()
    else await preview().getByRole('img').click()

    expect(preview().query(), action).toBeNull()
    await expect.element(input).toHaveFocus()
    expect(selection(), action).toEqual([1, 1])

    await userEvent.keyboard('X')

    text = text.slice(0, 1) + 'X' + text.slice(1)
    expect(input, action).toHaveValue(text)
  }
})
