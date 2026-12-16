// @editing-modes: both
import type { ElectronApplication, Page } from '@playwright/test'
import {
  clickApplicationMenuItem,
  closeApp,
  describeForEachEditingMode,
  expect,
  launchTree,
  readPersisted,
  seedDocument,
  setMainWindowBounds,
  test,
} from './fixtures'

// The pane lists document flags and opens places through the shared store; App.marks-pane.test.tsx owns the renderer
// rules. This file keeps the real window chrome, menu, trusted keys and restarts.

const markedSeed = {
  version: 7,
  document: {
    roots: [
      {
        id: 'plans',
        text: 'Plans for the quarter',
        marked: true,
        children: [{ id: 'budget', text: 'Budget', marked: true, children: [] }],
      },
      { id: 'ideas', text: 'Ideas', children: [] },
      {
        id: 'long',
        text: 'A marked node with a title much longer than the sidebar is wide',
        marked: true,
        children: [],
      },
      { id: 'done', text: 'Finished task', marked: true, struckThrough: true as const, children: [] },
    ],
  },
  location: { currentParentId: 'budget', selectedNodeId: 'budget' },
  view: { expandedIds: [] },
}

const plainSeed = {
  version: 7,
  document: { roots: [{ id: 'ideas', text: 'Ideas', children: [] }] },
  location: { currentParentId: null, selectedNodeId: 'ideas' },
  view: { expandedIds: [] },
}

const sidebarMenuLabel = ({ app }: { app: ElectronApplication }) =>
  app.evaluate(
    ({ Menu }) =>
      Menu.getApplicationMenu()
        ?.items.find((entry) => entry.label === 'View')
        ?.submenu?.items.find((entry) => entry.label.endsWith(' Sidebar'))?.label,
  )

const menuItemEnabled = ({ app }: { app: ElectronApplication }, menu: string, label: string) =>
  app.evaluate(
    ({ Menu }, [menu, label]) =>
      Menu.getApplicationMenu()
        ?.items.find((entry) => entry.label === menu)
        ?.submenu?.items.find((entry) => entry.label === label)?.enabled,
    [menu, label] as const,
  )

async function command(window: Page, name: string): Promise<void> {
  await window.keyboard.press('Meta+Shift+p')
  await window.getByRole('combobox', { name: 'Command' }).fill(name)
  await window.keyboard.press('Enter')
  await expect(window.locator('.command-panel')).toHaveCount(0)
}

test.describe('Marks pane presentation', { tag: '@render' }, () => {
  for (const appearance of ['light', 'dark'] as const) {
    // @requirement PRODUCT.md §27.4
    test(`draws the marked nodes, the open one and the empty pane in ${appearance}`, async ({ userDataDir }) => {
      const open = async (seed: typeof markedSeed | typeof plainSeed) => {
        seedDocument(userDataDir, seed)
        const launched = await launchTree(userDataDir)
        await setMainWindowBounds(launched.app, { width: 760, height: 420 })
        await launched.window.emulateMedia({ colorScheme: appearance })
        await launched.window.mouse.move(700, 400)
        return launched
      }
      const first = await open(markedSeed)
      const pane = first.window.locator('.marks-pane')

      await expect(first.window.getByRole('option')).toHaveText([
        'Plans for the quarter',
        'Budget',
        'A marked node with a title much longer than the sidebar is wide',
        'Finished task',
      ])
      await expect(first.window.getByRole('option', { selected: true })).toHaveText('Budget')
      await expect(first.window.getByRole('option').nth(2)).toHaveAttribute(
        'title',
        'A marked node with a title much longer than the sidebar is wide',
      )
      // @requirement PRODUCT.md §2.5
      await expect(first.window.getByRole('option').last().locator('.marks-pane-title')).toHaveCSS(
        'text-decoration-line',
        'line-through',
      )
      await expect(pane).toHaveScreenshot(`marks-pane-${appearance}.png`)

      // With keyboard focus, a ring marks the cursor, which starts on the highlighted item, and moves without it.
      await first.window.keyboard.press('Meta+Shift+BracketRight')
      await first.window.keyboard.press('ArrowDown')

      await expect(first.window.getByRole('listbox', { name: 'Marked nodes' })).toBeFocused()
      await expect(pane).toHaveScreenshot(`marks-pane-focused-${appearance}.png`)
      await closeApp(first.app)

      const second = await open(plainSeed)
      await expect(second.window.locator('.marks-pane')).toHaveCount(0)
      await second.window.keyboard.press('Control+Meta+s')

      await expect(second.window.locator('.marks-pane')).toHaveText('No marked nodes')
      await expect(second.window.locator('.marks-pane')).toHaveScreenshot(`marks-pane-empty-${appearance}.png`)
    })
  }
})

