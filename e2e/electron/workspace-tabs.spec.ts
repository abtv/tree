// @editing-modes: independent
import type { ElectronApplication, Page } from '@playwright/test'
import type { TreeApi } from '../../src/shared/ipc'
import {
  clickApplicationMenuItem,
  closeApp,
  expect,
  launchTree,
  lockSystemClipboard,
  node,
  parent,
  readPersisted,
  seedDocument,
  setMainWindowBounds,
  test,
} from './fixtures'

// @requirement PRODUCT.md §27.4
test('shows all four tab shortcuts beside the window drag area', { tag: '@render' }, async ({ userDataDir }) => {
  const projects = ['Tree project', 'AI', 'Telegram project'].map((text, index) => ({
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
          { pinned: true, location: places[2]! },
        ],
      },
    },
  })
  const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
  await setMainWindowBounds(app, { width: 640, height: 480 })
  const tabs = window.getByRole('tab')
  const strip = window.getByRole('tablist')

  expect(await strip.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  const track = (await strip.boundingBox())!
  for (const shortcut of await strip.locator('.workspace-tab-shortcut').all()) {
    const bounds = (await shortcut.boundingBox())!
    expect(bounds.x).toBeGreaterThan(track.x)
    expect(bounds.x + bounds.width).toBeLessThan(track.x + track.width)
  }
  await tabs.last().click()
  await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
  await window.keyboard.press('Meta+3')
  await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true')
})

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

// @requirement PRODUCT.md §20.14.7
test(
  'focuses Top level when an open keyword view has lost its original branch',
  { tag: '@input' },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      version: 7,
      document: {
        roots: [
          { id: 'project', text: 'Alex project', children: [{ id: 'child', text: 'Ask Alex', children: [] }] },
          { id: 'other', text: 'Alex is here', children: [] },
        ],
        keywords: ['Alex'],
      },
      location: { currentParentId: 'project', selectedNodeId: 'child' },
    })
    const { window } = await launchTree(userDataDir, { vimPreference: true, initialMode: 'normal' })
    const editor = (id: string) => window.locator(`[data-node-id="${id}"] .node-input`)
    await editor('child')
      .locator('.keyword-text')
      .click({ modifiers: ['Meta'] })
    await expect(window.getByRole('heading', { name: 'Alex', exact: true })).toBeVisible()
    await editor('project').click()
    // `dd` also writes the system clipboard (PRODUCT.md §20.2.22).
    await lockSystemClipboard()
    await window.keyboard.type('dd')
    await expect(editor('project')).toHaveCount(0)

    await visitSearch(window, 'Top level', () => window.keyboard.press('Meta+t'))

    await expect(window.locator('.keyword-location-bar')).toHaveCount(0)
    await expect(editor('other')).toBeFocused()
    await expect(tabs(window)).toHaveCount(2)
  },
)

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
    await expect(window.locator('.workspace-tab-active .workspace-tab-shortcut')).toHaveText('⌘2')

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
    await expect(window.locator('.title-bar')).toHaveText('Tree')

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
// @requirement PRODUCT.md §16.1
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

    await closeApp(first.app)

    // The quit save keeps the tabs in order, the active one and its pin; the active tab's place is the location.
    const saved = readPersisted(userDataDir)
    expect(saved.location).toEqual({ currentParentId: 'a', selectedNodeId: 'a1' })
    expect(saved.view?.workspaceTabs).toMatchObject({
      active: 1,
      list: [{ location: { currentParentId: null, selectedNodeId: 'a' } }, { pinned: true }],
    })

    const second = await launchTree(userDataDir, { vimPreference: false })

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

  // Dragging the first tab in small steps to the end moves it there and makes it active.
  const strip = (await window.locator('.workspace-tabs').boundingBox())!
  const firstTab = (await tabs(window).nth(0).boundingBox())!
  const y = firstTab.y + firstTab.height / 2
  await window.mouse.move(firstTab.x + firstTab.width / 2, y)
  await window.mouse.down()
  for (let x = firstTab.x + firstTab.width / 2; x < strip.x + strip.width - 40; x += 15) await window.mouse.move(x, y)
  await window.mouse.up()

  expect(await titles(window)).toEqual(['Alpha', 'Beta', 'Top level'])
  expect(await activeIndex(window)).toBe(2)
  await expect(window.locator('.workspace-tab-active .workspace-tab-shortcut')).toHaveText('⌘3')
  await expect(window.locator('.workspace-tab-active .workspace-tab-root svg')).toHaveCount(1)

  // A fast pointer passes two tabs in one move.
  const lastTab = (await tabs(window).nth(2).boundingBox())!
  await window.mouse.move(lastTab.x + lastTab.width / 2, y)
  await window.mouse.down()
  await window.mouse.move(lastTab.x + lastTab.width / 2 - 10, y)
  await window.mouse.move(lastTab.x + lastTab.width / 2 - 2 * lastTab.width, y)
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

