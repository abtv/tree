// @editing-modes: independent
import type { ElectronApplication, Page } from '@playwright/test'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readArchive } from '../../src/infrastructure/archive/zip-test-utils'
import { ipcChannels, type TreeApi } from '../../src/shared/ipc'
import {
  allowRendererError,
  blockSaves,
  clickApplicationMenuItem,
  configureHiddenParallelTests,
  exactMessage,
  expect,
  fireIdleSave,
  idleSavePoll,
  launchTree,
  node,
  readPersisted,
  restoreSaves,
  seedDocument,
  test,
} from './fixtures'

function seed(userDataDir: string): void {
  seedDocument(userDataDir, {
    document: { roots: [{ id: 'note', text: 'Synthetic export notes', children: [] }] },
    location: { currentParentId: null, selectedNodeId: 'note' },
  })
}

async function choosePath(app: ElectronApplication, path: string | null): Promise<void> {
  await app.evaluate(({ dialog }, chosen) => {
    dialog.showSaveDialog = (async () => ({
      canceled: chosen === null,
      filePath: chosen ?? undefined,
    })) as typeof dialog.showSaveDialog
  }, path)
}

async function availability(app: ElectronApplication): Promise<boolean[]> {
  return app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()!
      .items.find((item) => item.label === 'File')!
      .submenu!.items.filter((item) => item.label === 'Export Notes…' || item.label === 'Import Notes…')
      .map((item) => item.enabled),
  )
}

async function startExport(app: ElectronApplication): Promise<void> {
  await expect.poll(() => availability(app)).toEqual([true, true])

  await clickApplicationMenuItem(app, 'File', 'Export Notes…')
}

async function holdExport(app: ElectronApplication): Promise<void> {
  await app.evaluate(() => {
    globalThis.__treeArchiveWorkers.hold = ['written']
  })
}
async function waitForExport(app: ElectronApplication): Promise<void> {
  await expect.poll(() => app.evaluate(() => globalThis.__treeArchiveWorkers.held.length)).toBe(1)
}

function exportedText(path: string): string {
  const entries = readArchive(new Uint8Array(readFileSync(path)))
  return JSON.parse(new TextDecoder().decode(entries.get('document.json'))).document.roots[0].text as string
}

async function inspectGeometry(page: Page, error = false): Promise<void> {
  const geometry = await page.evaluate(() => {
    const panel = document.querySelector('.data-activity')!.getBoundingClientRect()
    const toolbar = document.querySelector('.location-bar')!.getBoundingClientRect()
    const footer = document.querySelector('.status-bar')!.getBoundingClientRect()
    const errors = [...document.querySelectorAll('.save-error')].map((element) => element.getBoundingClientRect())
    return {
      visible:
        panel.left >= 0 &&
        panel.right <= innerWidth &&
        panel.top >= Math.max(toolbar.bottom, footer.top) &&
        panel.bottom <= footer.bottom,
      errorCount: errors.length,
      separate: errors.every(
        (box) =>
          panel.right <= box.left || panel.left >= box.right || panel.bottom <= box.top || panel.top >= box.bottom,
      ),
    }
  })

  expect(geometry.visible).toBe(true)
  expect(geometry.separate).toBe(true)
  if (error) expect(geometry.errorCount).toBeGreaterThan(0)
}

