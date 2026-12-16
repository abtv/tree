// @editing-modes: independent
import {
  clickApplicationMenuQuit,
  expect,
  forceRenderFailure,
  launchTree,
  node,
  readPersisted,
  setCursor,
  test,
  typeInto,
} from './fixtures'

test.describe('unexpected renderer errors', { tag: '@boundary' }, () => {
  // @requirement PRODUCT.md §21
  test('shows the fallback and reloads the last saved document', { tag: '@linux' }, async ({ userDataDir }) => {
    // Quit flushes the document deterministically, so the last saved document is a known baseline.
    const first = await launchTree(userDataDir)
    const savedText = 'saved before reload'

    await typeInto(node(first.window, 1), savedText)
    const firstClosed = new Promise<void>((resolve) => first.app.once('close', resolve))

    await clickApplicationMenuQuit(first.app)
    await firstClosed

    expect(readPersisted(userDataDir).document.roots[0]?.text).toBe(savedText)

    const { window } = await launchTree(userDataDir)

    await expect(node(window, 1)).toHaveValue(savedText)

    const unsavedTail = ' unsaved tail'

    await setCursor(node(window, 1), savedText.length)
    await typeInto(node(window, 1), unsavedTail)

    await expect(node(window, 1)).toHaveValue(`${savedText}${unsavedTail}`)

    await forceRenderFailure(window)

    await expect(window.getByRole('heading', { name: 'Tree encountered an unexpected error' })).toBeVisible()
    await expect(window.getByText('forced renderer failure')).toBeVisible()
    await expect(window.getByText('Reload to continue from your last saved document.')).toBeVisible()

    await window.getByRole('button', { name: 'Reload' }).click()

    // Reloading restores the last saved document; the in-memory tail was never persisted.
    await expect(window.locator('main.tree-app')).toBeVisible()
    await expect(node(window, 1)).toHaveValue(savedText)
  })

  test('quits when a new window cannot load the renderer document', async ({ userDataDir }) => {
    const { app } = await launchTree(userDataDir)
    const closed = new Promise<string>((resolve) => app.once('close', () => resolve('closed')))

    // The renderer never loads, so no renderer can confirm a quit save; the application must not wait for one.
    // This distinguishes the defect only on macOS, where destroying the last window does not quit by itself.
    await app.evaluate(({ app, BrowserWindow, protocol }) => {
      protocol.unhandle('app')
      protocol.handle('app', () => Response.error())
      BrowserWindow.getAllWindows()[0]?.destroy()
      app.emit('activate')
    })

    const outcome = await Promise.race([
      closed,
      new Promise<string>((resolve) => setTimeout(() => resolve('still running'), 10_000)),
    ])

    expect(outcome).toBe('closed')
  })

  // @requirement PRODUCT.md §21
  test('quits when the renderer process is gone', { tag: '@linux' }, async ({ userDataDir }) => {
    const { app } = await launchTree(userDataDir)
    // Exercise menu Quit after presentation. A crash during startup already exits on its own.
    await expect
      .poll(() =>
        app.evaluate(({ BrowserWindow }) => {
          const main = BrowserWindow.getAllWindows()[0]!
          return main.isVisible() || globalThis.__treePresentation(main).shows > 0
        }),
      )
      .toBe(true)
    const closed = new Promise<string>((resolve) => app.once('close', () => resolve('closed')))
    await app.evaluate(
      ({ BrowserWindow }) =>
        new Promise<void>((resolve) => {
          const contents = BrowserWindow.getAllWindows()[0]!.webContents
          contents.once('render-process-gone', () => resolve())
          contents.forcefullyCrashRenderer()
        }),
    )

    // A lost renderer holds no document and cannot confirm a quit save, so Quit must not wait for one.
    await clickApplicationMenuQuit(app)
    const outcome = await Promise.race([
      closed,
      new Promise<string>((resolve) => setTimeout(() => resolve('still running'), 10_000)),
    ])

    expect(outcome).toBe('closed')
  })
})
