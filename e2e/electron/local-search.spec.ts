// @editing-modes: both
import {
  test,
  expect,
  launchTree,
  seedDocument,
  setCursor,
  clickApplicationMenuItem,
  clickApplicationMenuQuit,
  describeForEachEditingMode,
  readPersisted,
} from './fixtures'
import { controlPostedTasksWithClock } from '../search-clock'

// editor-search.test.ts and editor-search-folds.property.test.ts own match navigation and the folds search opens and
// closes; App.local-search.test.tsx checks Find through the real App and store.
// find-viewport.browser.test.tsx owns oversized matches and the double-click through Find dismissal.
// Keep native menu dispatch, pending renderer work, input-method composition and quit with Find open.
describeForEachEditingMode('Local search', ({ mode }) => {
  // @requirement PRODUCT.md §20.2.26
  test(
    'finds individual matches and keeps global node search separate',
    { tag: '@boundary' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'one', text: 'apple apple', children: [] },
            { id: 'two', text: 'apple', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'one' },
      })
      const { window, app } = await launchTree(userDataDir)

      await window.keyboard.press('Meta+f')
      const prompt = window.getByRole('textbox', { name: 'Search', exact: true })
      await expect(prompt).toBeFocused()
      await expect(prompt).toHaveAttribute('placeholder', 'Find')
      if (mode === 'vim') {
        await expect(window.locator('.local-search-panel')).toHaveCount(0)
        await expect(window.locator('.status-bar').getByRole('textbox', { name: 'Search' })).toBeFocused()
        await prompt.fill('apple')
        await window.keyboard.press('Enter')
        await expect(window.locator('.node-input:focus')).toHaveCount(1)
        await window.keyboard.press('Meta+g')
        await expect(window.locator('.search-count')).toHaveText('3 / 3')
        await window.keyboard.press('Meta+Shift+g')
        await expect(window.locator('.search-count')).toHaveText('2 / 3')
        // The first Escape leaves Insert; Escape in Normal then hides the search feedback.
        await window.keyboard.press('Escape')
        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
        await window.keyboard.press('Escape')
        await expect(window.locator('.search-count')).toHaveCount(0)
        await window.keyboard.press('Meta+;')
        await expect(window.getByRole('dialog', { name: 'Search', exact: true })).toBeVisible()
        await expect(window.getByRole('searchbox')).toBeFocused()
        return
      }
      const panel = window.locator('.local-search-panel')
      for (const name of ['Previous match', 'Next match', 'Close search']) {
        const button = window.getByRole('button', { name, exact: true })
        await button.hover()
        await expect(button.locator('.search-tooltip')).toBeVisible()
        await expect(button.locator('.search-tooltip')).toHaveText(name)
      }
      await prompt.hover()
      await expect(window.locator('.search-tooltip:visible')).toHaveCount(0)
      await prompt.press('Tab')
      await expect(
        window.getByRole('button', { name: 'Previous match', exact: true }).locator('.search-tooltip'),
      ).toBeVisible()
      await window.keyboard.press('Shift+Tab')
      const panelBounds = await panel.boundingBox()
      const footerBounds = await window.locator('.status-bar').boundingBox()
      expect(panelBounds!.y + panelBounds!.height).toBeLessThan(footerBounds!.y)
      await prompt.fill('apple')

      await expect(window.locator('.search-count')).toHaveText('3')
      await window.keyboard.press('Enter')

      await expect(window.locator('.search-count')).toHaveText('2 / 3')
      await expect(prompt).toHaveValue('apple')

      await window.locator('.node-row .node-enter-control').first().click({ button: 'right' })
      const menu = window.getByRole('menu', { name: 'Branch actions' })
      await expect(menu).toBeVisible()
      await window.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)
      await expect(window.locator('.search-count')).toHaveText('2 / 3')
      await window.getByRole('button', { name: 'Next match', exact: true }).focus()
      await window.keyboard.press('Space')
      await expect(window.locator('.search-count')).toHaveText('3 / 3')
      await window.keyboard.press('Meta+Shift+g')
      await expect(window.locator('.search-count')).toHaveText('2 / 3')
      await window.keyboard.press('Meta+g')
      await expect(window.locator('.search-count')).toHaveText('3 / 3')
      await window.keyboard.press('Meta+Shift+g')
      await expect(window.locator('.search-count')).toHaveText('2 / 3')
      await window.getByRole('button', { name: 'Next match', exact: true }).click()
      await expect(window.locator('.search-count')).toHaveText('3 / 3')
      await window.getByRole('button', { name: 'Close search', exact: true }).click()
      await expect(window.locator('.search-count')).toHaveCount(0)

      await window.keyboard.press('Meta+;')
      await expect(window.getByRole('dialog', { name: 'Search', exact: true })).toBeVisible()
      await expect(window.getByRole('searchbox')).toBeFocused()
      await window.evaluate(() => {
        const remove = (
          window as unknown as { treeApi: import('../../src/shared/ipc').TreeApi }
        ).treeApi.onFindMenuCommand?.(() => {
          document.body.setAttribute('data-find-menu-received', 'true')
          remove?.()
        })
      })
      await clickApplicationMenuItem(app, 'Edit', 'Find Next')
      await expect(window.locator('body')).toHaveAttribute('data-find-menu-received', 'true')
      await expect(window.getByRole('searchbox')).toBeFocused()
      await expect(window.locator('.search-count')).toHaveCount(0)
      await window.keyboard.press('Escape')

      await clickApplicationMenuItem(app, 'Edit', 'Find in Current View…')
      await expect(prompt).toBeFocused()
      await window.keyboard.press('Shift+Enter')
      await expect(window.locator('.search-count')).toHaveText('2 / 3')
      await expect(prompt).toBeFocused()
      await clickApplicationMenuItem(app, 'Edit', 'Find Next')
      await expect(window.locator('.search-count')).toHaveText('3 / 3')

      // A query typed past every match and back continues from the current match, and repeated Enter keeps Find
      // focused while it wraps.
      await window.keyboard.press('Meta+f')
      await prompt.press('End')
      await prompt.pressSequentially('xyz')
      await expect(prompt).toHaveValue('applexyz')
      await expect(window.locator('.search-count')).toHaveText('0')
      for (let index = 0; index < 3; index++) await prompt.press('Backspace')
      for (const position of ['1 / 3', '2 / 3']) {
        await window.keyboard.press('Enter')
        await expect(window.locator('.search-count')).toHaveText(position)
        await expect(prompt).toBeFocused()
      }

      // Escape hides Find and returns to the editor at the last match, where typing continues.
      await window.keyboard.press('Escape')

      const editor = window.getByRole('textbox', { name: 'Node 1', exact: true })
      await expect(panel).toHaveCount(0)
      await expect(editor).toBeFocused()
      await window.keyboard.type('Z')
      await expect(editor).toHaveText('apple Zapple')

      await window.keyboard.press('Meta+f')
      await prompt.click()
      await prompt.fill('absent')
      await expect(window.locator('.search-count')).toHaveText('0')
      await window.keyboard.press('Escape')
      await expect(panel).toHaveCount(0)
    },
  )
})

