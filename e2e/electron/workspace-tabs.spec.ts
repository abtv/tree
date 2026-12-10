// @editing-modes: independent
import type { ElectronApplication, Page } from '@playwright/test'
import type { TreeApi } from '../../src/shared/ipc'
import {
  clickApplicationMenuItem,
  closeApp,
  expect,
  launchTree,
  node,
  parent,
  readPersisted,
  seedDocument,
  setMainWindowBounds,
  test,
} from './fixtures'

/** What the window shows at a point: whether it is a tab, the column's resizing edge, and its window drag region. */
function hitAt(window: Page, x: number, y: number) {
  return window.evaluate(
    ({ x, y }) => {
      const hit = document.elementFromPoint(x, y)
      return {
        tab: hit?.closest('.workspace-tab') !== null,
        edge: hit?.classList.contains('workspace-tab-column-resizer') === true,
        cursor: hit === null ? '' : getComputedStyle(hit).cursor,
        region: hit === null ? '' : getComputedStyle(hit).getPropertyValue('-webkit-app-region'),
      }
    },
    { x, y },
  )
}

// @requirement PRODUCT.md §20.5
// @requirement PRODUCT.md §27.4
test(
  'lists the tabs in a column at the left edge, beside the content, and scrolls a long column',
  { tag: '@render' },
  async ({ userDataDir }) => {
    const projects = ['Tree project', 'AI', 'Telegram project with a long title'].map((text, index) => ({
      id: 'project-' + index,
      text,
      children: [{ id: 'note-' + index, text: 'Review proof', children: [] }],
    }))
    const places = projects.map((project) => ({ currentParentId: project.id, selectedNodeId: project.children[0]!.id }))
    seedDocument(userDataDir, {
      version: 7,
      document: { roots: projects },
      location: places[1]!,
      view: {
        expandedIds: [],
        workspaceTabs: {
          active: 2,
          list: [
            { pinned: true, location: { currentParentId: null, selectedNodeId: projects[0]!.id } },
            { pinned: true, location: places[0]! },
            {},
            { location: places[2]! },
            ...Array.from({ length: 16 }, (_, index) => ({ location: places[index % 3]! })),
          ],
        },
      },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await setMainWindowBounds(app, { width: 640, height: 480 })
    const shown = window.getByRole('tab')
    const list = window.getByRole('tablist')
    const column = (await window.locator('.workspace-tab-column').boundingBox())!
    const height = await window.evaluate(() => document.documentElement.clientHeight)
    const boxes = await Promise.all((await shown.all()).slice(0, 4).map(async (tab) => (await tab.boundingBox())!))
    const bar = (await window.locator('.location-bar').boundingBox())!

    // The column runs the full window height; the path in the window's top strip and the status bar start at its right
    // edge.
    expect(column).toMatchObject({ x: 0, y: 0, width: 200, height })
    expect(bar).toMatchObject({ x: 200, y: 0 })
    expect((await window.locator('.status-bar').boundingBox())!.x).toBe(200)
    for (const [index, box] of boxes.entries()) {
      expect(box.x).toBe(boxes[0]!.x)
      if (index > 0) expect(box.y).toBeGreaterThanOrEqual(boxes[index - 1]!.y + boxes[index - 1]!.height)
    }

    // The window controls sit at the top of the column, level with the path, and the tabs start right below them. The
    // area around the controls and the empty part of the location bar drag the window; the path keeps its clicks.
    const controls = (await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.getWindowButtonPosition(),
    ))!
    const root = (await window.locator('.location-root svg').boundingBox())!
    const controlSize = 14

    expect(controls).toEqual({ x: 16, y: 16 })
    expect(Math.abs(root.y + root.height / 2 - (controls.y + controlSize / 2))).toBeLessThanOrEqual(1)
    expect(boxes[0]!.y).toBeGreaterThan(controls.y + controlSize)
    expect(boxes[0]!.y).toBeLessThan(bar.y + bar.height)
    expect(await hitAt(window, 40, 22)).toMatchObject({ tab: false, edge: false, region: 'drag' })
    expect(await hitAt(window, 600, 22)).toMatchObject({ region: 'drag' })
    expect(
      await window
        .locator('.location-root')
        .evaluate((element) => getComputedStyle(element).getPropertyValue('-webkit-app-region')),
    ).toBe('no-drag')

    // Every title starts at the same place, the top level is named beside its icon, and no shortcut hints show.
    await expect(shown.nth(0).locator('.workspace-tab-text')).toHaveText('Top level')
    await expect(shown.nth(0).locator('.workspace-tab-root svg')).toHaveCount(1)
    await expect(shown.nth(1)).toHaveText('Tree project')
    await expect(window.locator('.workspace-tab-shortcut')).toHaveCount(0)
    const textStarts = await window
      .locator('.workspace-tab:nth-child(-n+4) .workspace-tab-text')
      .evaluateAll((texts) => texts.map((text) => Math.round(text.getBoundingClientRect().x)))
    expect(new Set(textStarts.slice(1)).size).toBe(1)
    const longTitle = await shown
      .nth(3)
      .locator('.workspace-tab-text')
      .evaluate((text) => text.scrollWidth > text.clientWidth)
    expect(longTitle).toBe(true)
    await expect(shown.nth(3)).toHaveAttribute('title', 'Telegram project with a long title')

    // A long column scrolls vertically and keeps the chosen tab in view.
    await window.keyboard.press('Meta+9')

    await expect(shown.last()).toHaveAttribute('aria-selected', 'true')
    await expect(shown.last()).toBeInViewport({ ratio: 1 })
    expect(await list.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
    expect(await list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)

    await window.keyboard.press('Meta+3')

    await expect(shown.nth(2)).toHaveAttribute('aria-selected', 'true')
    await expect(shown.nth(2)).toBeInViewport({ ratio: 1 })

    // Below the last tab, the column drags the window.
    await window.keyboard.press('Meta+w')
    await window.keyboard.press('Meta+9')
    for (let closed = 0; closed < 16; closed += 1) await window.keyboard.press('Meta+w')
    await expect(shown).toHaveCount(3)

    expect(await hitAt(window, 100, height - 60)).toMatchObject({ tab: false, edge: false, region: 'drag' })

    // Search and the command panel drawn over the column take their own areas out of the column's drag region.
    const region = (element: Element) => getComputedStyle(element).getPropertyValue('-webkit-app-region')
    await window.keyboard.press('Meta+t')
    const search = window.locator('.global-search-popup')
    const searchBox = (await search.boundingBox())!

    expect(searchBox.x).toBeLessThan(200)
    expect(await search.evaluate(region)).toBe('no-drag')

    await window.keyboard.press('Escape')
    await window.keyboard.press('Meta+Shift+p')
    const panel = window.locator('.action-palette')
    const panelBox = (await panel.boundingBox())!

    expect(panelBox.x).toBeLessThan(200)
    expect(await panel.evaluate(region)).toBe('no-drag')
  },
)

// @requirement PRODUCT.md §27.4
test(
  'changes the column width by dragging its right edge and keeps room for the content in a narrow window',
  { tag: ['@input', '@render'] },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, seed)
    const { app, window } = await launchTree(userDataDir, { vimPreference: false })
    await setMainWindowBounds(app, { width: 1000, height: 640 })
    await visitSearch(window, 'Alpha one')
    const column = window.locator('.workspace-tab-column')
    const width = async (): Promise<number> => (await column.boundingBox())!.width
    const contentStart = async (): Promise<number> => (await window.locator('.location-bar').boundingBox())!.x
    const drag = async (from: number, to: number): Promise<void> => {
      await window.mouse.move(from, 300)
      await window.mouse.down()
      for (let step = 1; step <= 10; step += 1) await window.mouse.move(from + ((to - from) * step) / 10, 300)
      await window.mouse.up()
    }

    // The edge can be taken at any height, beside the window controls too, and it never drags the window.
    for (const y of [20, 300]) {
      expect(await hitAt(window, 199, y)).toEqual({ tab: false, edge: true, cursor: 'col-resize', region: 'no-drag' })
      expect(await hitAt(window, 202, y)).toMatchObject({ edge: true })
    }

    await drag(199, 319)

    expect(await width()).toBe(320)
    expect(await contentStart()).toBe(320)
    await expect(window.locator('.node-input:focus')).toHaveCount(1)

    // A narrow window keeps 360px for the content and gives the column its dragged width back when it widens.
    await setMainWindowBounds(app, { width: 640, height: 640 })

    await expect.poll(width).toBe(280)
    expect(await contentStart()).toBe(280)

    // Find opens over the content, clear of the column.
    await window.keyboard.press('Meta+f')
    const find = (await window.locator('.local-search-panel').boundingBox())!

    expect(find.x).toBeGreaterThanOrEqual(280 + 12)

    await window.keyboard.press('Escape')

    // A drag that the narrow window keeps from changing the column leaves the chosen width.
    await window.mouse.move(279, 300)
    await window.mouse.down()
    await window.mouse.move(330, 300)
    await window.mouse.move(281, 300)
    await window.mouse.up()

    expect(await width()).toBe(280)

    await setMainWindowBounds(app, { width: 1000, height: 640 })

    await expect.poll(width).toBe(320)
  },
)