// @requirement PRODUCT.md §20.14
// @requirement PRODUCT.md §20.16.3
test(
  'reuses a keyword tab for both keyboard and pointer Search results',
  { tag: '@input' },
  async ({ userDataDir }, testInfo) => {
    seedDocument(userDataDir, { ...seed, document: { ...seed.document, keywords: ['Beta'] } })
    const { window } = await launchTree(userDataDir, { vimPreference: true, initialMode: 'normal' })
    const search = window.getByRole('searchbox', { name: 'Search query' })
    const result = window.getByRole('option', { name: 'Keyword Beta', exact: true })
    await window.keyboard.press('i')
    await window.keyboard.press('Meta+;')
    await expect(result).toHaveCount(1)
    await search.press('ArrowUp')
    await search.press('Enter')

    await expect(tabs(window)).toHaveCount(2)
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
    await expect(window.getByRole('heading', { name: 'Beta' })).toBeVisible()

    await window.keyboard.press('Meta+1')
    expect(await titles(window)).toEqual(['Top level', 'Beta'])
    await window.keyboard.press('Meta+;')
    await result.click()

    await expect(tabs(window)).toHaveCount(2)
    expect(await activeIndex(window)).toBe(1)
    await expect(window.getByRole('heading', { name: 'Beta' })).toBeVisible()
    await window.screenshot({ path: testInfo.outputPath('search-keyword-tab.png') })
  },
)

// @requirement PRODUCT.md §20.16.4
// @requirement PRODUCT.md §27.1
test('reopens a keyword tab that Search opened after a restart', { tag: '@boundary' }, async ({ userDataDir }) => {
  seedDocument(userDataDir, {
    ...seed,
    document: { ...seed.document, keywords: ['Beta'] },
    location: { currentParentId: 'a', selectedNodeId: 'a2' },
  })
  const first = await launchTree(userDataDir, { vimPreference: false })
  // Without a query, Search lists the keyword and no node named like it.
  await first.window.keyboard.press('Meta+;')
  await first.window.getByRole('option', { name: 'Keyword Beta', exact: true }).click()

  await expect(first.window.getByRole('heading', { name: 'Beta', exact: true })).toBeVisible()

  await closeApp(first.app)

  expect(readPersisted(userDataDir).view?.workspaceTabs?.list).toEqual([
    { location: { currentParentId: 'a', selectedNodeId: 'a2' }, selectedRowTop: expect.any(Number) },
    { keyword: 'Beta' },
  ])

  // Active at launch, the tab shows the keyword view instead of the Tree place it was opened from.
  const second = await launchTree(userDataDir, { vimPreference: false })

  await expect(second.window.getByRole('heading', { name: 'Beta', exact: true })).toBeVisible()
  await expect(second.window.locator('.keyword-location-bar')).toHaveCount(1)
  expect(await titles(second.window)).toEqual(['Alpha', 'Beta'])
  expect(await activeIndex(second.window)).toBe(1)
  // The first row is selected: the node Beta, whose text holds the keyword.
  await expect(second.window.locator('[data-node-id="b"] .node-input')).toBeFocused()

  await second.window.keyboard.press('Meta+1')

  await expect(parent(second.window)).toHaveValue('Alpha')

  await closeApp(second.app)

  // Inactive at launch, it shows the keyword view when it becomes active.
  const third = await launchTree(userDataDir, { vimPreference: false })

  expect(await titles(third.window)).toEqual(['Alpha', 'Beta'])
  expect(await activeIndex(third.window)).toBe(0)

  await third.window.keyboard.press('Meta+2')

  await expect(third.window.getByRole('heading', { name: 'Beta', exact: true })).toBeVisible()
  await expect(third.window.locator('[data-node-id="b"] .node-input')).toBeFocused()
})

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
test('draws the tab strip and its window areas in light and dark', { tag: '@render' }, async ({ userDataDir }) => {
  seedDocument(userDataDir, seed)
  const { app, window } = await launchTree(userDataDir, { vimPreference: false })
  await visitSearch(window, 'Alpha one')
  await visitSearch(window, 'Beta one')
  await expect(tabs(window)).toHaveCount(3)
  await window.keyboard.press('Meta+Shift+BracketLeft')
  await window.mouse.move(300, 300)
  const locationBar = (await window.locator('.location-bar').boundingBox())!
  const width = await window.evaluate(() => document.documentElement.clientWidth)
  const clip = { x: 0, y: 0, width, height: Math.ceil(locationBar.y + locationBar.height) }

  // The empty area at the right end is as wide as the window-control inset at the left end, and it drags the window.
  const strip = (await window.locator('.workspace-tabs').boundingBox())!
  const rightArea = await window.evaluate(
    ({ x, y }) => {
      const hit = document.elementFromPoint(x, y)
      return {
        inTab: hit?.closest('.workspace-tab') !== null,
        region: hit === null ? '' : getComputedStyle(hit).getPropertyValue('-webkit-app-region'),
      }
    },
    { x: width - strip.x / 2, y: strip.y + strip.height / 2 },
  )
  const controls = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.getWindowButtonPosition(),
  )

  expect(await titles(window)).toEqual(['Top level', 'Alpha', 'Beta'])
  expect(width - (strip.x + strip.width)).toBe(strip.x)
  expect(rightArea).toEqual({ inTab: false, region: 'drag' })
  expect(controls).toEqual({ x: 16, y: 16 })
  await expect(window).toHaveScreenshot('workspace-tabs-light.png', { clip })

  await window.emulateMedia({ colorScheme: 'dark' })

  await expect(window).toHaveScreenshot('workspace-tabs-dark.png', { clip })

  await window.emulateMedia({ colorScheme: 'light' })
})
