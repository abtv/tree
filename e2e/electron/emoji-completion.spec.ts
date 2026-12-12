// @editing-modes: independent
import {
  expect,
  launchTree,
  seedDocument,
  setCursor,
  setFixedToday,
  setMainWindowContentSize,
  titleStripHeight,
  test,
  closeApp,
} from './fixtures'
import catalog from '../../src/domain/emoji-catalog.json'

function matchingShortcodes(query: string): string[] {
  return Object.keys(catalog).filter((shortcode) => new RegExp([...query].join('.*')).test(shortcode))
}

// emoji-completion.browser.test.tsx covers both editing modes and every scrolled suggestion.
// Exercise real keyboard and pointer acceptance through persistent history here.
test.describe('Emoji completion history', { tag: '@boundary' }, () => {
  test.use({ editingMode: 'standard' })

  // @requirement PRODUCT.md §20.12
  test('orders suggestions by accepted MRU and preserves it across restart', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'n', text: '2026-10-08 Plan ', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'n' },
    })
    const first = await launchTree(userDataDir)
    const input = first.window.getByRole('textbox', { name: 'Node 1', exact: true })
    const popup = first.window.getByRole('listbox', { name: 'Emoji suggestions' })
    await setFixedToday(first.window)
    await setCursor(input, 16)
    await first.window.keyboard.type(':rocket')
    await first.window.keyboard.press('Enter')
    await first.window.keyboard.type(' :cat')
    await first.window.keyboard.press('Tab')
    await first.window.keyboard.type(' :')

    await expect(popup.getByRole('option').nth(0)).toContainText(':cat:')
    await expect(popup.getByRole('option').nth(1)).toContainText(':rocket:')

    await first.window.keyboard.type('r')

    await expect(popup.getByRole('option').first()).toContainText(':rabbit:')
    await first.window.keyboard.press('Escape')
    await first.window.keyboard.type(' :')

    await expect(popup.getByRole('option').nth(0)).toContainText(':cat:')
    await expect(popup.getByRole('option').nth(1)).toContainText(':rocket:')
    await popup.getByRole('option').nth(1).click()
    await closeApp(first.app)

    const second = await launchTree(userDataDir)
    const restored = second.window.getByRole('textbox', { name: 'Node 1', exact: true })
    const end = await restored.evaluate((element) => element.textContent!.length)
    await setCursor(restored, end)
    await second.window.keyboard.type(' :')

    const options = second.window.getByRole('listbox', { name: 'Emoji suggestions' }).getByRole('option')
    await expect(options.nth(0)).toContainText(':rocket:')
    await expect(options.nth(1)).toContainText(':cat:')
    await expect(options.nth(2)).toContainText(`:${Object.keys(catalog).toSorted()[0]}:`)
  })
})

// Keep an actual Electron resize while a popup is open.
test.describe('Emoji completion in a small window', { tag: '@render' }, () => {
  test.use({ editingMode: 'standard' })

  // @requirement PRODUCT.md §20.12
  test('keeps an open short suggestion list reachable when the window shrinks', async ({ userDataDir }) => {
    const rowsBefore = 12
    seedDocument(userDataDir, {
      document: {
        roots: [
          ...Array.from({ length: rowsBefore }, (_, index) => ({
            id: `earlier-${index}`,
            text: `Earlier note ${index}`,
            children: [],
          })),
          { id: 'n', text: 'Plan ', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'n' },
    })
    const { window, app } = await launchTree(userDataDir)
    await setMainWindowContentSize(app, { width: 800, height: 720 })
    const input = window.getByRole('textbox', { name: `Node ${rowsBefore + 1}`, exact: true })
    await setCursor(input, 5)

    await window.keyboard.type(':rkt')
    const popup = window.getByRole('listbox', { name: 'Emoji suggestions' })
    await expect(popup.getByRole('option')).toHaveCount(matchingShortcodes('rkt').length)
    const shell = popup.locator('..')
    const initial = await shell.boundingBox()
    const editorBefore = await input.boundingBox()
    expect(initial!.y).toBeGreaterThan(editorBefore!.y)

    await setMainWindowContentSize(app, { width: 800, height: 460 })

    await expect.poll(() => window.evaluate(() => innerHeight)).toBe(460 + titleStripHeight)
    expect(initial!.y + initial!.height).toBeGreaterThan(await window.evaluate(() => innerHeight))
    await expect
      .poll(() =>
        shell.evaluate((element) => {
          const box = element.getBoundingClientRect()
          return box.top >= 0 && box.bottom <= innerHeight
        }),
      )
      .toBe(true)
    expect((await input.boundingBox())!.y).toBe(editorBefore!.y)
    expect((await shell.boundingBox())!.y).toBeLessThan(editorBefore!.y)
    await expect(input).toBeFocused()
    await window.keyboard.press('ArrowUp')
    await expect
      .poll(() =>
        popup.getByRole('option', { selected: true }).evaluate((option) => {
          const row = option.getBoundingClientRect()
          const box = option.closest('.date-popup')!.getBoundingClientRect()
          return row.top >= box.top && row.bottom <= box.bottom
        }),
      )
      .toBe(true)
  })
})