// Workspace tabs are application commands with the same dispatch in both editing modes; only Vim `gt`/`gT` depends
// on the mode. The list rules, places and fallbacks are covered in `src/application/workspace-tabs.test.ts` and
// `src/application/editor-store-workspace-tabs.test.ts`; these cases cover the native keys, menu, pointer, focus,
// persistence and rendering.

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
  location: { currentParentId: null, selectedNodeId: 'a' },
}

const tabs = (window: Page) => window.locator('.workspace-tab')

async function visitSearch(window: Page, result: string, open = () => window.keyboard.press('Meta+;')): Promise<void> {
  await open()
  const popup = window.getByRole('dialog', { name: 'Search', exact: true })
  if (result !== 'Top level') await popup.getByRole('searchbox').fill(result)
  await popup.getByRole('option', { name: result, exact: true }).click()
}

const titles = (window: Page): Promise<string[]> =>
  tabs(window).evaluateAll((elements) => elements.map((element) => element.getAttribute('title') ?? ''))

const activeIndex = (window: Page): Promise<number> =>
  tabs(window).evaluateAll((elements) =>
    elements.findIndex((element) => element.classList.contains('workspace-tab-active')),
  )

function tabMenuEnabled(app: ElectronApplication): Promise<Array<boolean | undefined>> {
  return app.evaluate(({ Menu }) => {
    const menus = Menu.getApplicationMenu()?.items ?? []
    const item = (menu: string, label: string) =>
      menus.find((entry) => entry.label === menu)?.submenu?.items.find((entry) => entry.label === label)?.enabled
    return [item('File', 'Close Tab'), item('Window', 'Show Previous Tab'), item('Window', 'Show Next Tab')]
  })
}

