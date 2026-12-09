// @editing-modes: independent
import {
  clickApplicationMenuItem,
  clickApplicationMenuQuit,
  clickApplicationSubmenuItem,
  expect,
  launchTree,
  readPersisted,
  seedDocument,
  setAgendaToday,
  showView,
  test,
} from './fixtures'
import { dayNumberOf } from '../../src/domain/calendar-date'
import { agendaDayId } from '../../src/domain/document-agenda'

// The native renderer verifies shared gutter positions, the text caret and transfer of the active line.
// @requirement PRODUCT.md §20.5
// @requirement PRODUCT.md §2.1
// @requirement PRODUCT.md §23.3
test(
  'uses Tree gutter positions and active-line colors on date headings',
  { tag: '@render' },
  async ({ userDataDir }) => {
    const friday = dayNumberOf({ year: 2026, month: 10, day: 9 })
    seedDocument(userDataDir, {
      version: 8,
      document: {
        roots: [
          { id: 'origin', text: 'Tree note', children: [{ id: 'tree-child', text: 'Child note', children: [] }] },
        ],
        agendaDays: [
          {
            id: agendaDayId(friday),
            text: '2026-10-09',
            children: [{ id: 'note', text: 'Calendar note', children: [] }],
          },
        ],
      },
      view: { expandedIds: ['origin'] },
      location: { currentParentId: null, selectedNodeId: 'origin' },
    })
    const { app, window } = await launchTree(userDataDir)
    await setAgendaToday(window)
    const week = window.getByLabel('Agenda week')
    const today = window.getByRole('textbox', { name: 'Thu Oct 8', exact: true })
    const next = window.getByRole('textbox', { name: 'Fri Oct 9', exact: true })
    const fold = week.getByRole('button', { name: 'Collapse Fri Oct 9' })
    const todayRow = week.locator('.agenda-notebook-heading-row').filter({ has: today })
    const nextRow = week.locator('.agenda-notebook-heading-row').filter({ has: next })
    const origin = window.locator('.node-row[data-node-id="origin"]')
    const originEditor = origin.locator('.node-input')

    for (const label of ['White', 'Gray', 'Light', 'Dark'] as const) {
      await clickApplicationSubmenuItem(app, { menu: 'View', submenu: 'Appearance', label })
      await window.emulateMedia({ colorScheme: label === 'Dark' ? 'dark' : 'light' })
      await expect(window.locator('html')).toHaveAttribute('data-appearance', label.toLowerCase())
      await expect(window.locator('html')).toHaveCSS(
        'background-color',
        {
          White: 'rgb(255, 255, 255)',
          Gray: 'rgb(221, 221, 221)',
          Light: 'rgb(251, 248, 241)',
          Dark: 'rgb(63, 63, 63)',
        }[label],
      )
      const tint = await origin.evaluate((el) => getComputedStyle(el, '::after').backgroundColor)
      const root = (await originEditor.boundingBox())!.x
      const child = (await window.locator('.node-row[data-node-id="tree-child"] .node-input').boundingBox())!.x
      const treeFold = (await origin.getByRole('button', { name: 'Collapse node 1' }).boundingBox())!.x
      await showView(app, 'agenda')

      await expect(today).toBeFocused()
      await expect(today).toHaveCSS('outline-style', 'none')
      expect(await todayRow.evaluate((el) => getComputedStyle(el, '::after').backgroundColor)).toBe(tint)
      expect(await nextRow.evaluate((el) => getComputedStyle(el, '::after').content)).toBe('none')
      expect((await today.boundingBox())!.x).toBeCloseTo(root, 0)
      expect((await next.boundingBox())!.x).toBeCloseTo(root, 0)
      expect((await fold.boundingBox())!.x).toBeCloseTo(treeFold, 0)
      expect((await week.locator('[data-node-id="note"] .node-input').boundingBox())!.x).toBeCloseTo(child, 0)
      if (label === 'White' || label === 'Dark') {
        await expect(week).toHaveScreenshot(`agenda-heading-focus-${label.toLowerCase()}.png`)
      }

      await window.keyboard.press('ArrowDown')

      await expect(next).toBeFocused()
      expect(await nextRow.evaluate((el) => getComputedStyle(el, '::after').backgroundColor)).toBe(tint)
      expect(await todayRow.evaluate((el) => getComputedStyle(el, '::after').content)).toBe('none')

      await window.keyboard.press('Shift+Tab')

      await expect(fold).toBeFocused()
      await expect(fold).toHaveCSS('outline-style', 'solid')
      expect(await nextRow.evaluate((el) => getComputedStyle(el, '::after').content)).toBe('none')
      // Agenda has its own tab and the Tree view command keeps it with its day (§23.1); closing it opens today again.
      await clickApplicationMenuItem(app, 'File', 'Close Tab')
      await expect(window.locator('.workspace-tabs')).toHaveCount(0)
    }
  },
)

