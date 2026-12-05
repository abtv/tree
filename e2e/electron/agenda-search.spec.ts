// @editing-modes: both
import { dayNumberOf } from '../../src/domain/calendar-date'
import { agendaDayId } from '../../src/domain/document-agenda'
import {
  clickApplicationMenuItem,
  describeForEachEditingMode,
  expect,
  launchTree,
  seedDocument,
  setAgendaToday,
  test,
} from './fixtures'

const makeDay = (day: number, text: string) => ({
  id: agendaDayId(dayNumberOf({ year: 2026, month: 10, day })),
  text: `2026-10-${String(day).padStart(2, '0')}`,
  children: [{ id: `note-${day}`, text, children: [] }],
})

describeForEachEditingMode('Agenda Find', ({ mode }) => {
  // @requirement PRODUCT.md §20.2.26
  // @requirement PRODUCT.md §23.5
  // @requirement PRODUCT.md §23.15
  test(
    'restores Find focus and recalls its query as the displayed day changes',
    { tag: '@input' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        version: 8,
        view: { expandedIds: [] },
        document: {
          roots: [{ id: 'origin', text: 'needle in Tree is out of scope', children: [] }],
          agendaDays: [makeDay(8, 'needle first'), makeDay(9, 'needle second needle'), makeDay(15, 'needle next week')],
        },
        location: { currentParentId: null, selectedNodeId: 'origin' },
      })
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
      await setAgendaToday(window)
      await clickApplicationMenuItem(app, 'View', 'Agenda')
      const week = window.getByLabel('Agenda week')
      const thursday = week.getByRole('textbox', { name: 'Thu Oct 8', exact: true })
      const friday = week.getByRole('textbox', { name: 'Fri Oct 9', exact: true })
      const prompt = window.getByRole('textbox', { name: 'Search', exact: true })
      const count = window.locator('.search-count')
      const search = () => window.keyboard.press(mode === 'vim' ? '/' : 'Meta+f')

      await expect(thursday).toBeFocused()
      await window.keyboard.press('Meta+e')
      await search()
      await prompt.fill('needle')
      await expect(count).toHaveText('3')
      await window.keyboard.press('Enter')

      await expect(count).toHaveText('1 / 3')
      const first = week.locator('[data-node-id="note-8"] .node-input')
      await expect(mode === 'vim' ? first : prompt).toBeFocused()
      await window.keyboard.press(mode === 'vim' ? 'n' : 'Meta+g')
      await expect(count).toHaveText('2 / 3')
      if (mode === 'vim') {
        await friday.focus()
        await window.keyboard.press('2')
        await window.keyboard.press('n')
        await expect(count).toHaveText('3 / 3')
        const second = week.locator('[data-node-id="note-9"] .node-input')
        await expect(second).toBeFocused()
        await expect
          .poll(() =>
            second.evaluate((field) => {
              const selection = field.ownerDocument.getSelection()
              if (!selection?.anchorNode || !field.contains(selection.anchorNode)) return undefined
              const prefix = field.ownerDocument.createRange()
              prefix.selectNodeContents(field)
              prefix.setEnd(selection.anchorNode, selection.anchorOffset)
              return prefix.toString()
            }),
          )
          .toBe('needle second ')
      }
      await window.keyboard.press('Escape')
      await expect(week.locator('[data-node-id="note-8"]')).toHaveCount(0)

      await friday.click()
      await window.keyboard.press('Meta+.')
      const focusedDay = window.getByLabel('Agenda day')
      await expect(focusedDay.getByRole('textbox', { name: 'Fri Oct 9', exact: true })).toBeFocused()
      await search()

      await expect(prompt).toHaveValue('needle')
      await expect(count).toHaveText('2')

      await window.keyboard.press('Escape')
      await window.keyboard.press('Meta+,')
      await week.getByRole('textbox', { name: 'Sun Oct 11', exact: true }).focus()
      await window.keyboard.press('ArrowDown')
      await expect(week.getByRole('textbox', { name: 'Mon Oct 12', exact: true })).toBeFocused()
      await window.keyboard.press('Meta+.')
      await search()

      await expect(prompt).toHaveValue('needle')
      await expect(count).toHaveText('0')
    },
  )
})
