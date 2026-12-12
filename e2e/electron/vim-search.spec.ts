// @editing-modes: vim
import {
  clickApplicationMenuItem,
  closeApp,
  expect,
  fireIdleSave,
  launchTree,
  node,
  seedDocument,
  setFixedToday,
  setMainWindowContentSize,
  screenshotContentSize,
  test,
} from './fixtures'
import { controlPostedTasksWithClock } from '../search-clock'

test(
  'keeps draft feedback out of persistence and forgets confirmed recall after restart',
  {
    tag: ['@linux', '@boundary'],
  },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'one', text: 'apple apple', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    const first = await launchTree(userDataDir, { initialMode: 'normal' })

    await first.window.clock.install()
    await first.app.evaluate(() => {
      const probe = globalThis as typeof globalThis & { searchSaves: number }
      probe.searchSaves = 0
      globalThis.__treeIpc.wrap('tree:save', async (original, ...args) => {
        probe.searchSaves++
        return original(...args)
      })
    })
    const before = await first.window.evaluate(() =>
      (globalThis as typeof globalThis & { treeApi: { load(): Promise<unknown> } }).treeApi.load(),
    )

    await first.window.keyboard.press('/')
    const prompt = first.window.getByRole('textbox', { name: 'Search', exact: true })

    await prompt.fill('apple')

    await expect(first.window.locator('.search-count')).toHaveText('2')
    await expect(first.window.locator('.search-match')).toHaveCount(2)

    await fireIdleSave(first.window)

    expect(
      await first.window.evaluate(() =>
        (globalThis as typeof globalThis & { treeApi: { load(): Promise<unknown> } }).treeApi.load(),
      ),
    ).toEqual(before)
    expect(
      await first.app.evaluate(() => (globalThis as typeof globalThis & { searchSaves: number }).searchSaves),
    ).toBe(0)

    await first.window.keyboard.press('Enter')

    await expect(first.window.locator('.search-count')).toHaveText('2 / 2')

    await closeApp(first.app)
    const second = await launchTree(userDataDir, { initialMode: 'normal', vimPreference: 'saved' })

    await second.window.keyboard.press('/')

    await expect(second.window.getByRole('textbox', { name: 'Search', exact: true })).toHaveValue('')

    await closeApp(second.app)
  },
)

test(
  'lets newer Insert and pointer actions cancel a pending search destination',
  { tag: ['@linux', '@input'] },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'one', text: 'apple apple', children: [] },
          { id: 'two', text: 'next apple', children: [] },
          { id: 'three', text: 'manual destination', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })

    await window.clock.install()
    // The installed page clock keeps running, so it can pass a time read here before the pause arrives.
    await window.clock.pauseAt(new Date(Date.now() + 1000))
    await controlPostedTasksWithClock(window)

    await window.keyboard.press('/')
    await window.getByRole('textbox', { name: 'Search', exact: true }).fill('apple')
    await window.keyboard.press('Enter')
    await window.keyboard.press('Escape')
    await window.keyboard.press('i')
    await window.clock.runFor(1000)

    await expect(node(window, 1)).toBeFocused()
    await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')

    await window.keyboard.type('X')

    await expect(node(window, 1)).toHaveText('Xapple apple')

    await window.keyboard.press('Escape')
    await window.keyboard.press('n')
    await node(window, 3).click()
    await window.clock.runFor(1000)

    await expect(node(window, 3)).toBeFocused()
    await expect(window.locator('.search-count')).toHaveCount(0)

    await window.keyboard.press('n')
    await window.keyboard.press('Meta+Shift+p')
    await window.clock.runFor(1000)

    await expect(window.getByRole('combobox', { name: 'Command' })).toBeFocused()

    await closeApp(app)
  },
)

