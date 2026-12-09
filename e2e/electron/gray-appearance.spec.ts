// @editing-modes: vim
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  agendaDay,
  checkedApplicationSubmenuItems,
  clickApplicationSubmenuItem,
  closeApp,
  expect,
  launchTree,
  seedDocument,
  setAgendaToday,
  showView,
  test,
} from './fixtures'

test.use({ editingMode: 'vim' })
const appearanceMenu = { menu: 'View', submenu: 'Appearance' }

// The native Appearance menu, nativeTheme, the window background through close, and a restart.
// @requirement PRODUCT.md §20.5
// @requirement PRODUCT.md §20.2.28
test(
  'restores Gray through startup and reload, switches commands and keeps Automatic light or dark',
  {
    tag: '@boundary',
  },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'one', text: 'A quiet gray workspace', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    writeFileSync(join(userDataDir, 'data', 'appearance.json'), JSON.stringify('gray'))
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal', appearance: 'dark' })

    expect(await checkedApplicationSubmenuItems(app, appearanceMenu)).toEqual(['Gray'])
    expect(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe('light')
    expect(
      await app.evaluate(
        () =>
          (
            globalThis as unknown as {
              __treeWindowBackgrounds: Array<{ phase: string; color: string }>
            }
          ).__treeWindowBackgrounds,
      ),
    ).toEqual([{ phase: 'created', color: '#dddddd' }])
    await expect(window.locator('html')).toHaveCSS('background-color', 'rgb(221, 221, 221)')

    await window.reload()
    await expect(window.locator('.node-input')).toHaveValue('A quiet gray workspace')
    await expect(window.locator('html')).toHaveAttribute('data-appearance', 'gray')
    await expect(window.locator('html')).toHaveCSS('background-color', 'rgb(221, 221, 221)')

    for (const label of ['Light', 'Dark', 'Gray']) {
      await clickApplicationSubmenuItem(app, { ...appearanceMenu, label })
      await expect(window.locator('html')).toHaveAttribute('data-appearance', label.toLowerCase())
      expect(await checkedApplicationSubmenuItems(app, appearanceMenu)).toEqual([label])
    }

    await window.keyboard.press('Meta+Shift+p')
    await window.getByRole('combobox', { name: 'Command', exact: true }).fill('set-appearance-gray')
    await expect(window.locator('.command-state')).toHaveText('✓')
    await window.keyboard.press('Enter')
    expect(await window.evaluate(() => globalThis.window.treeApi.getAppearance())).toBe('gray')

    await clickApplicationSubmenuItem(app, { ...appearanceMenu, label: 'Automatic' })
    expect(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe('system')
    await expect(window.locator('html')).toHaveAttribute('data-appearance', 'system')
    for (const colorScheme of ['dark', 'light'] as const) {
      await window.emulateMedia({ colorScheme })
      await expect(window.locator('html')).toHaveCSS(
        'background-color',
        colorScheme === 'dark' ? 'rgb(63, 63, 63)' : 'rgb(251, 248, 241)',
      )
    }

    await clickApplicationSubmenuItem(app, { ...appearanceMenu, label: 'Gray' })
    let output = ''
    app.process().stdout!.on('data', (chunk: Buffer) => {
      output += chunk.toString()
    })
    await closeApp(app)

    expect(output).toContain('[tree-test-close-background] #dddddd')

    const restarted = await launchTree(userDataDir, { initialMode: 'normal' })
    await expect(restarted.window.locator('html')).toHaveCSS('background-color', 'rgb(221, 221, 221)')
    expect(await checkedApplicationSubmenuItems(restarted.app, appearanceMenu)).toEqual(['Gray'])
    await closeApp(restarted.app)
  },
)

// Committed baselines.
// @requirement PRODUCT.md §20.5
test(
  'renders Gray tree, Visual selection, search and command surfaces consistently',
  { tag: '@render' },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'one', text: '#design A quiet workspace', children: [] },
          { id: 'two', text: '@alex Review the gray palette', children: [] },
          { id: 'three', text: 'Keep the surrounding text readable', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await clickApplicationSubmenuItem(app, { ...appearanceMenu, label: 'Gray' })
    await expect(window.locator('html')).toHaveCSS('background-color', 'rgb(221, 221, 221)')
    await expect(window).toHaveScreenshot('gray-tree.png')

    await window.keyboard.press('V')
    await window.keyboard.press('j')
    await expect(window.locator('.node-row-visual-selected')).toHaveCount(2)
    await expect(window).toHaveScreenshot('gray-visual.png')
    await window.keyboard.press('Escape')
    await window.keyboard.press('j')
    await expect(window).toHaveScreenshot('gray-moved-focus.png')

    // The Replace badge and the pin tooltip use the palette's muted fills, not saturated blocks.
    await window.keyboard.press('Shift+R')
    await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')
    await window.locator('.status-tooltip-anchor').last().hover()
    await expect(window.locator('.status-tooltip').last()).toBeVisible()
    const size = await window.evaluate(() => ({ width: innerWidth, height: innerHeight }))
    await expect(window).toHaveScreenshot('gray-replace-tooltip.png', {
      clip: { x: size.width - 360, y: size.height - 72, width: 360, height: 72 },
    })
    await window.mouse.move(10, 200)
    await window.keyboard.press('Escape')
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

    await window.keyboard.press('Meta+;')
    await window.getByRole('searchbox', { name: 'Search query', exact: true }).fill('gray')
    await expect(window.locator('.recent-node-row')).toHaveCount(1)
    await expect(window.locator('.global-search-popup')).toHaveScreenshot('gray-search.png')

    await window.getByRole('searchbox', { name: 'Search query', exact: true }).fill('#design')
    const popup = window.locator('.global-search-popup')
    await expect(popup.locator('.recent-node-row')).toHaveCount(1)
    await expect(popup.locator('.recent-node-text .node-search-match')).toHaveText('#design')
    await expect(popup).toHaveScreenshot('gray-literal-search.png')
    await window.keyboard.press('Escape')

    await window.keyboard.press('Meta+Shift+p')
    await window.getByRole('combobox', { name: 'Command', exact: true }).fill('appearance')
    await expect(window.locator('.command-row')).toHaveCount(5)
    await expect(window.locator('.command-panel')).toHaveScreenshot('gray-commands.png')
    await closeApp(app)
  },
)

