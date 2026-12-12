// @editing-modes: both
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { onePixelPng } from '../../src/shared/png-test-utils'
import {
  describeForEachEditingMode,
  expect,
  firePaste,
  launchTree,
  node,
  seedDocument,
  setCursor,
  test,
  typeInto,
  writeClipboardImageSized,
} from './fixtures'

// Preview open, close, focus-trap and Cmd+Y/Cmd+Enter rules live in src/renderer/AttachmentPreview.test.tsx,
// App.test.tsx and editor-input-handlers.test.ts. These cases keep pasted attachment files, native pointer and key
// paths, the zoomed baseline and the Chromium pinch and wheel input.
test.describe('inline image presentation (mode-independent)', () => {
  // @requirement PRODUCT.md §17.1
  test(
    'fits pasted inline and preview images while preserving the aspect ratio and never enlarging a small image',
    { tag: '@boundary' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'large', text: 'Large', children: [] },
            { id: 'small', text: 'Small', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'large' },
      })
      const { app, window } = await launchTree(userDataDir)
      const images = window.getByAltText('Attached image', { exact: true })

      await writeClipboardImageSized(app, 400, 200)
      await firePaste(node(window, 1))

      await expect(images).toHaveCount(1)
      await expect(images.first()).toBeVisible()

      const large = (await images.first().boundingBox())!

      expect(large.width).toBeLessThanOrEqual(200)
      expect(large.height).toBeLessThanOrEqual(200)
      expect(large.width / large.height).toBeCloseTo(2, 1)

      await node(window, 2).focus()
      await writeClipboardImageSized(app, 100, 50)
      await firePaste(node(window, 2))

      await expect(images).toHaveCount(2)
      await expect(images.nth(1)).toBeVisible()

      const small = (await images.nth(1).boundingBox())!

      expect(small.width).toBeLessThanOrEqual(100)
      expect(small.height).toBeLessThanOrEqual(50)

      await window.getByRole('button', { name: 'Open image preview' }).nth(1).click()
      const preview = window.getByAltText('Attached image preview')

      await expect(preview).toBeVisible()

      const previewed = (await preview.boundingBox())!

      expect(previewed.width).toBeLessThanOrEqual(100)
      expect(previewed.height).toBeLessThanOrEqual(50)
    },
  )
})

describeForEachEditingMode('image preview', ({ mode, screenshotName }) => {
  // @requirement PRODUCT.md §17.1
  test(
    'zooms and pans only the image, keeps the close button available, and resets on reopening',
    { tag: '@render' },
    async ({ userDataDir }) => {
      const { app, window } = await launchTree(userDataDir)

      await writeClipboardImageSized(app, 1200, 900)
      await firePaste(node(window, 1))
      await window.getByRole('button', { name: 'Open image preview' }).click()
      const image = window.getByAltText('Attached image preview')

      await expect(image).toBeVisible()

      const initial = (await image.boundingBox())!
      const close = window.getByRole('button', { name: 'Close image preview' })
      const closeBounds = await close.boundingBox()

      await window.keyboard.press('Meta+=')

      await expect.poll(async () => (await image.boundingBox())!.width).toBeCloseTo(initial.width * 1.25, 0)
      await expect(window.locator('.note-size-status')).toHaveCount(0)
      await expect(node(window, 1)).toHaveCSS('font-size', '15px')

      const zoomed = (await image.boundingBox())!

      await window.keyboard.press('ArrowRight')
      await window.keyboard.press('ArrowDown')

      await expect.poll(async () => (await image.boundingBox())!.x).toBeCloseTo(zoomed.x - 48, 0)
      await expect.poll(async () => (await image.boundingBox())!.y).toBeCloseTo(zoomed.y - 48, 0)

      const panned = (await image.boundingBox())!

      await window.keyboard.press('h')
      await window.keyboard.press('k')

      await expect.poll(async () => (await image.boundingBox())!.x).toBeCloseTo(mode === 'vim' ? zoomed.x : panned.x, 0)
      await expect.poll(async () => (await image.boundingBox())!.y).toBeCloseTo(mode === 'vim' ? zoomed.y : panned.y, 0)
      await expect(close).toBeFocused()
      expect(await close.boundingBox()).toEqual(closeBounds)
      expect(await window.evaluate(() => globalThis.visualViewport!.scale)).toBe(1)
      if (mode === 'standard') await expect(window).toHaveScreenshot(screenshotName('image-preview-zoomed.png'))

      await window.keyboard.press('Meta+-')

      await expect.poll(async () => (await image.boundingBox())!.width).toBeCloseTo(initial.width, 0)

      await window.keyboard.press('Escape')

      await expect(node(window, 1)).toBeFocused()

      await window.keyboard.press('Meta+y')

      await expect(image).toBeVisible()
      expect(await image.boundingBox()).toEqual(initial)
      await expect(close).toBeFocused()

      // Enter activates the focused close button natively and never reaches the editor.
      await window.keyboard.press('Enter')

      await expect(window.getByRole('dialog', { name: 'Image preview' })).toBeHidden()
      await expect(window.locator('[aria-label^="Node "]')).toHaveCount(1)
    },
  )
})

