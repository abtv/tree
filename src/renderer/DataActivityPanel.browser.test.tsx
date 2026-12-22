import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { DesktopDataOperations } from '../application/notes-archive/desktop-data-operations'
import { App } from './App'
import { editorAt } from './test/browser-harness'
import './test/desktop-layout'
import { createRealStoreHarness } from './test/real-store-harness'

// The branch menu opens without taking focus, so a focused message and the menu both hear Escape. Only the real
// App has both listeners.
// @requirement PRODUCT.md §2.1
// @requirement PRODUCT.md §20.2.29
it('closes an open branch menu before Escape dismisses the focused message', async () => {
  await page.viewport(800, 600)
  const { store } = await createRealStoreHarness({
    document: { roots: [{ id: 'work', text: 'Work', children: [] }] },
  })
  const operations = new DesktopDataOperations(
    {
      ...window.treeApi,
      takeNotesImportNotice: async () => ({ fileName: 'Notes.zip', replacedFolder: 'Replaced notes' }),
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
    const editor = await editorAt(container, 1)
    const ok = page.getByRole('button', { name: 'OK', exact: true })
    const menu = page.getByRole('menu', { name: 'Branch actions' })
    await expect.element(ok).toHaveFocus()
    await page.getByRole('button', { name: 'Actions for Work' }).click()
    await expect.element(menu).toBeVisible()
    await expect.element(ok).toHaveFocus()

    await userEvent.keyboard('{Escape}')

    await expect.element(menu).not.toBeInTheDocument()
    await expect.element(ok).toHaveFocus()

    await userEvent.keyboard('{Escape}')

    await expect.element(ok).not.toBeInTheDocument()
    await expect.poll(() => document.activeElement).toBe(editor)
  } finally {
    root.unmount()
    container.remove()
    operations.dispose()
  }
})
