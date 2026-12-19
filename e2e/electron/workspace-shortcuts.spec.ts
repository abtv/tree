// @editing-modes: independent
import type { Page } from '@playwright/test'
import { test, expect, launchTree, seedDocument } from './fixtures'

// The window has one main view (PRODUCT.md §27). App.archive-view.test.tsx and use-inert-close-shortcut.test.tsx own the
// renderer key rules; this file keeps the real Electron menu and trusted keys.
test.describe('Workspace shortcuts', () => {
  const seed = {
    document: {
      roots: [
        {
          id: 'a',
          text: 'Alpha',
          children: [
            { id: 'a1', text: 'Alpha one', children: [] },
            { id: 'a2', text: 'Alpha two', children: [] },
          ],
        },
        { id: 'b', text: 'Beta', children: [{ id: 'b1', text: 'Beta one', children: [] }] },
      ],
    },
    // The second child can move with Tab or Shift+Tab, so a former shortcut that acted as Tab would show.
    location: { currentParentId: 'a', selectedNodeId: 'a2' },
  }

  async function visitSearch(window: Page, result: string): Promise<void> {
    await window.keyboard.press('Meta+f')
    const popup = window.getByRole('dialog', { name: 'Search', exact: true })
    if (result !== 'Top level') await popup.getByRole('searchbox').fill(result)
    await popup.getByRole('option', { name: result, exact: true }).click()
  }

  // @requirement PRODUCT.md §20.14
  // @requirement PRODUCT.md §20.14.5
  // @requirement PRODUCT.md §20.14.7
  // @requirement PRODUCT.md §27
  // Native menu accelerators and the absence of tab, sidebar and pane menu items need the real Electron menu.
  test(
    'opens Search with Cmd+F alone, ignores the former search, tab and sidebar shortcuts and opens results in place',
    { tag: ['@input', '@boundary'] },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, seed)
      const { app, window } = await launchTree(userDataDir, { vimPreference: false })
      const popup = window.getByRole('dialog', { name: 'Search', exact: true })
      const input = popup.getByRole('searchbox')
      const parent = window.getByRole('textbox', { name: 'Current parent', exact: true })
      const first = window.getByRole('textbox', { name: 'Node 1', exact: true })
      const second = window.getByRole('textbox', { name: 'Node 2', exact: true })
      const secondRow = window.locator('[data-node-id="a2"]')
      const menus = () =>
        app.evaluate(({ Menu }) => {
          const items = Menu.getApplicationMenu()?.items ?? []
          const submenu = (label: string) => items.find((entry) => entry.label === label)?.submenu?.items ?? []
          return {
            window: submenu('Window').map((entry) => entry.label),
            removed: items
              .flatMap((menu) => menu.submenu?.items ?? [])
              .map((entry) => entry.label)
              .filter((label) => /\b(Sidebar|Pane)\b/.test(label)),
          }
        })

      // The window has no tabs, sidebar or panes, so no menu offers them.
      expect(await menus()).toEqual({ window: ['Float on Top'], removed: [] })
      await expect(second).toBeFocused()
      const depth = (await secondRow.getAttribute('data-depth'))!

      // The former shortcuts open nothing and leave the notes unchanged; Option would otherwise type `ƒ`.
      for (const shortcut of [
        'Meta+t',
        'Meta+;',
        'Shift+Meta+f',
        'Alt+Meta+f',
        'Meta+g',
        'Shift+Meta+g',
        'Meta+1',
        'Meta+9',
        'Meta+w',
        'Control+Meta+s',
        'Meta+Shift+BracketLeft',
        'Meta+Shift+BracketRight',
        'Control+Tab',
        'Control+Shift+Tab',
      ]) {
        await window.keyboard.press(shortcut)

        await expect(popup, shortcut).toHaveCount(0)
        await expect(second, shortcut).toBeFocused()
        await expect(second, shortcut).toHaveValue('Alpha two')
        await expect(first, shortcut).toHaveValue('Alpha one')
        await expect(secondRow, shortcut).toHaveAttribute('data-depth', depth)
        await expect(parent, shortcut).toHaveValue('Alpha')
      }
      expect(app.process().exitCode).toBeNull()

      // Plain Tab does move this row, so the unchanged depth above is meaningful.
      await window.keyboard.press('Tab')
      await expect(secondRow).not.toHaveAttribute('data-depth', depth)
      await window.keyboard.press('Shift+Tab')
      await expect(secondRow).toHaveAttribute('data-depth', depth)

      await window.keyboard.press('Meta+f')

      await expect(input).toBeFocused()
      await expect(popup.getByRole('option')).toHaveText(['Top level', 'Archive'])

      // `Cmd+W` changes nothing, so an open Search stays open.
      await window.keyboard.press('Meta+w')

      await expect(input).toBeFocused()
      await window.keyboard.press('Escape')
      await expect(second).toBeFocused()
      await expect(parent).toHaveValue('Alpha')

      await visitSearch(window, 'Beta one')

      await expect(parent).toHaveValue('Beta')
      await expect(first).toBeFocused()
      await expect(first).toHaveValue('Beta one')

      await visitSearch(window, 'Top level')

      await expect(parent).toHaveCount(0)
      await expect(window.locator('[data-node-id="b"] .node-input')).toBeFocused()
    },
  )
})
