// @editing-modes: both
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildZip } from '../../src/application/test/zip-builder'
import {
  clickApplicationMenuItem,
  closeApp,
  configureHiddenParallelTests,
  describeForEachEditingMode,
  documentPath,
  expect,
  launchTree,
  node,
  seedDocument,
  setMainWindowBounds,
  test,
} from './fixtures'

async function launchImportDialogTest(userDataDir: string) {
  seedDocument(userDataDir, {
    document: { roots: [{ id: 'old', text: 'Current synthetic note', children: [] }] },
    location: { currentParentId: null, selectedNodeId: 'old' },
  })
  const archiveName = 'Trip plans with notes and photos from the coast.zip'
  const path = join(userDataDir, archiveName)
  const destination = join(userDataDir, 'Export.zip')

  writeFileSync(
    path,
    buildZip([
      {
        name: 'document.json',
        data: new TextEncoder().encode(
          JSON.stringify({
            version: 1,
            document: {
              roots: [
                {
                  id: 'new',
                  text: 'Incoming note',
                  attachment: { id: 'missing', mimeType: 'image/png' },
                  children: [],
                },
              ],
            },
            location: { currentParentId: null, selectedNodeId: 'new' },
          }),
        ),
      },
    ]),
  )
  const { app, window } = await launchTree(userDataDir, { appearance: 'light' })

  await expect(node(window, 1)).toHaveValue('Current synthetic note')

  await node(window, 1).focus()

  await app.evaluate(
    ({ dialog }, chosen) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [chosen.path],
      })) as typeof dialog.showOpenDialog
      dialog.showSaveDialog = (async () => ({
        canceled: false,
        filePath: chosen.destination,
      })) as typeof dialog.showSaveDialog
    },
    { path, destination },
  )

  return { app, window, destination, archiveName }
}

