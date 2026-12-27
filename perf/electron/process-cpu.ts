import type { Launched } from './fixtures'

// Sum CPU time in the main, renderer and GPU processes. This excludes work on GPU hardware.
// Throttling consumes CPU itself, so take these samples only at native speed.
export async function processCpu({ app }: Launched) {
  return app.evaluate(({ app, BrowserWindow }) => {
    const renderer = BrowserWindow.getAllWindows()[0]!.webContents.getOSProcessId()
    const processes = app
      .getAppMetrics()
      .filter(({ pid, type }) => pid === renderer || type === 'Browser' || type === 'GPU')
    if (
      !processes.some((p) => p.pid === renderer) ||
      !processes.some((p) => p.type === 'Browser') ||
      !processes.some((p) => p.type === 'GPU')
    )
      throw new Error('Missing renderer, browser or GPU process')
    const pids = processes.map((p) => p.pid).sort((a, b) => a - b)
    const ms = processes.reduce((sum, { cpu }) => {
      if (cpu.cumulativeCPUUsage === undefined) throw new Error('Missing process CPU time')
      return sum + cpu.cumulativeCPUUsage * 1000
    }, 0)
    return { pids, ms }
  })
}