// @requirement PRODUCT.md §27.4
// Native menu labels, trusted Ctrl+Cmd+S and restarts need the real application.
test(
  'opens a clicked item, hides and shows with the menu, the key and the button, and keeps the choice across a restart',
  { tag: ['@input', '@boundary'] },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, { ...markedSeed, location: { currentParentId: null, selectedNodeId: 'ideas' } })
    const first = await launchTree(userDataDir, { vimPreference: false })
    const window = first.window
    const parent = window.getByRole('textbox', { name: 'Current parent', exact: true })
    const pane = window.locator('.marks-pane')

    await expect(window.getByRole('option')).toHaveCount(4)
    await expect(window.getByRole('option', { selected: true })).toHaveCount(0)
    expect(await sidebarMenuLabel(first)).toBe('Hide Sidebar')

    await window.getByRole('option', { name: 'Budget' }).click()

    await expect(parent).toBeFocused()
    await expect(parent).toHaveValue('Budget')
    await expect(window.getByRole('option', { selected: true })).toHaveText('Budget')

    await window.keyboard.press('Control+Meta+s')

    await expect(pane).toHaveCount(0)
    await expect(parent).toBeFocused()
    await expect.poll(() => sidebarMenuLabel(first)).toBe('Show Sidebar')

    await clickApplicationMenuItem(first.app, 'View', 'Show Sidebar')

    await expect(pane).toBeVisible()
    await expect.poll(() => sidebarMenuLabel(first)).toBe('Hide Sidebar')

    await window.getByRole('button', { name: 'Hide Sidebar' }).click()

    await expect(pane).toHaveCount(0)
    await expect(parent).toBeFocused()
    await closeApp(first.app)
    expect(readPersisted(userDataDir).view?.tabColumnHidden).toBe(true)

    const second = await launchTree(userDataDir, { vimPreference: false })

    await expect(second.window.getByRole('textbox', { name: 'Current parent', exact: true })).toHaveValue('Budget')
    await expect(second.window.locator('.marks-pane')).toHaveCount(0)
    expect(await sidebarMenuLabel(second)).toBe('Show Sidebar')

    await second.window.keyboard.press('Control+Meta+s')

    await expect(second.window.getByRole('option')).toHaveCount(4)
    await closeApp(second.app)
    expect(readPersisted(userDataDir).view).not.toHaveProperty('tabColumnHidden')
  },
)

// @requirement PRODUCT.md §27.4
test(
  'hides itself when the last mark goes, shows the empty pane on request and lists a new mark',
  { tag: '@boundary' },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      version: 7,
      document: { roots: [{ id: 'only', text: 'Only mark', marked: true, children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'only' },
      view: { expandedIds: [] },
    })
    const launched = await launchTree(userDataDir, { vimPreference: false })
    const window = launched.window
    const pane = window.locator('.marks-pane')
    const row = window.locator('.node-row[data-node-id="only"] .node-input')
    await expect(window.getByRole('option')).toHaveText(['Only mark'])
    await row.focus()

    await command(window, 'toggle-mark-node')

    await expect(pane).toHaveCount(0)
    await expect(row).toBeFocused()
    await expect.poll(() => sidebarMenuLabel(launched)).toBe('Show Sidebar')

    await clickApplicationMenuItem(launched.app, 'View', 'Show Sidebar')

    await expect(pane).toHaveText('No marked nodes')

    await row.focus()
    await command(window, 'toggle-mark-node')

    await expect(window.getByRole('option')).toHaveText(['Only mark'])
    await closeApp(launched.app)
    // Showing the empty pane is for the session only, so the saved choice stays shown.
    expect(readPersisted(userDataDir).view).not.toHaveProperty('tabColumnHidden')
  },
)

