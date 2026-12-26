import type { ElectronApplication, Page } from '@playwright/test'

interface Probe {
  /** Idle saves that began since the last reset. */
  started: number
  /** From the start of the idle callback until encoding first gives way to input: one uninterrupted block. */
  blockMs: number
  /** From the arrival of `j` to the first keydown listener. Zero until the key arrives. */
  delayMs: number
}

/**
 * Runs the idle save after `idleMilliseconds` instead of the policy's interval. When its callback begins, the main
 * process sends `j`. A key sent by the renderer, or on `tree:save`, would miss the work before the first yield.
 */
export async function observeIdleSave(
  app: ElectronApplication,
  window: Page,
  { policyMilliseconds, idleMilliseconds }: { policyMilliseconds: number; idleMilliseconds: number },
) {
  await app.evaluate(({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0]!
    webContents.on('console-message', ({ message }) => {
      if (message !== 'tree-idle-save-started') return
      webContents.sendInputEvent({ type: 'keyDown', keyCode: 'J' })
      webContents.sendInputEvent({ type: 'keyUp', keyCode: 'J' })
    })
  })
  return window.evaluateHandle(
    ({ policyMilliseconds, idleMilliseconds }) => {
      const probe: Probe = { started: 0, blockMs: 0, delayMs: 0 }
      let begun = 0

      const schedule = globalThis.setTimeout.bind(globalThis)
      globalThis.setTimeout = ((handler: () => void, timeout?: number, ...args: unknown[]) => {
        if (timeout !== policyMilliseconds) return schedule(handler, timeout, ...args)
        return schedule(() => {
          probe.started += 1
          // Only the first save after a reset is measured. The key itself schedules another one.
          if (probe.started === 1) {
            begun = performance.now()
            console.debug('tree-idle-save-started')
          }
          handler()
        }, idleMilliseconds)
      }) as typeof globalThis.setTimeout

      const scheduler = globalThis.scheduler!
      const postTask = scheduler.postTask!.bind(scheduler)
      scheduler.postTask = ((callback, options) => {
        if (probe.started === 1 && probe.blockMs === 0) probe.blockMs = performance.now() - begun
        return postTask(callback, options)
      }) as typeof postTask

      globalThis.addEventListener(
        'keydown',
        (event) => {
          if (event.isTrusted && event.key === 'j' && probe.started === 1 && probe.delayMs === 0)
            probe.delayMs = Math.max(performance.now() - event.timeStamp, 0.1)
        },
        true,
      )
      return probe
    },
    { policyMilliseconds, idleMilliseconds },
  )
}
