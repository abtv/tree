import { expect, it } from 'vitest'
import { characterBoundaries } from '../domain/text-characters'
import { visualLineCursor } from './editor-dom'
import { horizontalNavigation } from './vim-horizontal-navigation'
import { calculateTextChange, textMotion } from './vim-text-commands'

const text = 'foo bar. '.repeat(4_000)

// @requirement PRODUCT.md §22.2
it('inspects the destination line without walking the entire note before it', () => {
  const text = 'x'.repeat(200_000)
  const position = (offset: number) => ({ top: Math.floor(offset / 100) * 20, left: offset % 100 })
  const samples: number[] = []
  let total = 0
  characterBoundaries(text)

  for (let batch = 0; batch < 7; batch += 1) {
    const started = performance.now()
    for (let step = 0; step < 100; step += 1) {
      total += visualLineCursor(text, { position }, text.length - 1, 'up', step)!
    }
    samples.push((performance.now() - started) / 100)
  }

  expect(total).toBe(7 * (100 * (text.length - 200) + 4950))
  const medianMs = samples.sort((a, b) => a - b)[3]!
  console.log('PERF vim vertical motion', { medianMs, characters: text.length })
  expect(medianMs).toBeLessThan(0.1)
})

// @requirement PRODUCT.md §22.2
it('moves repeatedly across a line break without scanning the other lines', () => {
  const node = { text: 'ab\ncd\n'.repeat(6000) }
  const adjacent = () => undefined
  const samples: number[] = []
  const start = node.text.length - 5
  let caret = { cursor: start, imageActive: false }
  let total = 0
  characterBoundaries(node.text)

  for (let batch = 0; batch < 7; batch += 1) {
    const started = performance.now()
    for (let step = 0; step < 100; step += 1) {
      const direction = step % 2 === 0 ? 'right' : 'left'
      caret = horizontalNavigation({ node, caret, direction, adjacent }).caret
      total += caret.cursor - start
    }
    samples.push((performance.now() - started) / 100)
  }

  expect(total).toBe(700)
  const medianMs = samples.sort((a, b) => a - b)[3]!
  console.log('PERF vim horizontal motion', { medianMs, characters: node.text.length })
  expect(medianMs).toBeLessThan(0.1)
})

// @requirement PRODUCT.md §22.1
it('does not collect the rest of a long line to replace its first character', () => {
  characterBoundaries(text)
  const samples: number[] = []
  let consumed = 0
  for (let batch = 0; batch < 7; batch += 1) {
    const started = performance.now()
    for (let index = 0; index < 2000; index += 1) {
      const result = calculateTextChange(text, 0, { kind: 'replace', character: 'a' })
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
it('repeats word motions without rebuilding the visible-character index at each step', () => {
  const boundaries = characterBoundaries(text)
  const samples: number[] = []
  let destination: number | undefined
  for (let batch = 0; batch < 7; batch += 1) {
    const started = performance.now()
    destination = 0
    for (let step = 0; step < 3000; step += 1) destination = textMotion(text, destination!, 'w')?.target
    samples.push((performance.now() - started) / 3000)
  }

  expect(destination).toBe(9_000)
  expect(characterBoundaries(text)).toBe(boundaries)
  const medianMs = samples.sort((a, b) => a - b)[3]!
  console.log('PERF vim word motion', { medianMs, characters: text.length })
  expect(medianMs).toBeLessThan(0.1)
})
