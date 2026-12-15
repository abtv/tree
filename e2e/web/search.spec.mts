// @editing-modes: both
import { test, expect, primaryKey } from './fixtures.mts'

function describeForEachEditingMode(title: string, body: (vimEnabled: boolean) => void) {
  for (const vimEnabled of [false, true]) {
    test.describe(`${title} [${vimEnabled ? 'vim' : 'standard'} editing]`, () => body(vimEnabled))
  }
}

// @requirement PRODUCT.md §20.14
// @requirement PRODUCT.md §20.14.7
describeForEachEditingMode('Browser search', (vimEnabled) => {
  test('opens the one Search from the browser menu, the primary shortcut and Vim /', async ({
    newContext,
    baseURL,
  }) => {
    const context = await newContext()
    const page = await context.newPage()
    await page.goto(baseURL!)
    await page.waitForFunction(() => window.prototypeStore?.getSnapshot().status === 'ready')
    await page.evaluate(async () => {
      await window.treeApi.save({
        version: 1,
        document: {
          roots: [
            { id: 'one', text: 'apple apple apple', children: [] },
            { id: 'two', text: 'next apple', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'one' },
      })
    })
    await page.evaluate((enabled) => window.treeApi.setVimEnabled(enabled), vimEnabled)
    await page.reload()
    await page.waitForFunction(() => window.prototypeStore?.getSnapshot().status === 'ready')
    const search = page.getByRole('searchbox')
    const second = page.getByRole('textbox', { name: 'Node 2', exact: true })
    const secondText = () =>
      second.evaluate((element) => (element instanceof HTMLTextAreaElement ? element.value : element.textContent))

    await page.locator('#tree-menu-button').click()
    await page.locator('#global-search').click()

    await expect(search).toBeFocused()

    await search.fill('apple')
    await expect(page.getByRole('option', { name: 'apple apple apple' })).toBeVisible()
    await page.getByRole('option', { name: 'next apple' }).click()

    await expect(search).toHaveCount(0)
    await expect(second).toBeFocused()
    await expect(page.locator('.workspace-tabs')).toHaveCount(0)

    await page.keyboard.press(`${primaryKey}+f`)

    await expect(search).toBeFocused()
    await expect(search).toHaveValue('')

    await page.keyboard.press('Escape')

    await expect(search).toHaveCount(0)
    await expect(second).toBeFocused()

    // The former shortcuts of the two searches have no command.
    for (const shortcut of [`${primaryKey}+;`, `${primaryKey}+g`, `${primaryKey}+Shift+g`]) {
      await page.keyboard.press(shortcut)
      await expect(second).toBeFocused()
    }
    await expect(search).toHaveCount(0)

    await page.keyboard.press('/')

    if (!vimEnabled) {
      // In standard editing `/` is text. The caret stands on the first match of the opened result.
      await expect(search).toHaveCount(0)
      await expect.poll(secondText).toBe('next /apple')
      return
    }

    await expect(search).toBeFocused()
    await expect(search).toHaveValue('')

    await search.fill('next')
    await page.getByRole('option', { name: 'next apple' }).click()

    await expect(search).toHaveCount(0)
    await expect(second).toBeFocused()

    // The Normal caret stands on the match, and native Insert editing resumes there.
    await page.keyboard.press('i')
    await page.keyboard.type('X')

    await expect.poll(secondText).toBe('Xnext apple')
    await expect(search).toHaveCount(0)
  })
})