test.describe('Manual selection during a Find repeat', () => {
  test.use({ editingMode: 'standard' })
  for (const input of ['selection', 'composition'] as const) {
    test(`retains a newer native ${input} in its original editor`, async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'one', text: 'aにb', children: [] },
            { id: 'two', text: 'needle', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'one' },
      })
      const { window } = await launchTree(userDataDir)
      await window.keyboard.press('Meta+f')
      await window.getByRole('textbox', { name: 'Search', exact: true }).fill('needle')
      await window.keyboard.press('Enter')
      await expect(window.locator('.search-count')).toHaveText('1 / 1')
      await window.keyboard.press('Escape')
      const origin = window.getByRole('textbox', { name: 'Node 1', exact: true })
      await origin.click()
      await setCursor(origin, 1)
      if (input === 'composition') await window.keyboard.press('Shift+ArrowRight')
      await window.clock.install()
      await window.clock.pauseAt(new Date(Date.now() + 1000))
      await controlPostedTasksWithClock(window)

      await window.keyboard.press('Meta+g')
      if (input === 'selection') {
        await window.keyboard.press('Shift+ArrowRight')
        await window.clock.runFor(1000)
        await expect(origin).toHaveJSProperty('selectionStart', 1)
        await expect(origin).toHaveJSProperty('selectionEnd', 2)
      } else {
        const session = await window.context().newCDPSession(window)
        await session.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 })
        await window.clock.runFor(1000)
        await session.send('Input.insertText', { text: '日本' })
        await session.detach()
        await expect(origin).toHaveValue('a日本b')
      }
      await expect(origin).toBeFocused()
    })
  }
})