// `Ideas` holds a hyperlink, so its editor is a rich field: restoring a window selection there would take focus.
const topLevelSeed = {
  ...markedSeed,
  document: {
    roots: markedSeed.document.roots.map((root) =>
      root.id === 'ideas' ? { ...root, links: [{ start: 0, end: 5, url: 'https://example.com/' }] } : root,
    ),
  },
  location: { currentParentId: null, selectedNodeId: 'ideas' },
}

describeForEachEditingMode('Marks pane keyboard', ({ mode }) => {
  // @requirement PRODUCT.md §27.4
  // Trusted bracket, Ctrl+Tab and Escape keys reach the renderer only in the real application.
  test(
    'switches focus both ways, moves the cursor, keeps Escape and Search in the pane and opens an item',
    { tag: '@input' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, topLevelSeed)
      const launched = await launchTree(userDataDir)
      const window = launched.window
      const list = window.getByRole('listbox', { name: 'Marked nodes' })
      const cursor = list.locator('.marks-pane-item-cursor')
      const ideas = window.locator('.node-row[data-node-id="ideas"] .node-input')
      await expect(ideas).toBeFocused()

      await window.keyboard.press('Meta+Shift+BracketRight')

      await expect(list).toBeFocused()
      await expect(cursor).toHaveText('Plans for the quarter')

      await window.keyboard.press('Control+Shift+Tab')

      await expect(ideas).toBeFocused()

      await window.keyboard.press('Control+Tab')
      await window.keyboard.press(mode === 'vim' ? 'j' : 'ArrowDown')

      await expect(list).toBeFocused()
      await expect(cursor).toHaveText('Budget')

      await window.keyboard.press(mode === 'vim' ? 'Shift+G' : 'End')
      await window.keyboard.press('Escape')

      await expect(list).toBeFocused()
      await expect(cursor).toHaveText('Finished task')

      await window.keyboard.press('/')

      await expect(window.getByRole('searchbox', { name: 'Search query' })).toBeFocused()

      await window.keyboard.press('Escape')

      await expect(list).toBeFocused()

      await window.keyboard.press('Meta+Shift+p')

      await expect(window.getByRole('combobox', { name: 'Command' })).toBeFocused()

      await window.keyboard.press('Escape')

      await expect(list).toBeFocused()
      await expect(cursor).toHaveText('Finished task')

      await window.keyboard.press(mode === 'vim' ? 'k' : 'ArrowUp')
      await window.keyboard.press('Enter')

      const parent = window.getByRole('textbox', { name: 'Current parent', exact: true })
      await expect(parent).toBeFocused()
      await expect(parent).toHaveValue('A marked node with a title much longer than the sidebar is wide')
      await expect(window.getByRole('option', { selected: true })).toHaveText(
        'A marked node with a title much longer than the sidebar is wide',
      )
      await closeApp(launched.app)
    },
  )
})

// @requirement PRODUCT.md §27.4
// The Window menu items are native, and their enabled state follows the renderer's report.
test(
  'enables the pane focus items while the pane lists items, runs them, and the keys do nothing while it is hidden',
  { tag: '@boundary' },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, topLevelSeed)
    const launched = await launchTree(userDataDir)
    const window = launched.window
    const list = window.getByRole('listbox', { name: 'Marked nodes' })
    const ideas = window.locator('.node-row[data-node-id="ideas"] .node-input')
    await expect(ideas).toBeFocused()
    const enabled = () =>
      Promise.all([
        menuItemEnabled(launched, 'Window', 'Focus Previous Pane'),
        menuItemEnabled(launched, 'Window', 'Focus Next Pane'),
      ])

    await expect.poll(enabled).toEqual([true, true])

    await clickApplicationMenuItem(launched.app, 'Window', 'Focus Next Pane')

    await expect(list).toBeFocused()

    await clickApplicationMenuItem(launched.app, 'Window', 'Focus Previous Pane')

    await expect(ideas).toBeFocused()

    await window.keyboard.press('Control+Meta+s')

    await expect(list).toHaveCount(0)
    await expect.poll(enabled).toEqual([false, false])

    await window.keyboard.press('Meta+Shift+BracketRight')
    await window.keyboard.press('Control+Tab')

    await expect(ideas).toBeFocused()
    await closeApp(launched.app)
  },
)
