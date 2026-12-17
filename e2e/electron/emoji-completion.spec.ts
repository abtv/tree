// @editing-modes: independent
import {
  expect,
  launchTree,
  seedDocument,
  setCursor,
  setMainWindowContentSize,
  titleStripHeight,
  test,
  closeApp,
  clickApplicationMenuItem,
} from './fixtures'
import catalog from '../../src/domain/emoji-catalog.json'

function matchingShortcodes(query: string): string[] {
  return Object.keys(catalog).filter((shortcode) => new RegExp([...query].join('.*')).test(shortcode))
}

// emoji-completion.browser.test.tsx covers both editing modes and every scrolled suggestion.
// Exercise real keyboard and pointer acceptance through persistent history here.
test.describe('Emoji completion history', { tag: ['@boundary', '@linux'] }, () => {
  test.use({ editingMode: 'standard' })

  // @requirement PRODUCT.md §20.12
  test('orders suggestions by accepted MRU and preserves it across restart', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [{ id: 'n', text: 'https://ab Plan ', links: [{ start: 0, end: 10, url: 'https://ab' }], children: [] }],
      },
      location: { currentParentId: null, selectedNodeId: 'n' },
    })
    const first = await launchTree(userDataDir)
    const input = first.window.getByRole('textbox', { name: 'Node 1', exact: true })
    const popup = first.window.getByRole('listbox', { name: 'Emoji suggestions' })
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
  test(
    'keeps the popup inside the window at the bottom and right edges',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      const roots = Array.from({ length: 30 }, (_, index) => ({
        id: `r${index}`,
        text: index === 29 ? `${'a'.repeat(24)} ` : `Row ${index}`,
        children: [],
      }))
      seedDocument(userDataDir, {
        document: { roots },
        location: { currentParentId: null, selectedNodeId: 'r29' },
      })
      const { window, app } = await launchTree(userDataDir)

      await setMainWindowContentSize(app, { width: 360, height: 240 })
      const input = window.getByRole('textbox', { name: 'Node 30', exact: true })

      await setCursor(input, 25)
      await window.keyboard.type(':rocke')
      const popup = window.locator('.emoji-popup')

      await expect(popup).toBeVisible()

      const geometry = await window.evaluate(() => {
        const box = document.querySelector('.emoji-popup')!.getBoundingClientRect()
        const row = Array.from(document.querySelectorAll('.node-row')).at(-1)!.getBoundingClientRect()
        return {
          box: { top: box.top, bottom: box.bottom, left: box.left, right: box.right },
          rowTop: row.top,
          width: document.documentElement.clientWidth,
          height: document.documentElement.clientHeight,
        }
      })

      expect(geometry.box.left).toBeGreaterThanOrEqual(0)
      expect(geometry.box.right).toBeLessThanOrEqual(geometry.width)
      expect(geometry.box.top).toBeGreaterThanOrEqual(0)
      expect(geometry.box.bottom).toBeLessThanOrEqual(geometry.height)
      expect(geometry.box.bottom).toBeLessThanOrEqual(geometry.rowTop)

      const rows = await popup.getByRole('option').evaluateAll((options) =>
        options.map((option) => {
          const spans = Array.from(option.querySelectorAll('span'))
          return spans.map((span) => {
            const range = document.createRange()
            range.selectNodeContents(span)
            // React renders the two colons and shortcode as separate text nodes on one line.
            return new Set(Array.from(range.getClientRects(), (rect) => rect.top)).size
          })
        }),
      )

      expect(rows).toEqual(Array.from({ length: 3 }, () => [1, 1]))
    },
  )

  for (const appearance of ['light', 'dark'] as const) {
    // @requirement PRODUCT.md §20.12
    test(`offers only emoji after opening legacy notes in ${appearance}`, async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        version: 7,
        document: { roots: [{ id: 'n', text: '', children: [] }], keywords: ['Project'] },
        location: { currentParentId: null, selectedNodeId: 'n' },
      })
      const { window, app } = await launchTree(userDataDir, { appearance })
      await window.emulateMedia({ colorScheme: appearance })
      const input = window.getByRole('textbox', { name: 'Node 1', exact: true })
      await input.focus()

      await window.keyboard.type('Proj')

      await expect(window.getByRole('listbox')).toHaveCount(0)

      await window.keyboard.type(' 2026-02-31 tomorrow')

      await expect(window.getByRole('listbox')).toHaveCount(0)
      await expect(input).toHaveValue('Proj 2026-02-31 tomorrow')

      await window.keyboard.type(' :rkt')

      await expect(window.getByRole('listbox', { name: 'Emoji suggestions' })).toBeVisible()
      const geometry = await input.evaluate((element) => {
        const popup = document.querySelector('.emoji-popup')!.getBoundingClientRect()
        const row = element.closest('.node-row')!.getBoundingClientRect()
        const style = getComputedStyle(element)
        const context = document.createElement('canvas').getContext('2d')!
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
        const expectedLeft =
          element.getBoundingClientRect().left +
          parseFloat(style.paddingLeft) +
          context.measureText('Proj 2026-02-31 tomorrow ').width
        return { popupTop: popup.top, rowBottom: row.bottom, popupLeft: popup.left, expectedLeft }
      })
      expect(Math.abs(geometry.popupTop - geometry.rowBottom)).toBeLessThan(1)
      expect(Math.abs(geometry.popupLeft - geometry.expectedLeft)).toBeLessThan(2)
      await expect(window.locator('.emoji-popup')).toHaveScreenshot(`emoji-popup-${appearance}.png`)

      await window.keyboard.press('MetaRight+=')

      await expect(input).toHaveCSS('font-size', '16px')
      await expect(window.getByRole('listbox')).toHaveCount(0)
      await expect(input).toHaveValue('Proj 2026-02-31 tomorrow :rkt')

      await window.keyboard.press('Backspace')
      await expect(window.getByRole('listbox', { name: 'Emoji suggestions' })).toBeVisible()
      await clickApplicationMenuItem(app, 'Edit', 'Vim Editing')

      await expect(window.getByRole('listbox')).toHaveCount(0)
      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
    })
  }

  // @requirement PRODUCT.md §20.12
  test(
    'keeps an open short suggestion list reachable when the window shrinks',
    { tag: '@linux' },
    async ({ userDataDir }) => {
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
            const box = option.closest('.emoji-popup')!.getBoundingClientRect()
            return row.top >= box.top && row.bottom <= box.bottom
          }),
        )
        .toBe(true)
    },
  )
})
