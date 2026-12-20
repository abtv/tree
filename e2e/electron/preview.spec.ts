// @editing-modes: both
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { onePixelPng } from '../../src/shared/png-test-utils'
import {
  clickApplicationMenuItem,
  describeForEachEditingMode,
  expect,
  firePaste,
  launchTree,
  node,
  seedDocument,
  test,
  writeClipboardImageSized,
} from './fixtures'

// Preview open, close, focus-trap and Cmd+Y/Cmd+Enter rules live in src/renderer/AttachmentPreview.test.tsx,
// App.test.tsx and editor-input-handlers.test.ts. image-preview.browser.test.tsx checks actual focus, the ring,
// dismissal, caret and continued typing. Keep real files, Cmd+Y, the zoomed baseline, pinch and wheel here.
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
  // @requirement PRODUCT.md §20.3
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

      if (mode === 'standard') {
        await clickApplicationMenuItem(app, 'Tree', 'About Tree')
        const about = window.getByRole('dialog', { name: 'Tree', exact: true })
        const button = about.getByRole('button', { name: 'Close', exact: true })
        await expect(button).toBeFocused()

        await window.keyboard.press('Meta+Shift+Equal')

        await expect(about).toHaveCSS('font-size', '14px')
        await expect(button).toBeFocused()
        expect(await image.boundingBox()).toEqual(initial)

        await window.keyboard.press('Escape')

        await expect(about).toBeHidden()
        await expect(close).toBeFocused()
        await window.keyboard.press('Meta+=')
        await expect.poll(async () => (await image.boundingBox())!.width).toBeCloseTo(initial.width * 1.25, 0)
        await expect(node(window, 1)).toHaveCSS('font-size', '16px')
      }

      // Enter activates the focused close button natively and never reaches the editor.
      await window.keyboard.press('Enter')

      await expect(window.getByRole('dialog', { name: 'Image preview' })).toBeHidden()
      await expect(window.locator('[aria-label^="Node "]')).toHaveCount(1)
    },
  )
})

test.describe('image preview (mode-independent)', () => {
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
