// @editing-modes: independent
import type { ElectronApplication, Page } from '@playwright/test'
import {
  closeMainWindow,
  expect,
  launchTree,
  node,
  readMainWindowBounds,
  seedDocument,
  setMainWindowBounds,
  test,
} from './fixtures'

function seedBranch(userDataDir: string): void {
  seedDocument(userDataDir, {
    version: 7,
    document: {
      roots: [
        {
          id: 'garden',
          text: 'Garden',
          children: [
            { id: 'spring', text: 'Spring beds', children: [{ id: 'seeds', text: 'Order seeds', children: [] }] },
          ],
        },
      ],
    },
    location: { currentParentId: 'spring', selectedNodeId: 'seeds' },
    view: { expandedIds: [] },
  })
}

/** Runs the callback that Tree registered for Cmd+0. A hidden test window never has the real focus. */
function pressShortcut(app: ElectronApplication, focused: boolean): Promise<number> {
  return app.evaluate(({ BrowserWindow }, value) => {
    const target = BrowserWindow.getAllWindows()[0]!
    target.isFocused = () => value
    globalThis.__treeShortcut!()
    return globalThis.__treePresentation(target).shows
  }, focused)
}

function readWindow(app: ElectronApplication) {
  return app.evaluate(({ BrowserWindow, Menu }) => {
    const target = BrowserWindow.getAllWindows()[0]!
    const item = Menu.getApplicationMenu()!
      .items.flatMap((entry) => entry.submenu?.items ?? [])
      .find((entry) => entry.label === 'Float on Top')!
    return {
      resizable: target.isResizable(),
      floating: target.isAlwaysOnTop(),
      menu: { checked: item.checked, enabled: item.enabled },
    }
  })
}

const pin = (window: Page) => window.getByRole('button', { name: 'Pin window on top' })

test.describe('window placement', { tag: '@boundary' }, () => {
  // src/electron/main/window.test.ts owns the placement order and geometry, and index.test.ts the saved-state rules.
  // This case keeps the real window, menu, renderer and geometry file in step, including across a renderer reload and
  // a restart from the compact window.
  // @requirement PRODUCT.md §9
  // @requirement PRODUCT.md §9.3
  test('activates from another application, then cycles between the center and a compact corner', async ({
    userDataDir,
  }) => {
    seedBranch(userDataDir)
    const { app, window } = await launchTree(userDataDir, { vimPreference: false, appearance: 'light' })
    await setMainWindowBounds(app, { x: 140, y: 90, width: 420, height: 500 })
    const start = await readMainWindowBounds(app)
    const area = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea)
    const center = {
      ...start,
      x: area.x + Math.round((area.width - start.width) / 2),
      y: area.y + Math.round((area.height - start.height) / 2),
    }
    const corner = { x: area.x, y: area.y + area.height - 480, width: 320, height: 480 }
    const normal = { resizable: true, floating: false, menu: { checked: false, enabled: true } }
    const compact = { resizable: false, floating: true, menu: { checked: true, enabled: false } }
    await expect(node(window, 1)).toBeFocused()

    const shows = await pressShortcut(app, false)
    expect(await readMainWindowBounds(app)).toEqual(start)

    expect(await pressShortcut(app, true)).toBe(shows)
    expect(await readMainWindowBounds(app)).toEqual(center)
    expect(await readWindow(app)).toEqual(normal)

    await pressShortcut(app, true)
    expect(await readMainWindowBounds(app)).toEqual(corner)
    expect(await readWindow(app)).toEqual(compact)
    await expect(pin(window)).toBeHidden()
    await expect(node(window, 1)).toBeFocused()
    await window.mouse.move(160, 400)
    await expect(window).toHaveScreenshot('compact-window.png')

    // Activating the compact window from another application keeps it in place.
    expect(await pressShortcut(app, false)).toBe(shows + 1)
    expect(await readMainWindowBounds(app)).toEqual(corner)

    // A new renderer document must learn the placement again.
    await window.reload()
    await expect(node(window, 1)).toHaveValue('Order seeds')
    await expect(window.locator('.window-pin')).toHaveCount(0)

    await pressShortcut(app, true)
    expect(await readMainWindowBounds(app)).toEqual(center)
    expect(await readWindow(app)).toEqual(normal)
    await expect(pin(window)).toBeVisible()

    await pressShortcut(app, true)
    expect(await readMainWindowBounds(app)).toEqual(corner)
    const closed = new Promise<void>((resolve) => app.once('close', () => resolve()))
    await closeMainWindow(app)
    await closed

    const relaunched = await launchTree(userDataDir, { vimPreference: false })
    expect(await readMainWindowBounds(relaunched.app)).toEqual(center)
    expect(await readWindow(relaunched.app)).toEqual(normal)
    await expect(pin(relaunched.window)).toBeVisible()
  })

  // src/renderer/desktop-toolbar.browser.test.tsx owns the threshold, the following click and the kept caret. This case
  // keeps the request that moves the native window.
  // @requirement PRODUCT.md §20.5
  test('moves the native window when the path is dragged', async ({ userDataDir }) => {
    seedBranch(userDataDir)
    const { app, window } = await launchTree(userDataDir)
    await setMainWindowBounds(app, { x: 140, y: 90, width: 420, height: 500 })
    const before = await readMainWindowBounds(app)
    // Synthetic page input does not move the system cursor, which the main process follows.
    const setCursor = (x: number, y: number) =>
      app.evaluate(
        ({ screen }, point) => {
          screen.getCursorScreenPoint = () => point
        },
        { x, y },
      )
    const link = window.getByRole('button', { name: 'Garden', exact: true })
    const box = (await link.boundingBox())!
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2

    await setCursor(500, 400)
    await window.mouse.move(x, y)
    await window.mouse.down()
    await window.mouse.move(x + 6, y)
    // A completed later request proves that the main process has anchored the drag.
    await window.evaluate(() =>
      (
        globalThis as typeof globalThis & { treeApi: { getCompactWindow(): Promise<boolean> } }
      ).treeApi.getCompactWindow(),
    )
    await setCursor(560, 430)
    await window.mouse.move(x + 12, y + 3)
    await window.mouse.up()

    await expect.poll(() => readMainWindowBounds(app)).toEqual({ ...before, x: before.x + 60, y: before.y + 30 })
    await expect(node(window, 1)).toHaveValue('Order seeds')
  })
})
