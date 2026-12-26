import { expect, it } from 'vitest'
import { countInsertedWords } from './save-policy'

// @requirement PRODUCT.md §22.1
it('bounds the cost of counting words typed in a long note', () => {
  const previous = 'A long note with spaces. '.repeat(8000)
  const samples: number[] = []
  let total = 0

  for (let batch = 0; batch < 7; batch++) {
    const start = performance.now()
    for (let edit = 0; edit < 40; edit++) {
      total += countInsertedWords(previous, previous + edit)
    }
    samples.push((performance.now() - start) / 40)
  }

  expect(total).toBe(280)
  const medianMs = samples.sort((a, b) => a - b)[3]!
  console.log('PERF typed word counting', { medianMs, length: previous.length })
  expect(medianMs).toBeLessThan(0.2)
})
