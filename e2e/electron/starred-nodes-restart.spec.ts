// @editing-modes: independent
import type { Page } from '@playwright/test'
import { test, expect, launchTree, seedDocument, closeApp, node } from './fixtures'

// A star is a document flag written through the ordinary save and read at startup, and the command panel runs the
// command the same way in either editing mode; no asserted Search or saved result depends on the mode. One run
// therefore toggles it on and off across real restarts.
test.describe('Starred nodes', { tag: ['@linux', '@boundary'] }, () => {
  // @requirement PRODUCT.md §2.6
  // @requirement PRODUCT.md §20.14
  // @requirement PRODUCT.md §20.14.5
  test('keep their flag and Search entry across restarts until toggled off', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'alpha', text: 'Alpha', children: [] },
          { id: 'zulu', text: 'Zulu', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'alpha' },
    })
    const command = async (window: Page, name: string): Promise<void> => {
      await window.keyboard.press('Meta+Shift+p')
      await window.getByRole('combobox', { name: 'Command' }).fill(name)
      await window.keyboard.press('Enter')
      await expect(window.locator('.command-panel')).toHaveCount(0)
    }
    const enterControl = (window: Page, id: string) =>
      window.locator(`.node-row[data-node-id="${id}"] .node-enter-control`)
    const first = await launchTree(userDataDir)
    await node(first.window, 1).focus()
    await command(first.window, 'toggle-star-node')
    await expect(enterControl(first.window, 'alpha')).toHaveAttribute('data-starred', 'true')
    await closeApp(first.app)

    const second = await launchTree(userDataDir)
    await expect(enterControl(second.window, 'alpha')).toHaveAttribute('data-starred', 'true')
    await expect(enterControl(second.window, 'zulu')).not.toHaveAttribute('data-starred', 'true')
    await second.window.keyboard.press('Meta+f')
    const popup = second.window.getByRole('dialog', { name: 'Search' })
    const heading = popup.locator('.node-search-results-heading')
    const notes = popup.locator('.recent-node-entry:not([data-search-destination])')
    await expect(heading.locator('> span')).toHaveText('Destinations')
    // The empty query lists the starred note only.
    await expect(popup.getByText('Starred', { exact: true })).toBeVisible()
    await expect(notes.locator('.recent-node-text')).toHaveText(['Alpha'])
    const headingBox = await heading.boundingBox()
    await popup.getByRole('searchbox').fill('l')
    // Top level matches alongside both notes, so the heading keeps its position.
    await expect(heading.locator('> span')).toHaveText('Destinations')
    expect(await heading.boundingBox()).toEqual(headingBox)
    // Results rank the starred note ahead of the ordinary match.
    await expect(popup.locator('.recent-node-text')).toHaveText(['Top level', 'Alpha', 'Zulu'])
    await popup.getByRole('searchbox').fill('e')
    await expect(popup.locator('.recent-node-text')).toHaveText(['Top level', 'Archive'])
    // The uppercase A matches both the destination and the starred note.
    await popup.getByRole('searchbox').fill('A')
    await expect(popup.locator('.recent-node-text')).toHaveText(['Archive', 'Alpha'])
    await popup.getByRole('searchbox').fill('')
    await expect(notes.locator('.recent-node-text')).toHaveText(['Alpha'])
    await second.window.keyboard.press('Escape')
    await node(second.window, 1).focus()
    await command(second.window, 'toggle-star-node')
    await expect(enterControl(second.window, 'alpha')).not.toHaveAttribute('data-starred', 'true')
    await closeApp(second.app)

    const third = await launchTree(userDataDir)
    await third.window.keyboard.press('Meta+f')
    await expect(third.window.getByRole('dialog', { name: 'Search' }).getByRole('option')).toHaveText([
      'Top level',
      'Archive',
    ])
  })
})
