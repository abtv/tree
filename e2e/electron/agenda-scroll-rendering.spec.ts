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

describeForEachEditingMode('Agenda scroll rendering', ({ mode }) => {
  // @requirement PRODUCT.md §23.6
  test(
    'populates the viewport before a scroll event finishes without moving the active caret',
    { tag: '@render' },
    async ({ userDataDir }) => {
      const dayId = agendaDayId(dayNumberOf({ year: 2026, month: 10, day: 8 }))
      seedDocument(userDataDir, {
        version: 8,
        view: { expandedIds: [] },
        document: {
          roots: [{ id: 'tree', text: 'Tree origin', children: [] }],
          agendaDays: [
            {
              id: dayId,
              text: '2026-10-08',
              children: Array.from({ length: 1200 }, (_, index) => ({
                id: `note-${index}`,
                text: `Item ${index} Synthetic scroll rendering details`,
                children: [],
              })),
            },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'tree' },
      })
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
      await setAgendaToday(window)
      await clickApplicationMenuItem(app, 'View', 'Agenda')
      await window.keyboard.press(mode === 'vim' ? 'j' : 'ArrowDown')
      const first = window.locator('[data-node-id="note-0"] .node-input')

      await expect(first).toBeFocused()
      await window.keyboard.press('ArrowRight')

      const samples = await window.evaluate(async () => {
        const viewport = document.querySelector<HTMLElement>('.scroll-viewport')!
        const input = document.activeElement as HTMLTextAreaElement
        const selection = [input.selectionStart, input.selectionEnd]
        const boundsOf = () => viewport.getBoundingClientRect()
        const rowsOf = () => [...document.querySelectorAll<HTMLElement>('.agenda-notebook .node-row')]
        const visible = (rows: HTMLElement[]) =>
          rows
            .map((row) => row.getBoundingClientRect())
            .filter((rect) => {
              const bounds = boundsOf()
              return rect.bottom > bounds.top && rect.top < bounds.bottom
            })
        const samples: {
          immediate: number
          covered: number
          height: number
          focused: boolean
          caret: boolean
          mounted: number
        }[] = []

        for (const fraction of [0.5, 0.8, 0.15, 0.6, 0.95, 0.1]) {
          await new Promise<void>((resolve) => {
            let immediate = 0
            document.addEventListener(
              'scroll',
              (event) => {
                if (event.target !== viewport) return
                const bounds = boundsOf()
                const rows = rowsOf()
                let covered = 0
                let last = bounds.top
                for (const row of visible(rows).toSorted((a, b) => a.top - b.top)) {
                  const start = Math.max(bounds.top, row.top, last)
                  const end = Math.min(bounds.bottom, row.bottom)
                  covered += Math.max(0, end - start)
                  last = Math.max(last, end)
                }
                samples.push({
                  immediate,
                  covered,
                  height: bounds.height,
                  focused: document.activeElement === input,
                  caret: input.selectionStart === selection[0] && input.selectionEnd === selection[1],
                  mounted: rows.length,
                })
                resolve()
              },
              { capture: true, once: true },
            )
            viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) * fraction
            // A compositor frame may use the new offset before the scroll event reaches the editor.
            immediate = visible(rowsOf()).length
          })
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
        }
        return samples
      })

      for (const sample of samples) {
        expect(sample.immediate).toBeGreaterThan(5)
        expect(sample.covered).toBeGreaterThanOrEqual(sample.height - 1)
        expect(sample.focused).toBe(true)
        expect(sample.caret).toBe(true)
        expect(sample.mounted).toBeLessThan(100)
      }
    },
  )
})