function pinMenu(app: ElectronApplication): Promise<Array<string | boolean | undefined>> {
  return app.evaluate(({ Menu }) => {
    const file = Menu.getApplicationMenu()?.items.find((entry) => entry.label === 'File')
    const pin = file?.submenu?.items.find((entry) => entry.label === 'Pin Tab' || entry.label === 'Unpin Tab')
    const close = file?.submenu?.items.find((entry) => entry.label === 'Close Tab')
    return [pin?.label, pin?.enabled, close?.enabled]
  })
}

function sidebarMenu(app: ElectronApplication): Promise<Array<string | boolean | undefined>> {
  return app.evaluate(({ Menu }) => {
    const view = Menu.getApplicationMenu()?.items.find((entry) => entry.label === 'View')
    const item = view?.submenu?.items.find((entry) => entry.label === 'Hide Sidebar' || entry.label === 'Show Sidebar')
    return [item?.label, item?.enabled]
  })
}

// @requirement PRODUCT.md §20.14
// @requirement PRODUCT.md §20.14.5
// @requirement PRODUCT.md §20.14.7
test(
  'opens one desktop Search with both shortcuts and reuses the Top level tab',
  { tag: '@input' },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, { ...seed, location: { currentParentId: 'a', selectedNodeId: 'a1' } })
    const { window } = await launchTree(userDataDir, { vimPreference: false })
    const popup = window.getByRole('dialog', { name: 'Search', exact: true })
    const input = popup.getByRole('searchbox')

    await window.keyboard.press('Meta+t')

    await expect(input).toBeFocused()
    await expect(popup.getByRole('option')).toHaveText(['Top level'])
    await expect(tabs(window)).toHaveCount(0)
    await window.keyboard.press('Escape')
    await expect(node(window, 1)).toBeFocused()
    await expect(parent(window)).toHaveValue('Alpha')

    await visitSearch(window, 'Top level')
    await visitSearch(window, 'Beta one', () => window.keyboard.press('Meta+t'))
    await visitSearch(window, 'Top level')

    expect(await titles(window)).toEqual(['Alpha', 'Top level', 'Beta'])
    expect(await activeIndex(window)).toBe(1)
    await expect(node(window, 1)).toBeFocused()
    await visitSearch(window, 'Beta one')
    expect(await activeIndex(window)).toBe(2)
    await expect(tabs(window)).toHaveCount(3)
  },
)

async function caret(window: Page): Promise<number> {
  return window.evaluate(() => (document.activeElement as HTMLTextAreaElement).selectionStart)
}

// @requirement PRODUCT.md §27.1
// @requirement PRODUCT.md §27.2
// @requirement PRODUCT.md §27.3
test(
  'opens, chooses and closes tabs with the keyboard, keeps each place and shares edits',
  { tag: '@input' },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, seed)
    const { app, window } = await launchTree(userDataDir, { vimPreference: false })
    await node(window, 1).click()
    await window.keyboard.press('Meta+.')
    await node(window, 2).click()
    await window.keyboard.press('End')
    await window.keyboard.press('ArrowLeft')

    await visitSearch(window, 'Beta one', () => window.keyboard.press('Meta+t'))

    await expect(tabs(window)).toHaveCount(2)
    expect(await titles(window)).toEqual(['Alpha', 'Beta'])
    expect(await activeIndex(window)).toBe(1)
    await expect(node(window, 1)).toBeFocused()

    await window.keyboard.press('Meta+Shift+BracketLeft')

    await expect(parent(window)).toHaveValue('Alpha')
    await expect(node(window, 2)).toBeFocused()
    expect(await caret(window)).toBe('Alpha two'.length - 1)

    // An edit in one tab shows in the other tab's title and rows.
    await window.keyboard.type('!')
    await parent(window).click()
    await window.keyboard.press('End')
    await window.keyboard.type(' renamed')

    expect(await titles(window)).toEqual(['Alpha renamed', 'Beta'])

    await window.keyboard.press('Control+Tab')
    await window.keyboard.press('Meta+,')

    await expect(node(window, 1)).toHaveValue('Alpha renamed')

    await window.keyboard.press('Control+Shift+Tab')

    await expect(node(window, 2)).toHaveValue('Alpha tw!o')

    // Cmd+9 chooses the last tab; Cmd+Shift+] wraps from it to the first; a digit past the last tab does nothing.
    await visitSearch(window, 'Beta one')
    await window.keyboard.press('Meta+1')
    await window.keyboard.press('Meta+9')

    expect(await activeIndex(window)).toBe(2)

    await window.keyboard.press('Meta+Shift+BracketRight')

    expect(await activeIndex(window)).toBe(0)

    await window.keyboard.press('Meta+4')

    expect(await activeIndex(window)).toBe(0)

    // Closing the active tab shows its right neighbor; the last tab never closes the window.
    await window.keyboard.press('Meta+w')

    await expect(tabs(window)).toHaveCount(2)
    await expect(parent(window)).toHaveValue('Beta')

    await window.keyboard.press('Meta+w')

    await expect(window.locator('.workspace-tabs')).toHaveCount(0)

    // Without the column, the path starts after the window controls, which current macOS draws 60 points wide.
    const controls = (await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.getWindowButtonPosition(),
    ))!

    expect((await window.locator('.location-bar').boundingBox())!.x).toBe(0)
    expect((await window.locator('.location-root svg').boundingBox())!.x).toBeGreaterThan(controls.x + 60)

    await window.keyboard.press('Meta+w')

    await expect(node(window, 1)).toHaveValue('Alpha renamed')
    await expect(window.locator('.node-input:focus')).toHaveCount(1)
    expect(app.process().exitCode).toBeNull()

    // On the last tab `Cmd+W` changes nothing at all, so an open Find stays open.
    await window.keyboard.press('Meta+f')
    await expect(window.locator('.local-search-panel')).toHaveCount(1)
    await window.keyboard.press('Meta+w')

    await expect(window.locator('.local-search-panel')).toHaveCount(1)
    expect(app.process().exitCode).toBeNull()
  },
)

