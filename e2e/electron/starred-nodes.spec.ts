// @editing-modes: vim
import {
  agendaDay,
  test,
  expect,
  launchTree,
  seedDocument,
  setAgendaToday,
  setMainWindowBounds,
  showView,
} from './fixtures'

// The star command's saved flag across restarts runs with the mark in marked-nodes.spec.ts.
test.describe('Star presentation', { tag: '@render' }, () => {
  test.use({ editingMode: 'vim' })

  for (const appearance of ['light', 'dark', 'gray'] as const) {
    // @requirement PRODUCT.md §2.6
    // @requirement PRODUCT.md §20.14.2
    test(`keeps stars clear through focus, heading, Search and Agenda in ${appearance}`, async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        version: 8,
        document: {
          roots: [
            {
              id: 'standup',
              text: '#standup',
              starred: true,
              children: [{ id: 'child', text: '2026-10-08 Meeting notes\nSecond line', starred: true, children: [] }],
            },
            { id: 'leaf', text: '2026-10-08 Planning', starred: true, children: [] },
            { id: 'plain', text: 'Regular node', children: [] },
          ],
          agendaDays: [agendaDay('2026-10-08', [{ id: 'calendar', text: 'Calendar note\nSecond line', children: [] }])],
        },
        location: { currentParentId: null, selectedNodeId: 'standup' },
      })
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
      await setMainWindowBounds(app, { width: 700, height: 600 })
      await window.evaluate((value) => globalThis.window.treeApi.setAppearance(value), appearance)
      await window.emulateMedia({ colorScheme: appearance === 'dark' ? 'dark' : 'light' })
      await expect(window.locator('html')).toHaveAttribute('data-appearance', appearance)
      await setAgendaToday(window)
      await window.reload()
      await expect(window.getByRole('textbox', { name: 'Node 1', exact: true })).toBeVisible()
      const parent = window.locator('.node-row[data-node-id="standup"]')
      const leaf = window.locator('.node-row[data-node-id="leaf"]')
      const markerColor = async () =>
        parent
          .locator('.node-enter-control')
          .evaluate((element) => getComputedStyle(element, '::before').backgroundColor)
      const focusedColor = await markerColor()
      const treeStar = await parent.locator('.node-enter-control').evaluate((element) => {
        const style = getComputedStyle(element, '::before')
        return { width: Number.parseFloat(style.width), height: Number.parseFloat(style.height) }
      })

      await expect(parent.locator('.node-focus-marker')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(window).toHaveScreenshot(`star-tree-${appearance}.png`)
      await leaf.locator('.node-input').focus()
      await expect(leaf.locator('.node-focus-marker')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      expect(await markerColor()).not.toBe(focusedColor)
      await window.locator('.node-row[data-node-id="plain"] .node-input').focus()
      await expect(window.locator('.node-row[data-node-id="plain"] .node-focus-marker')).not.toHaveCSS(
        'background-color',
        'rgba(0, 0, 0, 0)',
      )

      await parent.getByRole('button', { name: 'Enter node 1', exact: true }).click()
      await expect(window.getByRole('textbox', { name: 'Current parent', exact: true })).toBeVisible()
      await expect(window).toHaveScreenshot(`star-heading-${appearance}.png`)

      await window.keyboard.press('Meta+;')
      const popup = window.getByRole('dialog', { name: 'Search' })
      const starredRows = popup.locator('.recent-node-entry:not([data-search-destination])')
      await expect(starredRows.locator('.recent-node-row')).toHaveCount(3)
      const alignment = await starredRows.locator('.recent-node-title-line').evaluateAll((rows) =>
        rows.map((row) => {
          const star = row.querySelector('.node-star')!.getBoundingClientRect()
          const text = row.querySelector('.recent-node-text')!
          const range = document.createRange()
          range.selectNodeContents(text)
          const firstLine = range.getClientRects()[0]!
          return {
            difference: Math.abs(star.y + star.height / 2 - firstLine.y - firstLine.height / 2),
            width: star.width,
            height: star.height,
          }
        }),
      )
      expect(alignment.every(({ difference }) => difference <= 3)).toBe(true)
      // A Search star has the size of the Tree row's star.
      expect(alignment.map(({ width, height }) => ({ width, height }))).toEqual([treeStar, treeStar, treeStar])
      expect(
        await starredRows.evaluateAll((entries) => entries.map((entry) => getComputedStyle(entry, '::before').content)),
      ).toEqual(['none', 'none', 'none'])
      await expect(popup.getByLabel('Result position')).toHaveText('1 / 5')
      await expect(popup).toHaveScreenshot(`star-search-${appearance}.png`)
      await window.keyboard.press('Escape')

      await showView(app, 'agenda')
      const agendaNode = window.locator('.node-row[data-node-id="calendar"]')
      await agendaNode.locator('.node-input').click()
      await expect(agendaNode.locator('.node-input')).toBeFocused()
      for (const key of ['Space', 't', 's']) await window.keyboard.press(key)
      await expect(agendaNode.locator('.node-enter-control')).toHaveAttribute('data-starred', 'true')
      await expect(agendaNode.locator('.node-focus-marker')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(window).toHaveScreenshot(`star-agenda-${appearance}.png`)
    })
  }
})

test.describe('Star command with a pending Vim replacement', () => {
  test.use({ editingMode: 'vim' })

  // @requirement PRODUCT.md §2.6
  test('finishes replacement before the separate star history entry', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'alpha', text: 'Alpha', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'alpha' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await window.keyboard.press('R')
    await window.keyboard.type('Z')
    await window.keyboard.press('Meta+Shift+p')
    await window.getByRole('combobox', { name: 'Command' }).fill('toggle-star-node')
    await window.keyboard.press('Enter')
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
    await window.keyboard.press('u')
    await expect(window.getByRole('textbox', { name: 'Node 1', exact: true })).toHaveValue('Zlpha')
    await window.keyboard.press('u')
    await expect(window.getByRole('textbox', { name: 'Node 1', exact: true })).toHaveValue('Alpha')
  })
})
