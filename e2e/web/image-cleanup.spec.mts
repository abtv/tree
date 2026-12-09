// @editing-modes: independent
import type { Page } from '@playwright/test'
import { serializeState } from '../../src/domain/document.ts'
import { expect, test } from './fixtures.mts'
import {
  blobKeys,
  chooseImportFile,
  chooseMenuItem,
  installBackupPicker,
  noisePng,
  readBackup,
  readDownloadedArchive,
  readStored,
  ready,
  seedImageNodes,
  writeExportedArchive,
} from './data-helpers.mts'

const confirmation = (page: Page) => page.getByRole('dialog', { name: 'Replace Current Notes?' })

// The services entry point that the editor's cleanup scheduling calls, with nothing referenced.
const cleanUp = (page: Page) => page.evaluate(() => window.treeApi.cleanupAttachments([]))

const imageReaders = (page: Page, state: 'held' | 'pending' = 'held') =>
  page.evaluate(
    async (state) =>
      ((await navigator.locks.query())[state] ?? [])
        .filter((lock) => lock.name === 'tree-browser-image-readers')
        .map((lock) => lock.mode),
    state,
  )

/**
 * Stores an image that no note references, then chooses an archive whose notes use the same image and bytes, so the
 * import worker reuses the stored image without journaling it (PRODUCT.md §24.4). Resolves at the confirmation.
 */
async function importReusingStoredImage(page: Page) {
  const bytes = await noisePng(page, 8)
  await page.evaluate((bytes) => window.treeApi.writeAttachment('reused', new Uint8Array(bytes)), bytes)
  const archive = await writeExportedArchive(
    test.info().outputPath('reused.zip'),
    serializeState(
      {
        roots: [
          { id: 'imported', text: 'Synthetic imported note', children: [] },
          { id: 'node-reused', text: '', attachment: { id: 'reused', mimeType: 'image/png' }, children: [] },
        ],
      },
      { currentParentId: null, selectedNodeId: 'imported' },
      { expandedIds: [] },
    ),
    { reused: new Uint8Array(bytes) },
  )

  await chooseImportFile(page, archive)

  await expect(confirmation(page)).toBeVisible()
  expect(await readStored(page, 'preferences', 'import-staged:reused')).toBeUndefined()
}

// @requirement PRODUCT.md §17
test('deletes a removed image once no undo step can restore it and keeps the referenced one', async ({
  newContext,
  baseURL,
}) => {
  const context = await newContext()
  const page = await context.newPage()
  await page.goto(baseURL!)
  await ready(page)
  const bytes = await noisePng(page, 8)
  await page.evaluate(async (bytes) => {
    const store = window.prototypeStore
    for (const id of ['kept-image', 'removed-image']) {
      await window.treeApi.writeAttachment(id, new Uint8Array(bytes))
      store.pasteNodeForest('welcome', 'after', {
        nodes: [{ id: `node-${id}`, text: `Synthetic ${id}`, attachment: { id, mimeType: 'image/png' }, children: [] }],
        sourceIds: [],
      })
    }
    await store.flushPersistence()
  }, bytes)

  await page.evaluate(async () => {
    const store = window.prototypeStore
    const state = store.getSnapshot()
    if (state.status !== 'ready') throw new Error('The notes are not ready')
    // Paste gives the nodes new ids, so the node is found by its image.
    const node = state.document.roots.find((root) => root.attachment?.id === 'removed-image')
    if (node === undefined) throw new Error('The image node was not pasted')
    store.selectNode(node.id, 0)
    if (!store.deleteSelected()) throw new Error('The image node was not deleted')
    await store.flushPersistence()
  })

  // Undo can still restore the node in this session, so its image stays.
  expect(await blobKeys(page)).toEqual(['kept-image', 'removed-image'])

  await page.reload()
  await ready(page)

  await expect.poll(() => blobKeys(page)).toEqual(['kept-image'])
  const images = page.locator('img.attachment-image')
  await expect(images).toHaveCount(1)
  await expect(images).toHaveJSProperty('naturalWidth', 8)
})

// @requirement PRODUCT.md §17
// @requirement PRODUCT.md §24.4
test('keeps an image an import reuses while it waits for confirmation and shows it after Replace', async ({
  newContext,
  baseURL,
}) => {
  const page = await (await newContext()).newPage()
  await page.goto(baseURL!)
  await ready(page)
  await importReusingStoredImage(page)

  expect(await imageReaders(page)).toEqual(['shared'])

  await cleanUp(page)

  expect(await blobKeys(page)).toEqual(['reused'])

  const reloaded = page.waitForEvent('load')
  await confirmation(page).getByRole('button', { name: 'Replace Notes', exact: true }).click()
  await reloaded
  await ready(page)
  await cleanUp(page)

  expect(await blobKeys(page)).toEqual(['reused'])
  await expect(page.locator('[data-node-id="node-reused"] img.attachment-image')).toHaveJSProperty('naturalWidth', 8)
})

// @requirement PRODUCT.md §17
test('deletes the image a cancelled import would have reused once its worker ends', async ({ newContext, baseURL }) => {
  const page = await (await newContext()).newPage()
  await page.goto(baseURL!)
  await ready(page)
  await importReusingStoredImage(page)
  await cleanUp(page)

  expect(await blobKeys(page)).toEqual(['reused'])

  await confirmation(page).getByRole('button', { name: 'Cancel', exact: true }).click()

  await expect(confirmation(page)).toBeHidden()
  await expect.poll(() => imageReaders(page)).toEqual([])
  await cleanUp(page)
  expect(await blobKeys(page)).toEqual([])
})

// @requirement PRODUCT.md §17
// @requirement PRODUCT.md §24.3
// @requirement PRODUCT.md §24.5
test('starts reading for an export or a backup run only after a running cleanup ends', async ({ newContext }) => {
  const context = await newContext()
  await installBackupPicker(context)
  const page = await context.newPage()
  await page.goto('/')
  await ready(page)
  const bytes = await noisePng(page, 8)
  await seedImageNodes(page, [{ id: 'held-image', bytes }])
  // Stands in for a cleanup that holds the image lock exclusively.
  await page.evaluate(
    () =>
      new Promise<void>((granted) => {
        void navigator.locks.request('tree-browser-image-readers', { mode: 'exclusive' }, () => {
          granted()
          return new Promise<void>((release) => (window.releaseImageLock = release))
        })
      }),
  )
  await chooseMenuItem(page, 'Back Up to Folder…')
  await expect.poll(() => imageReaders(page, 'pending')).toEqual(['shared'])
  await chooseMenuItem(page, 'Export Notes…')
  await expect.poll(() => imageReaders(page, 'pending')).toEqual(['shared', 'shared'])

  await expect(page.locator('#data-activity-text')).not.toContainText('Exported')
  await expect(page.locator('#backup-status')).not.toContainText('Backed up')

  // The export cannot finish while the lock is held, so its download cannot start before this wait.
  const downloading = page.waitForEvent('download')
  await page.evaluate(() => window.releaseImageLock())

  const archive = await readDownloadedArchive(await downloading)
  expect(archive.entries.get('attachments/held-image.png')).toEqual(new Uint8Array(bytes))
  await expect(page.locator('#backup-status')).toContainText('Backed up to “Tree Backup”.')
  expect((await readBackup(page))['attachments/held-image.png']).toEqual(bytes)
})
