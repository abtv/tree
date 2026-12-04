// @editing-modes: both
import { test, expect, primaryKey } from './fixtures.mts'
import { dayNumberOf } from '../../src/domain/calendar-date'
import { agendaDayId } from '../../src/domain/document-agenda'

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

test('searches the week across independent days through native editing mode transitions', async ({
  newContext,
  baseURL,
}) => {
  const context = await newContext()
  const page = await context.newPage()

  // The two dates are in the displayed week. Tree has the same term but is outside local Find.
  await page.clock.setFixedTime(new Date('2026-10-20T12:00:00'))
  await page.goto(baseURL!)
  await page.waitForFunction(() => window.prototypeStore?.getSnapshot().status === 'ready')

  const first = agendaDayId(dayNumberOf({ year: 2026, month: 10, day: 20 }))
  const second = agendaDayId(dayNumberOf({ year: 2026, month: 10, day: 23 }))
  await page.evaluate(
    async ({ first, second }) => {
      await window.treeApi.save({
        version: 8,
        document: {
          roots: [{ id: 'tree-context', text: 'apple in Tree', children: [] }],
          agendaDays: [
            { id: first, text: '2026-10-20', children: [{ id: 'first-note', text: 'apple 2026-10-20', children: [] }] },
            {
              id: second,
              text: '2026-10-23',
              children: [{ id: 'second-note', text: 'apple 2026-10-23', children: [] }],
            },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'tree-context' },
        view: { expandedIds: [] },
      })
      await window.treeApi.setVimEnabled(true)
    },
    { first, second },
  )
  await page.reload()
  await page.waitForFunction(() => window.prototypeStore?.getSnapshot().status === 'ready')

  await page.keyboard.press(`${primaryKey}+p`)
  await page.locator('.agenda-notebook-heading').first().click()
  await page.keyboard.press('/')
  const prompt = page.getByRole('textbox', { name: 'Search', exact: true })

  await prompt.fill('apple')

  await expect(page.locator('.search-count')).toHaveText('2')
  await expect(page.locator('.agenda-notebook-heading .search-match')).toHaveCount(0)

  await page.keyboard.press('Enter')
  const firstEditor = page.locator('[data-node-id="first-note"] .node-input')
  const editor = page.locator('[data-node-id="second-note"] .node-input')

  await expect(page.locator('.search-count')).toHaveText('1 / 2')
  await expect(prompt).toHaveCount(0)
  await expect(firstEditor).toBeFocused()
  await expect(firstEditor).toHaveAttribute('contenteditable', 'false')

  await page.keyboard.press('n')

  await expect(editor).toBeFocused()
  await expect(page.locator('.search-count')).toHaveText('2 / 2')

  await page.keyboard.press('i')

  await expect(editor).toHaveAttribute('contenteditable', 'true')

  await page.keyboard.type('X')

  await expect(editor).toHaveText('Xapple 2026-10-23')
  await expect(firstEditor).toHaveText('apple 2026-10-20')

  await page.keyboard.press('Escape')
  await page.keyboard.press('/')

  await expect(prompt).toHaveValue('apple')

  await page.keyboard.press('Escape')

  await expect(editor).toBeFocused()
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