// @requirement PRODUCT.md §16
// @requirement PRODUCT.md §20.14
// @requirement PRODUCT.md §23.2
// @requirement PRODUCT.md §23.11
test(
  'keeps Calendar notes in the saved workspace and opens a nested Search result in its own day',
  {
    tag: ['@boundary', '@render'],
  },
  async ({ userDataDir }, testInfo) => {
    const origin = { currentParentId: null, selectedNodeId: 'origin' }
    const roots = [{ id: 'origin', text: '2026-10-08 Tree-only note', children: [] }]
    seedDocument(userDataDir, { document: { roots }, location: origin })
    const { app, window } = await launchTree(userDataDir)
    await setAgendaToday(window)

    await showView(app, 'agenda')
    const week = window.getByLabel('Agenda week')
    const today = week.locator('.agenda-notebook-heading[aria-current="date"]')
    await expect(today).toBeFocused()
    await expect(week.locator('.node-input')).toHaveCount(0)
    await window.keyboard.press('Enter')
    await window.keyboard.type('Calendar parent')
    await window.keyboard.press('Enter')
    await window.keyboard.type('Nested calendar note')
    await window.keyboard.press('Tab')

    await expect(week.locator('.node-row[data-depth="1"] .node-input')).toHaveValue('Nested calendar note')
    await window.screenshot({ path: testInfo.outputPath('agenda-week-light.png') })
    await week.getByRole('textbox', { name: 'Sun Oct 11', exact: true }).focus()
    await window.keyboard.press('ArrowDown')
    await expect(week.getByRole('textbox', { name: 'Mon Oct 12', exact: true })).toBeFocused()
    await window.keyboard.press('Meta+;')
    await window.getByLabel('Search query').fill('Nested calendar note')
    const results = window.getByRole('listbox', { name: 'Search results' })
    await expect(results).toContainText('2026-10-08 › Calendar parent')
    await window.keyboard.press('Enter')

    await expect(window.locator('.location-bar')).toContainText('Thu Oct 8')
    await expect(window.locator('.location-bar')).toContainText('Calendar parent')
    const focused = window.locator('.node-row .node-input')
    await expect(focused).toBeFocused()
    await expect(focused).toHaveValue('Nested calendar note')
    await window.emulateMedia({ colorScheme: 'dark' })
    await window.screenshot({ path: testInfo.outputPath('agenda-focused-dark.png') })
    const closed = new Promise<void>((resolve) => app.once('close', resolve))
    await clickApplicationMenuQuit(app)
    await closed

    expect(readPersisted(userDataDir)).toMatchObject({ document: { roots }, location: origin, version: 8 })
    // The tab that showed Agenda reopens Agenda at the launch's actual Today (§27.1); its date heading
    // takes focus, so Vim stays in Normal mode.
    const restarted = await launchTree(userDataDir, { initialMode: 'normal' })
    await expect(restarted.window.getByLabel('Agenda week')).toHaveCount(1)
    await clickApplicationMenuItem(restarted.app, 'File', 'Close Tab')
    await expect(restarted.window.getByLabel('Agenda week')).toHaveCount(0)
    await setAgendaToday(restarted.window)
    await showView(restarted.app, 'agenda')
    await expect(
      restarted.window.getByLabel('Agenda week').locator('.node-row[data-depth="1"] .node-input'),
    ).toHaveValue('Nested calendar note')
  },
)

