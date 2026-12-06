import type { ElectronApplication, Page } from '@playwright/test'
import { agendaSeed, expect } from './fixtures'

/** The three tabs, in strip order: the top level, a branch entered from it, and Agenda. */
export const tabPlaces = ['root', 'branch', 'agenda'] as const

/** 100 Tree roots, the first with 100 children, and 100 notes for today, all with representative wrapping text. */
export function tabSeed(): ReturnType<typeof agendaSeed> {
  const seed = agendaSeed(100)
  seed.document.roots[0]!.children = Array.from({ length: 100 }, (_, index) => ({
    id: `branch-${index}`,
    text: `Branch item ${index} ${'Review the synthetic branch details. '.repeat(index % 3 === 0 ? 5 : 1)}`,
    children: [],
  }))
  return seed
}

export const activeTab = (window: Page): Promise<number> =>
  window
    .locator('.workspace-tab')
    .evaluateAll((tabs) => tabs.findIndex((tab) => tab.classList.contains('workspace-tab-active')))

/** Opens the tabs of `tabPlaces` from a window launched at the top level of `tabSeed`; Agenda stays active. */
export async function openPlaceTabs(app: ElectronApplication, window: Page): Promise<void> {
  await expect(window.getByRole('textbox', { name: 'Node 1', exact: true })).toBeFocused()
  await window.keyboard.press('Meta+t')
  await window.getByRole('searchbox', { name: 'Search query' }).fill('Branch item 0')
  await window.locator('[data-result-id="branch-0"] [role="option"]').last().click()
  await expect(window.locator('.node-row[data-node-id="branch-0"]')).toBeVisible()
  // View > Agenda opens Agenda in its own tab after the branch tab (PRODUCT §23.1).
  await app.evaluate(({ Menu }) => {
    const view = Menu.getApplicationMenu()?.items.find((entry) => entry.label === 'View')?.submenu
    view?.items.find((entry) => entry.label === 'Agenda')?.click()
  })
  await expect(window.locator('.agenda-notebook')).toHaveCount(1)
  await expect(window.locator('.workspace-tab')).toHaveCount(3)
  expect(await activeTab(window)).toBe(2)
}

/**
 * Sends Show Next Tab (`]`) or Show Previous Tab (`[`) with native autorepeat for `holdMs`, then releases it.
 * Main-process delivery keeps feeding the renderer even when it falls behind; waiting for each key's
 * acknowledgment would conceal the backlog these scenarios guard.
 */
export function holdTabShortcut(app: ElectronApplication, keyCode: '[' | ']', holdMs: number): Promise<number> {
  return app.evaluate(
    async ({ BrowserWindow }, { keyCode, holdMs }) => {
      const contents = BrowserWindow.getAllWindows()[0]!.webContents
      const started = Date.now()
      let presses = 0
      await new Promise<void>((resolve) => {
        const timer = setInterval(() => {
          contents.sendInputEvent({
            type: 'keyDown',
            keyCode,
            modifiers: presses === 0 ? ['meta', 'shift'] : ['meta', 'shift', 'isautorepeat'],
          })
          presses++
          if (Date.now() - started >= holdMs) {
            clearInterval(timer)
            resolve()
          }
        }, 3)
      })
      contents.sendInputEvent({ type: 'keyUp', keyCode, modifiers: ['meta', 'shift'] })
      return presses
    },
    { keyCode, holdMs },
  )
}
