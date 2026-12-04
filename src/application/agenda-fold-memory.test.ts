import { expect, it } from 'vitest'
import { AgendaFoldMemory } from './agenda-fold-memory'

// @requirement PRODUCT.md §23.5
it('reports no pending save when a day returns to its already saved fold choice', () => {
  const first = 20000
  const second = first + 1
  const memory = new AgendaFoldMemory()
  memory.restore({ days: [first], overdueWeeks: [] })

  // Find can temporarily open a saved fold, which the user can then close.
  const firstChanged = memory.rememberNotebookDay(first, true)
  const secondChanged = memory.rememberNotebookDay(second, false)

  expect(firstChanged).toBe(false)
  expect(secondChanged).toBe(false)
  expect(memory.persisted?.days).toEqual([first])
})
