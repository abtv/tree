import { describe, expect, it, vi } from 'vitest'
import { createRepeatPacer, type FrameScheduler } from './repeat-pacer'

function manualFrames(): FrameScheduler & { readonly waiting: number; advance(count?: number): void } {
  const callbacks = new Map<number, () => void>()
  let nextId = 1
  return {
    request(callback) {
      callbacks.set(nextId, callback)
      return nextId++
    },
    cancel(id) {
      callbacks.delete(id)
    },
    get waiting() {
      return callbacks.size
    },
    advance(count = 1) {
      for (let frame = 0; frame < count; frame++) {
        const due = [...callbacks.values()]
        callbacks.clear()
        due.forEach((callback) => callback())
      }
    },
  }
}

// @requirement PRODUCT.md §27.2
describe('createRepeatPacer', () => {
  it('runs a first press at once and merges a repeat burst into one run after two frames', () => {
    const frames = manualFrames()
    const run = vi.fn()
    const pacer = createRepeatPacer(run, frames)

    pacer.press('next', false)

    expect(run.mock.calls).toEqual([['next']])
    for (let repeat = 0; repeat < 50; repeat++) pacer.press('next', true)
    expect(run).toHaveBeenCalledTimes(1)
    frames.advance()
    expect(run).toHaveBeenCalledTimes(1)
    frames.advance()
    expect(run).toHaveBeenCalledTimes(2)

    for (let repeat = 0; repeat < 50; repeat++) pacer.press('next', true)
    frames.advance()
    expect(run).toHaveBeenCalledTimes(2)
    frames.advance()
    expect(run).toHaveBeenCalledTimes(3)
  })

  it('runs a repeat at the next frame once two frames have passed since the previous run', () => {
    const frames = manualFrames()
    const run = vi.fn()
    const pacer = createRepeatPacer(run, frames)

    pacer.press('next', false)
    frames.advance(5)

    expect(frames.waiting).toBe(0)
    pacer.press('next', true)
    expect(run).toHaveBeenCalledTimes(1)
    frames.advance()
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('runs separate presses at once, even within the pacing interval', () => {
    const frames = manualFrames()
    const run = vi.fn()
    const pacer = createRepeatPacer(run, frames)

    pacer.press('next', false)
    pacer.press('previous', false)
    pacer.press('next', false)

    expect(run.mock.calls).toEqual([['next'], ['previous'], ['next']])
    expect(frames.waiting).toBe(1)
  })

  it('treats a repeat without a held press, or of another value, as a first press', () => {
    const frames = manualFrames()
    const run = vi.fn()
    const pacer = createRepeatPacer(run, frames)

    pacer.press('previous', true)
    pacer.press('next', true)
    pacer.press('next', true)

    expect(run.mock.calls).toEqual([['previous'], ['next']])
    frames.advance(2)
    expect(run.mock.calls).toEqual([['previous'], ['next'], ['next']])
  })

  it('discards a pending run and its frame when stopped, and a later repeat starts a new hold', () => {
    const frames = manualFrames()
    const run = vi.fn()
    const pacer = createRepeatPacer(run, frames)
    pacer.press('next', false)
    pacer.press('next', true)

    pacer.stop()
    frames.advance(4)

    expect(run).toHaveBeenCalledTimes(1)
    expect(frames.waiting).toBe(0)
    pacer.press('next', true)
    expect(run).toHaveBeenCalledTimes(2)
  })
})
