// @editing-modes: independent
import {
  test,
  expect,
  launchTree,
  seedDocument,
  closeApp,
  readPersisted,
  setMainWindowBounds,
  setCursor,
} from './fixtures'

const roots = [
  { id: 'meet', text: 'Meet Alex   and Top  Bob today', children: [] },
  { id: 'tree', text: 'Tree project', children: [{ id: 'vim', text: 'alex needs Vim', children: [] }] },
  {
    id: 'telegram',
    text: 'Telegram',
    children: [{ id: 'team', text: 'team', children: [{ id: 'reviews', text: 'ALEX reviews code', children: [] }] }],
  },
]

// editor-store-keywords.test.ts owns the phrase rules, App.keywords.test.tsx the status message on each command path
// and application-commands.test.ts its wording. This spec keeps the real keyboard and panel paths, the status bar,
// plain text after marking, Search without keyword rows, the restart and the completion styling.
test.describe('Vim editing only: keywords', { tag: ['@boundary', '@render'] }, () => {
  test.use({ editingMode: 'vim' })

  // @requirement PRODUCT.md §20.16
  // @requirement PRODUCT.md §20.16.1
  // @requirement PRODUCT.md §20.16.5
  // @requirement PRODUCT.md §20.2.32
  test('marks and unmarks keywords with a status message, keeps the text plain and keeps them after a restart', async ({
    userDataDir,
  }) => {
    seedDocument(userDataDir, { document: { roots }, location: { currentParentId: null, selectedNodeId: 'meet' } })
    const first = await launchTree(userDataDir, { initialMode: 'normal' })
    const { window } = first
    await setMainWindowBounds(first.app, { width: 700, height: 500 })
    const meet = window.locator('.node-row[data-node-id="meet"] .node-input')
    const status = window.locator('.command-error[role="status"]')

    await setCursor(meet, 6)
    for (const key of ['Space', 't', 'k']) await window.keyboard.press(key)
    await expect(status).toHaveText('Added keyword “Alex”.')

    // The Leader key clears the message, so each toggle shows its own.
    for (const key of ['Space', 't', 'k']) await window.keyboard.press(key)
    await expect(status).toHaveText('Removed keyword “Alex”.')
    for (const key of ['Space', 't', 'k']) await window.keyboard.press(key)
    await expect(status).toHaveText('Added keyword “Alex”.')

    // Character Visual over `Top  B` marks the whole words `Top  Bob`, stored with one space.
    await setCursor(meet, 16)
    await window.keyboard.press('v')
    for (let step = 0; step < 5; step += 1) await window.keyboard.press('l')
    for (const key of ['Space', 't', 'k']) await window.keyboard.press(key)
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
    await expect(status).toHaveText('Added keyword “Top Bob”.')
    await expect(meet).toHaveText('Meet Alex   and Top  Bob today')

    // Marked words keep the ordinary text style; the message leaves the status bar on its own.
    await expect(meet.locator('strong, b, [class*="keyword"]')).toHaveCount(0)
    await expect(status).toHaveCount(0)
    await expect(window).toHaveScreenshot('keywords-tree.png')

    // Search lists the notes that mention a keyword, never the keyword itself.
    for (const key of ['Space', 's']) await window.keyboard.press(key)
    const search = window.getByRole('dialog', { name: 'Search' })
    await search.getByRole('searchbox', { name: 'Search query' }).fill('alex')
    await expect(search.getByRole('option')).toHaveCount(3)
    await expect(search.getByRole('img', { name: 'Keyword' })).toHaveCount(0)
    await window.keyboard.press('Escape')
    await expect(search).toHaveCount(0)

    await closeApp(first.app)

    const saved = readPersisted(userDataDir) as { version: number; document: { keywords?: string[] } }
    expect(saved.version).toBe(7)
    expect(saved.document.keywords).toEqual(['Alex', 'Top Bob'])

    const second = await launchTree(userDataDir, { initialMode: 'normal' })
    const plan = second.window.locator('.node-row[data-node-id="tree"] .node-input')
    await setCursor(plan, 0)
    await second.window.keyboard.press('A')
    await second.window.keyboard.type(' al')
    const popup = second.window.getByRole('listbox', { name: 'Keyword suggestions' })
    await expect(popup.getByRole('option')).toHaveCount(1)
    await second.window.keyboard.press('Enter')
    await expect(plan).toHaveText('Tree project Alex')
    await expect(plan.locator('strong, b, [class*="keyword"]')).toHaveCount(0)
  })

  // The panel takes focus from the editor and restores it before the command reads the Visual range.
  // App.application-commands.test.tsx compares the panel with Leader in each mode.
  // @requirement PRODUCT.md §20.16.1
  // @requirement PRODUCT.md §20.2.28
  test('marks the character Visual selection from the command panel and returns to Normal mode', async ({
    userDataDir,
  }) => {
    seedDocument(userDataDir, { document: { roots }, location: { currentParentId: null, selectedNodeId: 'meet' } })
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const meet = window.locator('.node-row[data-node-id="meet"] .node-input')
    await setCursor(meet, 16)
    await window.keyboard.press('v')
    for (let step = 0; step < 5; step += 1) await window.keyboard.press('l')

    await window.keyboard.press('Meta+Shift+p')
    await window.getByRole('combobox', { name: 'Command' }).fill('toggle-keyword')
    await window.keyboard.press('Enter')

    await expect(window.locator('.command-error[role="status"]')).toHaveText('Added keyword “Top Bob”.')
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
    await expect(meet).toBeFocused()
  })
})

