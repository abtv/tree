// @editing-modes: independent
import type { Page } from '@playwright/test'
import { test, expect, launchTree, seedDocument } from './fixtures'

// The window has one main view (PRODUCT.md §27). App.archive-view.test.tsx and use-workspace-sidebar.test.tsx own the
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
    location: { currentParentId: 'a', selectedNodeId: 'a1' },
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
  // Native menu accelerators and the absence of tab menu items need the real Electron menu.
  test(
    'opens Search with Cmd+F alone, ignores the former search and tab shortcuts and opens results in place',
    { tag: ['@input', '@boundary'] },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, seed)
      const { app, window } = await launchTree(userDataDir, { vimPreference: false })
      const popup = window.getByRole('dialog', { name: 'Search', exact: true })
      const input = popup.getByRole('searchbox')
      const parent = window.getByRole('textbox', { name: 'Current parent', exact: true })
      const first = window.getByRole('textbox', { name: 'Node 1', exact: true })
      const menus = () =>
        app.evaluate(({ Menu }) => {
          const items = Menu.getApplicationMenu()?.items ?? []
          const submenu = (label: string) => items.find((entry) => entry.label === label)?.submenu?.items ?? []
          const sidebar = submenu('View').find((entry) => entry.label.endsWith(' Sidebar'))
          return {
            window: submenu('Window').map((entry) => entry.label),
            sidebar: sidebar && { label: sidebar.label, enabled: sidebar.enabled },
          }
        })

      // The window has no tabs, so the Window menu holds no tab items, only the pane focus items. Nothing is marked, so
      // the marks pane is hidden and View offers Show Sidebar.
      expect(await menus()).toEqual({
        window: ['Focus Previous Pane', 'Focus Next Pane', '', 'Float on Top'],
        sidebar: { label: 'Show Sidebar', enabled: true },
      })

      // The former shortcuts open nothing and leave the note text unchanged; Option would otherwise type `ƒ`. The pane
      // focus keys do nothing either while the pane is hidden.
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
        'Meta+Shift+BracketLeft',
        'Meta+Shift+BracketRight',
        'Control+Tab',
        'Control+Shift+Tab',
      ]) {
        await window.keyboard.press(shortcut)

        await expect(popup, shortcut).toHaveCount(0)
        await expect(first, shortcut).toBeFocused()
        await expect(first, shortcut).toHaveValue('Alpha one')
        await expect(parent, shortcut).toHaveValue('Alpha')
        await expect(window.locator('.marks-pane'), shortcut).toHaveCount(0)
      }
      expect(app.process().exitCode).toBeNull()

      await window.keyboard.press('Meta+f')

      await expect(input).toBeFocused()
      await expect(popup.getByRole('option')).toHaveText(['Top level', 'Archive'])

      // `Cmd+W` changes nothing, so an open Search stays open.
      await window.keyboard.press('Meta+w')

      await expect(input).toBeFocused()
      await window.keyboard.press('Escape')
      await expect(first).toBeFocused()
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