// @requirement PRODUCT.md §9.3
// @requirement PRODUCT.md §16.1.4
// @requirement PRODUCT.md §27.1
// @requirement PRODUCT.md §27.2
// @requirement PRODUCT.md §27.5
test(
  'runs the File and Window tab commands, enables them by the tab count and reopens the tabs after a restart',
  { tag: '@boundary' },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, seed)
    const first = await launchTree(userDataDir, { vimPreference: false })
    await node(first.window, 1).click()

    await expect.poll(() => tabMenuEnabled(first.app)).toEqual([false, false, false])

    await visitSearch(first.window, 'Alpha one', () => clickApplicationMenuItem(first.app, 'Edit', 'Search…'))

    await expect(tabs(first.window)).toHaveCount(2)
    await expect.poll(() => tabMenuEnabled(first.app)).toEqual([true, true, true])

    await clickApplicationMenuItem(first.app, 'Window', 'Show Previous Tab')

    await expect.poll(() => activeIndex(first.window)).toBe(0)
    await expect(node(first.window, 1)).toHaveValue('Alpha')

    await clickApplicationMenuItem(first.app, 'Window', 'Show Next Tab')

    await expect.poll(() => activeIndex(first.window)).toBe(1)
    await expect(parent(first.window)).toHaveValue('Alpha')

    await visitSearch(first.window, 'Beta one')

    await expect(tabs(first.window)).toHaveCount(3)
    await expect.poll(() => activeIndex(first.window)).toBe(2)

    await clickApplicationMenuItem(first.app, 'File', 'Close Tab')

    await expect(tabs(first.window)).toHaveCount(2)
    await expect.poll(() => activeIndex(first.window)).toBe(1)

    // Under a dialog the commands still arrive and change nothing (§27). The observer listens after the
    // application, so a delivered command has already been handled.
    const delivered: string[] = []
    await first.window.exposeFunction('observeTabCommand', (command: string) => delivered.push(command))
    await first.window.evaluate(() => {
      const rendererWindow = globalThis as unknown as {
        treeApi: TreeApi
        observeTabCommand(command: string): Promise<void>
      }
      rendererWindow.treeApi.onTabMenuCommand!((command) => {
        void rendererWindow.observeTabCommand(command)
      })
    })
    await first.window.keyboard.press('Meta+;')
    await expect(first.window.getByRole('dialog', { name: 'Search' })).toBeVisible()
    await clickApplicationMenuItem(first.app, 'File', 'Close Tab')
    await clickApplicationMenuItem(first.app, 'Window', 'Show Previous Tab')

    await expect.poll(() => delivered).toEqual(['close-tab', 'previous-tab'])
    await expect(tabs(first.window)).toHaveCount(2)
    expect(await activeIndex(first.window)).toBe(1)

    await first.window.keyboard.press('Escape')

    await expect(first.window.getByRole('dialog', { name: 'Search' })).toHaveCount(0)

    await clickApplicationMenuItem(first.app, 'File', 'Pin Tab')

    await expect.poll(() => pinMenu(first.app)).toEqual(['Unpin Tab', true, false])

    // A dragged column width is saved with the tabs (§27.4).
    await setMainWindowBounds(first.app, { width: 1000, height: 640 })
    await first.window.mouse.move(199, 300)
    await first.window.mouse.down()
    for (let x = 209; x <= 299; x += 10) await first.window.mouse.move(x, 300)
    await first.window.mouse.up()

    expect((await first.window.locator('.workspace-tab-column').boundingBox())!.width).toBe(300)

    await closeApp(first.app)

    // The quit save keeps the tabs in order, the active one and its pin; the active tab's place is the location.
    const saved = readPersisted(userDataDir)
    expect(saved.location).toEqual({ currentParentId: 'a', selectedNodeId: 'a1' })
    expect(saved.view?.workspaceTabs).toMatchObject({
      active: 1,
      list: [{ location: { currentParentId: null, selectedNodeId: 'a' } }, { pinned: true }],
    })
    expect(saved.view?.tabColumnWidth).toBe(300)

    const second = await launchTree(userDataDir, { vimPreference: false })

    await expect(second.window.locator('.workspace-tab-column')).toHaveCSS('width', '300px')
    await expect(parent(second.window)).toHaveValue('Alpha')
    await expect(node(second.window, 1)).toBeFocused()
    expect(await titles(second.window)).toEqual(['Top level', 'Alpha'])
    expect(await activeIndex(second.window)).toBe(1)
    await expect(second.window.locator('.workspace-tab-active .workspace-tab-pin svg')).toHaveCount(1)
    await expect.poll(() => tabMenuEnabled(second.app)).toEqual([false, true, true])
    await expect.poll(() => pinMenu(second.app)).toEqual(['Unpin Tab', true, false])

    await second.window.keyboard.press('Meta+1')

    await expect(node(second.window, 1)).toBeFocused()
    await expect(node(second.window, 1)).toHaveValue('Alpha')
  },
)

