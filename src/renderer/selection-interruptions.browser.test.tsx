import { expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { nodeText, setCaret } from './editor-dom'
import { renderApp } from './test/browser-harness'

// Moved from e2e/electron/selection-interruptions.spec.ts, which keeps the native window focus, application hide and
// quit-dialog interruptions. The image preview is a renderer overlay: a trusted Cmd+Y or click moves real focus into it
// and back to the rich editor, where the Visual selection must continue from its endpoints. App.test.tsx "continues
// Visual motions after closing an image preview" checks the keyboard round trip in a plain textarea with synthetic
// events.
/** A synthetic gray 200 × 150 PNG, encoded by the browser. */
async function syntheticImage(): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(200, 150)
  const context = canvas.getContext('2d')!
  context.fillStyle = '#808080'
  context.fillRect(0, 0, canvas.width, canvas.height)
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
}

const vimMode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()

function labelled(container: HTMLElement, label: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(`[aria-label="${label}"]`)
  if (element === null) throw new Error(`${label} is not rendered`)
  return element
}

// @requirement PRODUCT.md §17.1
// @requirement PRODUCT.md §20.2.20
it('continues a rich Visual selection after keyboard and pointer preview round trips', async () => {
  const image = await syntheticImage()
  vi.stubGlobal('treeApi', { ...window.treeApi, readAttachment: async () => image })
  const text = 'alpha\nbeta https://example.com'
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        {
          id: 'one',
          text,
          links: [{ start: 11, end: text.length, url: 'https://example.com' }],
          attachment: { id: 'preview-image', mimeType: 'image/png' },
          children: [],
        },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'one' },
  })
  const editor = () => labelled(container, 'Node 1')
  const open = () => labelled(container, 'Open image preview')
  await vi.waitFor(open)

  expect(editor()).not.toBeInstanceOf(HTMLTextAreaElement)

  for (const pointer of [false, true]) {
    editor().focus()
    await expect.poll(vimMode).toBe('NORMAL')
    await userEvent.keyboard('0')
    setCaret(editor(), pointer ? 9 : 7)
    await userEvent.keyboard('v')
    await userEvent.keyboard(pointer ? 'h' : 'l')

    if (pointer) await userEvent.click(open())
    else await userEvent.keyboard('{Meta>}y{/Meta}')

    const close = await vi.waitFor(() => labelled(document.body, 'Close image preview'))
    await expect.poll(() => document.activeElement).toBe(close)

    if (pointer) await userEvent.click(close)
    else await userEvent.keyboard('{Escape}')
    await userEvent.keyboard(pointer ? 'h' : 'l')

    await expect.poll(() => document.activeElement).toBe(editor())
    expect(document.getSelection()?.toString()).toBe('eta')

    await userEvent.keyboard('d')

    await expect.poll(() => nodeText(editor())).toBe('alpha\nb https://example.com')

    await userEvent.keyboard('u')

    await expect.poll(() => nodeText(editor())).toBe(text)
    expect(editor().querySelector('a')?.getAttribute('href')).toBe('https://example.com')
  }
})
