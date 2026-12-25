import { expect, it, vi } from 'vitest'
import { encodeJson } from './encode-json'

it('queues encoding continuations alongside pending interactive tasks', async () => {
  const yieldTask = vi.fn(async () => undefined)
  const postTask = vi.fn(async (callback: () => void) => callback())
  vi.stubGlobal('scheduler', { yield: yieldTask, postTask })
  const state = Array.from({ length: 128 }, () => 'Notes')
  let tick = 0
  try {
    const encoded = await encodeJson(state, undefined, () => (tick += 3))

    expect(encoded).toBe(JSON.stringify(state))
    expect(postTask).toHaveBeenCalledWith(expect.any(Function), { priority: 'user-visible' })
    expect(yieldTask).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each([true, false])('yields through the default scheduler (scheduler available=%s)', async (available) => {
  vi.useFakeTimers()
  let tick = 0
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => (tick += 3))
  const scheduled = vi.fn(async () => undefined)
  vi.stubGlobal('scheduler', available ? { yield: scheduled } : undefined)
  const state = Array.from({ length: 128 }, () => 'Notes')
  try {
    let settled = false
    const pending = encodeJson(state).then((value) => {
      settled = true
      return value
    })

    expect(settled).toBe(false)
    if (available) expect(scheduled).toHaveBeenCalled()
    else expect(vi.getTimerCount()).toBeGreaterThan(0)
    await vi.runAllTimersAsync()

    await expect(pending).resolves.toBe(JSON.stringify(state))
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    clock.mockRestore()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})

it('preserves persisted JSON values, escaping, optional fields and repeated references', async () => {
  const child = { id: 'child', text: 'quote " slash \\ newline\n emoji 🐱 \ud800', children: [], attachment: undefined }
  const state = {
    version: 4,
    document: { roots: [{ id: 'root', text: '', children: [child] }] },
    view: { expandedIds: ['root'], selectedRowTop: 0 },
    location: { currentParentId: null, selectedNodeId: 'child' },
    repeated: child,
  }

  expect(await encodeJson(state)).toBe(JSON.stringify(state))
})

it('writes a missing array entry as null so the saved text stays valid JSON', async () => {
  const state = { view: { expandedIds: ['root', undefined] } }

  const encoded = await encodeJson(state)

  expect(encoded).toBe(JSON.stringify(state))
  expect(JSON.parse(encoded)).toEqual({ view: { expandedIds: ['root', null] } })
})

it('yields before a large snapshot finishes and resumes the same immutable input', async () => {
  const state = {
    roots: Array.from({ length: 5000 }, (_, index) => ({ id: String(index), text: 'text', children: [] })),
  }
  let release: (() => void) | undefined
  const yieldWork = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        release = resolve
      }),
  )
  let ticks = 0
  const encoded = encodeJson(state, yieldWork, () => (ticks++ < 2 ? 0 : 3))

  expect(yieldWork).toHaveBeenCalledOnce()

  release!()

  expect(await encoded).toBe(JSON.stringify(state))
})

it('finishes a small snapshot without scheduling a continuation', async () => {
  const snapshot = { document: { roots: [] }, location: { currentParentId: null, selectedNodeId: null } }
  const yieldWork = vi.fn(async () => undefined)
  let tick = 0

  const encoded = await encodeJson(snapshot, yieldWork, () => (tick += 3))

  expect(encoded).toBe(JSON.stringify(snapshot))
  expect(yieldWork).not.toHaveBeenCalled()
})

it('propagates encoding and scheduling failures instead of returning a partial save', async () => {
  const circular: unknown[] = []
  circular.push(circular)

  await expect(encodeJson(circular)).rejects.toThrow('circular')
  await expect(encodeJson(1n)).rejects.toThrow()

  let tick = 0
  const failure = new Error('scheduler unavailable')

  await expect(
    encodeJson(
      Array.from({ length: 100 }, () => 'text'),
      async () => {
        throw failure
      },
      () => tick++ * 3,
    ),
  ).rejects.toBe(failure)
})
