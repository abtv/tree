import type { ElectronApplication } from '@playwright/test'
import { clickApplicationMenuItem, expect } from './fixtures'

export async function deleteBranchFromMenu(app: ElectronApplication): Promise<void> {
  // After leaving Archive or Search the editor can regain focus before the native menu updates.
  await expect
    .poll(
      () =>
        app.evaluate(({ Menu }) => {
          const outline = Menu.getApplicationMenu()?.items.find((item) => item.label === 'Outline')
          return outline?.submenu?.items.find((item) => item.label === 'Delete Branch')?.enabled
        }),
      { message: 'Outline > Delete Branch should be enabled' },
    )
    .toBe(true)

  await clickApplicationMenuItem(app, 'Outline', 'Delete Branch')
}