// The native Appearance menu, the window background through close, and a restart.
// @requirement PRODUCT.md §20.5
// @requirement PRODUCT.md §20.2.28
test(
  'switches to White, keeps its native background through close and restores it at startup',
  {
    tag: '@boundary',
  },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'one', text: '#design Plan the next review', children: [] },
          { id: 'two', text: '@alex Review the outline', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal', appearance: 'dark' })
    const html = window.locator('html')

    await clickApplicationSubmenuItem(app, { ...appearanceMenu, label: 'White' })
    await expect(html).toHaveAttribute('data-appearance', 'white')
    await expect(html).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await expect(window.locator('.title-bar')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    expect(await checkedApplicationSubmenuItems(app, appearanceMenu)).toEqual(['White'])
    expect(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe('light')
    await expect(window).toHaveScreenshot('white-tree.png')

    await clickApplicationSubmenuItem(app, { ...appearanceMenu, label: 'Gray' })
    await expect(html).toHaveCSS('background-color', 'rgb(221, 221, 221)')
    await window.keyboard.press('Meta+Shift+p')
    const command = window.getByRole('combobox', { name: 'Command', exact: true })
    await command.fill('set-appearance-white')
    await command.press('Enter')
    await expect(html).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    expect(await checkedApplicationSubmenuItems(app, appearanceMenu)).toEqual(['White'])

    await window.reload()
    await expect(window.locator('.node-input').first()).toHaveText('#design Plan the next review')
    await expect(html).toHaveAttribute('data-appearance', 'white')
    await expect(html).toHaveCSS('background-color', 'rgb(255, 255, 255)')

    let output = ''
    app.process().stdout!.on('data', (chunk: Buffer) => {
      output += chunk.toString()
    })
    await closeApp(app)
    expect(output).toContain('[tree-test-close-background] #ffffff')

    const restarted = await launchTree(userDataDir, { initialMode: 'normal', appearance: 'dark' })
    await expect(restarted.window.locator('html')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    expect(await checkedApplicationSubmenuItems(restarted.app, appearanceMenu)).toEqual(['White'])
    expect(
      await restarted.app.evaluate(
        () => (globalThis as typeof globalThis & { __treeWindowBackgrounds: unknown }).__treeWindowBackgrounds,
      ),
    ).toEqual([{ phase: 'created', color: '#ffffff' }])
    await closeApp(restarted.app)
  },
)

// Committed baselines.
// @requirement PRODUCT.md §20.11
test(
  'uses the surrounding Gray text color and weight for dates in Tree and Agenda',
  { tag: '@render' },
  async ({ userDataDir }) => {
    const text = '#2020-01-01 2020-01-01 #design'
    seedDocument(userDataDir, {
      version: 8,
      document: {
        roots: [
          { id: 'one', text, children: [] },
          { id: 'two', text: 'A quiet gray workspace', children: [] },
        ],
        agendaDays: [agendaDay('2026-10-08', [{ id: 'calendar', text, children: [] }])],
      },
      location: { currentParentId: null, selectedNodeId: 'two' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await clickApplicationSubmenuItem(app, { ...appearanceMenu, label: 'Gray' })

    for (const view of ['tree', 'agenda']) {
      if (view === 'agenda') {
        await setAgendaToday(window)
        await showView(app, 'agenda')
      }

      const dates = window.locator('.date-past')
      await expect(dates).toHaveText(['2020-01-01', '2020-01-01'])
      for (const date of await dates.all()) {
        expect(
          await date.evaluate((element) => {
            const text = getComputedStyle(element.closest('.node-input')!)
            const style = getComputedStyle(element)
            return [style.color, style.fontWeight].join(' ') === [text.color, text.fontWeight].join(' ')
          }),
        ).toBe(true)
      }
      await expect(window).toHaveScreenshot(`gray-dates-${view}.png`)
    }

    await closeApp(app)
  },
)
