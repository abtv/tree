// @editing-modes: both
import type { TreeNode } from '../../src/domain/document'
import { dayNumberOf } from '../../src/domain/calendar-date'
import { agendaDayId } from '../../src/domain/document-agenda'
import {
  clickApplicationMenuItem,
  clickApplicationMenuQuit,
  describeForEachEditingMode,
  expect,
  launchTree,
  readPersisted,
  seedDocument,
  setAgendaToday,
  setMainWindowContentSize,
  test,
} from './fixtures'

const today = dayNumberOf({ year: 2026, month: 10, day: 8 })
const parentId = agendaDayId(today)
const treeLocation = { currentParentId: null, selectedNodeId: 'tree' }
const roots = [{ id: 'tree', text: 'Tree origin', children: [] }]
const leaf = (id: string, text: string): TreeNode => ({ id, text, children: [] })

function seed(userDataDir: string, notes: TreeNode[]): void {
  seedDocument(userDataDir, {
    version: 8,
    view: { expandedIds: [] },
    document: { roots, agendaDays: [{ id: parentId, text: '2026-10-08', children: notes }] },
    location: treeLocation,
  })
}

describeForEachEditingMode('Agenda week', ({ mode }) => {
  // @requirement PRODUCT.md §16
  // @requirement PRODUCT.md §23.5
  test('remembers a day fold after native quit and restart', { tag: '@boundary' }, async ({ userDataDir }) => {
    seed(userDataDir, [leaf('calendar', 'Calendar note')])
    const { window, app } = await launchTree(userDataDir)
    await setAgendaToday(window)
    await clickApplicationMenuItem(app, 'View', 'Agenda')
    const heading = window.getByRole('textbox', { name: 'Thu Oct 8', exact: true })
    if (mode === 'vim') {
      await window.keyboard.press('Escape')
      await window.keyboard.press('z')
      await window.keyboard.press('a')
    } else await window.keyboard.press('Meta+e')

    await expect(heading).toBeFocused()
    await expect(window.getByRole('button', { name: 'Expand Thu Oct 8' })).toBeVisible()
    // An open Agenda tab would reopen at the launch's actual Today (§27.1), before the test clock applies.
    await clickApplicationMenuItem(app, 'File', 'Close Tab')
    const closed = new Promise<void>((resolve) => app.once('close', resolve))
    await clickApplicationMenuQuit(app)
    await closed

    const saved = readPersisted(userDataDir)
    expect(saved.location).toEqual(treeLocation)
    expect(saved.view?.agendaFolds).toEqual({ days: [today], overdueWeeks: [] })
    const restarted = await launchTree(userDataDir)
    await setAgendaToday(restarted.window)
    await clickApplicationMenuItem(restarted.app, 'View', 'Agenda')

    await expect(restarted.window.locator('[data-node-id="calendar"]')).toHaveCount(0)
    await restarted.window.getByRole('button', { name: 'Expand Thu Oct 8' }).click()
    await expect(restarted.window.locator('[data-node-id="calendar"]')).toBeVisible()
  })
})

test.describe('Windowed Agenda week', { tag: '@render' }, () => {
  test.use({ editingMode: 'standard' })

  // @requirement PRODUCT.md §23.6
  test('keeps the active editor mounted through a distant wheel scroll and resize', async ({ userDataDir }) => {
    seed(
      userDataDir,
      Array.from({ length: 600 }, (_, index) =>
        leaf(
          `item-${index}`,
          `Calendar note ${index + 1} ${'Synthetic wrapping details. '.repeat(index % 3 === 0 ? 8 : 1)}`,
        ),
      ),
    )
    const { app, window } = await launchTree(userDataDir)
    await setAgendaToday(window)
    await clickApplicationMenuItem(app, 'View', 'Agenda')
    const viewport = window.locator('.scroll-viewport')
    const rows = window.getByLabel('Agenda week').locator('.node-row')
    const heading = window.getByRole('textbox', { name: 'Thu Oct 8', exact: true })
    const selected = window.locator('[data-node-id="item-0"] .node-input')
    await expect(heading).toBeFocused()
    await expect(window.locator('.node-list-windowed')).toHaveCount(1)
    expect(await rows.count()).toBeLessThan(100)

    await window.keyboard.press('ArrowDown')
    await expect(selected).toBeFocused()
    const editor = await selected.elementHandle()
    const originalTop = await viewport.evaluate((element) => element.scrollTop)
    await window.mouse.move(400, 300)
    await window.mouse.wheel(0, 8000)

    await expect.poll(() => viewport.evaluate((element) => element.scrollTop)).toBeGreaterThan(originalTop + 1000)
    await expect(selected).toBeFocused()
    expect(await selected.evaluate((element, original) => element === original, editor)).toBe(true)
    expect(await rows.count()).toBeLessThan(100)

    await setMainWindowContentSize(app, { width: 650, height: 600 })

    await expect(selected).toBeFocused()
    expect(await selected.evaluate((element, original) => element === original, editor)).toBe(true)

    await heading.click()
    await window.keyboard.press('Meta+e')

    await expect(heading).toBeFocused()
    await expect(rows).toHaveCount(0)

    await window.keyboard.press('Meta+e')
    await window.keyboard.press('ArrowDown')

    await expect(selected).toBeFocused()
    expect(await rows.count()).toBeLessThan(100)
  })
})