describeForEachEditingMode('desktop import confirmation input', ({ mode }) => {
  configureHiddenParallelTests()

  if (mode === 'standard') {
    // @requirement PRODUCT.md §20.5
    test('shows the enlarged import dialog at minimum window size', { tag: '@render' }, async ({ userDataDir }) => {
      const { app, window } = await launchImportDialogTest(userDataDir)
      await setMainWindowBounds(app, { width: 320, height: 320 })

      await clickApplicationMenuItem(app, 'File', 'Import Notes…')
      const dialog = window.getByRole('dialog')
      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
      for (let i = 0; i < 9; i++) await window.keyboard.press('Meta+=')

      await expect(dialog).toHaveCSS('font-size', '21px')
      await expect(dialog).toHaveScreenshot('import-large.png')

      await window.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await closeApp(app)
    })
  }

  // @requirement PRODUCT.md §25.3
  // @requirement PRODUCT.md §20.2.29
  // @requirement PRODUCT.md §20.3
  // @requirement PRODUCT.md §20.5
  test(
    'preserves editor focus on Cancel and Escape, and exports before replacement with the dialog open',
    { tag: ['@boundary', '@linux'] },
    async ({ userDataDir, editingMode }) => {
      const { app, window, destination, archiveName } = await launchImportDialogTest(userDataDir)

      for (const cancel of ['button', 'escape'] as const) {
        if (cancel === 'escape') await setMainWindowBounds(app, { width: 320, height: 320 })
        await clickApplicationMenuItem(app, 'File', 'Import Notes…')
        const dialog = window.getByRole('dialog')

        await expect(dialog).toContainText('1 image that the notes use is not in the archive.')

        const cancelButton = dialog.getByRole('button', { name: 'Cancel', exact: true })

        await expect(cancelButton).toBeFocused()
        await expect(dialog.getByRole('heading')).toBeInViewport({ ratio: 1 })
        await expect(cancelButton).toBeInViewport({ ratio: 1 })
        await expect(cancelButton).toHaveCSS('outline-style', 'solid')
        expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)

        if (cancel === 'escape') {
          const details = dialog.locator('.import-confirmation-body')
          for (let i = 0; i < 9; i++) await window.keyboard.press('Meta+=')

          await expect(dialog).toHaveCSS('font-size', '21px')
          await expect(cancelButton).toBeFocused()
          await expect(dialog.getByRole('heading')).toBeInViewport({ ratio: 1 })
          for (const button of await dialog.getByRole('button').all()) await expect(button).toBeInViewport({ ratio: 1 })
          expect(await details.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
          for (let i = 0; i < 9; i++) await window.keyboard.press('Meta+-')

          await expect(dialog).toHaveCSS('font-size', '13px')
          expect(await details.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
          await window.keyboard.press('PageDown')

          await expect.poll(() => details.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
          await expect(dialog.getByRole('heading')).toBeInViewport({ ratio: 1 })
          await expect(cancelButton).toBeFocused()
        }

        await window.keyboard.press('l')

        await expect(cancelButton).toBeFocused()

        await window.keyboard.press('h')
        if (editingMode === 'vim') {
          await expect(dialog.getByRole('button', { name: 'Replace Notes', exact: true })).toBeFocused()

          await window.keyboard.press('h')

          await expect(dialog.getByRole('button', { name: 'Export Current Notes First' })).toBeFocused()

          await window.keyboard.press('h')

          await expect(dialog.getByRole('button', { name: 'Export Current Notes First' })).toBeFocused()

          await window.keyboard.press('l')
          await window.keyboard.press('l')
        }

        await expect(cancelButton).toBeFocused()

        await window.keyboard.press('Tab')

        await expect(dialog.getByRole('button', { name: 'Export Current Notes First' })).toBeFocused()
        await expect(dialog.getByRole('button', { name: 'Export Current Notes First' })).toBeInViewport({ ratio: 1 })

        await window.keyboard.press('Tab')

        const replace = dialog.getByRole('button', { name: 'Replace Notes', exact: true })
        await expect(replace).toBeFocused()
        await expect(replace).toBeInViewport({ ratio: 1 })
        await expect(replace).toHaveCSS('outline-style', 'solid')
        await expect(cancelButton).toHaveCSS('outline-style', 'none')

        await window.keyboard.press('Tab')

        await expect(cancelButton).toBeFocused()

        await window.keyboard.press('Shift+Tab')

        await expect(dialog.getByRole('button', { name: 'Replace Notes', exact: true })).toBeFocused()

        await window.keyboard.press('Shift+Tab')

        await expect(dialog.getByRole('button', { name: 'Export Current Notes First' })).toBeFocused()

        await window.keyboard.press('Shift+Tab')

        await expect(cancelButton).toBeFocused()

        // Enter on the default button cancels, never replaces.
        if (cancel === 'button') await window.keyboard.press('Enter')
        else await window.keyboard.press('Escape')

        await expect(dialog).toHaveCount(0)
        await expect(node(window, 1)).toBeFocused()
        expect(JSON.parse(readFileSync(documentPath(userDataDir), 'utf8')).document.roots[0].text).toBe(
          'Current synthetic note',
        )
        expect(readdirSync(join(userDataDir, '.notes-import'))).toEqual([])
      }

      await clickApplicationMenuItem(app, 'File', 'Import Notes…')
      const dialog = window.getByRole('dialog')
      // Chromium wraps Tab from the last button through the browser process. Until focus lands on the first
      // button the page has none, and an Enter sent in that gap reaches no control.
      const activateExport = async (): Promise<void> => {
        await window.keyboard.press('Tab')
        await expect(dialog.getByRole('button', { name: 'Export Current Notes First' })).toBeFocused()
        await window.keyboard.press('Enter')
      }

      await app.evaluate(({ dialog }) => {
        dialog.showSaveDialog = (async () => ({ canceled: true, filePath: '' })) as typeof dialog.showSaveDialog
      })

      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()

      await activateExport()

      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()

      await app.evaluate(
        ({ dialog }, destination) => {
          dialog.showSaveDialog = (async () => ({
            canceled: false,
            filePath: destination,
          })) as typeof dialog.showSaveDialog
        },
        join(userDataDir, 'missing-folder', 'Export.zip'),
      )
      await activateExport()

      await expect(dialog).toContainText('Export failed.')
      await expect(dialog.getByRole('status')).toBeInViewport({ ratio: 1 })
      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()

      await app.evaluate(({ dialog }, destination) => {
        dialog.showSaveDialog = (async () => ({
          canceled: false,
          filePath: destination,
        })) as typeof dialog.showSaveDialog
      }, destination)

      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()

      await activateExport()

      await expect(dialog).toContainText('Exported “Export.zip”.')
      expect(readFileSync(destination).byteLength).toBeGreaterThan(100)
      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()

      await window.keyboard.press(editingMode === 'vim' ? 'h' : 'Shift+Tab')
      await window.keyboard.press('Enter')

      await expect(node(window, 1)).toHaveValue('Incoming note')
      await expect(window.getByRole('complementary', { name: 'Notes activity' })).toContainText(
        `Imported “${archiveName}”.`,
      )
      await expect(window.getByRole('button', { name: 'OK', exact: true })).toBeFocused()

      await app.evaluate(({ shell }) => {
        shell.showItemInFolder = () => {
          ;(globalThis as typeof globalThis & { keyboardFinder?: boolean }).keyboardFinder = true
        }
      })
      await window.keyboard.press(editingMode === 'vim' ? 'h' : 'Shift+Tab')

      await expect(window.getByRole('button', { name: 'Show in Finder' })).toBeFocused()

      await window.keyboard.press('Enter')

      expect(
        await app.evaluate(() => (globalThis as typeof globalThis & { keyboardFinder?: boolean }).keyboardFinder),
      ).toBe(true)

      await window.keyboard.press(editingMode === 'vim' ? 'l' : 'Tab')

      await expect(window.getByRole('button', { name: 'OK', exact: true })).toBeFocused()

      await window.keyboard.press('Escape')

      await expect(window.getByRole('complementary', { name: 'Notes activity' })).toHaveCount(0)
      await expect(node(window, 1)).toBeFocused()
      await expect(node(window, 1)).toHaveValue('Incoming note')

      await closeApp(app)
    },
  )
})
