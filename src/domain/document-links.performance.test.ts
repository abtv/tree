import { expect, it } from 'vitest'
import { nodeLinks } from './document-links'

// @requirement PRODUCT.md §22.1
it('does not parse every ordinary word on each edit to a long note with one address', () => {
  const prefix = 'A few ordinary words. '.repeat(2500)
  const url = 'https://example.com/'
  const text = prefix + url + ' ' + prefix
  const samples: number[] = []
  let total = 0

  for (let batch = 0; batch < 7; batch++) {
    const start = performance.now()
    for (let edit = 0; edit < 20; edit++) {
      // Each edit creates a new immutable node, even when the hyperlink has not changed.
      const links = nodeLinks({ text: text + edit })
      total += links.length + links[0]!.start
    }
    samples.push((performance.now() - start) / 20)
  }

  expect(total).toBe(140 * (1 + prefix.length))
  const medianMs = samples.sort((a, b) => a - b)[3]!
  console.log('PERF sparse hyperlink recognition', { medianMs, length: text.length })
  expect(medianMs).toBeLessThan(0.25)
})
