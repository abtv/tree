// @editing-modes: both
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  attachmentFiles,
  attachmentPath,
  describeForEachEditingMode,
  expect,
  firePaste,
  launchTree,
  node,
  seedDocument,
  test,
  typeInto,
  writeClipboardImage,
  writeClipboardImageSized,
} from './fixtures'
import { macOSSnapshot } from './macos-snapshot'

const invalidPng = [
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 73, 69, 78, 68, 0, 0, 0, 0,
]

// Header sizes, PNG structure and dimension limits are checked in `file-services.test.ts`,
// `ipc-security.test.ts` and `ipc-handlers.test.ts`. The real preload rejection, an IPC read failure and
// undecodable stored bytes stay here; persistence specs keep pasted images across restarts and missing files.
test.describe('attachment validation and image failures (mode-independent)', { tag: '@boundary' }, () => {
  test(
    'rejects invalid attachment bytes at the preload boundary without writing a file',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      const { window } = await launchTree(userDataDir)

      const message = await window.evaluate(async (bytes) => {
        const api = (
          globalThis as unknown as { treeApi: { writeAttachment(id: string, data: Uint8Array): Promise<void> } }
        ).treeApi
        try {
          await api.writeAttachment('invalid-image', new Uint8Array(bytes))
          return 'resolved'
        } catch (error) {
          return error instanceof Error ? error.message : String(error)
        }
      }, invalidPng)

      expect(message).toMatch(/PNG/)
      expect(attachmentFiles(userDataDir)).not.toContain('invalid-image.png')
    },
  )

  test('reports a read failure without disabling the editor', async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir)

    await app.evaluate(() => {
      globalThis.__treeIpc.wrap('tree:read-attachment', () => {
        throw new Error('read blocked')
      })
    })

    await writeClipboardImage(app)
    await firePaste(node(window, 1))

    await expect(window.getByText('Image could not be loaded.')).toBeVisible()

    await typeInto(node(window, 1), 'still editable')

    await expect(node(window, 1)).toHaveValue('still editable')
  })

  // The stored file holds only a PNG signature, so the read succeeds and the browser decode fails. Opening
  // the preview and closing it with Escape is covered by `preview.spec.ts`.
  test(
    'reports corrupt stored bytes on load without disabling the editor',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [{ id: 'root', text: '', children: [], attachment: { id: 'corrupt', mimeType: 'image/png' } }],
        },
        location: { currentParentId: null, selectedNodeId: 'root' },
      })
      const path = attachmentPath(userDataDir, 'corrupt')

      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      const { window } = await launchTree(userDataDir)

      await expect(window.getByText('Image could not be loaded.')).toBeVisible()

      await typeInto(node(window, 1), 'still editable')

      await expect(node(window, 1)).toHaveValue('still editable')
    },
  )
})

describeForEachEditingMode('image-only node presentation', ({ screenshotName }) => {
  test(
    'shows an image-only node without a blank text row and keeps it editable',
    { tag: '@render' },
    async ({ userDataDir }) => {
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
      const editor = node(window, 1)

      await writeClipboardImageSized(app, 80, 80)
      await firePaste(editor)

      await expect(window.getByAltText('Attached image')).toBeVisible()
      await expect(editor).toHaveClass(/node-input-image-only/)

      const row = window.locator('.node-row').first()

      await expect(row).toHaveClass(/node-row-image-only/)
      // Compare the completed image state, independently of background OCR speed.
      await expect(row.locator('.attachment-button')).not.toHaveAttribute('data-recognition-incomplete', 'true', {
        timeout: 30_000,
      })
      await expect(row).toHaveScreenshot(screenshotName('image-only-node.png'))

      await window.getByRole('button', { name: 'Enter node 1' }).click()
      const parentEditor = window.getByRole('textbox', { name: 'Current parent' })

      await expect(parentEditor).toHaveClass(/node-input-image-only/)
      await expect(window.getByRole('region', { name: 'Current parent' })).toHaveScreenshot(
        screenshotName('image-only-parent.png'),
      )

      await typeInto(parentEditor, 'parent caption')

      await expect(parentEditor).toHaveValue('parent caption')
      await expect(parentEditor).not.toHaveClass(/node-input-image-only/)
      await expect(window.getByAltText('Attached image')).toHaveCount(1)

      await window.getByRole('button', { name: 'Top level' }).click()

      await expect(editor).toHaveValue('parent caption')
      await expect(editor).not.toHaveClass(/node-input-image-only/)
      await expect(row).not.toHaveClass(/node-row-image-only/)
      await expect(row.getByAltText('Attached image')).toBeVisible()
      await expect(row.getByAltText('Attached image')).toHaveCount(1)
    },
  )
})