// @requirement PRODUCT.md §20.14.7
test(
  'enters a Search result with children in the open Agenda day and keeps its return to the week',
  { tag: '@input' },
  async ({ userDataDir }) => {
    const today = dayNumberOf({ year: 2026, month: 10, day: 8 })
    seedDocument(userDataDir, {
      version: 8,
      document: {
        roots: [{ id: 'origin', text: 'Tree note', children: [] }],
        agendaDays: [
          {
            id: agendaDayId(today),
            text: '2026-10-08',
            children: [
              { id: 'branch', text: 'Project note', children: [{ id: 'child', text: 'Follow-up', children: [] }] },
            ],
          },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'origin' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await setAgendaToday(window)
    await showView(app, 'agenda')
    await window.keyboard.press('Meta+.')
    const week = window.getByLabel('Agenda week')
    await expect(week).toHaveCount(0)

    await window.keyboard.press('Meta+;')
    await window.getByRole('searchbox').fill('Project note')
    await window.getByRole('option', { name: 'Project note', exact: true }).click()

    // A result with children is entered inside the open day; leaving it returns to the day, then to the week.
    const heading = window.getByRole('textbox', { name: 'Current parent', exact: true })
    await expect(heading).toBeFocused()
    await expect(heading).toHaveValue('Project note')
    await expect(window.locator('[data-node-id="child"] .node-input')).toHaveValue('Follow-up')
    await expect(window.locator('.workspace-tab')).toHaveCount(2)
    await window.keyboard.press('Meta+,')
    await expect(window.locator('[data-node-id="branch"] .node-input')).toBeFocused()
    await window.keyboard.press('Meta+,')
    await expect(week.getByRole('textbox', { name: 'Thu Oct 8', exact: true })).toBeFocused()
  },
)

// @requirement PRODUCT.md §23.3
// @requirement PRODUCT.md §23.4
// @requirement PRODUCT.md §23.5
// @requirement PRODUCT.md §23.15
test(
  'centers Today and restores the week viewport and a different day fold',
  { tag: '@render' },
  async ({ userDataDir }) => {
    const today = dayNumberOf({ year: 2026, month: 10, day: 8 })
    const makeDay = (offset: number, count: number) => ({
      id: agendaDayId(today + offset),
      text: `2026-10-${String(8 + offset).padStart(2, '0')}`,
      children: Array.from({ length: count }, (_, index) => ({
        id: `day-${offset}-${index}`,
        text: `Calendar note ${index + 1}`,
        children: [],
      })),
    })
    seedDocument(userDataDir, {
      version: 8,
      view: { expandedIds: [] },
      document: {
        roots: [{ id: 'origin', text: 'Tree note', children: [] }],
        agendaDays: [makeDay(-2, 60), makeDay(0, 3), makeDay(1, 2), makeDay(2, 60)],
      },
      location: { currentParentId: null, selectedNodeId: 'origin' },
    })
    const { app, window } = await launchTree(userDataDir)
    await setAgendaToday(window)
    await showView(app, 'agenda')
    const week = window.getByLabel('Agenda week')
    const todayHeading = week.getByRole('textbox', { name: 'Thu Oct 8', exact: true })
    const viewport = window.locator('.scroll-viewport')
    const offsetFromCenter = () =>
      todayHeading.evaluate((heading) => {
        const section = heading.closest('.agenda-notebook-day')!.getBoundingClientRect()
        const scroller = heading.closest('.scroll-viewport')!.getBoundingClientRect()
        return Math.abs(section.top + section.height / 2 - scroller.top - scroller.height / 2)
      })

    await expect.poll(offsetFromCenter).toBeLessThan(3)
    await week.getByRole('textbox', { name: 'Fri Oct 9', exact: true }).click()
    await window.keyboard.press('Meta+e')
    await expect(week.locator('[data-node-id="day-1-0"]')).toHaveCount(0)
    await todayHeading.click()
    await viewport.evaluate((element) => {
      element.scrollTop += 30
    })
    const scroll = await viewport.evaluate((element) => element.scrollTop)
    await window.keyboard.press('Meta+.')
    await expect(week).toHaveCount(0)
    const note = window.locator('[data-node-id="day-0-0"] .node-input')
    await note.click()
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
    await window.keyboard.press('i')
    await window.keyboard.press('End')
    await window.keyboard.type(' edited')
    await expect(note).toHaveValue('Calendar note 1 edited')
    await window.keyboard.press('Meta+z')
    await expect(note).toHaveValue('Calendar note 1')
    await window.keyboard.press('Meta+Shift+z')
    await expect(note).toHaveValue('Calendar note 1 edited')
    await window.keyboard.press('Meta+,')

    await expect(todayHeading).toBeFocused()
    await expect(week.locator('[data-node-id="day-1-0"]')).toHaveCount(0)
    await expect.poll(() => viewport.evaluate((element) => element.scrollTop)).toBe(scroll)
  },
)
