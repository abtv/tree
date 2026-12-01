import { expect, it } from 'vitest'
import { characterBoundaries } from '../domain/text-characters'
import { calculateTextChange, textMotion } from './vim-text-commands'

const text = 'foo bar. '.repeat(4_000)

// @requirement PRODUCT.md §22.1
it('does not collect the rest of a long line to replace its first character', () => {
  characterBoundaries(text)
  const samples: number[] = []
  let consumed = 0
  for (let batch = 0; batch < 7; batch += 1) {
    const started = performance.now()
    for (let index = 0; index < 2000; index += 1) {
      const result = calculateTextChange(text, 0, { kind: 'replace', character: 'a', count: 1 })
      if (result?.kind === 'edit') consumed += result.end
    }
    samples.push((performance.now() - started) / 2000)
  }

  expect(consumed).toBe(14_000)
  const medianMs = samples.sort((a, b) => a - b)[3]!
  console.log('PERF vim long-line replace', { medianMs, characters: text.length })
  // Local warm-index control: ~0.30 ms before removing the full-line filter, ~0.002 ms after.
  expect(medianMs).toBeLessThan(0.1)
})

// @requirement PRODUCT.md §22.1
it('scans counted word motions without rebuilding the visible-character index at each step', () => {
  const boundaries = characterBoundaries(text)
  const samples: number[] = []
  let destination: number | undefined
  for (let batch = 0; batch < 7; batch += 1) {
    const started = performance.now()
    for (let index = 0; index < 100; index += 1) destination = textMotion(text, 0, 'w', 3000)?.target
    samples.push((performance.now() - started) / 100)
  }

  expect(destination).toBe(9_000)
  expect(characterBoundaries(text)).toBe(boundaries)
  const medianMs = samples.sort((a, b) => a - b)[3]!
  console.log('PERF vim counted word motion', { medianMs, characters: text.length })
  // Local warm-index control: ~0.40 ms before the grapheme scan, ~0.42 ms after.
  expect(medianMs).toBeLessThan(2)
})
