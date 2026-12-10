// @editing-modes: both
import { test, expect, primaryKey } from './fixtures.mts'

function describeForEachEditingMode(title: string, body: (vimEnabled: boolean) => void) {
  for (const vimEnabled of [false, true]) {
    test.describe(`${title} [${vimEnabled ? 'vim' : 'standard'} editing]`, () => body(vimEnabled))
  }
}

describeForEachEditingMode('Browser search', (vimEnabled) => {
  test('uses local Find and a separate global search through the browser menu', async ({ newContext, baseURL }) => {
    const context = await newContext()
    const page = await context.newPage()
    await page.goto(baseURL!)
    await page.waitForFunction(() => window.prototypeStore?.getSnapshot().status === 'ready')
    await page.evaluate(async () => {
      await window.treeApi.save({
        version: 1,
        document: { roots: [{ id: 'one', text: 'apple apple apple', children: [] }] },
        location: { currentParentId: null, selectedNodeId: 'one' },
      })
    })
    await page.evaluate((enabled) => window.treeApi.setVimEnabled(enabled), vimEnabled)
    await page.reload()
    await page.waitForFunction(() => window.prototypeStore?.getSnapshot().status === 'ready')

    await page.locator('#tree-menu-button').click()
    await page.locator('#local-find').click()
    const prompt = page.getByRole('textbox', { name: 'Search', exact: true })
    await expect(prompt).toBeFocused()
    await prompt.fill('apple')
    await page.keyboard.press('Enter')
    await expect(page.locator('.search-count')).toHaveText('2 / 3')
    await page.keyboard.press(`${primaryKey}+g`)
    await expect(page.locator('.search-count')).toHaveText('3 / 3')
    await page.keyboard.press('Escape')

    await page.locator('#tree-menu-button').click()
    await page.locator('#global-search').click()
    const search = page.getByRole('searchbox')
    await expect(search).toBeFocused()

    await search.fill('apple')
    await expect(page.getByRole('option', { name: 'apple apple apple' })).toBeVisible()
    await search.press('Enter')

    await expect(search).toHaveCount(0)
    await expect(page.locator('.node-input')).toBeFocused()
    await expect(page.locator('.workspace-tabs')).toHaveCount(0)
  })
})

test('searches through noneditable Normal text and resumes native Insert editing', async ({ newContext, baseURL }) => {
  const context = await newContext()
  const page = await context.newPage()

  await page.goto(baseURL!)
  await page.waitForFunction(() => window.prototypeStore?.getSnapshot().status === 'ready')

  await page.evaluate(async () => {
    await window.treeApi.save({
      version: 1,
      document: {
        roots: [
          { id: 'one', text: 'apple apple', children: [] },
          { id: 'two', text: 'next apple', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    await window.treeApi.setVimEnabled(true)
  })
  await page.reload()
  await page.waitForFunction(() => window.prototypeStore?.getSnapshot().status === 'ready')

  await page.keyboard.press('/')
  const prompt = page.getByRole('textbox', { name: 'Search', exact: true })

  await prompt.fill('apple')

  await expect(prompt).toBeFocused()
  await expect(page.locator('.search-count')).toHaveText('3')

  await page.keyboard.press('Enter')
  const editor = page.getByRole('textbox', { name: 'Node 1', exact: true })

  await expect(prompt).toHaveCount(0)
  await expect(editor).toBeFocused()
  await expect(editor).toHaveAttribute('contenteditable', 'false')
  await expect(page.locator('.search-count')).toHaveText('2 / 3')

  await page.keyboard.press('i')

  await expect(editor).toHaveAttribute('contenteditable', 'true')

  await page.keyboard.type('X')

  await expect(editor).toHaveText('apple Xapple')

  await page.keyboard.press('Escape')
  await page.keyboard.press('n')

  await expect(page.locator('.search-count')).toHaveText('2 / 3')
  await expect(editor).toBeFocused()

  await page.keyboard.press('n')

  await expect(page.getByRole('textbox', { name: 'Node 2', exact: true })).toBeFocused()
})
