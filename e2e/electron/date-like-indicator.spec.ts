// @editing-modes: independent
import { dayNumberOf } from '../../src/domain/calendar-date'
import { agendaDayId } from '../../src/domain/document-agenda'
import {
  clickApplicationMenuItem,
  expect,
  launchTree,
  seedDocument,
  setAgendaToday,
  setCursor,
  screenshotContentSize,
  setMainWindowContentSize,
  test,
} from './fixtures'
import { macOSSnapshot } from './macos-snapshot'
import type { Locator } from '@playwright/test'

/** The drawn underline of every date-like span in an editor: its computed line, style and caret flag. */
async function underlines(input: Locator): Promise<{ line: string; style: string; caret: boolean }[]> {
  return input.evaluate((element) =>
    [...element.querySelectorAll('.date-like-text')].map((span) => {
      const style = getComputedStyle(span)
      return {
        line: style.textDecorationLine,
        style: style.textDecorationStyle,
        caret: span.hasAttribute('data-caret'),
      }
    }),
  )
}

// date-decorations.test.ts owns the caret rule. date-like-indicator.browser.test.tsx owns the current parent heading,
// the Vim Normal block caret and the Tree flow in Vim Insert, including its press on another editor. The Agenda editor
// applies the same rule through the shared NodeInput bindings and leaves through a row press, so the Tree and Agenda
// flows with their baselines run once, in Standard editing, with the baseline names they had under the per-mode helper.
test.describe('Date-like text indicator (standard editing)', { tag: '@render' }, () => {
  test.use({ editingMode: 'standard' })

  for (const view of ['Tree', 'Agenda'] as const) {
    // @requirement PRODUCT.md §20.10
    test(`flags impossible dates only away from the caret in ${view}`, async ({ userDataDir }) => {
      const notes = [
        { id: 'n', text: '2026-10-08 Report', children: [] },
        { id: 'other', text: '2026-10-09 Other', children: [] },
      ]
      if (view === 'Agenda') {
        const dayId = agendaDayId(dayNumberOf({ year: 2026, month: 10, day: 8 }))
        seedDocument(userDataDir, {
          version: 8,
          view: { expandedIds: [] },
          document: {
            roots: [{ id: 'origin', text: 'Tree origin', children: [] }],
            agendaDays: [{ id: dayId, text: '2026-10-08', children: notes }],
          },
          location: { currentParentId: null, selectedNodeId: 'origin' },
        })
      } else {
        seedDocument(userDataDir, {
          document: { roots: notes },
          location: { currentParentId: null, selectedNodeId: 'n' },
        })
      }
      const { window, app } = await launchTree(userDataDir)

      await setAgendaToday(window)
      await setMainWindowContentSize(app, screenshotContentSize)
      if (view === 'Agenda') {
        await clickApplicationMenuItem(app, 'View', 'Agenda')
        await window.locator('[data-node-id="n"] .node-input').click()
      }
      const input =
        view === 'Agenda'
          ? window.locator('[data-node-id="n"] .node-input')
          : window.getByRole('textbox', { name: 'Node 1', exact: true })
      const other =
        view === 'Agenda'
          ? window.locator('[data-node-id="other"] .node-input')
          : window.getByRole('textbox', { name: 'Node 2', exact: true })
      const text = async (): Promise<string> =>
        input.evaluate((element) =>
          element instanceof HTMLTextAreaElement ? element.value : (element.textContent ?? ''),
        )

      await setCursor(input, '2026-10-08 Report'.length)

      // An intermediate typing state is never flagged, and the row keeps focus and text while typing.
      await window.keyboard.type(' 2026-10-1')

      await expect.poll(text).toBe('2026-10-08 Report 2026-10-1')
      await expect(input).toBeFocused()
      expect(await underlines(input)).toEqual([{ line: 'none', style: 'solid', caret: true }])

      // Completing a valid date leaves nothing to flag and moves nothing in Agenda.
      await window.keyboard.type('5')

      await expect.poll(text).toBe('2026-10-08 Report 2026-10-15')
      await expect(input).toBeFocused()
      expect(await underlines(input)).toEqual([])

      // An impossible date stays unflagged at the caret and is drawn once the caret leaves it.
      await window.keyboard.press('Meta+a')
      await window.keyboard.type('2026-10-08 Report 2026-02-31')

      await expect.poll(text).toBe('2026-10-08 Report 2026-02-31')
      await expect(input).toBeFocused()
      expect(await underlines(input)).toEqual([{ line: 'none', style: 'solid', caret: true }])

      await window.keyboard.press('Home')

      await expect.poll(async () => (await underlines(input))[0]?.line).toBe('underline')
      expect(await underlines(input)).toEqual([{ line: 'underline', style: 'wavy', caret: false }])
      await expect(input).toBeFocused()
      await expect.poll(text).toBe('2026-10-08 Report 2026-02-31')

      await setCursor(input, '2026-10-08 Report 2026-02-'.length)

      await expect.poll(async () => (await underlines(input))[0]?.caret).toBe(true)
      expect(await underlines(input)).toEqual([{ line: 'none', style: 'solid', caret: true }])

      await window.keyboard.press('Home')

      await expect.poll(async () => (await underlines(input))[0]?.line).toBe('underline')

      // The impossible date is ordinary text: the node stays under its one real date.
      if (view === 'Agenda') await expect(window.locator('.node-row[data-node-id="n"]')).toHaveCount(1)

      for (const appearance of ['light', 'dark'] as const) {
        await window.emulateMedia({ colorScheme: appearance })
        await window.mouse.move(600, 20)

        await expect(window).toHaveScreenshot(
          macOSSnapshot(`date-like-${view.toLowerCase()}-${appearance}-standard.png`),
        )
      }

      // A node that is no longer being edited shows the underline whatever the caret was doing.
      await setCursor(input, '2026-10-08 Report 2026-02-'.length)

      await expect.poll(async () => (await underlines(input))[0]?.caret).toBe(true)

      await other.click()

      await expect(input).not.toBeFocused()
      expect(await underlines(input)).toEqual([{ line: 'underline', style: 'wavy', caret: false }])
    })
  }
})
