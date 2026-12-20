import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { DesktopDataOperations } from '../application/notes-archive/desktop-data-operations'
import { App } from './App'
import { editorAt } from './test/browser-harness'
import './test/desktop-layout'
import { createRealStoreHarness } from './test/real-store-harness'

// @requirement PRODUCT.md §25.3
it('keeps the archive and buttons reachable when an export error exceeds the dialog height', async () => {
  await page.viewport(320, 320)
  const { store } = await createRealStoreHarness()
  const folder = '/Volumes/Shared projects/' + 'Photos from our trip/'.repeat(16)
  const message = `Could not rename ${folder}.notes.tmp to ${folder}Notes.zip`
  const operations = new DesktopDataOperations(
    {
      ...window.treeApi,
      chooseNotesImportArchive: async () => ({ ok: true, fileName: 'Incoming.zip' }),
      prepareNotesImport: async () => ({
        ok: true,
        fileName: 'Incoming.zip',
        fileBytes: 2500,
        incoming: { nodeCount: 3, imageCount: 0, missingImageCount: 1 },
        current: { nodeCount: 1, imageCount: 0 },
      }),
      chooseNotesExportDestination: async () => ({ ok: true, fileName: 'Notes.zip' }),
      startNotesExport: async () => ({ ok: false, message }),
      suspendWrites() {},
      resumeWrites() {},
      reload() {},
    },
    store,
  )
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  operations.start()
  try {
    root.render(<App store={store} initialVimEnabled={false} dataOperations={operations} />)
    await editorAt(container, 1)
    await operations.importNotes()
    const cancel = page.getByRole('button', { name: 'Cancel', exact: true })
    await expect.element(cancel).toHaveFocus()

    await page.getByRole('button', { name: 'Export Current Notes First' }).click()

    const status = page.getByRole('status')
    await expect.element(status).toHaveTextContent(message)
    await expect.element(cancel).toHaveFocus()
    const dialog = page.getByRole('dialog').element()
    const body = dialog.querySelector<HTMLElement>('.import-confirmation-body')!
    const error = status.element()
    const viewport = body.getBoundingClientRect()
    expect(error.getBoundingClientRect().height).toBeGreaterThan(viewport.height)
    expect(error.getBoundingClientRect().top).toBeCloseTo(viewport.top, 0)

    body.scrollTop = 0

    // A sticky element can cover a row even when the row is inside the viewport.
    const incoming = page.getByText(/Incoming\.zip/).element()
    for (const element of [incoming, ...dialog.querySelectorAll('h2, button')]) {
      const box = element.getBoundingClientRect()
      expect(element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))).toBe(true)
    }
  } finally {
    root.unmount()
    container.remove()
    operations.dispose()
  }
})