test.describe('image preview (mode-independent)', () => {
  // @requirement PRODUCT.md §20.7
  test('keeps keyboard focus on the close button with the same focus ring however the preview was opened', async ({
    userDataDir,
  }) => {
    const { app, window } = await launchTree(userDataDir)

    await writeClipboardImageSized(app, 400, 200)
    await firePaste(node(window, 1))

    await expect(window.getByAltText('Attached image')).toBeVisible()

    const close = window.getByRole('button', { name: 'Close image preview' })
    const ring = (): Promise<string> =>
      close.evaluate((element) => {
        const style = getComputedStyle(element)
        return `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`
      })

    await window.getByRole('button', { name: 'Open image preview' }).click()

    await expect(close).toBeFocused()

    const afterMouse = await ring()

    await window.keyboard.press('Escape')

    await node(window, 1).focus()

    await window.keyboard.press('Meta+y')

    await expect(close).toBeFocused()

    const afterKeyboard = await ring()

    expect(afterMouse).toMatch(/^solid 2px /)
    expect(afterKeyboard).toBe(afterMouse)

    await window.keyboard.press('Tab')

    await expect(close).toBeFocused()

    await window.keyboard.press('Shift+Tab')

    await expect(close).toBeFocused()
  })

  // @requirement PRODUCT.md §17.1
  test(
    'shows a dismissible loading state for a slow image preview',
    { tag: ['@linux', '@boundary'] },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            {
              id: 'branch',
              text: 'Synthetic attachments',
              children: [
                {
                  id: 'note',
                  text: 'Synthetic image',
                  attachment: { id: 'slow', mimeType: 'image/png', width: 1, height: 1 },
                  children: [],
                },
              ],
            },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'branch' },
      })
      const attachments = join(userDataDir, 'data', 'attachments')
      mkdirSync(attachments, { recursive: true })
      writeFileSync(join(attachments, 'slow.png'), onePixelPng)
      const { app, window } = await launchTree(userDataDir, { vimPreference: false })
      await app.evaluate(() => {
        const probe = globalThis as typeof globalThis & { releasePreviewImage?: () => void }
        const pending = new Promise<void>((resolve) => {
          probe.releasePreviewImage = resolve
        })
        globalThis.__treeIpc.wrap('tree:read-attachment', async (read, ...args) => {
          await pending
          return read(...args)
        })
      })
      const release = () =>
        app.evaluate(() =>
          (globalThis as typeof globalThis & { releasePreviewImage?: () => void }).releasePreviewImage?.(),
        )
      const editor = window.locator('[data-node-id="note"] .node-input')
      const preview = window.getByRole('dialog', { name: 'Image preview' })
      try {
        await window.keyboard.press('Meta+.')
        await editor.click()
        await window.clock.install()
        await window.clock.pauseAt(Date.now() + 1000)
        await window.keyboard.press('Meta+y')

        await expect(preview.getByRole('button', { name: 'Close image preview' })).toBeFocused()
        await expect(preview.getByRole('status')).toHaveCount(0)
        await window.clock.runFor(200)
        await expect(preview.getByRole('status')).toHaveText('Loading image…')
        await expect(preview).toBeVisible()
        await expect(preview.getByRole('img')).toHaveCount(0)

        await window.keyboard.press('Escape')

        await expect(preview).toHaveCount(0)
        await expect(editor).toBeFocused()
        await release()
        await expect(window.getByAltText('Attached image', { exact: true })).toBeVisible()
        await expect(preview).toHaveCount(0)

        await window.keyboard.press('Meta+y')

        await expect(preview.getByRole('img')).toBeVisible()
        await expect(preview.getByRole('status')).toHaveCount(0)
      } finally {
        await release()
      }
    },
  )

  // @requirement PRODUCT.md §17.1
  test(
    'handles Chromium trackpad pinch and real wheel input without zooming or scrolling the page',
    { tag: '@input' },
    async ({ userDataDir }) => {
      const { app, window } = await launchTree(userDataDir)

      await writeClipboardImageSized(app, 1200, 900)
      await firePaste(node(window, 1))
      await window.getByRole('button', { name: 'Open image preview' }).click()
      const image = window.getByAltText('Attached image preview')

      await expect(image).toBeVisible()

      const initial = (await image.boundingBox())!
      const session = await window.context().newCDPSession(window)
      try {
        await session.send('Input.synthesizePinchGesture', {
          x: initial.x + initial.width / 2,
          y: initial.y + initial.height / 2,
          scaleFactor: 2,
          relativeSpeed: 800,
          gestureSourceType: 'mouse',
        })

        await expect.poll(async () => (await image.boundingBox())!.width).toBeGreaterThan(initial.width * 1.5)

        const enlarged = (await image.boundingBox())!

        await window.mouse.move(initial.x + initial.width / 2, initial.y + initial.height / 2)
        await window.mouse.wheel(40, 50)

        await expect.poll(async () => (await image.boundingBox())!.x).toBeCloseTo(enlarged.x - 40, 0)
        await expect.poll(async () => (await image.boundingBox())!.y).toBeCloseTo(enlarged.y - 50, 0)
        expect(
          await window.evaluate(() => [globalThis.visualViewport!.scale, globalThis.scrollX, globalThis.scrollY]),
        ).toEqual([1, 0, 0])

        await window.getByRole('button', { name: 'Close image preview' }).click()

        await expect(node(window, 1)).toBeFocused()
      } finally {
        await session.detach()
      }
    },
  )
})

