import type { ElectronApplication, Page } from '@playwright/test'
import { datedSeed, expect } from './fixtures'

/** The three tabs, in column order: the top level and two branches entered from it. */
export const tabPlaces = ['root', 'branch', 'second'] as const

/** 100 roots, the first two with 100 children each, all with representative wrapping text. */
export function tabSeed(): ReturnType<typeof datedSeed> {
  const seed = datedSeed(100)
  for (const [root, prefix, label] of [
    [0, 'branch', 'Branch'],
    [1, 'second', 'Second'],
  ] as const) {
    seed.document.roots[root]!.children = Array.from({ length: 100 }, (_, index) => ({
      id: `${prefix}-${index}`,
      text: `${label} item ${index} ${'Review the synthetic branch details. '.repeat(index % 3 === 0 ? 5 : 1)}`,
      children: [],
    }))
  }
  const view = {
    expandedIds: [],
    workspaceTabs: {
      active: 0,
      list: [
        {},
        { location: { currentParentId: seed.document.roots[0]!.id, selectedNodeId: 'branch-0' } },
        { location: { currentParentId: seed.document.roots[1]!.id, selectedNodeId: 'second-0' } },
      ],
    },
  }
  return { ...seed, version: 7, view }
}

export const activeTab = (window: Page): Promise<number> =>
  window
    .locator('.workspace-tab')
    .evaluateAll((tabs) => tabs.findIndex((tab) => tab.classList.contains('workspace-tab-active')))

/** Visits the saved tabs of `tabPlaces` from a window launched at the top level of `tabSeed`; the last stays active. */
export async function openPlaceTabs(window: Page): Promise<void> {
  await expect(window.getByRole('textbox', { name: 'Node 1', exact: true })).toBeFocused()
  for (const [query, id] of [
    ['Branch item 0', 'branch-0'],
    ['Second item 0', 'second-0'],
  ] as const) {
    await window.keyboard.press('Meta+t')
    await window.getByRole('searchbox', { name: 'Search query' }).fill(query)
    await window.locator(`[data-result-id="${id}"] [role="option"]`).last().click()
    await expect(window.locator(`.node-row[data-node-id="${id}"]`)).toBeVisible()
  }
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
