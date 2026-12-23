// @editing-modes: both
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describeForEachEditingMode, expect, launchTree, node, parent, seedDocument, test } from './fixtures'
import { attachmentPath, sharedApplicationAdopted } from './fixtures'

test.use({ sharedApplicationReset: sharedApplicationAdopted() })

function seedSiblings(userDataDir: string): void {
  seedDocument(userDataDir, {
    document: {
      roots: [
        { id: 'a', text: 'Alpha', children: [] },
        { id: 'b', text: 'Bravo', children: [] },
        { id: 'c', text: 'Charlie', children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'b' },
  })
}

const imageBytes = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAMgAAACWCAYAAACb3McZAAABmklEQVR4nO3TMRHAIADAQOSgqYpxBQZ6WWH44fcsGfNbG/g3bgfAywwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAOQJHaVsxH0sYAAAAASUVORK5CYII=',
  'base64',
)

// The Tab state matrix, the root and zoom boundaries and deeper outdents live in src/renderer/App.structure.test.tsx.
// Electron keeps the trusted Tab key with its native focus traversal suppressed: standard editing, Insert
// with Escape and Cmd+Z history, an Insert session, and an image caret on real attachment files.
// @requirement PRODUCT.md §20.2.24
describeForEachEditingMode('node editor Tab structure commands', ({ mode }) => {
  const states = mode === 'vim' ? (['insert'] as const) : (['standard'] as const)

  for (const state of states) {
    test(
      `indents and outdents the focused ${state} node while preserving its mode`,
      { tag: '@input' },
      async ({ userDataDir }) => {
        seedSiblings(userDataDir)
        const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
        const input = window.locator('.node-row[data-node-id="b"] .node-input')
        await input.focus()
        if (state === 'standard')
          await input.evaluate((element) => (element as HTMLTextAreaElement).setSelectionRange(1, 3))
        else await input.evaluate((element) => (element as HTMLTextAreaElement).setSelectionRange(5, 5))

        if (state === 'insert') {
          await window.keyboard.press('A')
          await window.keyboard.type('x')
        }
        const selectionBeforeShift = await input.evaluate((element) => {
          const textarea = element as HTMLTextAreaElement
          return [textarea.selectionStart, textarea.selectionEnd]
        })

        await window.keyboard.press('Tab')

        if (state === 'insert') {
          await expect(input).toHaveValue('Bravox')
          await expect
            .poll(() =>
              input.evaluate((element) => {
                const textarea = element as HTMLTextAreaElement
                return [textarea.selectionStart, textarea.selectionEnd]
              }),
            )
            .toEqual(selectionBeforeShift)
          await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')

          await window.keyboard.type('y')

          await expect(input).toHaveValue('Bravoxy')

          await window.keyboard.press('Escape')
        }

        if (state === 'standard')
          await expect
            .poll(() =>
              input.evaluate((element) => {
                const textarea = element as HTMLTextAreaElement
                return [textarea.selectionStart, textarea.selectionEnd]
              }),
            )
            .toEqual(selectionBeforeShift)
        await expect(window.locator('.node-row[data-node-id="b"]')).toHaveAttribute('data-depth', '1')

        if (state === 'standard') {
          await input.evaluate((element) => {
            const textarea = element as HTMLTextAreaElement
            textarea.setSelectionRange(textarea.value.length, textarea.value.length)
          })
          await window.keyboard.type('!')

          await expect(input).toHaveValue('Bravo!')
        }

        await window.keyboard.press('Shift+Tab')

        await expect(window.locator('.node-row[data-node-id="b"]')).toHaveAttribute('data-depth', '0')
        if (state === 'insert') await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
        await expect(input).toBeFocused()

        if (state === 'standard') {
          await window.keyboard.press('Meta+z')

          await expect(window.locator('.node-row[data-node-id="b"]')).toHaveAttribute('data-depth', '1')
          await expect(input).toHaveValue('Bravo!')

          await window.keyboard.press('Meta+z')

          await expect(window.locator('.node-row[data-node-id="b"]')).toHaveAttribute('data-depth', '1')
          await expect(input).toHaveValue('Bravo')

          await window.keyboard.press('Meta+z')

          await expect(window.locator('.node-row[data-node-id="b"]')).toHaveAttribute('data-depth', '0')
        }

        if (state === 'insert') {
          await window.keyboard.press('Meta+z')

          await expect(window.locator('.node-row[data-node-id="b"]')).toHaveAttribute('data-depth', '1')
          await expect(input).toHaveValue('Bravoxy')

          await window.keyboard.press('Meta+z')

          await expect(window.locator('.node-row[data-node-id="b"]')).toHaveAttribute('data-depth', '1')
          await expect(input).toHaveValue('Bravox')

          await window.keyboard.press('Meta+z')

          await expect(window.locator('.node-row[data-node-id="b"]')).toHaveAttribute('data-depth', '0')
          await expect(input).toHaveValue('Bravox')

          await window.keyboard.press('Meta+z')

          await expect(input).toHaveValue('Bravo')
        }
      },
    )
  }

  test.describe('nested seeds retain fresh applications', () => {
    test.use({ sharedApplicationReset: 'off' })

    const zoomStates = mode === 'vim' ? (['insert'] as const) : ([] as const)

    for (const state of zoomStates) {
      test(
        `keeps a direct child inside the zoomed current parent with Shift+Tab in ${state}`,
        { tag: '@input' },
        async ({ userDataDir }) => {
          seedDocument(userDataDir, {
            document: {
              roots: [
                {
                  id: 'a',
                  text: 'Alpha',
                  children: [
                    { id: 'b', text: 'Bravo', children: [] },
                    { id: 'c', text: 'Charlie', children: [] },
                  ],
                },
              ],
            },
            location: { currentParentId: null, selectedNodeId: 'a' },
          })
          const { window } = await launchTree(userDataDir, { initialMode: 'normal' })

          await window.keyboard.press('Meta+.')

          await expect(parent(window)).toHaveValue('Alpha')

          const input = node(window, 1)

          await input.evaluate((element) => (element as HTMLTextAreaElement).setSelectionRange(0, 0))
          await window.keyboard.press('i')
          await window.keyboard.type('x')

          await expect(input).toHaveValue('xBravo')
          await expect(input).toBeFocused()

          const selectionBefore = await input.evaluate((element) => {
            const textarea = element as HTMLTextAreaElement
            return [textarea.selectionStart, textarea.selectionEnd]
          })

          await window.keyboard.press('Shift+Tab')

          await expect(parent(window)).toHaveValue('Alpha')
          await expect(input).toHaveValue('xBravo')
          await expect(node(window, 2)).toHaveValue('Charlie')
          await expect(input).toBeFocused()
          await expect
            .poll(() =>
              input.evaluate((element) => {
                const textarea = element as HTMLTextAreaElement
                return [textarea.selectionStart, textarea.selectionEnd]
              }),
            )
            .toEqual(selectionBefore)
          await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')

          await window.keyboard.type('y')

          await expect(input).toHaveValue('xyBravo')

          await window.keyboard.press('Escape')
          await window.keyboard.press('Meta+z')

          await expect(input).toHaveValue('Bravo')
          await expect(parent(window)).toHaveValue('Alpha')
        },
      )
    }

    if (mode === 'vim') {
      test(
        'keeps an image caret on a direct child when Shift+Tab is blocked by the zoom boundary',
        { tag: '@boundary' },
        async ({ userDataDir }) => {
          seedDocument(userDataDir, {
            document: {
              roots: [
                {
                  id: 'a',
                  text: 'Alpha',
                  children: [
                    { id: 'b', text: 'Bravo', attachment: { id: 'image', mimeType: 'image/png' }, children: [] },
                    { id: 'c', text: 'Charlie', children: [] },
                  ],
                },
              ],
            },
            location: { currentParentId: null, selectedNodeId: 'a' },
          })

          mkdirSync(join(userDataDir, 'data', 'attachments'), { recursive: true })
          writeFileSync(attachmentPath(userDataDir, 'image'), imageBytes)
          const { window } = await launchTree(userDataDir, { initialMode: 'normal' })

          await window.keyboard.press('Meta+.')
          const input = node(window, 1)

          await expect(parent(window)).toHaveValue('Alpha')
          await expect(input).toBeFocused()

          // Reach the last text character through real input, then step onto the image.
          await window.keyboard.press('$')
          await window.keyboard.press('l')

          await expect(input).toHaveClass(/node-input-image-caret/)

          await window.keyboard.press('Shift+Tab')

          await expect(parent(window)).toHaveValue('Alpha')
          await expect(input).toHaveClass(/node-input-image-caret/)
          await expect(input).toHaveJSProperty('selectionStart', 5)
        },
      )
    }
  })

  // Chromium on macOS moves the focus for a trusted Option+Tab, which jsdom does not reproduce.
  test('keeps the focus and the node on Option+Tab', { tag: '@input' }, async ({ userDataDir }) => {
    seedSiblings(userDataDir)
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const row = window.locator('.node-row[data-node-id="b"]')
    const input = row.locator('.node-input')
    await input.focus()

    for (const enter of mode === 'vim' ? ['0', 'v', 'Escape', 'V', 'Escape', 'i'] : ['End']) {
      await window.keyboard.press(enter)
      for (const key of ['Alt+Tab', 'Alt+Shift+Tab']) {
        await window.keyboard.press(key)

        await expect(input).toBeFocused()
      }
    }

    if (mode === 'vim') await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')
    await window.keyboard.type('x')

    await expect(input).toHaveValue(mode === 'vim' ? 'xBravo' : 'Bravox')
    await expect(row).toHaveAttribute('data-depth', '0')
  })

  if (mode === 'vim') {
    // @requirement PRODUCT.md §20.2.19
    // A real Tab must keep focus in the same editor after typing, through Escape and the subsequent undo.
    test('ends the Insert session on a Tab shift', { tag: '@input' }, async ({ userDataDir }, testInfo) => {
      seedSiblings(userDataDir)
      const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
      const row = window.locator('.node-row[data-node-id="b"]')
      const input = row.locator('.node-input')
      await input.focus()
      await window.keyboard.type('0iX')

      await window.keyboard.press('Tab')

      await expect(input).toBeFocused()
      await expect(row).toHaveAttribute('data-depth', '1')
      await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')

      await window.keyboard.press('Escape')

      await expect(input).toHaveValue('XBravo')
      await expect(input).toBeFocused()
      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      await window.screenshot({ path: testInfo.outputPath('insert-shift.png') })

      await window.keyboard.press('u')

      await expect(row).toHaveAttribute('data-depth', '0')
      await expect(input).toHaveValue('XBravo')

      await window.keyboard.press('u')

      await expect(input).toHaveValue('Bravo')
    })

    test('keeps native Tab traversal from status-bar focus outside the editor', async ({ userDataDir }) => {
      const { window } = await launchTree(userDataDir)
      const pinToggle = window.getByRole('button', { name: 'Pin window on top' })
      await pinToggle.focus()

      await window.keyboard.press('Tab')

      expect(await window.evaluate(() => document.activeElement?.matches('.node-input'))).toBe(false)

      await window.keyboard.press('Shift+Tab')

      await expect(pinToggle).toBeFocused()
    })

    test(
      'moves an active image caret with Tab and restores its saved text position',
      { tag: '@boundary' },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: {
            roots: [
              { id: 'a', text: 'Alpha', children: [] },
              { id: 'b', text: 'Bravo', attachment: { id: 'image', mimeType: 'image/png' }, children: [] },
            ],
          },
          location: { currentParentId: null, selectedNodeId: 'b' },
        })

        mkdirSync(join(userDataDir, 'data', 'attachments'), { recursive: true })
        writeFileSync(attachmentPath(userDataDir, 'image'), imageBytes)
        const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
        const input = node(window, 2)
        await input.focus()

        await input.evaluate((element) => (element as HTMLTextAreaElement).setSelectionRange(1, 1))
        await window.keyboard.press('$')
        await window.keyboard.press('l')

        await expect(input).toHaveClass(/node-input-image-caret/)

        await window.keyboard.press('Tab')

        await expect(window.locator('.node-row[data-node-id="b"]')).toHaveAttribute('data-depth', '1')
        await expect(input).toHaveClass(/node-input-image-caret/)

        await window.keyboard.press('Shift+Tab')

        await expect(window.locator('.node-row[data-node-id="b"]')).toHaveAttribute('data-depth', '0')
        await expect(input).toHaveClass(/node-input-image-caret/)
        await expect(input).toHaveJSProperty('selectionStart', 5)

        await window.keyboard.press('k')

        await expect(input).not.toHaveClass(/node-input-image-caret/)
        await expect(input).toHaveJSProperty('selectionStart', 4)
      },
    )
  }
})