test.describe('Local search standard editing', () => {
  test.use({ editingMode: 'standard' })

  // The save leaves search-opened folds out by the store rule in editor-search.test.ts; the editing mode only
  // decides whether Find or the editor holds focus while it stays open, so the real menu quit, file and restart
  // run once.
  // @requirement PRODUCT.md §20.2.31
  test(
    'does not save search-opened branches outside the selected path when quitting with Find open',
    { tag: '@boundary' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'start', text: 'start', children: [] },
            { id: 'x', text: 'first branch', children: [{ id: 'x1', text: 'needle one', children: [] }] },
            { id: 'y', text: 'second branch', children: [{ id: 'y1', text: 'needle two', children: [] }] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'start' },
      })
      const { app, window } = await launchTree(userDataDir)
      await window.keyboard.press('Meta+f')
      await window.getByRole('textbox', { name: 'Search', exact: true }).fill('needle')
      await window.keyboard.press('Enter')
      await expect(window.locator('[data-node-id="x1"] .search-match-current')).toBeVisible()
      await window.keyboard.press('Meta+g')

      await expect(window.locator('[data-node-id="y1"] .search-match-current')).toBeVisible()
      await expect(window.locator('[data-node-id="x1"]')).toBeVisible()

      const closed = new Promise<void>((resolve) => app.once('close', resolve))
      await clickApplicationMenuQuit(app)
      await closed

      // Saved as if Find had closed: only the folds showing the selected match remain.
      expect(readPersisted(userDataDir).view?.expandedIds).toEqual(['y'])

      const reopened = await launchTree(userDataDir)

      await expect(reopened.window.locator('[data-node-id="y1"]')).toBeVisible()
      await expect(reopened.window.locator('[data-node-id="x1"]')).toHaveCount(0)
    },
  )

  // @requirement PRODUCT.md §20.2.31
  test(
    'keeps search-opened branches after a text click while Vim is enabled and disabled',
    {
      tag: '@boundary',
    },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'start', text: 'start', children: [] },
            { id: 'x', text: 'first branch', children: [{ id: 'x1', text: 'needle one', children: [] }] },
            { id: 'y', text: 'second branch', children: [{ id: 'y1', text: 'needle two', children: [] }] },
            { id: 'after', text: 'after row', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'start' },
      })
      const { app, window } = await launchTree(userDataDir)
      await window.keyboard.press('Meta+f')
      await window.getByRole('textbox', { name: 'Search', exact: true }).fill('needle')
      await window.keyboard.press('Enter')
      await expect(window.locator('.search-count')).toHaveText('1 / 2')
      await window.keyboard.press('Meta+g')
      await expect(window.locator('.search-count')).toHaveText('2 / 2')
      const after = window.locator('.node-row[data-node-id="after"] .node-input')
      await after.click()
      await expect(window.locator('.local-search-panel')).toHaveCount(0)

      await clickApplicationMenuItem(app, 'Edit', 'Vim Editing')
      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      await clickApplicationMenuItem(app, 'Edit', 'Vim Editing')

      await expect(window.getByLabel('Vim mode')).toHaveCount(0)
      await expect(window.locator('[data-node-id="x1"]')).toBeVisible()
      await expect(window.locator('[data-node-id="y1"]')).toBeVisible()
      await expect(after).toBeFocused()
    },
  )
})