// @requirement PRODUCT.md §27.4
test(
  'hides and shows the tab column from the View menu and Ctrl+Cmd+S and reopens it hidden after a restart',
  { tag: '@boundary' },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, seed)
    const first = await launchTree(userDataDir, { vimPreference: false })
    const column = (window: Page) => window.locator('.workspace-tab-column')
    await node(first.window, 1).click()

    await expect.poll(() => sidebarMenu(first.app)).toEqual(['Hide Sidebar', false])

    await visitSearch(first.window, 'Alpha one')

    await expect(tabs(first.window)).toHaveCount(2)
    await expect.poll(() => sidebarMenu(first.app)).toEqual(['Hide Sidebar', true])

    await clickApplicationMenuItem(first.app, 'View', 'Hide Sidebar')

    await expect(column(first.window)).toHaveCount(0)
    await expect.poll(() => sidebarMenu(first.app)).toEqual(['Show Sidebar', true])
    // The tree takes the column's width back.
    expect((await node(first.window, 1).boundingBox())!.x).toBeLessThan(100)

    // A tab opened while the column is hidden keeps it hidden.
    await visitSearch(first.window, 'Beta one')

    await expect(parent(first.window)).toHaveValue('Beta')
    await expect(column(first.window)).toHaveCount(0)
    await expect.poll(() => tabMenuEnabled(first.app)).toEqual([true, true, true])

    await first.window.keyboard.press('Control+Meta+s')

    await expect(tabs(first.window)).toHaveCount(3)
    await expect.poll(() => sidebarMenu(first.app)).toEqual(['Hide Sidebar', true])
    await expect(node(first.window, 1)).toBeFocused()

    await first.window.keyboard.press('Control+Meta+s')

    await expect(column(first.window)).toHaveCount(0)
    await expect(node(first.window, 1)).toBeFocused()

    await closeApp(first.app)

    expect(readPersisted(userDataDir).view?.tabColumnHidden).toBe(true)

    const second = await launchTree(userDataDir, { vimPreference: false })

    await expect(parent(second.window)).toHaveValue('Beta')
    await expect(column(second.window)).toHaveCount(0)
    await expect.poll(() => sidebarMenu(second.app)).toEqual(['Show Sidebar', true])

    await clickApplicationMenuItem(second.app, 'View', 'Show Sidebar')

    await expect(tabs(second.window)).toHaveCount(3)
    expect(await activeIndex(second.window)).toBe(2)
  },
)

// A file that an earlier build saved with an Agenda tab and Agenda notes still opens: the tab reopens at its
// saved Tree place and the next save drops the removed fields (ADR 0040).
// @requirement PRODUCT.md §9.3
// @requirement PRODUCT.md §27.5
test(
  'reopens a saved Agenda tab at its Tree place and drops the Agenda fields on save',
  { tag: '@boundary' },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      version: 8,
      document: {
        ...seed.document,
        agendaDays: [
          { id: 'agenda-day:20734', text: '2026-10-08', children: [{ id: 'n', text: 'Call', children: [] }] },
        ],
      },
      location: seed.location,
      view: {
        expandedIds: [],
        agendaFolds: { days: [20734], overdueWeeks: [] },
        workspaceTabs: {
          active: 0,
          list: [{}, { agenda: true, location: { currentParentId: 'b', selectedNodeId: 'b1' } }],
        },
      },
    })
    const { app, window } = await launchTree(userDataDir, { vimPreference: false })

    expect(await titles(window)).toEqual(['Top level', 'Beta'])
    await expect(node(window, 1)).toHaveValue('Alpha')

    await window.keyboard.press('Meta+2')

    await expect(parent(window)).toHaveValue('Beta')
    await expect(node(window, 1)).toBeFocused()

    await window.keyboard.type('!')
    await closeApp(app)

    const saved = readPersisted(userDataDir) as unknown as {
      version: number
      document: Record<string, unknown>
      view: Record<string, unknown> & { workspaceTabs: { list: Array<Record<string, unknown>> } }
    }
    expect(saved.version).toBe(7)
    expect(saved.document).not.toHaveProperty('agendaDays')
    expect(saved.view).not.toHaveProperty('agendaFolds')
    expect(saved.view.workspaceTabs.list).toHaveLength(2)
    for (const tab of saved.view.workspaceTabs.list) expect(tab).not.toHaveProperty('agenda')
  },
)

