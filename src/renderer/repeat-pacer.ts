/** Animation-frame scheduling, injected so the pacing rule runs without a browser. */
export interface FrameScheduler {
  request(callback: () => void): number
  cancel(id: number): void
}

export interface RepeatPacer<T> {
  /**
   * Runs a first or separate press at once. A key repeat of the held value merges into one pending run,
   * which waits until `gap` animation frames have passed since the previous run; a repeat of another value
   * starts a new hold.
   */
  press(value: T, repeat: boolean): void
  /** Ends the hold and discards a pending run. */
  stop(): void
}

/**
 * Paces a held shortcut whose every run replaces the displayed view (`docs/PRODUCT.md` §27.2). Native key
 * repeat can arrive faster than the renderer can show each replacement; merging the excess into one pending
 * run keeps the work bounded and leaves a rendering opportunity between runs. A frame callback is not an
 * acknowledgment that pixels reached the display. The pacer retains one pending value and one frame request.
 */
export function createRepeatPacer<T>(run: (value: T) => void, frames: FrameScheduler, gap = 2): RepeatPacer<T> {
  let held: { readonly value: T } | undefined
  let pending: { readonly value: T } | undefined
  let remaining = 0
  let frameId: number | undefined

  const schedule = (): void => {
    frameId = frames.request(frame)
  }
  const frame = (): void => {
    frameId = undefined
    if (held === undefined) return
    if (--remaining > 0) {
      schedule()
      return
    }
    if (pending === undefined) return

    const { value } = pending
    pending = undefined
    remaining = gap
    run(value)
    schedule()
  }
  const stop = (): void => {
    held = undefined
    pending = undefined
    if (frameId !== undefined) frames.cancel(frameId)
    frameId = undefined
  }

  return {
    press(value, repeat) {
      if (!repeat || held === undefined || !Object.is(held.value, value)) {
        stop()
        held = { value }
        remaining = gap
        run(value)
        schedule()
        return
      }

      pending = { value }
      if (frameId === undefined) schedule()
    },
    stop,
  }
}
