// @editing-modes: independent
import type { Page } from '@playwright/test'
import { dayNumberOf } from '../../src/domain/calendar-date'
import { agendaDayId } from '../../src/domain/document-agenda'
import {
  test,
  expect,
  launchTree,
  seedDocument,
  closeApp,
  node,
  setAgendaToday,
  setMainWindowBounds,
  showView,
} from './fixtures'
import { macOSSnapshot } from './macos-snapshot'

/** Resolves a color custom property to the computed form that `toHaveCSS` and `getComputedStyle` report. */
function themeColor(window: Page, name: string): Promise<string> {
  return window.evaluate((property) => {
    const probe = document.createElement('span')
    probe.style.backgroundColor = `var(${property})`
    document.body.append(probe)
    const color = getComputedStyle(probe).backgroundColor
    probe.remove()
    return color
  }, name)
}

test.describe('Mark presentation', { tag: '@render' }, () => {
  test.use({ editingMode: 'vim' })

  for (const appearance of ['light', 'dark', 'gray'] as const) {
    // @requirement PRODUCT.md §2.7
    // @requirement PRODUCT.md §20.14
    // @requirement PRODUCT.md §23.2
    test(`keeps marks clear through focus, heading, Search and Agenda in ${appearance}`, async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        version: 8,
        view: { expandedIds: [] },
        document: {
          roots: [
            {
              id: 'report',
              text: 'Write the report',
              marked: true,
              children: [{ id: 'figures', text: 'Collect figures\nSecond line', marked: true, children: [] }],
            },
            { id: 'budget', text: 'Review budget', marked: true, children: [] },
            { id: 'dated', text: '2026-10-08 Planning', children: [] },
            { id: 'plain', text: 'Regular node', children: [] },
          ],
          agendaDays: [
            {
              id: agendaDayId(dayNumberOf({ year: 2026, month: 10, day: 8 })),
              text: '2026-10-08',
              children: [{ id: 'calendar', text: 'Calendar note', children: [] }],
            },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'report' },
      })
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
      await setMainWindowBounds(app, { width: 700, height: 600 })
      await window.evaluate((value) => globalThis.window.treeApi.setAppearance(value), appearance)
      await window.emulateMedia({ colorScheme: appearance === 'dark' ? 'dark' : 'light' })
      await expect(window.locator('html')).toHaveAttribute('data-appearance', appearance)
      await setAgendaToday(window)
      await window.reload()
      await expect(window.getByRole('textbox', { name: 'Node 1', exact: true })).toBeVisible()
      const markColor = await themeColor(window, '--color-node-mark')
      const focusColor = await themeColor(window, '--color-node-mark-focus')
      const textColor = await themeColor(window, '--color-text')
      const row = (id: string) => window.locator(`.node-row[data-node-id="${id}"]`)
      const bulletColor = (id: string) =>
        row(id)
          .locator('.node-enter-control')
          .evaluate((element) => getComputedStyle(element, '::before').backgroundColor)

      const ringColor = (id: string) =>
        row(id)
          .locator('.node-enter-control')
          .evaluate((element) => getComputedStyle(element).backgroundColor)

      expect(new Set([markColor, focusColor, textColor]).size).toBe(3)
      expect(await ringColor('report')).toBe(await themeColor(window, '--color-node-mark-ring'))
      expect(await ringColor('report')).not.toBe(await themeColor(window, '--color-enter-ring-background'))
      expect(await ringColor('budget')).toBe('rgba(0, 0, 0, 0)')
      await expect(row('report').locator('.node-focus-marker')).toHaveCSS('background-color', focusColor)
      expect(await bulletColor('report')).toBe(markColor)
      expect(await bulletColor('budget')).toBe(markColor)
      expect(await bulletColor('plain')).not.toBe(markColor)
      await expect(window).toHaveScreenshot(macOSSnapshot(`mark-tree-${appearance}.png`))

      await row('budget').locator('.node-input').focus()
      await expect(row('budget').locator('.node-focus-marker')).toHaveCSS('background-color', focusColor)
      await row('plain').locator('.node-input').focus()
      await expect(row('plain').locator('.node-focus-marker')).toHaveCSS('background-color', textColor)
      expect(await bulletColor('budget')).toBe(markColor)

      await row('report').getByRole('button', { name: 'Enter node 1', exact: true }).click()
      await expect(window.getByRole('textbox', { name: 'Current parent', exact: true })).toBeVisible()
      await expect(window).toHaveScreenshot(`mark-heading-${appearance}.png`)

      await window.keyboard.press('Meta+;')
      const popup = window.getByRole('dialog', { name: 'Search' })
      const markedRows = popup.locator('.recent-node-entry:not([data-search-destination])')
      await expect(popup.getByText('Marked', { exact: true })).toBeVisible()
      await expect(popup.getByLabel('Result position')).toHaveText('1 / 5')
      await expect(markedRows.locator('.recent-node-text')).toHaveText([
        'Write the report',
        'Collect figures\nSecond line',
        'Review budget',
      ])
      // Marked entries carry no leading stripe; the mark indicator alone identifies them.
      const stripes = await markedRows.evaluateAll((entries) =>
        entries.map((entry) => getComputedStyle(entry, '::before').content),
      )
      expect(stripes).toEqual(['none', 'none', 'none'])
      const textEdges = await markedRows
        .locator('.recent-node-text')
        .evaluateAll((texts) => texts.map((text) => Math.round(text.getBoundingClientRect().x)))
      expect(new Set(textEdges).size).toBe(1)
      const alignment = await markedRows.locator('.recent-node-title-line').evaluateAll((rows) =>
        rows.map((row) => {
          const indicator = row.querySelector('.node-mark')!.getBoundingClientRect()
          const text = row.querySelector('.recent-node-text')!
          const range = document.createRange()
          range.selectNodeContents(text)
          const firstLine = range.getClientRects()[0]!
          return Math.abs(indicator.y + indicator.height / 2 - firstLine.y - firstLine.height / 2)
        }),
      )
      expect(alignment.every((difference) => difference <= 3)).toBe(true)
      await expect(popup).toHaveScreenshot(macOSSnapshot(`mark-search-${appearance}.png`))
      await window.keyboard.press('Escape')

      await showView(app, 'agenda')
      await expect(window.getByLabel('Agenda week').locator('.node-row')).toHaveCount(1)
      const agendaNode = row('calendar')
      await agendaNode.locator('.node-input').click()
      await window.keyboard.press('Space')
      await window.keyboard.press('t')
      await window.keyboard.press('m')

      await expect(agendaNode.locator('.node-enter-control')).toHaveAttribute('data-marked', 'true')
      await expect(agendaNode.locator('.node-focus-marker')).toHaveCSS('background-color', focusColor)
      await expect(window).toHaveScreenshot(macOSSnapshot(`mark-agenda-${appearance}.png`))
    })
  }
})

