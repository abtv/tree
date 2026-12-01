// @editing-modes: independent
import type { ElectronApplication } from '@playwright/test'
import {
  applicationMenuItemChecked,
  clickApplicationMenuItem,
  closeApp,
  expect,
  launchTree,
  node,
  test,
} from './fixtures'

const alwaysOnTop = (app: ElectronApplication): Promise<boolean | undefined> =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isAlwaysOnTop())

// src/renderer/sticky-bars.browser.test.tsx owns the pin's place in the status bar, its tooltip and the editor focus a
// pin click keeps, in both editing modes; App.test.tsx owns the toggle and menu wiring. This case keeps the native window
// flag, the Window menu item and the saved choice across a restart, through both the menu and the pin.
// @requirement PRODUCT.md §2.2
// @requirement PRODUCT.md §9.3
test(
  'switches Float on Top from the Window menu and the pin, keeps the native flag in step and restores it after restart',
  { tag: '@boundary' },
  async ({ userDataDir }) => {
    const first = await launchTree(userDataDir, { initialMode: 'normal' })
    const editor = node(first.window, 1)
    await editor.focus()

    expect(await applicationMenuItemChecked(first.app, 'Window', 'Float on Top')).toBe(false)
    expect(await alwaysOnTop(first.app)).toBe(false)

    await clickApplicationMenuItem(first.app, 'Window', 'Float on Top')

    await expect(first.window.getByRole('button', { name: 'Unpin window from top' })).toBeVisible()
    await expect.poll(() => alwaysOnTop(first.app)).toBe(true)
    await expect(editor).toBeFocused()

    await first.window.getByRole('button', { name: 'Unpin window from top' }).click()

    await expect.poll(() => applicationMenuItemChecked(first.app, 'Window', 'Float on Top')).toBe(false)
    await expect.poll(() => alwaysOnTop(first.app)).toBe(false)

    await first.window.getByRole('button', { name: 'Pin window on top' }).click()

    await expect.poll(() => applicationMenuItemChecked(first.app, 'Window', 'Float on Top')).toBe(true)
    await expect.poll(() => alwaysOnTop(first.app)).toBe(true)

    await closeApp(first.app)

    const second = await launchTree(userDataDir)

    await expect(second.window.getByRole('button', { name: 'Unpin window from top' })).toBeVisible()
    expect(await applicationMenuItemChecked(second.app, 'Window', 'Float on Top')).toBe(true)
    await expect.poll(() => alwaysOnTop(second.app)).toBe(true)

    await clickApplicationMenuItem(second.app, 'Window', 'Float on Top')

    await expect(second.window.getByRole('button', { name: 'Pin window on top' })).toBeVisible()
    await expect.poll(() => alwaysOnTop(second.app)).toBe(false)

    await closeApp(second.app)
  },
)
