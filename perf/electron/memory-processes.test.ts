import { afterEach, expect, it, vi } from 'vitest'
import { assertMemoryBudget } from '../memory-budget'
import { collectWithGpuMemory } from './memory-processes'

afterEach(() => vi.useRealTimers())

it('propagates GPU warm-up failures', async () => {
  const warmGpu = vi.fn().mockRejectedValue(new Error('Application closed'))

  await expect(collectWithGpuMemory(async () => ({ processes: [] }), warmGpu)).rejects.toThrow('Application closed')
  expect(warmGpu).toHaveBeenCalledTimes(1)
})

it('requests the GPU once and polls until its working set is available', async () => {
  vi.useFakeTimers()
  const complete = { processes: [{ type: 'GPU', workingSetSize: 150628 }] }
  const collect = vi.fn().mockResolvedValueOnce({ processes: [] }).mockResolvedValueOnce({ processes: [] })
  collect.mockResolvedValue(complete)
  const warmGpu = vi.fn(async () => {})
  const pending = expect(collectWithGpuMemory(collect, warmGpu)).resolves.toEqual(complete)

  await vi.runAllTimersAsync()

  await pending
  expect(warmGpu).toHaveBeenCalledTimes(1)
})

it('waits for GPU memory before establishing the shared-session baseline', async () => {
  vi.useFakeTimers()
  // Ubuntu x64 run 42289048241: the first two samples omitted the GPU process.
  const incomplete = {
    processes: [
      { type: 'Browser', workingSetSize: 201708 },
      { type: 'Utility', workingSetSize: 99948 },
      { type: 'Tab', workingSetSize: 148556 },
    ],
  }
  const complete = {
    processes: [
      { type: 'Browser', workingSetSize: 192984 },
      { type: 'GPU', workingSetSize: 150628 },
      { type: 'Utility', workingSetSize: 99948 },
      { type: 'Tab', workingSetSize: 172152 },
    ],
  }
  const collect = vi.fn().mockResolvedValueOnce(incomplete).mockResolvedValue(complete)
  const pending = collectWithGpuMemory(collect, async () => {})

  await vi.runAllTimersAsync()
  const baseline = await pending
  const total = (sample: typeof complete) =>
    sample.processes.reduce((sum, process) => sum + process.workingSetSize * 1024, 0)

  expect(baseline).toEqual(complete)
  expect(() =>
    assertMemoryBudget([{ total: total(baseline) }, { total: total(complete) }], {
      total: { maxBytes: 800 * 1024 ** 2, growthBytes: 160 * 1024 ** 2 },
    }),
  ).not.toThrow()
  expect(() =>
    assertMemoryBudget([{ total: total(baseline) }, { total: total(baseline) + 161 * 1024 ** 2 }], {
      total: { maxBytes: 800 * 1024 ** 2, growthBytes: 160 * 1024 ** 2 },
    }),
  ).toThrow('growth')
})

it('does not retry or discard a complete high-footprint sample', async () => {
  const sample = { processes: [{ type: 'GPU', workingSetSize: 900 * 1024 }] }
  const collect = vi.fn().mockResolvedValue(sample)
  const warmGpu = vi.fn(async () => {})

  expect(await collectWithGpuMemory(collect, warmGpu)).toBe(sample)
  expect(collect).toHaveBeenCalledTimes(1)
  expect(warmGpu).not.toHaveBeenCalled()
})

it.each([
  { processes: [] },
  { processes: [{ type: 'GPU', workingSetSize: 0 }] },
  { processes: [{ type: 'GPU', workingSetSize: Number.NaN }] },
])('fails when GPU memory stays unavailable: $processes', async ({ processes }) => {
  vi.useFakeTimers()
  const collect = vi.fn().mockResolvedValue({ processes })
  const pending = expect(collectWithGpuMemory(collect, async () => {})).rejects.toThrow(
    'GPU memory was unavailable for 10 seconds',
  )

  await vi.advanceTimersByTimeAsync(10_000)

  await pending
})

it('propagates collection failures without retrying them', async () => {
  const collect = vi.fn().mockRejectedValue(new Error('Application closed'))

  await expect(collectWithGpuMemory(collect, async () => {})).rejects.toThrow('Application closed')
  expect(collect).toHaveBeenCalledTimes(1)
})

it('bounds a stalled GPU warm-up', async () => {
  vi.useFakeTimers()
  const pending = expect(
    collectWithGpuMemory(
      async () => ({ processes: [] }),
      () => new Promise<void>(() => {}),
    ),
  ).rejects.toThrow('GPU memory was unavailable for 10 seconds')

  await vi.advanceTimersByTimeAsync(10_000)

  await pending
})
