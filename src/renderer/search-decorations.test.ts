// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useSearchDecorations } from './search-decorations'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('yields on oversized mounted text and cancels obsolete query work', async () => {
  vi.useFakeTimers()
  const text = 'a'.repeat(20_000) + 'target'
  const hook = renderHook(({ query }) => useSearchDecorations(text, query), { initialProps: { query: 'a' } })

  expect(hook.result.current).toEqual([])

  hook.rerender({ query: 'target' })
  await act(async () => {
    await vi.runAllTimersAsync()
  })

  expect(hook.result.current).toEqual([{ start: 20_000, end: 20_006 }])

  hook.rerender({ query: '' })

  expect(hook.result.current).toEqual([])
  expect(vi.getTimerCount()).toBe(0)
})

it('removes stale ranges when the text of a mounted row changes', () => {
  const hook = renderHook(({ text }) => useSearchDecorations(text, 'apple'), { initialProps: { text: 'apple apple' } })

  expect(hook.result.current).toHaveLength(2)

  hook.rerender({ text: 'apple pear' })

  expect(hook.result.current).toEqual([{ start: 0, end: 5 }])
})

// @requirement PRODUCT.md §20.14.2
it('highlights unordered global terms with independent smart case and merges overlaps', () => {
  const hook = renderHook(() => useSearchDecorations('Image detection image', 'tect Image detection tect'))

  expect(hook.result.current).toEqual([
    { start: 0, end: 5 },
    { start: 6, end: 15 },
  ])
})