// A mark and a star are document flags written through the ordinary save and read at startup, and the command panel
// runs both commands the same way in either editing mode; no asserted Search, Agenda or saved result depends on the
// mode. One run therefore toggles both on and off across real restarts.
test.describe('Marked and starred nodes', { tag: ['@linux', '@boundary'] }, () => {
  // @requirement PRODUCT.md §2.6
  // @requirement PRODUCT.md §2.7
  // @requirement PRODUCT.md §20.14
  // @requirement PRODUCT.md §20.14.5
  // @requirement PRODUCT.md §23.2
  test('keep their Search entries without adding marked Tree notes to Agenda', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'alpha', text: 'Alpha', children: [] },
          { id: 'zulu', text: 'Zulu', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'zulu' },
    })
    const command = async (window: Page, name: string): Promise<void> => {
      await window.keyboard.press('Meta+Shift+p')
      await window.getByRole('combobox', { name: 'Command' }).fill(name)
      await window.keyboard.press('Enter')
      await expect(window.locator('.command-panel')).toHaveCount(0)
    }
    const enterControl = (window: Page, id: string) =>
      window.locator(`.node-row[data-node-id="${id}"] .node-enter-control`)
    const first = await launchTree(userDataDir)
    await command(first.window, 'toggle-mark-node')
    await expect(enterControl(first.window, 'zulu')).toHaveAttribute('data-marked', 'true')
    await node(first.window, 1).focus()
    await command(first.window, 'toggle-star-node')
    await expect(enterControl(first.window, 'alpha')).toHaveAttribute('data-starred', 'true')
    await closeApp(first.app)

    const second = await launchTree(userDataDir)
    await second.window.keyboard.press('Meta+;')
    const popup = second.window.getByRole('dialog', { name: 'Search' })
    const heading = popup.locator('.node-search-results-heading')
    const notes = popup.locator('.recent-node-entry:not([data-search-destination])')
    const markedEntries = () =>
      notes.evaluateAll((entries) => entries.map((entry) => entry.querySelector('.node-mark') !== null))
    await expect(heading.locator('> span')).toHaveText('Destinations')
    await expect(popup.getByText('Marked and starred', { exact: true })).toBeVisible()
    await expect(notes.locator('.recent-node-text')).toHaveText(['Zulu', 'Alpha'])
    expect(await markedEntries()).toEqual([true, false])
    const headingBox = await heading.boundingBox()
    await popup.getByRole('searchbox').fill('l')
    // `l` also names the Top level destination, so the heading keeps `Destinations`.
    await expect(heading.locator('> span')).toHaveText('Destinations')
    expect(await heading.boundingBox()).toEqual(headingBox)
    await expect(popup.locator('.recent-node-text')).toHaveText(['Top level', 'Zulu', 'Alpha'])
    expect(await markedEntries()).toEqual([true, false])
    // The uppercase `A` is case-sensitive: it finds Agenda and Alpha, but no lowercase `a`.
    await popup.getByRole('searchbox').fill('A')
    await expect(popup.locator('.recent-node-text')).toHaveText(['Agenda', 'Alpha'])
    await popup.getByRole('searchbox').fill('')
    await expect(notes.getByRole('option').first()).toContainText('Zulu')
    await second.window.keyboard.press('Escape')
    await showView(second.app, 'agenda')
    await expect(second.window.getByLabel('Agenda week').locator('.node-row')).toHaveCount(0)
    await showView(second.app, 'tree')
    await node(second.window, 2).focus()
    await command(second.window, 'toggle-mark-node')
    await expect(enterControl(second.window, 'zulu')).not.toHaveAttribute('data-marked', 'true')
    await node(second.window, 1).focus()
    await command(second.window, 'toggle-star-node')
    await expect(enterControl(second.window, 'alpha')).not.toHaveAttribute('data-starred', 'true')
    await closeApp(second.app)

    const third = await launchTree(userDataDir)
    await third.window.keyboard.press('Meta+;')
    await expect(third.window.getByRole('dialog', { name: 'Search' }).getByRole('option')).toHaveText([
      'Top level',
      'Agenda',
    ])
    await third.window.keyboard.press('Escape')
    await showView(third.app, 'agenda')
    await expect(third.window.locator('.agenda-notebook-heading').first()).toBeVisible()
    await expect(third.window.getByLabel('Agenda week').locator('.node-row')).toHaveCount(0)
  })
})
