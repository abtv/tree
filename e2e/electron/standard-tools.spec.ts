// @editing-modes: both
import {
  test,
  expect,
  launchTree,
  seedDocument,
  node,
  setMainWindowBounds,
  clickApplicationMenuItem,
  describeForEachEditingMode,
  closeApp,
  lockSystemClipboard,
  unlockSystemClipboard,
  writeClipboardText,
} from './fixtures'

const leaf = (id: string, text: string) => ({ id, text, children: [] })
function seed(dir: string) {
  seedDocument(dir, {
    version: 7,
    document: {
      roots: [
        {
          id: 'week',
          text: 'Weekend in Lisbon',
          children: [
            {
              id: 'travel',
              text: 'Travel plans',
              children: [leaf('train', 'Book train tickets'), leaf('rooms', 'Confirm the hotel')],
            },
            leaf('museum', 'Visit the tile museum'),
            leaf('walk', 'Walk along the river'),
          ],
        },
        {
          id: 'packing',
          text: 'Packing list',
          children: [leaf('camera', 'Camera and film'), leaf('shoes', 'Walking shoes')],
        },
        leaf('budget', 'Shared expenses'),
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'travel' },
    view: { expandedIds: ['week', 'travel', 'packing'] },
  })
}

describeForEachEditingMode('Desktop editing controls', ({ mode }) => {
  test('limits the toolbar and row actions to standard editing @boundary', async ({ userDataDir }) => {
    seed(userDataDir)
    const { window: w } = await launchTree(userDataDir)

    await expect(node(w, 2)).toBeFocused()
    await expect(w.locator('.outline-tools')).toHaveCount(mode === 'standard' ? 1 : 0)
    await expect(w.locator('[data-node-id="travel"] .branch-more')).toHaveCount(mode === 'standard' ? 1 : 0)
  })
})

// These actions only exist while Vim editing is off. The register case crosses both modes.
test.describe('Standard editing', () => {
  test.use({ editingMode: 'standard' })

  test('ordinary editing and native menus @boundary', async ({ userDataDir }) => {
    seed(userDataDir)
    const { app, window: w } = await launchTree(userDataDir)
    const action = (name: string) => w.getByRole('menuitem', { name, exact: true }).click()
    const more = (name: string) =>
      w
        .getByRole('button', { name: 'Actions for ' + name, exact: true })
        .first()
        .click()
    const menu = async (group: string, label: string) => {
      await expect
        .poll(() =>
          app.evaluate(
            ({ Menu }, [group, label]) =>
              Menu.getApplicationMenu()
                ?.items.find((item) => item.label === group)
                ?.submenu?.items.find((item) => item.label === label)?.enabled,
            [group, label],
          ),
        )
        .toBe(true)
      await clickApplicationMenuItem(app, group, label)
    }
    await setMainWindowBounds(app, { width: 780, height: 560 })

    await expect(node(w, 2)).toBeFocused()
    for (const appearance of ['light', 'dark', 'gray', 'white'] as const) {
      await w.evaluate((a) => window.treeApi.setAppearance(a), appearance)
      await w.emulateMedia({ colorScheme: appearance === 'dark' ? 'dark' : 'light' })
      await expect(w.locator('html')).toHaveAttribute('data-appearance', appearance)
      await more('Travel plans')
      await expect(w.getByRole('menuitem', { name: 'Add child' })).toBeVisible()
      await w.mouse.move(350, 440)
      if (appearance === 'light' || appearance === 'dark')
        await expect(w.getByRole('menu', { name: 'Branch actions' })).toHaveScreenshot(
          'branch-menu-' + appearance + '.png',
        )
      await w.keyboard.press('Escape')
      await expect(node(w, 2)).toBeFocused()
    }
    await w.evaluate(() => window.treeApi.setAppearance('light'))
    await setMainWindowBounds(app, { width: 900, height: 640 })
    await expect.poll(() => w.evaluate(() => innerWidth)).toBe(900)
    await more('Travel plans')
    const branchMenu = w.locator('.outline-menu')
    await expect(branchMenu).toBeVisible()
    expect((await branchMenu.boundingBox())!.x).toBeGreaterThan(320)
    await clickApplicationMenuItem(app, 'Tree', 'About Tree')
    const about = w.locator('#app-about-dialog')
    await expect(about.getByRole('button', { name: 'Close' })).toBeFocused()
    await setMainWindowBounds(app, { width: 320, height: 320 })
    await expect.poll(() => w.evaluate(() => innerWidth)).toBe(320)
    await expect(branchMenu).toHaveCount(0)
    await w.keyboard.press('Escape')

    await expect(about).toBeHidden()
    await expect(node(w, 2)).toBeFocused()

    await setMainWindowBounds(app, { width: 780, height: 560 })
    await expect.poll(() => w.evaluate(() => innerWidth)).toBe(780)
    await more('Travel plans')
    await w.keyboard.press('ArrowDown')
    await w.keyboard.press('Meta+Shift+Equal')

    await expect(branchMenu).toHaveCSS('font-size', '14px')
    await expect(branchMenu.locator('[data-highlight]')).toHaveText('Add item below')
    await expect(node(w, 2)).toBeFocused()

    await w.keyboard.press('Meta+-')
    await w.keyboard.press('Enter')
    await expect(node(w, 5)).toBeFocused()
    await expect(node(w, 5)).toHaveValue('')
    await menu('Edit', 'Undo')
    await expect(node(w, 5)).toHaveValue('Visit the tile museum')
    await expect(node(w, 5)).toBeFocused()

    await node(w, 2).click()
    await expect(node(w, 2)).toBeFocused()
    await menu('Help', 'Tree Shortcuts')
    await expect(w.locator('.outline-help')).toBeVisible()
    await expect(w.locator('.outline-help kbd').first()).toHaveCSS('font-family', /JetBrains Mono/)

    await w.keyboard.press('Escape')
    await menu('View', 'Command Panel…')

    const command = w.getByRole('combobox', { name: 'Command' })
    await expect(command).toBeFocused()
    await command.fill('paste-branch')
    await expect(w.locator('#command-paste-branch')).toHaveAttribute('aria-disabled', 'true')
    await command.fill('cut')
    await expect(w.locator('#command-cut')).toHaveAttribute('aria-disabled', 'true')
    // Playwright normally waits for disabled options to become enabled before clicking.
    await w.locator('#command-cut').click({ force: true })
    await expect(command).toBeFocused()
    await w.keyboard.press('Escape')
    await w.getByRole('button', { name: 'Command panel (⇧⌘P)' }).click()
    await command.fill('add-child')
    await w.locator('#command-add-child').click()
    await expect(node(w, 3)).toBeFocused()
    await w.keyboard.type('Insurance')
    await expect(node(w, 3)).toHaveValue('Insurance')
    const copyEnabled = () =>
      app.evaluate(
        ({ Menu }) =>
          Menu.getApplicationMenu()
            ?.items.find((item) => item.label === 'Edit')
            ?.submenu?.items.find((item) => item.label === 'Copy')?.enabled,
      )
    await expect.poll(copyEnabled).toBe(false)
    await menu('Edit', 'Select All')
    await expect.poll(copyEnabled).toBe(true)
    await writeClipboardText(app, 'Passport')
    await menu('Edit', 'Paste')
    await expect(node(w, 3)).toHaveValue('Passport')
    unlockSystemClipboard()
    await menu('Edit', 'Undo')
    await expect(node(w, 3)).toHaveValue('Insurance')
    await menu('Edit', 'Redo')
    await expect(node(w, 3)).toHaveValue('Passport')
    await more('Travel plans')
    await action('Delete branch')
    await expect(node(w, 2)).toHaveValue('Visit the tile museum')
    await expect(w.locator('.status-notifications').getByText('Branch deleted', { exact: true })).toBeVisible()

    await w.getByRole('button', { name: 'Undo (⌘Z)' }).click()
    await expect(node(w, 2)).toHaveValue('Travel plans')
    await expect(w.getByText('Branch deleted', { exact: true })).toHaveCount(0)
    await menu('Outline', 'Delete Branch')
    await expect(node(w, 2)).toHaveValue('Visit the tile museum')
    await closeApp(app)
    const second = await launchTree(userDataDir, { vimPreference: 'saved' })
    const page = second.window
    await clickApplicationMenuItem(second.app, 'Outline', 'Show Archive')
    const archive = page.getByRole('region', { name: 'Archive' })
    await expect(archive.getByText('Travel plans', { exact: true })).toBeVisible()
    // Archive text is never selected or copied, so the menu offers neither command there (§27.6).
    const editEnabled = (label: string) =>
      second.app.evaluate(
        ({ Menu }, name) =>
          Menu.getApplicationMenu()
            ?.items.find((item) => item.label === 'Edit')
            ?.submenu?.items.find((item) => item.label === name)?.enabled,
        label,
      )
    await expect(archive.getByText('Travel plans', { exact: true })).toBeFocused()
    await expect.poll(() => editEnabled('Select All')).toBe(false)
    await expect.poll(() => editEnabled('Copy')).toBe(false)
    await archive.getByRole('button', { name: 'Actions for Travel plans' }).click()
    await expect(page.getByRole('menuitem', { name: 'Cut branch' })).toBeVisible()
    await page.keyboard.press('Meta+-')

    await expect(page.getByRole('menu')).toHaveCSS('font-size', '12px')

    await page.keyboard.press('Meta+=')
    await expect(page.getByRole('menu')).toHaveCSS('font-size', '13px')

    await lockSystemClipboard()
    await page.getByRole('menuitem', { name: 'Cut branch' }).click()
    await expect(archive.getByText('Archive is empty')).toBeVisible()
    await expect(
      page.locator('.status-notifications').getByText('Branch cut. Paste before closing Tree', { exact: true }),
    ).toBeVisible()

    await page.getByRole('button', { name: 'Top level', exact: true }).click()
    await page.getByRole('button', { name: 'Actions for Shared expenses' }).click()
    await page.getByRole('menuitem', { name: 'Paste branch' }).click()
    await expect(page.locator('.node-input:focus')).toHaveValue('Travel plans')
    await expect(page.locator('.status-notifications').getByText('Branch pasted', { exact: true })).toBeVisible()
    await expect(page.getByText(/Paste before closing Tree/)).toHaveCount(0)
    await page.locator('.node-row:has(.node-input:focus) .node-disclosure-triangle').click()
    await expect(page.getByRole('button', { name: 'Actions for Passport' })).toBeAttached()
    unlockSystemClipboard()
  })

  test('drag grip, move and keyboard safety @input', async ({ userDataDir }) => {
    seed(userDataDir)
    const { app, window: w } = await launchTree(userDataDir)
    const row = (id: string) => w.locator('[data-node-id="' + id + '"]')
    await setMainWindowBounds(app, { width: 780, height: 560 })
    await row('train').hover()
    const source = (await row('train').locator('.branch-grip').boundingBox())!
    const dest = (await row('packing').boundingBox())!
    await w.mouse.move(source.x + 10, source.y + 9)
    await w.mouse.down()
    await expect(row('train')).toHaveClass(/node-row-dragging/)
    await w.mouse.move(dest.x + 60, dest.y + 10)
    await expect(row('packing')).toHaveClass(/node-row-drop-on/)

    await w.mouse.up()
    await expect(node(w, 9)).toHaveValue('Book train tickets')
    await node(w, 2).focus()
    await w.keyboard.press('Meta+a')
    await row('travel').locator('.node-enter-control').click({ button: 'right' })
    await w.getByRole('menuitem', { name: 'Move to…' }).click()
    await w.getByPlaceholder('Find a destination').fill('the')
    await expect(w.locator('.outline-move').getByText('Walk along the river')).toBeVisible()
    await expect(w.getByRole('dialog', { name: 'Move to' })).toBeInViewport({ ratio: 1 })
    await expect(w.getByPlaceholder('Find a destination')).toBeFocused()
    await expect(w.locator('.outline-move').getByText('Confirm the hotel')).toHaveCount(0)

    await w.keyboard.press('Meta+=')

    const query = w.getByPlaceholder('Find a destination')
    await expect(query).toHaveCSS('font-size', '14px')
    await expect(query).toBeFocused()
    await expect(query).toHaveValue('the')
    await w.keyboard.press('Meta+-')
    await w.keyboard.press('Escape')
    await expect(node(w, 2)).toBeFocused()
    expect(
      await node(w, 2).evaluate((input: HTMLTextAreaElement) => [input.selectionStart, input.selectionEnd]),
    ).toEqual([0, 'Travel plans'.length])

    await row('travel').locator('.node-enter-control').click({ button: 'right' })
    await w.getByRole('menuitem', { name: 'Move to…' }).click()
    await w.getByPlaceholder('Find a destination').fill('expenses')
    // The rows listed before the result stay visible, but they cannot be chosen.
    await expect(w.locator('.outline-destinations')).toHaveAttribute('aria-busy', 'false')
    await expect(w.locator('.outline-destinations button')).toHaveText(['Top level', 'Shared expenses'])
    await w.locator('.outline-move').getByText('Shared expenses').click()
    await expect(row('travel').locator('.node-input')).toBeFocused()
    await w.keyboard.press('End')
    await w.keyboard.press('Meta+Backspace')
    await expect(row('travel').locator('.node-input')).toHaveValue('')
    await w.keyboard.press('Meta+z')
    await expect(row('travel').locator('.node-input')).toHaveValue('Travel plans')
    await w.keyboard.press('Meta+a')
    await w.keyboard.press('Backspace')
    await w.keyboard.press('Backspace')
    await w.keyboard.press('Meta+Backspace')
    await expect(row('travel')).toBeVisible()
    await expect(row('rooms')).toBeVisible()
  })

  test('outline actions and shared Vim register @boundary', async ({ userDataDir }) => {
    seed(userDataDir)
    const { app, window: w } = await launchTree(userDataDir)
    const outline = (label: string) => clickApplicationMenuItem(app, 'Outline', label)
    const row = (id: string) => w.locator('[data-node-id="' + id + '"]')
    const menu = async (id: string, label: string) => {
      await row(id).locator('.branch-more').click()
      await w.getByRole('menuitem', { name: label, exact: true }).click()
    }
    await menu('museum', 'Indent Tab')
    await expect(row('museum')).toHaveAttribute('data-depth', '2')
    await outline('Outdent')
    await expect(row('museum')).toHaveAttribute('data-depth', '1')
    await menu('budget', 'Star')
    await expect(row('budget').locator('.node-enter-control')).toHaveAttribute('data-starred', 'true')
    await expect(row('museum').locator('.node-input')).toBeFocused()
    await row('budget').locator('.branch-more').click()
    await expect(w.getByRole('menuitem', { name: 'Remove star', exact: true })).toBeVisible()
    // Marks left the product (ADR 0049), so the branch menu offers no mark item.
    await expect(w.getByRole('menuitem', { name: /mark/i })).toHaveCount(0)
    await w.getByRole('menuitem', { name: 'Strikethrough ⌘↩', exact: true }).click()
    await expect(row('budget').locator('.node-input')).toHaveClass(/node-input-struck/)
    await menu('travel', 'Duplicate branch')
    await expect(w.getByRole('button', { name: 'Actions for Travel plans' })).toHaveCount(2)
    await w.getByRole('button', { name: 'Undo (⌘Z)' }).click()
    await expect(w.getByRole('button', { name: 'Actions for Travel plans' })).toHaveCount(1)
    await lockSystemClipboard()
    await menu('travel', 'Cut branch')
    await expect(row('travel')).toHaveCount(0)
    await expect(w.locator('.status-notifications').getByText('Branch cut', { exact: true })).toBeVisible()
    await row('budget').locator('.node-input').click()
    await clickApplicationMenuItem(app, 'Edit', 'Vim Editing')
    await expect(w.getByLabel('Vim mode')).toHaveText('NORMAL')
    await expect(w.getByText('Branch cut', { exact: true })).toHaveCount(0)
    await expect(row('budget').locator('.node-input')).toBeFocused()
    await w.keyboard.press('p')
    await expect(w.getByRole('button', { name: 'Expand node 8' })).toBeVisible()
    await w.keyboard.type('yy')
    await clickApplicationMenuItem(app, 'Edit', 'Vim Editing')
    await expect(w.locator('.outline-tools')).toBeVisible()
    await menu('budget', 'Paste branch')
    await expect(w.getByRole('button', { name: 'Actions for Travel plans' })).toHaveCount(2)
    unlockSystemClipboard()
  })

  test('branch messages stay in the status bar @render', async ({ userDataDir }) => {
    seed(userDataDir)
    const { app, window: w } = await launchTree(userDataDir)
    await setMainWindowBounds(app, { width: 780, height: 560 })
    await expect(node(w, 2)).toBeFocused()
    const bar = w.locator('.status-bar')
    const status = bar.locator('.status-notifications')
    const geometry = () =>
      w.locator('.scroll-viewport').evaluate((view) => [view.clientHeight, view.scrollTop, view.scrollHeight])
    await expect(bar).toBeHidden()
    const before = await geometry()
    const feedback = (message: string) => status.getByText(message, { exact: true })
    const outline = (command: string) => clickApplicationMenuItem(app, 'Outline', command)
    await w.clock.install()
    await lockSystemClipboard()
    await outline('Copy Branch')
    await expect(feedback('Branch copied')).toBeVisible()
    expect(await geometry()).toEqual(before)
    await w.clock.fastForward(5100)
    await expect(feedback('Branch copied')).toHaveCount(0)
    await expect(bar).toBeHidden()
    expect(await geometry()).toEqual(before)
    await outline('Cut Branch')
    await expect(node(w, 2)).toHaveValue('Visit the tile museum')
    await expect(node(w, 2)).toBeFocused()
    await expect(feedback('Branch cut')).toBeVisible()
    await expect(w.getByText(/before closing Tree/)).toHaveCount(0)

    unlockSystemClipboard()
    for (const appearance of ['light', 'dark', 'gray', 'white'] as const) {
      await w.evaluate((a) => window.treeApi.setAppearance(a), appearance)
      await w.emulateMedia({ colorScheme: appearance === 'dark' ? 'dark' : 'light' })
      await expect(w.locator('html')).toHaveAttribute('data-appearance', appearance)
      await expect(feedback('Branch cut')).toBeVisible()
      const box = (await feedback('Branch cut').boundingBox())!
      const footer = (await w.locator('.status-bar').boundingBox())!
      expect(footer.height).toBe(27)
      expect(box.y).toBeGreaterThanOrEqual(footer.y)
      expect(box.y + box.height).toBeLessThanOrEqual(footer.y + footer.height)
      expect(box.x).toBeLessThan(footer.x + 25)
    }
    await w.keyboard.press('Meta+z')
    await expect(node(w, 2)).toHaveValue('Travel plans')
    await expect(feedback('Branch cut')).toHaveCount(0)
  })

  // @requirement PRODUCT.md §16.1.4
  // @requirement PRODUCT.md §2.2
  // @requirement PRODUCT.md §20.2.28
  test('keeps the path and commands usable at the minimum window size @render', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      version: 7,
      document: {
        roots: [
          {
            id: 'projects',
            text: 'Projects',
            children: [
              {
                id: 'research',
                text: 'Research',
                children: [{ id: 'studio', text: 'Studio', children: [leaf('lamp', 'Find a reading lamp')] }],
              },
            ],
          },
        ],
      },
      location: { currentParentId: 'studio', selectedNodeId: 'lamp' },
      view: { expandedIds: [] },
    })
    const { app, window: w } = await launchTree(userDataDir, { appearance: 'light' })

    await setMainWindowBounds(app, { width: 320, height: 320 })
    await w.mouse.move(300, 290)

    await expect
      .poll(() => w.evaluate(() => [innerWidth, innerHeight, document.body.scrollWidth]))
      .toEqual([320, 320, 320])
    const ancestors = w.locator('.location-link')
    await expect(ancestors).toHaveText(['Projects', 'Research'])
    const tools = (await w.locator('.outline-tools').boundingBox())!
    for (const link of await ancestors.all()) {
      const path = (await link.boundingBox())!
      expect(path.width).toBeGreaterThanOrEqual(13)
      expect(path.x + path.width).toBeLessThanOrEqual(tools.x)
    }
    await expect(w.locator('.location-bar')).toHaveScreenshot('minimum-location.png')

    await w.getByRole('button', { name: 'Tree shortcuts' }).click()
    const help = w.getByRole('dialog', { name: 'Tree shortcuts' })
    await expect(help).toBeFocused()
    await w.keyboard.press('Meta+-')
    await expect(help).toHaveCSS('font-size', '12px')
    await w.keyboard.press('Meta+=')
    await expect(help).toHaveCSS('font-size', '13px')
    await expect(help).toBeFocused()
    const done = help.getByRole('button', { name: /Done/ })
    await expect(done).not.toBeInViewport()
    await w.keyboard.press('PageDown')
    await expect(done).toBeInViewport({ ratio: 1 })

    await clickApplicationMenuItem(app, 'Tree', 'About Tree')
    const about = w.locator('#app-about-dialog')
    await expect(about.getByRole('button', { name: 'Close' })).toBeFocused()
    await w.keyboard.press('Escape')
    await expect(about).toBeHidden()
    await expect(help).toBeFocused()
    await expect(done).toBeInViewport({ ratio: 1 })

    await clickApplicationMenuItem(app, 'Tree', 'About Tree')
    await expect(about).toBeVisible()
    await setMainWindowBounds(app, { width: 340, height: 340 })
    await expect.poll(() => w.evaluate(() => innerWidth)).toBe(340)
    await about.getByRole('button', { name: 'Close' }).click()
    await expect(help).toBeFocused()

    await w.keyboard.press('Escape')
    await expect(node(w, 1)).toBeFocused()
    await setMainWindowBounds(app, { width: 320, height: 320 })
    await expect.poll(() => w.evaluate(() => innerWidth)).toBe(320)

    await w.getByRole('button', { name: 'Command panel (⇧⌘P)' }).click()

    const footer = w.locator('.action-palette footer')
    await expect(footer).toBeVisible()
    await expect(footer).toHaveScreenshot('minimum-command-hints.png')

    await w.keyboard.press('Escape')
    await ancestors.nth(1).click()

    await expect(w.getByRole('textbox', { name: 'Current parent' })).toHaveValue('Research')
  })

  test('toolbar icons and tooltips @render', async ({ userDataDir }) => {
    seed(userDataDir)
    const { app, window: w } = await launchTree(userDataDir)
    const toolbar = w.getByRole('toolbar', { name: 'Note tools' })
    const button = (name: string) => toolbar.getByRole('button', { name, exact: true })
    const labels = ['Undo (⌘Z)', 'Redo (⇧⌘Z)', 'Search (⌘F)', 'Command panel (⇧⌘P)', 'Tree shortcuts']
    const show = async (name: string) => {
      const b = button(name)
      await b.hover()
      const tip = b.locator('.status-tooltip')
      await expect(tip).toBeVisible()
      await expect(tip).toHaveText(name)
      await expect(toolbar.locator('.status-tooltip:visible')).toHaveCount(1)
      const rect = (await tip.boundingBox())!
      expect(rect.x).toBeGreaterThan(0)
      expect(rect.x + rect.width).toBeLessThan(await w.evaluate(() => innerWidth))
      expect(rect.y).toBeGreaterThan(38)
      await expect(node(w, 2)).toBeFocused()
    }

    await setMainWindowBounds(app, { width: 780, height: 560 })
    await expect(node(w, 2)).toBeFocused()
    await expect(toolbar.getByRole('button')).toHaveCount(5)
    await expect(button('Archive')).toHaveCount(0)
    for (const appearance of ['light', 'dark', 'gray', 'white'] as const) {
      await w.evaluate((a) => window.treeApi.setAppearance(a), appearance)
      await w.emulateMedia({ colorScheme: appearance === 'dark' ? 'dark' : 'light' })
      await expect(w.locator('html')).toHaveAttribute('data-appearance', appearance)
      await w.mouse.move(360, 365)
      await expect(toolbar.locator('.status-tooltip:visible')).toHaveCount(0)
      expect((await toolbar.innerText()).trim()).toBe('')

      if (appearance === 'light') {
        for (const label of labels) {
          await show(label)
        }
      }
      await show('Command panel (⇧⌘P)')
    }
    await w.evaluate(() => window.treeApi.setAppearance('light'))
    await setMainWindowBounds(app, { width: 640, height: 480 })
    await w.mouse.move(350, 340)
    await show('Tree shortcuts')
    await show('Search (⌘F)')
    await clickApplicationMenuItem(app, 'Outline', 'Show Archive')
    await w.mouse.move(350, 340)
    await expect(w.getByRole('region', { name: 'Archive' })).toBeVisible()
    await expect(toolbar.getByRole('button')).toHaveCount(5)
    await expect(button('Top level')).toHaveCount(0)
    await expect(toolbar.locator('.status-tooltip:visible')).toHaveCount(0)
    expect((await toolbar.innerText()).trim()).toBe('')

    await w.getByRole('button', { name: 'Top level', exact: true }).click()
    await expect(node(w, 2)).toBeVisible()
    await expect(button('Archive')).toHaveCount(0)
    await w.mouse.move(300, 350)
    await w.keyboard.press('Tab')
    await button('Search (⌘F)').focus()
    await expect(button('Search (⌘F)').locator('.status-tooltip')).toBeVisible()
  })
})
