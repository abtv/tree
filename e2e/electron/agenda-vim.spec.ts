// @editing-modes: vim
import { dayNumberOf } from '../../src/domain/calendar-date'
import { agendaDayId } from '../../src/domain/document-agenda'
import { clickApplicationMenuItem, expect, launchTree, seedDocument, setAgendaToday, test } from './fixtures'

const dayId = (day: number) => agendaDayId(dayNumberOf({ year: 2026, month: 10, day }))

function seed(userDataDir: string): void {
  seedDocument(userDataDir, {
    version: 8,
    view: { expandedIds: [] },
    document: {
      roots: [{ id: 'tree', text: 'Tree origin', children: [] }],
      agendaDays: [
        {
          id: dayId(8),
          text: '2026-10-08',
          children: [
            { id: 'one', text: 'Alpha note', children: [] },
            { id: 'two', text: 'Beta note', children: [] },
          ],
        },
        {
          id: dayId(9),
          text: '2026-10-09',
          children: [{ id: 'three', text: 'Friday note', children: [] }],
        },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'tree' },
  })
}

// @requirement PRODUCT.md §20.2.25
// @requirement PRODUCT.md §23.13
test('restores a Visual range from its read-only date heading', { tag: '@input' }, async ({ userDataDir }) => {
  seed(userDataDir)
  const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
  await setAgendaToday(window)
  await clickApplicationMenuItem(app, 'View', 'Agenda')
  const heading = window.getByRole('textbox', { name: 'Thu Oct 8', exact: true })
  const note = window.locator('[data-node-id="one"] .node-input')
  await window.keyboard.press('j')
  await expect(note).toBeFocused()
  await window.keyboard.press('0')
  await window.keyboard.press('v')
  await window.keyboard.press('l')
  await window.keyboard.press('Escape')
  await heading.click()

  await window.keyboard.press('d')
  await window.keyboard.press('v')

  await expect(heading).toBeFocused()
  await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

  await window.keyboard.press('g')
  await window.keyboard.press('v')

  await expect(note).toBeFocused()
  await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
  await expect(note).toHaveJSProperty('selectionStart', 0)
  await expect(note).toHaveJSProperty('selectionEnd', 2)
})

// @requirement PRODUCT.md §23.4
// @requirement PRODUCT.md §23.14
// @requirement PRODUCT.md §20.2.9
test(
  'walks between dates in Normal but keeps whole-node Visual inside one date',
  { tag: '@input' },
  async ({ userDataDir }) => {
    seed(userDataDir)
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await setAgendaToday(window)
    await clickApplicationMenuItem(app, 'View', 'Agenda')
    const first = window.locator('[data-node-id="one"] .node-input')
    const second = window.locator('[data-node-id="two"] .node-input')
    const friday = window.getByRole('textbox', { name: 'Fri Oct 9', exact: true })
    const third = window.locator('[data-node-id="three"] .node-input')

    await window.keyboard.press('j')
    await expect(first).toBeFocused()
    await window.keyboard.press('V')
    await window.keyboard.press('j')
    await expect(second).toBeFocused()
    await window.keyboard.press('j')

    await expect(second).toBeFocused()
    await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL NODE')

    await window.keyboard.press('Escape')
    await window.keyboard.press('j')
    await expect(friday).toBeFocused()
    await window.keyboard.press('j')
    await expect(third).toBeFocused()
    await window.keyboard.press('k')
    await expect(friday).toBeFocused()
    await window.keyboard.press('k')
    await expect(second).toBeFocused()

    await window.keyboard.type('2j')
    await expect(third).toBeFocused()
    await window.keyboard.type('2k')
    await expect(second).toBeFocused()

    const thursday = window.getByRole('textbox', { name: 'Thu Oct 8', exact: true })
    await thursday.click()
    await window.keyboard.type('gd')
    await expect(window.getByLabel('Agenda day', { exact: true })).toBeVisible()
    await window.keyboard.press('2')
    await window.keyboard.press('Control+o')
    await expect(window.getByLabel('Agenda day', { exact: true })).toBeVisible()
    await window.keyboard.press('Control+o')
    await expect(thursday).toBeFocused()
    await window.keyboard.type('4j')
    await expect(third).toBeFocused()

    await friday.click()
    await window.keyboard.press('2')
    await window.keyboard.press('ArrowUp')
    await expect(first).toBeFocused()
  },
)