test.describe('image-only text caret (Vim editing only)', { tag: '@render' }, () => {
  test('keeps an image-only text cursor reachable from a blank row click in Normal mode', async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal', vimPreference: true })
    const editor = node(window, 1)

    await writeClipboardImageSized(app, 80, 80)
    await firePaste(editor)

    const row = window.locator('.node-row').first()

    await expect(editor).toHaveClass(/node-input-image-only/)
    await expect(editor).toHaveCSS('height', '1px')
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

    await editor.focus()

    await expect(editor).toBeFocused()
    await expect(row.getByRole('button', { name: 'Open image preview' })).toHaveClass(/attachment-image-caret/)
    await expect(editor).toHaveCSS('caret-color', 'rgba(0, 0, 0, 0)')
    await expect(row.locator('.attachment-button')).not.toHaveAttribute('data-recognition-incomplete', 'true', {
      timeout: 30_000,
    })
    await expect(row).toHaveScreenshot('image-only-normal-focused.png', { caret: 'initial' })

    await window.keyboard.press('Enter')

    await expect(window.getByRole('dialog', { name: 'Image preview' })).toBeVisible()

    await window.getByRole('button', { name: 'Close image preview' }).click()

    await expect(editor).toBeFocused()
    await expect(row.getByRole('button', { name: 'Open image preview' })).toHaveClass(/attachment-image-caret/)

    await window.getByRole('button', { name: 'Enter node 1' }).click()
    const parentEditor = window.getByRole('textbox', { name: 'Current parent' })

    await expect(parentEditor).toHaveClass(/node-input-image-only/)

    await window.getByRole('region', { name: 'Current parent' }).click({ position: { x: 250, y: 5 } })

    await expect(parentEditor).toBeFocused()

    await window.keyboard.press('i')

    await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')
    await expect(parentEditor).toHaveCSS('height', '30px')

    await window.keyboard.press('Escape')

    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
    await expect(parentEditor).toHaveCSS('height', '1px')

    await window.getByRole('button', { name: 'Top level' }).click()

    await window.getByRole('button', { name: 'Open image preview' }).click()

    await expect(window.getByRole('dialog', { name: 'Image preview' })).toBeVisible()

    await window.getByRole('button', { name: 'Close image preview' }).click()

    const bounds = await row.boundingBox()
    if (bounds === null) throw new Error('The image-only node row is not visible.')

    await row.click({ position: { x: Math.floor(bounds.width * 0.8), y: 12 } })
    await window.keyboard.press('i')

    await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')
    await expect(editor).toHaveCSS('height', '20px')
    await expect(editor).toHaveCSS('caret-color', 'rgb(59, 56, 51)')
    await expect(editor).toBeFocused()
    // Keep the native Insert caret visible throughout screenshot stabilization.
    await editor.evaluate((element) => element.style.setProperty('caret-animation', 'manual'))
    await expect(row).toHaveScreenshot('image-only-insert-empty.png', { caret: 'initial' })
    await editor.evaluate((element) => element.style.removeProperty('caret-animation'))

    await typeInto(editor, 'typed after row click')

    await expect(editor).toHaveValue('typed after row click')
  })

  test('moves the Normal-mode caret onto an image with l and opens it with Enter', async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal', vimPreference: true })
    const editor = node(window, 1)

    await typeInto(editor, 'text before image')
    await editor.press('Escape')
    await writeClipboardImageSized(app, 80, 80)
    await firePaste(editor)

    const row = window.locator('.node-row').first()

    await expect(row.getByAltText('Attached image')).toBeVisible()
    await expect(editor).toHaveValue('text before image')

    await window.keyboard.press('l')

    await expect(editor).toBeFocused()

    const imageButton = row.getByRole('button', { name: 'Open image preview' })

    await expect(imageButton).toHaveClass(/attachment-image-caret/)
    await expect(editor).toHaveClass(/node-input-image-caret/)
    await expect(imageButton).not.toHaveAttribute('data-recognition-incomplete', 'true', { timeout: 30_000 })
    await expect(row).toHaveScreenshot(macOSSnapshot('text-and-image-image-caret.png'), { caret: 'initial' })

    await window.keyboard.press('Enter')

    await expect(window.getByRole('dialog', { name: 'Image preview' })).toBeVisible()
    await expect(window.getByRole('img', { name: 'Attached image preview' })).toBeVisible()

    await window.getByRole('button', { name: 'Close image preview' }).click()

    await expect(imageButton).toHaveClass(/attachment-image-caret/)

    await window.keyboard.press('h')

    await expect(imageButton).not.toHaveClass(/attachment-image-caret/)
  })
})

test.describe('image-only blank row click in standard editing', { tag: '@render' }, () => {
  test.use({ editingMode: 'standard' })

  // @requirement PRODUCT.md §2.1
  test('focuses the editor, shows the insertion line, and accepts typing', async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir)

    const first = node(window, 1)

    await typeInto(first, 'other')
    await window.keyboard.press('Enter')
    const editor = node(window, 2)

    await writeClipboardImageSized(app, 80, 80)
    await firePaste(editor)

    const row = window.locator('.node-row').nth(1)

    await expect(editor).toHaveClass(/node-input-image-only/)

    await first.focus()

    await expect(first).toBeFocused()
    await expect(editor).toHaveCSS('height', '1px')

    const bounds = await row.boundingBox()
    if (bounds === null) throw new Error('The image-only node row is not visible.')

    await row.click({ position: { x: Math.floor(bounds.width * 0.8), y: 12 } })

    await expect(editor).toBeFocused()
    await expect(editor).toHaveCSS('height', '20px')
    await expect(editor).toHaveCSS('caret-color', 'rgb(59, 56, 51)')

    // Keep the native insertion line visible without depending on its blink phase.
    await editor.evaluate((element) => element.style.setProperty('caret-animation', 'manual'))

    await expect(editor).toHaveCSS('caret-animation', 'manual')
    // Compare the completed image state, independently of background OCR speed.
    await expect(row.getByRole('button', { name: 'Open image preview' })).not.toHaveAttribute(
      'data-recognition-incomplete',
      'true',
      { timeout: 30_000 },
    )
    await expect(row).toHaveScreenshot('image-only-standard-blank-row.png', { caret: 'initial' })

    await editor.evaluate((element) => element.style.removeProperty('caret-animation'))
    await window.keyboard.type('typed after row click')

    await expect(editor).toHaveValue('typed after row click')
  })
})