test.describe('Local search Vim modes', () => {
  test.use({ editingMode: 'vim' })

  // @requirement PRODUCT.md §20.2.26
  // Exercise both document capture and the native Edit menu while the same input keeps focus.
  test('cancels a Vim cut on Find navigation', { tag: '@boundary' }, async ({ userDataDir }, testInfo) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'one', text: 'alpha beta alpha', children: [] },
          { id: 'two', text: 'next row', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const first = window.getByRole('textbox', { name: 'Node 1', exact: true })
    await first.focus()
    await window.keyboard.press('d')
    await window.keyboard.press('Meta+g')
    await window.keyboard.press('d')
    await expect(first).toHaveValue('alpha beta alpha')
    await window.keyboard.press('Escape')
    await window.keyboard.press('/')
    await window.getByRole('textbox', { name: 'Search', exact: true }).fill('alpha')
    await window.keyboard.press('Enter')
    await expect(window.locator('.search-count')).toHaveText('2 / 2')

    await window.keyboard.type('2d')
    await clickApplicationMenuItem(app, 'Edit', 'Find Previous')
    await expect(window.locator('.search-count')).toHaveText('1 / 2')
    await window.keyboard.press('d')

    await expect(first).toBeFocused()
    await expect(first).toHaveText('alpha beta alpha')
    await expect(window.locator('.node-row')).toHaveCount(2)
    await window.screenshot({ path: testInfo.outputPath('find-cancels-cut.png') })

    await window.keyboard.press('Escape')
    await window.keyboard.press('/')
    await window.getByRole('textbox', { name: 'Search', exact: true }).fill('missing')
    await window.keyboard.press('Enter')
    await expect(window.locator('.search-count')).toHaveText('0')
    await window.keyboard.type('0vll2')

    await window.keyboard.press('Meta+g')

    await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
    await expect(first).toBeFocused()
    await window.screenshot({ path: testInfo.outputPath('find-keeps-visual.png') })
  })

  test('keeps newer Replace input when a confirmed Find is still pending', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'one', text: 'alpha needle', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await window.keyboard.type('lRZ')
    await window.keyboard.press('Meta+f')
    await window.getByRole('textbox', { name: 'Search', exact: true }).fill('needle')
    await expect(window.locator('.search-count')).toHaveText('1')
    await window.clock.install()
    await window.clock.pauseAt(new Date(Date.now() + 1000))
    await controlPostedTasksWithClock(window)

    await window.keyboard.press('Enter')
    await window.keyboard.type('Q')
    await window.clock.runFor(1000)

    await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')
    await window.keyboard.press('Escape')
    await expect(window.getByRole('textbox', { name: 'Node 1', exact: true })).toHaveText('aZQha needle')
  })

  test('returns a no-match menu repeat to the Replace caret', { tag: '@boundary' }, async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'one', text: 'alpha apple', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const editor = window.getByRole('textbox', { name: 'Node 1', exact: true })
    await window.keyboard.type('lRZ')
    await window.keyboard.press('Meta+f')
    await window.getByRole('textbox', { name: 'Search', exact: true }).fill('missing')
    await expect(window.locator('.search-count')).toHaveText('0')

    await clickApplicationMenuItem(app, 'Edit', 'Find Next')
    await expect(editor).toBeFocused()
    await window.keyboard.press('Meta+Shift+g')
    await window.keyboard.type('Q')
    await window.keyboard.press('Escape')

    await expect(editor).toHaveValue('aZQha apple')
    await window.keyboard.press('Meta+z')
    await expect(editor).toHaveValue('aZpha apple')
  })

  // @requirement PRODUCT.md §20.2.26
  test(
    'returns focus to the editor when disabling Vim closes Find entry',
    { tag: '@boundary' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'start', text: 'start', children: [] },
            { id: 'one', text: 'apple one', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'start' },
      })
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
      await window.keyboard.press('/')
      const prompt = window.getByRole('textbox', { name: 'Search', exact: true })
      await prompt.fill('apple')
      await expect(window.locator('.search-count')).toHaveText('1')
      await expect(prompt).toBeFocused()

      await clickApplicationMenuItem(app, 'Edit', 'Vim Editing')

      await expect(window.getByLabel('Vim mode')).toHaveCount(0)
      await expect(prompt).toHaveCount(0)
      const start = window.getByRole('textbox', { name: 'Node 1', exact: true })
      await expect(start).toBeFocused()

      await window.keyboard.type('Q')

      await expect(start).toContainText('Q')
    },
  )
})
