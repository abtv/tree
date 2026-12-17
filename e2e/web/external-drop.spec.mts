// @editing-modes: independent
import { test, expect, pressPaste } from './fixtures.mts'
import { ready } from './data-helpers.mts'
import { expectExternalDropBlocked } from '../external-drop.ts'

for (const vim of [false, true]) {
  // @requirement PRODUCT.md §11
  test(`rejects external HTML before native insertion (${vim ? 'Vim Insert' : 'standard'})`, async ({
    newContext,
    baseURL,
  }) => {
    const context = await newContext()
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const page = await context.newPage()

    await page.goto(baseURL!)
    await ready(page)

    await page.evaluate(async (enabled) => {
      await window.treeApi.setVimEnabled(enabled)
    }, vim)
    await page.reload()
    await ready(page)
    const editor = page.locator('[data-node-id="welcome"] .node-input')

    await editor.click()
    if (vim) await page.keyboard.press('i')

    await editor.fill('Original')

    await expectExternalDropBlocked(page, editor)

    await editor.fill('Original ')
    await page.evaluate(() => navigator.clipboard.writeText('https://example.com'))
    await pressPaste(page)

    await expect(editor).toHaveAttribute('contenteditable', 'true')
    await expectExternalDropBlocked(page, editor)
  })
}
