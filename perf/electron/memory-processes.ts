import type { Page } from '@playwright/test'

type ProcessMemory = { type: string; workingSetSize: number }

/** Request a GPU channel without waiting for the hidden window to present a frame. */
export async function requestGpuChannel(window: Page): Promise<void> {
  await window.evaluate(() => {
    const context = new OffscreenCanvas(1, 1).getContext('webgl')
    context?.getExtension('WEBGL_lose_context')?.loseContext()
  })
}

/** Sample a complete process footprint before using it as a growth baseline. */
export async function collectWithGpuMemory<T extends { processes: ProcessMemory[] }>(
  collect: () => Promise<T>,
  warmGpu: () => Promise<void>,
): Promise<T> {
  const deadline = Date.now() + 10_000
  let processes: ProcessMemory[] = []
  let requested = false
  const timeoutError = () => new Error(`GPU memory was unavailable for 10 seconds: ${JSON.stringify(processes)}`)
  const beforeDeadline = async <R>(operation: () => Promise<R>): Promise<R> => {
    if (Date.now() >= deadline) throw timeoutError()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        operation(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(timeoutError()), deadline - Date.now())
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
  }

  for (;;) {
    const sample = await beforeDeadline(collect)
    processes = sample.processes
    if (
      sample.processes.some(
        ({ type, workingSetSize }) => type === 'GPU' && Number.isFinite(workingSetSize) && workingSetSize > 0,
      )
    )
      return sample

    if (!requested) {
      await beforeDeadline(warmGpu)
      requested = true
    } else {
      await beforeDeadline(() => new Promise((resolve) => setTimeout(resolve, 100)))
    }
  }
}