test.describe('image preview (Vim editing only)', () => {
  test('returns Normal-mode keys to the editor after a mouse click closes the preview', async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal', vimPreference: true })
    const first = node(window, 1)

    await typeInto(first, 'test')
    await first.press('Escape')
    await first.press('o')
    const second = node(window, 2)

    await writeClipboardImageSized(app, 400, 200)
    await firePaste(second)
    await window.keyboard.press('Escape')

    await expect(second).toBeFocused()

    await window.getByRole('button', { name: 'Open image preview' }).click()
    const dialog = window.getByRole('dialog', { name: 'Image preview' })

    await expect(dialog).toBeVisible()

    await window.mouse.click(5, 300)

    await expect(dialog).toBeHidden()

    await window.keyboard.press('k')

    await expect(first).toBeFocused()
  })
})

test.describe('image preview focus return in standard editing', () => {
  test.use({ editingMode: 'standard' })

  // @requirement PRODUCT.md §17.1
  test('returns focus and the caret to the editor after closing with the button, Escape or a click', async ({
    userDataDir,
  }) => {
    const { app, window } = await launchTree(userDataDir)
    const editor = node(window, 1)
    const dialog = window.getByRole('dialog', { name: 'Image preview' })
    const selection = () =>
      editor.evaluate((element) => [
        (element as HTMLTextAreaElement).selectionStart,
        (element as HTMLTextAreaElement).selectionEnd,
      ])

    await typeInto(editor, 'ab')
    await writeClipboardImageSized(app, 80, 80)
    await firePaste(editor)

    await expect(window.getByAltText('Attached image')).toBeVisible()

    let text = 'ab'
    for (const close of ['button', 'Escape', 'backdrop click', 'image click'] as const) {
      await editor.focus()
      await setCursor(editor, 1)

      expect(await selection()).toEqual([1, 1])

      await window.getByRole('button', { name: 'Open image preview' }).click()

      await expect(dialog).toBeVisible()

      if (close === 'button') await window.getByRole('button', { name: 'Close image preview' }).click()
      else if (close === 'Escape') await window.keyboard.press('Escape')
      else if (close === 'backdrop click') await window.mouse.click(5, 300)
      else await dialog.getByRole('img').click()

      await expect(dialog, close).toBeHidden()
      await expect(editor, close).toBeFocused()
      expect(await selection(), close).toEqual([1, 1])

      await window.keyboard.type('X')
      text = `${text.slice(0, 1)}X${text.slice(1)}`

      await expect(editor, close).toHaveValue(text)
    }
  })
})