// @requirement PRODUCT.md §27.1
// @requirement PRODUCT.md §27.4
test('selects, closes and reorders tabs with the pointer', { tag: '@input' }, async ({ userDataDir }) => {
  seedDocument(userDataDir, seed)
  const { window } = await launchTree(userDataDir, { vimPreference: false })
  await visitSearch(window, 'Alpha one')
  await visitSearch(window, 'Beta one')

  expect(await titles(window)).toEqual(['Top level', 'Alpha', 'Beta'])

  await tabs(window).nth(1).click()

  expect(await activeIndex(window)).toBe(1)
  await expect(parent(window)).toHaveValue('Alpha')
  await expect(window.locator('.node-input:focus')).toHaveCount(1)

  // Dragging the first tab down in small steps to the end moves it there and makes it active.
  const firstTab = (await tabs(window).nth(0).boundingBox())!
  const lastSlot = (await tabs(window).nth(2).boundingBox())!
  const x = firstTab.x + firstTab.width / 2
  await window.mouse.move(x, firstTab.y + firstTab.height / 2)
  await window.mouse.down()
  for (let y = firstTab.y + firstTab.height / 2; y < lastSlot.y + lastSlot.height; y += 6) await window.mouse.move(x, y)
  await window.mouse.up()

  expect(await titles(window)).toEqual(['Alpha', 'Beta', 'Top level'])
  expect(await activeIndex(window)).toBe(2)
  await expect(window.locator('.workspace-tab-active .workspace-tab-root svg')).toHaveCount(1)

  // A fast pointer passes two tabs in one upward move.
  const lastTab = (await tabs(window).nth(2).boundingBox())!
  const pitch = lastTab.y - firstTab.y
  await window.mouse.move(x, lastTab.y + lastTab.height / 2)
  await window.mouse.down()
  await window.mouse.move(x, lastTab.y + lastTab.height / 2 - 10)
  await window.mouse.move(x, lastTab.y + lastTab.height / 2 - pitch)
  await window.mouse.up()

  expect(await titles(window)).toEqual(['Top level', 'Alpha', 'Beta'])

  // The close button of an inactive tab closes only that tab; a middle click closes another one.
  await tabs(window).nth(2).hover()
  await tabs(window).nth(2).locator('.workspace-tab-close').click()

  expect(await titles(window)).toEqual(['Top level', 'Alpha'])
  expect(await activeIndex(window)).toBe(0)

  await expect(window.locator('.workspace-tab-new')).toHaveCount(0)
  await visitSearch(window, 'Beta one')

  expect(await titles(window)).toEqual(['Top level', 'Beta', 'Alpha'])
  expect(await activeIndex(window)).toBe(1)

  await tabs(window).nth(2).click({ button: 'middle' })

  expect(await titles(window)).toEqual(['Top level', 'Beta'])
  await expect(window.locator('.node-input:focus')).toHaveCount(1)
})

// @requirement PRODUCT.md §27.5
test(
  'keeps a pinned tab open against Cmd+W, the menu, the pointer and the command panel until it is unpinned',
  { tag: ['@boundary', '@render'] },
  async ({ userDataDir }, testInfo) => {
    seedDocument(userDataDir, seed)
    const { app, window } = await launchTree(userDataDir, { vimPreference: false })
    await visitSearch(window, 'Alpha one')
    await visitSearch(window, 'Beta one')

    await expect.poll(() => pinMenu(app)).toEqual(['Pin Tab', true, true])

    // The menu pins the active tab: it shows the pin in place of the close button, and Close Tab is disabled.
    await clickApplicationMenuItem(app, 'File', 'Pin Tab')

    await expect(window.locator('.workspace-tab-active .workspace-tab-pin svg')).toHaveCount(1)
    await expect(window.locator('.workspace-tab-active .workspace-tab-close')).toHaveCount(0)
    await expect.poll(() => pinMenu(app)).toEqual(['Unpin Tab', true, false])
    await window.screenshot({ path: testInfo.outputPath('pinned-tab.png') })

    // `Cmd+W` and a middle click leave the pinned tab, and Cmd+W does not end an open Find either.
    await window.keyboard.press('Meta+f')
    await expect(window.locator('.local-search-panel')).toHaveCount(1)
    await window.keyboard.press('Meta+w')

    await expect(window.locator('.local-search-panel')).toHaveCount(1)
    await expect(tabs(window)).toHaveCount(3)

    await window.keyboard.press('Escape')
    await tabs(window).nth(2).click({ button: 'middle' })

    await expect(tabs(window)).toHaveCount(3)
    expect(await activeIndex(window)).toBe(2)

    // An inactive pinned tab has no close button either, while the others keep theirs.
    await window.keyboard.press('Meta+1')

    expect(await activeIndex(window)).toBe(0)
    await expect(window.locator('.workspace-tab-pin')).toHaveCount(1)
    await expect(window.locator('.workspace-tab-close')).toHaveCount(2)
    await expect.poll(() => pinMenu(app)).toEqual(['Pin Tab', true, true])

    // The command panel unpins the tab through the same command; then the tab closes as any tab does.
    await window.keyboard.press('Meta+3')
    await window.keyboard.press('Meta+Shift+p')
    await window.getByRole('combobox', { name: 'Command' }).pressSequentially('toggle-pin-tab')
    await expect(window.locator('.command-state')).toHaveText('✓')
    await window.keyboard.press('Enter')

    await expect(window.locator('.command-panel')).toHaveCount(0)
    await expect(window.locator('.workspace-tab-pin')).toHaveCount(0)
    await expect.poll(() => pinMenu(app)).toEqual(['Pin Tab', true, true])

    await window.keyboard.press('Meta+w')

    await expect(tabs(window)).toHaveCount(2)
  },
)

