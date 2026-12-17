import { expect, it } from 'vitest'
import { textPasteTransition } from './editor-clipboard-transitions'

// @requirement PRODUCT.md §14
// @requirement PRODUCT.md §22.1
it.each(['', 'selected'])(
  'keeps a large rich multiline paste over %j within the interactive work budget',
  (selected) => {
    const url = 'https://example.com'
    const text = `${'line\r\n'.repeat(40_000)}${url}`
    const start = performance.now()

    const result = textPasteTransition(
      { roots: [{ id: 'target', text: selected, children: [] }] },
      { currentParentId: null, selectedNodeId: 'target' },
      'target',
      0,
      { kind: 'text', text, links: [{ start: text.length - url.length, end: text.length, url }] },
      (count) => Array.from({ length: count }, (_, index) => `pasted-${index}`),
      selected.length,
    )
    const elapsed = performance.now() - start
    console.info('PERF rich-multiline-paste', { lines: 40_001, selectionLength: selected.length, elapsedMs: elapsed })

    expect(result.document.roots).toHaveLength(40_001)
    expect(result.document.roots[0]?.text).toBe('line')
    expect(result.document.roots.at(-1)).toMatchObject({
      text: url,
      links: [{ start: 0, end: url.length, url }],
    })
    expect(result.focus).toEqual({ nodeId: 'pasted-39999', cursor: url.length })
    expect(elapsed).toBeLessThan(500)
  },
)

// @requirement PRODUCT.md §14
// @requirement PRODUCT.md §22.1
it('keeps a rich paste with thousands of linked lines within the interactive work budget', () => {
  const url = 'https://example.com'
  const lines = 10_000
  const text = Array<string>(lines).fill(url).join('\n')
  const links = Array.from({ length: lines }, (_, index) => {
    const start = index * (url.length + 1)
    return { start, end: start + url.length, url }
  })

  const start = performance.now()
  const result = textPasteTransition(
    { roots: [{ id: 'target', text: '', children: [] }] },
    { currentParentId: null, selectedNodeId: 'target' },
    'target',
    0,
    { kind: 'text', text, links },
    (count) => Array.from({ length: count }, (_, index) => `pasted-${index}`),
  )
  const elapsed = performance.now() - start
  console.info('PERF linked-lines', { lines, elapsedMs: elapsed })

  expect(result.document.roots).toHaveLength(lines)
  expect(result.document.roots.every((row) => row.links?.[0]?.start === 0 && row.links[0].url === url)).toBe(true)
  expect(elapsed).toBeLessThan(500)
})
