// @editing-modes: both
import { test, expect, primaryKey } from './fixtures.mts'
import { dayNumberOf } from '../../src/domain/calendar-date'
import { agendaDayId } from '../../src/domain/document-agenda'

function describeForEachEditingMode(title: string, body: (vimEnabled: boolean) => void) {
  for (const vimEnabled of [false, true]) {
    test.describe(`${title} [${vimEnabled ? 'vim' : 'standard'} editing]`, () => body(vimEnabled))
  }
}

describeForEachEditingMode('Browser Agenda folds', (vimEnabled) => {
  // @requirement PRODUCT.md §23.5
  test('restores a folded day after reload and saves an explicit reopening', async ({ newContext, baseURL }) => {
    const context = await newContext()
    const page = await context.newPage()
    await page.clock.setFixedTime(new Date('2026-10-08T12:00:00'))
    await page.goto(baseURL!)
    await page.waitForFunction(() => window.prototypeStore?.getSnapshot().status === 'ready')
    const fridayId = agendaDayId(dayNumberOf({ year: 2026, month: 10, day: 9 }))
    await page.evaluate(
      async ({ enabled, fridayId }) => {
        await window.treeApi.save({
          version: 8,
          document: {
            roots: [{ id: 'tree', text: 'Original Tree note', children: [] }],
            agendaDays: [
              { id: fridayId, text: '2026-10-09', children: [{ id: 'one', text: 'Remember this day', children: [] }] },
            ],
          },
          location: { currentParentId: null, selectedNodeId: 'tree' },
          view: { expandedIds: [] },
        })
        await window.treeApi.setVimEnabled(enabled)
      },
      { enabled: vimEnabled, fridayId },
    )
    await page.reload()
    await page.waitForFunction(() => window.prototypeStore?.getSnapshot().status === 'ready')

    await page.keyboard.press(`${primaryKey}+p`)
    const friday = page
      .locator('.agenda-notebook-day')
      .filter({ has: page.getByRole('textbox', { name: 'Fri Oct 9' }) })
    await friday.locator('.agenda-notebook-heading').click()
    if (vimEnabled) {
      await page.keyboard.press('Escape')
      await page.keyboard.press('z')
      await page.keyboard.press('a')
    } else await page.keyboard.press(`${primaryKey}+e`)
    await expect(friday.getByRole('button', { name: 'Expand Fri Oct 9', exact: true })).toBeVisible()
    await page.evaluate(() => window.prototypeStore.flushPersistence())

    await page.reload()
    await page.waitForFunction(() => window.prototypeStore?.getSnapshot().status === 'ready')
    await expect(page.locator('.agenda-notebook')).toHaveCount(0)
    await page.keyboard.press(`${primaryKey}+p`)

    await expect(friday.getByRole('button', { name: 'Expand Fri Oct 9', exact: true })).toBeVisible()
    await expect(friday.getByRole('textbox', { name: 'Node 1', exact: true })).toHaveCount(0)

    await friday.getByRole('button', { name: 'Expand Fri Oct 9', exact: true }).click()
    await page.evaluate(() => window.prototypeStore.flushPersistence())
    await page.reload()
    await page.waitForFunction(() => window.prototypeStore?.getSnapshot().status === 'ready')
    await page.keyboard.press(`${primaryKey}+p`)

    await expect(friday.getByRole('button', { name: 'Collapse Fri Oct 9', exact: true })).toBeVisible()
    await expect(friday.getByRole('textbox', { name: 'Node 1', exact: true })).toHaveValue('Remember this day')
  })
})

// @requirement PRODUCT.md §23.4
// @requirement PRODUCT.md §23.9
// @requirement PRODUCT.md §23.13
test('yanks the read-only date through the browser clipboard and crosses an empty week edge', async ({
  newContext,
  baseURL,
}) => {
  const context = await newContext()
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const page = await context.newPage()
  await page.clock.setFixedTime(new Date('2026-10-08T12:00:00'))
  await page.goto(baseURL!)
  await page.waitForFunction(() => window.prototypeStore?.getSnapshot().status === 'ready')
  await page.evaluate(() => window.treeApi.setVimEnabled(true))
  await page.reload()
  await page.waitForFunction(() => window.prototypeStore?.getSnapshot().status === 'ready')
  await page.keyboard.press(`${primaryKey}+p`)
  const today = page.getByRole('textbox', { name: 'Thu Oct 8', exact: true })

  await expect(today).toBeFocused()
  await page.keyboard.type('v2ly')

  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('Thu')
  await expect(today).toHaveValue('Thu Oct 8')

  const sunday = page.getByRole('textbox', { name: 'Sun Oct 11', exact: true })
  await sunday.focus()
  await page.keyboard.press('ArrowDown')

  await expect(page.getByRole('textbox', { name: 'Mon Oct 12', exact: true })).toBeFocused()
  await page.keyboard.press('k')
  await expect(sunday).toBeFocused()
})