// @requirement PRODUCT.md §20.14
// @requirement PRODUCT.md §20.14.7
// @requirement PRODUCT.md §27.1
// @requirement PRODUCT.md §27.3
test(
  'opens Search results in new tabs only when needed and returns to the original caret',
  { tag: ['@input', '@render'] },
  async ({ userDataDir }, testInfo) => {
    seedDocument(userDataDir, seed)
    const { window } = await launchTree(userDataDir, { vimPreference: false })
    await node(window, 1).click()
    await window.keyboard.press('Meta+.')
    const origin = node(window, 2)
    await origin.click()
    await window.keyboard.press('End')
    await window.keyboard.press('ArrowLeft')
    const originalCaret = 'Alpha two'.length - 1
    expect(await caret(window)).toBe(originalCaret)

    await window.keyboard.press('Meta+;')
    await window.getByRole('searchbox').fill('Beta one')
    const results = window.getByRole('listbox', { name: 'Search results' })
    await expect(results.getByRole('option', { name: 'Beta one', exact: true })).toBeVisible()
    await window.keyboard.press('Enter')

    await expect(tabs(window)).toHaveCount(2)
    expect(await titles(window)).toEqual(['Alpha', 'Beta'])
    expect(await activeIndex(window)).toBe(1)
    await expect(node(window, 1)).toBeFocused()
    await expect(node(window, 1)).toHaveValue('Beta one')
    expect(await caret(window)).toBe(0)
    await window.screenshot({ path: testInfo.outputPath('search-result-tab.png') })

    await window.keyboard.press('Meta+1')

    await expect(origin).toBeFocused()
    expect(await caret(window)).toBe(originalCaret)
    await window.screenshot({ path: testInfo.outputPath('search-origin-tab.png') })

    await window.keyboard.press('Meta+;')
    await window.getByRole('searchbox').fill('Beta one')
    await results.getByRole('option', { name: 'Beta one', exact: true }).locator('.recent-node-path').click()

    await expect(tabs(window)).toHaveCount(2)
    expect(await titles(window)).toEqual(['Alpha', 'Beta'])
    expect(await activeIndex(window)).toBe(1)
    await expect(node(window, 1)).toBeFocused()
    expect(await caret(window)).toBe(0)
  },
)

// A file saved before ADR 0041 may hold a tab that showed the removed keyword view (`keyword`). Loading ignores the
// field, so each such tab opens at its saved Tree place.
// @requirement PRODUCT.md §27.1
// @requirement PRODUCT.md §27.3
test(
  'opens tabs saved with the removed keyword view at their Tree places and saves them without it',
  { tag: '@boundary' },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      version: 7,
      document: { ...seed.document, keywords: ['Beta'] },
      location: { currentParentId: null, selectedNodeId: 'b' },
      view: {
        expandedIds: [],
        workspaceTabs: {
          active: 1,
          list: [{ location: { currentParentId: 'a', selectedNodeId: 'a2' }, keyword: 'Beta' }, { keyword: 'Beta' }],
        },
      },
    })
    const first = await launchTree(userDataDir, { vimPreference: false })

    expect(await titles(first.window)).toEqual(['Alpha', 'Top level'])
    expect(await activeIndex(first.window)).toBe(1)
    await expect(first.window.locator('[data-node-id="b"] .node-input')).toBeFocused()
    await expect(first.window.getByRole('heading', { name: 'Beta', exact: true })).toHaveCount(0)

    await first.window.keyboard.press('Meta+1')

    await expect(parent(first.window)).toHaveValue('Alpha')
    await expect(first.window.locator('[data-node-id="a2"] .node-input')).toBeFocused()

    await closeApp(first.app)

    const saved = readPersisted(userDataDir)
    expect((saved.document as { keywords?: string[] }).keywords).toEqual(['Beta'])
    expect(saved.view?.workspaceTabs).toEqual({
      active: 0,
      list: [{}, { location: { currentParentId: null, selectedNodeId: 'b' }, selectedRowTop: expect.any(Number) }],
    })
  },
)

// @requirement PRODUCT.md §20.14
test(
  'reuses the parent tab and scrolls only for a result outside its viewport',
  { tag: '@render' },
  async ({ userDataDir }) => {
    const children = Array.from({ length: 150 }, (_, i) => ({ id: `r${i}`, text: `Search row ${i}`, children: [] }))
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'a', text: 'Parent', children }] },
      location: { currentParentId: 'a', selectedNodeId: 'r0' },
    })
    const { window } = await launchTree(userDataDir, { vimPreference: false })
    const viewport = window.locator('.scroll-viewport')
    const scrollTop = () => viewport.evaluate((element) => element.scrollTop)
    const visit = async (text: string): Promise<void> => {
      await window.keyboard.press('Meta+;')
      await window.getByRole('searchbox').fill(text)
      await window.getByRole('option', { name: text, exact: true }).click()
    }

    await viewport.evaluate((element) => (element.scrollTop = 1400))
    await expect(window.locator('[data-node-id="r60"]')).toBeInViewport({ ratio: 1 })
    const original = await scrollTop()
    await visit('Search row 60')

    await expect(window.locator('[data-node-id="r60"] .node-input')).toBeFocused()
    expect(await scrollTop()).toBe(original)
    await expect(tabs(window)).toHaveCount(0)

    await visitSearch(window, 'Top level')
    await visit('Search row 61')

    await expect(window.locator('[data-node-id="r61"] .node-input')).toBeFocused()
    expect(await activeIndex(window)).toBe(0)
    await expect.poll(scrollTop).toBe(original)
    await visit('Search row 149')

    await expect(window.locator('[data-node-id="r149"]')).toBeInViewport({ ratio: 1 })
    expect(await scrollTop()).toBeGreaterThan(original)
    await expect(tabs(window)).toHaveCount(2)
  },
)

