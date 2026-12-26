import type { ElectronApplication, Page } from '@playwright/test'
import { expect, round } from './fixtures'

export async function sendVerticalBurst(
  app: ElectronApplication,
  key: string,
  samplesPerBurst: number,
  interval: number,
): Promise<void> {
  // Send repeat events from the main process so renderer delays cannot slow the producer.
  const duration = await app.evaluate(
    async ({ BrowserWindow }, { key, interval, samplesPerBurst }) => {
      const contents = BrowserWindow.getAllWindows()[0]!.webContents
      const keyCode = key.toUpperCase()
      const shift = key === keyCode
      const modifiers = shift ? (['shift'] as const) : []
      const started = performance.now()
      let count = 0
      await new Promise<void>((done) => {
        const timer = setInterval(() => {
          contents.sendInputEvent({
            type: 'keyDown',
            keyCode,
            modifiers: count === 0 ? [...modifiers] : [...modifiers, 'isautorepeat'],
          })
          if (++count === samplesPerBurst) {
            clearInterval(timer)
            done()
          }
        }, interval)
      })
      contents.sendInputEvent({ type: 'keyUp', keyCode, modifiers: [...modifiers] })
      return performance.now() - started
    },
    { key, interval, samplesPerBurst },
  )
  expect(duration).toBeLessThan(samplesPerBurst * (interval + 5))
}

interface MotionSample {
  repeat: boolean
  delay: number
  processing: number
  feedback: number
  cursor?: { id: string | null; start: number; end: number }
}

export function observeVerticalMotion(window: Page) {
  return window.evaluateHandle(() => {
    const samples: Record<string, MotionSample[]> = {}
    const started = new WeakMap<KeyboardEvent, { time: number; sample: MotionSample }>()
    document.addEventListener(
      'keydown',
      (event) => {
        if (!event.isTrusted || !['j', 'k', 'J', 'K'].includes(event.key)) return
        const start = performance.now()
        const sample = { repeat: event.repeat, delay: start - event.timeStamp, processing: 0, feedback: 0 }
        ;(samples[event.key] ??= []).push(sample)
        started.set(event, { time: start, sample })
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            sample.feedback = performance.now() - event.timeStamp
          }),
        )
      },
      true,
    )
    globalThis.addEventListener('keydown', (event) => {
      const marker = started.get(event)
      if (marker === undefined) return
      const { sample, time } = marker
      sample.processing = performance.now() - time

      // Several keys can arrive between frames. Record each textarea endpoint after its handler.
      const input = document.activeElement
      if (input instanceof HTMLTextAreaElement) {
        sample.cursor = {
          id: input.closest('.node-row')?.getAttribute('data-node-id') ?? null,
          start: input.selectionStart,
          end: input.selectionEnd,
        }
      }
    })
    return samples
  })
}

export function motionLatency(series: MotionSample[]) {
  const p95 = (values: number[]) => round(values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]!)
  return {
    p95InputDelayMs: p95(series.map(({ delay }) => delay)),
    p95ProcessingMs: p95(series.map(({ processing }) => processing)),
    p95TwoRafMs: p95(series.map(({ feedback }) => feedback)),
  }
}
