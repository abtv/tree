import { writeFileSync } from 'node:fs'
import { expect, launchTree, round, seedDocument, test } from './fixtures'
import { processCpu } from './process-cpu'
import { recordPerfResult } from '../results'

const titles = [
  'Review the plan',
  'Email the team about the meeting',
  'Dinner with friends',
  'Estimate the remaining work',
  'Check the issue',
  'Read the project brief',
  'Edit the document',
]
const details = ['', ' on Friday', ' with Alex', ' after lunch', ' in June', ' before the meeting']

function median(values: number[]): number {
  return round(values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!)
}

// @requirement PRODUCT.md §20.14.3
// @requirement PRODUCT.md §22.1
test('broad queries over 100000 nodes stay cheap when completed, refined and interrupted', async ({
  userDataDir,
}, info) => {
  const roots = Array.from({ length: 100_000 }, (_, i) => ({
    id: `n${i}`,
    text: `${titles[i % titles.length]}${details[i % details.length]} ${i}`,
    children: [],
  }))
  seedDocument(userDataDir, {
    version: 7,
    document: { roots },
    location: { currentParentId: null, selectedNodeId: 'n0' },
  })
  const tree = await launchTree(userDataDir, { initialMode: 'normal' })
  const { app, window } = tree
  const input = window.getByRole('searchbox')
  const total = window.locator('.node-search-position-total')
  const row = (index: number) => window.locator(`[data-node-id="n${index}"] .node-input`)
  await expect(row(0)).toBeFocused()

  // The main process types, so no renderer or test work delays a key.
  await app.evaluate(({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0]!
    webContents.on('console-message', ({ message }) => {
      if (message !== 'tree-search-interrupt') return
      for (const keyCode of ['Escape', 'j']) {
        webContents.sendInputEvent({ type: 'keyDown', keyCode })
        webContents.sendInputEvent({ type: 'keyUp', keyCode })
      }
    })
  })
  const probe = await window.evaluateHandle(() => {
    const probe = { slices: [] as number[], interruptAt: 0, pending: false, delays: [] as number[] }
    const scheduler = globalThis.scheduler!
    const postTask = scheduler.postTask!.bind(scheduler)
    scheduler.postTask = ((callback: () => unknown, options: object) =>
      postTask(() => {
        const start = performance.now()
        const result = callback()
        probe.slices.push(performance.now() - start)
        if (probe.slices.length === probe.interruptAt) console.debug('tree-search-interrupt')
        return result
      }, options)) as typeof postTask
    globalThis.addEventListener(
      'keydown',
      (event) => {
        if (probe.interruptAt === 0 || !event.isTrusted || !['Escape', 'j'].includes(event.key)) return
        probe.delays.push(performance.now() - event.timeStamp)
        if (event.key === 'Escape')
          probe.pending = document.querySelector('.node-search-results')?.getAttribute('aria-busy') === 'true'
      },
      true,
    )
    return probe
  })
  const completed = () =>
    window.waitForFunction(
      () => document.querySelector('.node-search-results')?.getAttribute('aria-busy') === 'false',
      undefined,
      { polling: 5 },
    )
  const measure = async (run: () => Promise<void>) => {
    await input.fill('')
    await window.waitForTimeout(120)
    await probe.evaluate((p) => {
      p.slices.length = 0
    })
    const before = await processCpu(tree)
    await run()
    await completed()
    await window.waitForTimeout(60)
    const after = await processCpu(tree)
    expect(after.pids).toEqual(before.pids)
    const slices = await probe.evaluate((p) => [...p.slices])
    return { cpuMs: after.ms - before.ms, searchMs: slices.reduce((a, b) => a + b, 0), longest: Math.max(...slices) }
  }

  await window.keyboard.press('/')
  await expect(input).toBeFocused()
  const broad: Awaited<ReturnType<typeof measure>>[] = []
  for (let run = 0; run < 9; run += 1) {
    const sample = await measure(() => window.keyboard.press('e'))
    await expect(total).toHaveText(String(roots.length + 2)) // Top level and Archive also match.
    if (run > 0) broad.push(sample) // The first query also compiles the matcher.
  }
  const refined: typeof broad = []
  for (let run = 0; run < 7; run += 1) {
    const sample = await measure(() =>
      app.evaluate(async ({ BrowserWindow }) => {
        const { webContents } = BrowserWindow.getAllWindows()[0]!
        for (const keyCode of ['e', 'd', 'i', 'Backspace']) {
          webContents.sendInputEvent({ type: 'keyDown', keyCode })
          if (keyCode.length === 1) webContents.sendInputEvent({ type: 'char', keyCode })
          webContents.sendInputEvent({ type: 'keyUp', keyCode })
          await new Promise((resolve) => setTimeout(resolve, 60))
        }
      }),
    )
    await expect(input).toHaveValue('ed')
    if (run > 0) refined.push(sample)
  }
  await window.keyboard.press('Escape')
  await expect(row(0)).toBeFocused()

  // Escape and `j` arrive early in the scan, then among the last ranking batches.
  const delays: number[] = []
  for (const [index, interruptAt] of [20, 95, 20, 95].entries()) {
    await window.keyboard.press('/')
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('')
    await probe.evaluate(
      (p, interruptAt) => Object.assign(p, { slices: [], delays: [], pending: false, interruptAt }),
      interruptAt,
    )
    await window.keyboard.press('e')

    await expect(row(index + 1)).toBeFocused()
    await expect(input).toHaveCount(0)
    const sample = await probe.jsonValue()
    expect(sample.pending, String(interruptAt)).toBe(true)
    expect(sample.delays).toHaveLength(2)
    // Escape releases the query: at most the slice already running may finish.
    expect(sample.slices.length).toBeLessThanOrEqual(interruptAt + 8)
    delays.push(...sample.delays)
    await probe.evaluate((p) => {
      p.interruptAt = 0
    })
  }
  await probe.dispose()
  writeFileSync(info.outputPath('search-cpu.json'), JSON.stringify({ broad, refined, delays }, null, 2))

  const metrics = {
    broadCpuMs: median(broad.map((s) => s.cpuMs)),
    broadSearchMs: median(broad.map((s) => s.searchMs)),
    broadLongestSliceMs: median(broad.map((s) => s.longest)),
    refinedCpuMs: median(refined.map((s) => s.cpuMs)),
    refinedSearchMs: median(refined.map((s) => s.searchMs)),
    interruptDelayMs: round(Math.max(...delays)),
  }
  recordPerfResult({ kind: 'node-search', scenario: 'broad-query-cpu-100000', samples: broad.length, metrics })

  // Four alternating-build runs each on an M4 (2026-12-27). A generator step per checkpoint took 72–75 ms of search and
  // 96–99 ms of process CPU for `e`, and 175–179 ms of CPU for the typing sequence. Counted units took 29–31, 65–68
  // and 135–145 ms.
  expect(metrics.broadSearchMs).toBeLessThan(50)
  expect(metrics.broadCpuMs).toBeLessThan(88)
  expect(metrics.refinedCpuMs).toBeLessThan(165)
  expect(metrics.broadLongestSliceMs).toBeLessThan(6)
  expect(metrics.interruptDelayMs).toBeLessThan(16)
})