// @requirement PRODUCT.md §27.3
test('closes Find when the tab changes and keeps focus in the editor', { tag: '@input' }, async ({ userDataDir }) => {
  seedDocument(userDataDir, seed)
  const { window } = await launchTree(userDataDir, { vimPreference: false })
  await visitSearch(window, 'Alpha one')
  await window.keyboard.press('Meta+1')
  await window.keyboard.press('Meta+f')
  await window.keyboard.type('Beta')
  await window.keyboard.press('Enter')

  await expect(window.locator('.local-search-panel')).toHaveCount(1)

  await window.keyboard.press('Meta+Shift+BracketRight')

  await expect(window.locator('.local-search-panel')).toHaveCount(0)
  await expect(window.locator('.node-input:focus')).toHaveCount(1)

  await window.keyboard.press('Meta+f')
  await window.keyboard.type('Alp')
  await visitSearch(window, 'Beta one')

  await expect(tabs(window)).toHaveCount(3)
  await expect(window.locator('.local-search-panel')).toHaveCount(0)
  await expect(window.locator('.node-input:focus')).toHaveCount(1)
})

// @requirement PRODUCT.md §20.2.9
// @requirement PRODUCT.md §27.2
test('chooses tabs with Vim gt and gT', { tag: '@input' }, async ({ userDataDir }) => {
  const gamma = { id: 'c', text: 'Gamma', children: [{ id: 'c1', text: 'Gamma one', children: [] }] }
  seedDocument(userDataDir, { ...seed, document: { roots: [...seed.document.roots, gamma] } })
  const { window } = await launchTree(userDataDir, { vimPreference: true, initialMode: 'normal' })
  await visitSearch(window, 'Alpha one')
  await visitSearch(window, 'Beta one')
  await visitSearch(window, 'Gamma one')

  expect(await activeIndex(window)).toBe(3)

  await window.keyboard.type('gt')

  expect(await activeIndex(window)).toBe(0)

  await window.keyboard.type('gT')

  expect(await activeIndex(window)).toBe(3)

  await window.keyboard.type('2gt')

  expect(await activeIndex(window)).toBe(1)

  await window.keyboard.type('3gT')

  expect(await activeIndex(window)).toBe(2)

  await window.keyboard.type('9gt')

  expect(await activeIndex(window)).toBe(2)
  await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

  // The consumed `t` leaves no pending command: the next key is an ordinary Normal command.
  const before = await node(window, 1).inputValue()
  await window.keyboard.type('x')

  await expect.poll(async () => (await node(window, 1).inputValue()).length).toBe(before.length - 1)
})

// @requirement PRODUCT.md §27.1
// @requirement PRODUCT.md §27.2
test(
  'ends Vim Insert and Replace on tab changes and keeps the edits',
  { tag: '@input' },
  async ({ userDataDir }, testInfo) => {
    seedDocument(userDataDir, {
      ...seed,
      version: 7,
      view: { expandedIds: [], workspaceTabs: { active: 1, list: [{ location: seed.location }, {}] } },
    })
    const { window } = await launchTree(userDataDir, { vimPreference: true, initialMode: 'normal' })
    const mode = window.getByLabel('Vim mode')
    await window.keyboard.type('0iX')
    await expect(mode).toHaveText('INSERT')

    await window.keyboard.press('Meta+2')

    await expect(mode).toHaveText('INSERT')

    await window.keyboard.press('Meta+1')

    await expect(mode).toHaveText('NORMAL')
    await expect(node(window, 1)).toBeFocused()
    await expect(node(window, 1)).toHaveValue('XAlpha')
    expect(await caret(window)).toBe(0)
    await window.screenshot({ path: testInfo.outputPath('tab-vim-normal.png') })

    await window.keyboard.type('2RZ')
    await expect(mode).toHaveText('REPLACE')

    await tabs(window).nth(1).click()

    await expect(mode).toHaveText('NORMAL')
    await expect(node(window, 1)).toBeFocused()
    await expect(node(window, 1)).toHaveValue('ZAlpha')
    expect(await caret(window)).toBe(1)
  },
)

// @requirement PRODUCT.md §20.5
// @requirement PRODUCT.md §27.4
test('draws the tab column in light and dark', { tag: '@render' }, async ({ userDataDir }) => {
  seedDocument(userDataDir, seed)
  const { app, window } = await launchTree(userDataDir, { vimPreference: false })
  await setMainWindowBounds(app, { width: 1000, height: 640 })
  await visitSearch(window, 'Alpha one')
  await visitSearch(window, 'Beta one')
  await expect(tabs(window)).toHaveCount(3)
  await window.keyboard.press('Meta+1')
  await clickApplicationMenuItem(app, 'File', 'Pin Tab')
  await window.keyboard.press('Meta+2')
  // The pointer over the last tab shows its close button; the pinned first tab shows its pin.
  await tabs(window).nth(2).hover()
  const clip = { x: 0, y: 0, width: 480, height: 200 }

  expect(await titles(window)).toEqual(['Top level', 'Alpha', 'Beta'])
  await expect(window.locator('.workspace-tab-active')).toHaveAttribute('title', 'Alpha')
  await expect(tabs(window).nth(0).locator('.workspace-tab-pin')).toBeVisible()
  await expect(tabs(window).nth(2).locator('.workspace-tab-close')).toBeVisible()
  await expect(window).toHaveScreenshot('workspace-tabs-light.png', { clip })

  await window.emulateMedia({ colorScheme: 'dark' })

  await expect(window).toHaveScreenshot('workspace-tabs-dark.png', { clip })

  await window.emulateMedia({ colorScheme: 'light' })
})