// Command availability while an export runs or the document cannot open, and the command-panel entries,
// are covered by `desktop-data-operations.test.ts`, `application-menu.test.ts` and `use-command-panel.test.tsx`;
// `notes-import.spec.ts` imports from the load-error state through the command panel.
test.describe('desktop Export Notes', { tag: '@boundary' }, () => {
  configureHiddenParallelTests()

  // @requirement PRODUCT.md §20.2.28
  // @requirement PRODUCT.md §25.2
  test(
    'dismisses completed export feedback when colon opens the command panel',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      seed(userDataDir)
      const destination = join(userDataDir, 'Notes.zip')
      const { app, window } = await launchTree(userDataDir, { vimPreference: true })
      await window.clock.install()
      await choosePath(app, destination)
      await node(window, 1).focus()
      await window.keyboard.press('Escape')
      await startExport(app)
      const panel = window.getByRole('complementary', { name: 'Notes activity' })

      await expect(panel).toContainText('Exported “Notes.zip”.')

      await window.keyboard.press(':')

      await expect(window.getByRole('combobox', { name: 'Command' })).toBeFocused()
      expect(await panel.count()).toBe(0)
      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

      await window.keyboard.press('Escape')

      expect(await panel.count()).toBe(0)
      await expect(node(window, 1)).toBeFocused()
      expect(exportedText(destination)).toBe('Synthetic export notes')
    },
  )

  // The light and dark panels are captured in one flow; each appearance switch is asserted through the
  // page background before its baselines.
  // @requirement PRODUCT.md §25
  // @requirement PRODUCT.md §25.1
  // @requirement PRODUCT.md §25.2
  // @requirement PRODUCT.md §26
  test('flushes, exports in the background and shows running, done and failed panels', async ({ userDataDir }) => {
    seed(userDataDir)
    const destination = join(userDataDir, 'Notes.zip')
    const { app, window } = await launchTree(userDataDir, { vimPreference: false, appUpdates: true })
    const panel = window.getByRole('complementary', { name: 'Notes activity' })
    const capture = async (state: 'running' | 'done' | 'failed', order: readonly ('light' | 'dark')[]) => {
      for (const appearance of order) {
        await window.emulateMedia({ colorScheme: appearance })

        await expect(window.locator('html')).toHaveCSS(
          'background-color',
          appearance === 'dark' ? 'rgb(63, 63, 63)' : 'rgb(251, 248, 241)',
        )
        await expect(panel).toHaveScreenshot(`export-${state}-${appearance}.png`)
      }
    }

    await window.clock.install()
    await choosePath(app, destination)
    await node(window, 1).fill('The latest notes before export')
    type Download = { available(): void; finishDownload(): void }
    const updates = await app.evaluateHandle(() => (globalThis as unknown as { __treeUpdates: Download }).__treeUpdates)
    await updates.evaluate((probe) => probe.available())
    await clickApplicationMenuItem(app, 'Tree', 'Download Update 1.2.4')
    const status = window.locator('.update-status')
    await expect(status).toHaveText('Downloading update… 0%')

    await holdExport(app)
    await startExport(app)
    await waitForExport(app)

    await expect(panel).toContainText('Exporting Notes…')
    await expect(status).toHaveCount(0)
    await window.locator('.status-bar').screenshot({ path: test.info().outputPath('during-export.png') })
    await updates.evaluate((probe) => probe.finishDownload())
    await expect
      .poll(() => app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('update-app')?.label))
      .toBe('Restart and Install 1.2.4')
    await expect(status).toHaveCount(0)
    expect(existsSync(destination)).toBe(false)
    expect(await availability(app)).toEqual([false, false])

    await inspectGeometry(window)
    await capture('running', ['light', 'dark'])

    // The worker already took its snapshot. Later editing remains usable and is saved separately. A secondary press on
    // Cancel leaves the caret in the note.
    await node(window, 1).fill('Editing continues during ')
    await panel.getByRole('button', { name: 'Cancel' }).click({ button: 'right' })
    await window.keyboard.type('export')
    await fireIdleSave(window)

    // A save briefly renames the primary away; retry the read as well as its assertion.
    await expect(async () => {
      expect(readPersisted(userDataDir).document.roots[0]?.text).toBe('Editing continues during export')
    }).toPass(idleSavePoll)

    await app.evaluate(() => globalThis.__treeArchiveWorkers.release())

    await expect(panel).toContainText('Exported “Notes.zip”.')
    await expect(status).toHaveCount(0)
    expect(exportedText(destination)).toBe('The latest notes before export')
    await expect(panel.getByRole('button', { name: 'OK' })).toHaveCount(0)
    await capture('done', ['dark', 'light'])

    await window.clock.fastForward(5000)

    await expect(panel).toHaveCount(0)
    await expect(status).toHaveText('Update ready')
    await window.locator('.status-bar').screenshot({ path: test.info().outputPath('after-export.png') })

    await blockSaves(app)
    allowRendererError(exactMessage('Changes could not be saved: save blocked'))
    await node(window, 1).fill('A pending edit cannot be saved')
    await startExport(app)

    await expect(panel).toContainText('Export failed. Your latest changes could not be saved:')

    await inspectGeometry(window, true)
    await capture('failed', ['light', 'dark'])
    await window.clock.fastForward(6000)

    await expect(panel).toBeVisible()

    await panel.getByRole('button', { name: 'OK' }).focus()

    await window.keyboard.press('Enter')

    await expect(panel).toHaveCount(0)
    await expect(node(window, 1)).toBeFocused()

    await restoreSaves(app)
  })

  // @requirement PRODUCT.md §25.2
  test(
    'cancels the native choice and active export while preserving an existing archive',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      seed(userDataDir)
      const destination = join(userDataDir, 'Notes.zip')

      writeFileSync(destination, 'Previous archive')
      const { app, window } = await launchTree(userDataDir, { vimPreference: false })

      await window.clock.install()
      const before = readPersisted(userDataDir)

      await choosePath(app, null)
      await startExport(app)

      await expect.poll(() => availability(app)).toEqual([true, true])

      await fireIdleSave(window)
      await window.evaluate(() => (globalThis as typeof globalThis & { treeApi: TreeApi }).treeApi.load())

      expect(readPersisted(userDataDir)).toEqual(before)
      await expect(window.locator('.data-activity')).toHaveCount(0)

      await choosePath(app, destination)
      await holdExport(app)
      await startExport(app)
      await waitForExport(app)

      await window.getByRole('button', { name: 'Cancel', exact: true }).click()

      await expect(window.locator('.data-activity')).toHaveCount(0)
      await expect.poll(() => availability(app)).toEqual([true, true])
      expect(readFileSync(destination, 'utf8')).toBe('Previous archive')
      expect(readdirSync(userDataDir).filter((name) => name.startsWith('.Notes.zip.'))).toEqual([])
      await expect(node(window, 1)).toBeFocused()
    },
  )

  // @requirement PRODUCT.md §25.2
  test(
    'reports a real write failure and a limit refusal, then permits another export',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      seed(userDataDir)
      const destination = join(userDataDir, 'Notes.zip')

      mkdirSync(destination)
      const { app, window } = await launchTree(userDataDir)

      await choosePath(app, destination)
      await startExport(app)

      await expect(window.locator('.data-activity')).toContainText('Export failed. The archive could not be saved:')
      expect(readdirSync(destination)).toEqual([])
      expect(readdirSync(userDataDir).filter((name) => name.startsWith('.Notes.zip.'))).toEqual([])

      await window.getByRole('button', { name: 'OK', exact: true }).click()

      await app.evaluate((_electron, channel) => {
        globalThis.__treeIpc.wrap(channel, async () => ({
          ok: false,
          message: 'Your notes are too large to export as one archive.',
        }))
      }, ipcChannels.startNotesExport)
      await startExport(app)

      await expect(window.locator('.data-activity')).toHaveText(
        'Export failed. Your notes are too large to export as one archive.OK',
      )

      // The injected result skips the worker; release its chosen destination before teardown.
      await window.evaluate(() =>
        (globalThis as typeof globalThis & { treeApi: TreeApi }).treeApi.cancelNotesOperation(),
      )
    },
  )

  // @requirement PRODUCT.md §25.2
  test(
    'cancels an active export on renderer reload and permits a new export',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      seed(userDataDir)
      const destination = join(userDataDir, 'Notes.zip')

      writeFileSync(destination, 'Previous archive')
      const { app, window } = await launchTree(userDataDir)

      await choosePath(app, destination)
      await holdExport(app)
      await startExport(app)
      await waitForExport(app)

      await window.reload()

      await expect(node(window, 1)).toBeVisible()
      await expect.poll(() => availability(app)).toEqual([true, true])
      expect(readFileSync(destination, 'utf8')).toBe('Previous archive')
      await expect.poll(() => readdirSync(userDataDir).filter((name) => name.startsWith('.Notes.zip.'))).toEqual([])

      await app.evaluate(() => globalThis.__treeArchiveWorkers.release())
      await startExport(app)

      await expect(window.locator('.data-activity')).toContainText('Exported “Notes.zip”.')
      expect(exportedText(destination)).toBe('Synthetic export notes')
    },
  )

  // @requirement PRODUCT.md §25.2
  test(
    'flushes unsaved text typed in Vim Insert through the same path as quit',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      seed(userDataDir)
      const destination = join(userDataDir, 'Notes.zip')
      const { app, window } = await launchTree(userDataDir, { vimPreference: true, initialMode: 'normal' })

      await choosePath(app, destination)
      await window.keyboard.press('i')
      await window.keyboard.type('ABC ')
      await startExport(app)

      await expect(window.locator('.data-activity')).toContainText('Exported “Notes.zip”.')
      expect(exportedText(destination)).toBe('ABC Synthetic export notes')
      expect(readPersisted(userDataDir).document.roots[0]?.text).toBe('ABC Synthetic export notes')
    },
  )
})
