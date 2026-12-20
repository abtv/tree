// @editing-modes: independent
import {
  closeApp,
  expect,
  launchTree,
  node,
  screenshotContentSize,
  seedDocument,
  setCursor,
  setMainWindowBounds,
  setMainWindowContentSize,
  test,
  typeInto,
} from './fixtures'

// The disabled ligatures are set on the document root, whatever the editing mode. The shared Insert typography keeps
// Standard-mode baselines (docs/DEVELOPMENT.md §8), so these cases run once, in Standard editing, with the baseline
// names they had under the per-mode helper.
test.describe('typography (standard editing)', { tag: '@render' }, () => {
  test.use({ editingMode: 'standard' })

  // @requirement PRODUCT.md §20.3
  test('scales note lines, gaps and markers without moving the caret', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          {
            id: 'trip',
            text: 'Weekend in Lisbon',
            starred: true,
            children: [
              { id: 'walk', text: 'Walk along the river from the old market to the ferry terminal.', children: [] },
              { id: 'coffee', text: 'Coffee at the station', children: [] },
            ],
          },
        ],
      },
      location: { currentParentId: 'trip', selectedNodeId: 'walk' },
    })
    const { app, window } = await launchTree(userDataDir, { appearance: 'light' })
    await window.emulateMedia({ colorScheme: 'light' })
    // Narrow enough that the first note wraps at the larger size.
    await setMainWindowContentSize(app, { width: 640, height: 360 })
    const editor = node(window, 1)
    const status = window.locator('.note-size-status')
    await setCursor(editor, 5)
    await expect(editor).toHaveCSS('font-size', '15px')
    await expect(status).toHaveCount(0)

    await window.keyboard.press('Meta+Shift+Equal')
    for (let i = 0; i < 6; i++) await window.keyboard.press('Meta+=')

    await expect(editor).toBeFocused()
    await expect(editor).toHaveCSS('font-size', '22px')
    await expect(node(window, 2)).toHaveCSS('font-size', '22px')
    await expect(window.locator('.current-parent-input')).toHaveCSS('font-size', '35.2px')
    await expect(status).toHaveText('Font size 22 px')
    await expect(window.locator('.status-bar')).toHaveCSS('height', '27px')
    expect(await editor.evaluate((field: HTMLTextAreaElement) => field.selectionStart)).toBe(5)
    const marker = (await window.locator('.node-enter-control').first().boundingBox())!
    const text = (await editor.boundingBox())!
    expect(text.height).toBe(60)
    expect(marker.width).toBe(22)
    expect(text.x + 6 - (marker.x + marker.width)).toBeGreaterThanOrEqual(7)
    expect((await node(window, 2).boundingBox())!.y - text.y - text.height).toBe(7)
    expect(marker.y + marker.height / 2).toBeCloseTo(text.y + 15, 0)
    await expect(window).toHaveScreenshot('larger-notes.png')

    await window.keyboard.press('Meta+-')

    await expect(editor).toHaveCSS('font-size', '21px')
    await expect(status).toHaveText('Font size 21 px')

    await closeApp(app)
    const restarted = await launchTree(userDataDir, { appearance: 'light' })

    await expect(node(restarted.window, 1)).toHaveCSS('font-size', '21px')
    await expect(restarted.window.locator('.note-size-status')).toHaveCount(0)
    await restarted.window.screenshot({ path: test.info().outputPath('restored-note-size.png') })

    await restarted.window.keyboard.press('Meta+-')
    await restarted.window.reload()

    await expect(node(restarted.window, 1)).toHaveCSS('font-size', '20px')
    await expect(restarted.window.locator('.note-size-status')).toHaveCount(0)

    for (let i = 0; i < 5; i++) await restarted.window.keyboard.press('Meta+=')

    await expect(restarted.window.locator('.note-size-status')).toHaveText('Font size 24 px')
    await restarted.window.reload()
    await expect(node(restarted.window, 1)).toHaveCSS('font-size', '24px')
    await expect(restarted.window.locator('.note-size-status')).toHaveCount(0)
  })

  // The standard status bar appears on the first size change, reducing the available result height.
  // @requirement PRODUCT.md §20.3
  // @requirement PRODUCT.md §20.14
  // @requirement PRODUCT.md §20.2.28
  // @requirement PRODUCT.md §20.5
  test('keeps the query and selection visible while resizing Search and actions', async ({ userDataDir }) => {
    const children = Array.from({ length: 80 }, (_, i) => ({
      id: `trip-${i}`,
      text: `Trip ${i + 1} to the lake by train`,
      children: [],
    }))
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'root', text: 'Weekends', children }] },
      location: { currentParentId: null, selectedNodeId: 'root' },
    })
    const { app, window } = await launchTree(userDataDir)
    await setMainWindowBounds(app, { width: 320, height: 580 })
    const search = window.getByRole('dialog', { name: 'Search' })
    const input = search.getByRole('searchbox')
    const result = search.getByRole('option', { selected: true })

    await window.keyboard.press('Meta+f')
    await input.fill('trip')
    await expect(search.getByLabel('Result position')).toHaveText('1 / 80')
    for (let i = 0; i < 17; i++) await window.keyboard.press('ArrowDown')
    await input.evaluate((field: HTMLInputElement) => field.setSelectionRange(1, 3))

    await expect(search).toHaveCSS('width', '304px')
    const title = result.locator('.recent-node-text')
    const path = result.locator('.recent-node-path')
    expect((await title.boundingBox())!.x).toBeCloseTo((await path.boundingBox())!.x, 0)
    expect((await title.boundingBox())!.x - (await result.boundingBox())!.x).toBe(8)

    for (const [keys, presses, size] of [
      ['Meta+Shift+Equal', 1, 16],
      ['Meta+=', 6, 22],
      ['Meta+-', 12, 10],
    ] as const) {
      for (let i = 0; i < presses; i++) await window.keyboard.press(keys)

      await expect(title).toHaveCSS('font-size', `${size}px`)
      await expect(title).toHaveText('Trip 18 to the lake by train')
      await expect(search.getByLabel('Result position')).toHaveText('18 / 80')
      await expect(input).toBeFocused()
      await expect(input).toHaveValue('trip')
      expect(await input.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([1, 3])
      await expect(result).toBeInViewport({ ratio: 0.99 })
      expect(await search.getByRole('option').count()).toBeLessThanOrEqual(40)
    }

    await window.keyboard.press('ArrowDown')
    await expect(search.getByLabel('Result position')).toHaveText('19 / 80')
    const searchField = (await input.boundingBox())!
    const results = (await search.getByRole('listbox').boundingBox())!
    const gap = results.y - searchField.y - searchField.height
    expect(gap).toBeGreaterThan(0)
    await expect(input).toHaveCSS('outline-style', 'solid')

    await window.keyboard.press('Escape')
    await expect(node(window, 1)).toBeFocused()
    await expect(node(window, 1)).toHaveCSS('font-size', '10px')

    await window.keyboard.press('Meta+Shift+p')
    const palette = window.locator('.action-palette')
    const selected = palette.getByRole('option', { selected: true })
    await expect(palette).toHaveCSS('width', '304px')
    const actionField = palette.locator('.command-input-line')
    const field = (await actionField.boundingBox())!
    const actions = (await palette.getByRole('listbox').boundingBox())!
    expect(field.height).toBe(searchField.height)
    expect(actions.y - field.y - field.height).toBeCloseTo(gap)
    await expect(actionField).toHaveCSS('outline-style', 'solid')
    await expect(palette.locator('footer span')).toHaveText([/\d+ of \d+/, '↑↓ Select', '↵ Run', 'Esc Close'])
    await expect(selected.locator('.command-description')).toHaveCSS('font-size', '10px')
    await expect(palette.locator('footer')).toHaveCSS('font-size', '10px')
    await window.keyboard.press('ArrowUp')
    const last = await selected.getAttribute('id')

    for (let i = 0; i < 12; i++) await window.keyboard.press('Meta+=')

    await expect(selected).toHaveAttribute('id', last!)
    await expect(selected.locator('.command-description')).toHaveCSS('font-size', '22px')
    await expect(selected).toBeInViewport({ ratio: 0.99 })
    await expect(palette.locator('footer')).toHaveCSS('font-size', '13px')
    expect(await palette.locator('footer').evaluate((bar) => bar.scrollWidth <= bar.clientWidth)).toBe(true)
    await expect(palette.getByRole('combobox')).toBeFocused()
  })

  // @requirement PRODUCT.md §20.3
  test('typed URL characters render as typed, without font ligatures', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'root', text: '', links: [], children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'root' },
    })
    const { app, window } = await launchTree(userDataDir)

    await setMainWindowContentSize(app, screenshotContentSize)
    const editor = node(window, 1)

    await typeInto(editor, 'http://localhost:8080 test me')

    await expect(editor).toHaveText('http://localhost:8080 test me')
    // The bundled font draws "://l" as a ligature that moves the second slash and reads as ": /l".
    await expect(editor).toHaveCSS('font-variant-ligatures', 'none')
    await expect(editor).toHaveScreenshot('typed-url-without-ligatures-standard.png')
  })

  // @requirement PRODUCT.md §20.3
  test('linked text renders without font ligatures', async ({ userDataDir }) => {
    const url = 'http://localhost:8080'
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'root', text: url, links: [{ start: 0, end: url.length, url }], children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'root' },
    })
    const { app, window } = await launchTree(userDataDir)

    await setMainWindowContentSize(app, screenshotContentSize)
    const editor = node(window, 1)

    await expect(editor).toHaveAttribute('contenteditable', 'true')
    await expect(editor).toHaveCSS('font-variant-ligatures', 'none')
    await expect(editor).toHaveScreenshot('linked-url-without-ligatures-standard.png')
  })
})