test.describe('Keyword completion in the dark appearance', { tag: '@render' }, () => {
  test.use({ editingMode: 'vim' })

  // @requirement PRODUCT.md §20.16.5
  test('keeps the completion label legible', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots, keywords: ['Alex'] },
      location: { currentParentId: null, selectedNodeId: 'meet' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await setMainWindowBounds(app, { width: 700, height: 400 })
    await window.evaluate(() => globalThis.window.treeApi.setAppearance('dark'))
    await window.emulateMedia({ colorScheme: 'dark' })
    await expect(window.locator('html')).toHaveAttribute('data-appearance', 'dark')
    await window.reload()
    await expect(window.getByRole('textbox', { name: 'Node 1', exact: true })).toBeVisible()

    await window.keyboard.press('A')
    await window.keyboard.type(' Al')

    const completion = window.getByRole('listbox', { name: 'Keyword suggestions' })
    const label = completion.locator('.completion-keyword-label')
    await expect(label).toHaveText('Alex')
    await expect(label).toHaveCSS('font-weight', '700')
    await expect(label).toHaveCSS('color', 'rgb(185, 240, 239)')
  })
})

test.describe('Keywords in standard editing', { tag: '@render' }, () => {
  test.use({ editingMode: 'standard' })

  // @requirement PRODUCT.md §20.16.1
  // @requirement PRODUCT.md §20.16.5
  test('marks with the command panel, shows the message in the status bar and completes', async ({ userDataDir }) => {
    seedDocument(userDataDir, { document: { roots }, location: { currentParentId: null, selectedNodeId: 'meet' } })
    const { app, window } = await launchTree(userDataDir)
    await setMainWindowBounds(app, { width: 700, height: 500 })
    const meet = window.locator('.node-row[data-node-id="meet"] .node-input')
    const status = window.locator('.command-error[role="status"]')
    // A paused clock keeps the message on screen for the screenshot.
    await window.clock.install()
    await window.clock.pauseAt(new Date(Date.now() + 1000))

    await setCursor(meet, 6)
    await window.keyboard.press('Meta+Shift+p')
    await window.getByRole('combobox', { name: 'Command' }).fill('toggle-keyword')
    await window.keyboard.press('Enter')

    await expect(status).toHaveText('Added keyword “Alex”.')
    await expect(meet).toBeFocused()
    await expect(window).toHaveScreenshot('keywords-status-message.png')

    await window.clock.resume()
    const plan = window.locator('.node-row[data-node-id="tree"] .node-input')
    await plan.click()
    await window.keyboard.press('End')
    await window.keyboard.type(' al')
    const popup = window.getByRole('listbox', { name: 'Keyword suggestions' })
    await expect(popup.getByRole('option')).toHaveCount(1)
    const label = popup.locator('.completion-keyword-label')
    await expect(label).toHaveText('Alex')
    await expect(label).toHaveCSS('font-weight', '700')
    await expect(label).toHaveCSS('color', 'rgb(7, 90, 105)')
    await window.keyboard.press('Enter')
    await expect(plan).toHaveText('Tree project Alex')
    await expect(plan.locator('strong, b, [class*="keyword"]')).toHaveCount(0)
  })
})