test(
  'keeps a hidden logical origin through manual folding and cancels on text clicks and command entry',
  {
    tag: ['@linux', '@boundary'],
  },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'one', text: 'parent apple', children: [{ id: 'child', text: 'child apple', children: [] }] },
          { id: 'two', text: 'last apple', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })

    await window.getByRole('button', { name: 'Expand node 1', exact: true }).click()
    await window.locator('[data-node-id="child"] .node-input').click()
    // The click places the caret after the text; search forward from its start.
    await window.keyboard.press('0')
    await window.keyboard.press('/')
    const prompt = window.getByRole('textbox', { name: 'Search', exact: true })

    await prompt.pressSequentially('apple')
    await window.getByRole('button', { name: 'Collapse node 1', exact: true }).click()

    await expect(prompt).toBeFocused()
    await expect(window.locator('.search-count')).toHaveText('3')

    await window.keyboard.press('Enter')

    await expect(window.locator('[data-node-id="child"] .node-input')).toBeFocused()
    await expect(window.locator('.search-count')).toHaveText('2 / 3')

    await window.locator('[data-node-id="child"] .node-input').click()
    await expect(window.locator('[data-node-id="child"] .node-input')).toBeFocused()
    await window.keyboard.press('/')
    await prompt.pressSequentially('discard')
    await node(window, 1).click()

    await expect(prompt).toHaveCount(0)
    await expect(node(window, 1)).toBeFocused()

    await window.keyboard.press('/')

    await expect(prompt).toHaveValue('apple')

    await window.keyboard.press('Meta+Shift+p')

    await expect(window.getByRole('combobox', { name: 'Command' })).toBeFocused()
    await expect(prompt).toHaveCount(0)

    await window.keyboard.press('Escape')
    await node(window, 1).click()
    await clickApplicationMenuItem(app, 'Edit', 'Vim Editing')

    await expect(window.getByLabel('Vim mode')).toHaveCount(0)
    await expect(window.locator('.search-count')).toHaveCount(0)

    await clickApplicationMenuItem(app, 'Edit', 'Vim Editing')

    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
    await expect(node(window, 1)).toBeFocused()

    await window.keyboard.press('/')

    await expect(prompt).toHaveValue('apple')

    await closeApp(app)
  },
)

test(
  'composes match, link and date rendering without moving rows or losing Insert text',
  { tag: '@render' },
  async ({ userDataDir }) => {
    const url = 'https://example.test/apple'
    seedDocument(userDataDir, {
      document: {
        roots: [
          {
            id: 'parent',
            text: 'apple heading',
            children: [
              {
                id: 'one',
                text: `apple 2026-10-23 ${url} apple`,
                links: [{ start: 17, end: 17 + url.length, url }],
                children: [],
              },
              {
                id: 'two',
                text: 'next apple in a long synthetic note. This text wraps onto another display line so the search highlight and ordinary caret retain their original character positions while the row height stays unchanged.',
                children: [],
              },
            ],
          },
        ],
      },
      location: { currentParentId: 'parent', selectedNodeId: 'one' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })

    await setMainWindowContentSize(app, screenshotContentSize)
    const row = window.locator('[data-node-id="one"]')

    await setFixedToday(window)
    const before = await row.boundingBox()
    for (const appearance of ['light', 'dark'] as const) {
      await window.emulateMedia({ colorScheme: appearance })
      await window.keyboard.press('/')
      await window.getByRole('textbox', { name: 'Search', exact: true }).fill('apple')

      await expect(window.locator('.search-count')).toHaveText('5')
      await expect(row.locator('a .search-match')).toHaveText('apple')
      expect(await row.boundingBox()).toEqual(before)
      await expect(window).toHaveScreenshot(`search-prompt-${appearance}.png`)

      await window.keyboard.press('Enter')

      await expect(row.locator('.node-input')).toBeFocused()
      await expect(row.locator('.search-match-current')).toHaveText('apple')
      await expect(window).toHaveScreenshot(`search-current-${appearance}.png`)

      await window.keyboard.press('Escape')
      await window.keyboard.press('0')
    }

    await window.keyboard.press('n')

    await expect(window.locator('.search-match-current')).toHaveCount(1)

    await window.keyboard.press('i')
    await window.keyboard.type('XYZ')

    await expect(row.locator('.node-input')).toContainText('XYZapple')

    await window.keyboard.press('Escape')
    await closeApp(app)
  },
)
