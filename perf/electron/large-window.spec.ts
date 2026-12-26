import type { CDPSession, Page } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, launchTree, round, seedDocument, test, type Launched } from './fixtures'
import { motionLatency, observeVerticalMotion, sendVerticalBurst } from './vertical-burst'
import { recordPerfResult } from '../results'

// Keep the native backing scale even if the test machine cannot fit the layout on its desktop.
// CDP slows the renderer only. It does not simulate the operating system's power policy.
async function inLargeWindow(
  directory: string,
  rate: number,
  measure: (tree: Launched, session: CDPSession) => Promise<void>,
): Promise<void> {
  const tree = await launchTree(directory, { initialMode: 'normal' })
  const { app, window } = tree
  const deviceScaleFactor = await app.evaluate(({ BrowserWindow, screen }) => {
    const main = BrowserWindow.getAllWindows()[0]!
    const display = screen.getDisplayMatching(main.getBounds())
    main.setBounds(display.workArea)
    main.focus()
    return display.scaleFactor
  })
  const session = await window.context().newCDPSession(window)
  try {
    const size = { width: 1920, height: 1200, deviceScaleFactor }
    await session.send('Emulation.setDeviceMetricsOverride', { ...size, mobile: false })
    await window.waitForFunction(
      ({ width, height, deviceScaleFactor }) =>
        innerWidth === width &&
        innerHeight === height &&
        devicePixelRatio === deviceScaleFactor &&
        document.visibilityState === 'visible' &&
        document.hasFocus(),
      size,
    )
    await expect(window.locator('.node-list-windowed')).toBeVisible()
    if (rate !== 1) await session.send('Emulation.setCPUThrottlingRate', { rate })
    await window.evaluate(
      () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
    )

    await measure(tree, session)
  } finally {
    try {
      if (rate !== 1) await session.send('Emulation.setCPUThrottlingRate', { rate: 1 })
      await session.send('Emulation.clearDeviceMetricsOverride')
    } finally {
      await session.detach()
    }
  }
}

function median(values: number[]): number {
  return round(values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!)
}

// Arm before pressing / and use the renderer clock throughout. Polling from Playwright
// must not count towards the latency or allow a stale list at the first frame to pass.
async function openSearch(window: Page, label: string) {
  const measurement = await window.evaluateHandle(() => {
    const sample = { focusMs: 0, twoRafMs: 0, focused: false, count: '', label: '' }
    globalThis.addEventListener(
      'keydown',
      (event) => {
        if (!event.isTrusted || event.key !== '/') return
        const start = event.timeStamp
        globalThis.addEventListener(
          'focusin',
          (event) => {
            if (event.target instanceof HTMLInputElement && event.target.type === 'search')
              sample.focusMs = performance.now() - start
          },
          { capture: true, once: true },
        )
        requestAnimationFrame(() => {
          sample.focused = document.activeElement?.matches('.node-search-input') === true
          sample.count = document.querySelector('.node-search-position-total')?.textContent ?? ''
          sample.label = document.querySelector('#recent-node-2 .recent-node-text')?.textContent ?? ''
          requestAnimationFrame(() => {
            sample.twoRafMs = performance.now() - start
          })
        })
      },
      { capture: true, once: true },
    )
    return sample
  })

  await window.keyboard.press('/')
  await window.waitForFunction((sample) => sample.twoRafMs > 0, measurement)
  const result = await measurement.jsonValue()
  await measurement.dispose()

  expect(result).toMatchObject({ focused: true, count: '102', label })
  expect(result.focusMs).toBeGreaterThan(0)
  expect(result.focusMs).toBeLessThan(result.twoRafMs)
  const input = window.getByRole('searchbox')
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('')
  await window.keyboard.press('Escape')
  await expect(window.locator('[data-node-id="n0"] .node-input')).toBeFocused()
  return result
}

// @requirement PRODUCT.md §20.14.5
// @requirement PRODUCT.md §22.2
test('empty Search shows current stars on first opening and after editing in a large window at 4x CPU throttling', async ({
  userDataDir,
}, info) => {
  const roots = Array.from({ length: 100_000 }, (_, i) => ({
    id: `n${i}`,
    text: `Review plan — Планы ${i} for later`,
    children: [],
    ...(i % 1000 === 0 ? { starred: true } : {}),
  }))
  type Opening = Awaited<ReturnType<typeof openSearch>>
  const samples: { first: Opening; edited: Opening }[] = []
  for (let run = 0; run < 5; run++) {
    // Use fresh processes for the cold samples, then reopen on an edited version of the same document.
    const directory = join(userDataDir, String(run))
    seedDocument(directory, {
      version: 7,
      document: { roots },
      location: { currentParentId: null, selectedNodeId: 'n0' },
    })
    await inLargeWindow(directory, 4, async ({ window }) => {
      const editor = window.locator('[data-node-id="n0"] .node-input')
      await expect(editor).toBeFocused()
      const text = roots[0]!.text
      await expect(editor).toHaveValue(text)

      const first = await openSearch(window, text)
      await window.keyboard.press('I')
      await expect(editor).toBeFocused()
      await window.keyboard.insertText('!')
      await window.keyboard.press('Escape')
      await expect(editor).toHaveValue('!' + text)
      const edited = await openSearch(window, '!' + text)
      samples.push({ first, edited })

      await window.keyboard.press('j')
      await expect(window.locator('[data-node-id="n1"] .node-input')).toBeFocused()
    })
  }
  writeFileSync(info.outputPath('search-openings.json'), JSON.stringify(samples, null, 2))
  const slowestFirstTwoRafMs = round(Math.max(...samples.map((s) => s.first.twoRafMs)))
  const firstFocusMs = median(samples.map(({ first }) => first.focusMs))
  const firstTwoRafMs = median(samples.map(({ first }) => first.twoRafMs))
  const editedFocusMs = median(samples.map(({ edited }) => edited.focusMs))
  recordPerfResult({
    kind: 'node-search',
    scenario: 'first-starred-large-window-4x',
    samples: samples.length,
    metrics: { firstFocusMs, firstTwoRafMs, slowestFirstTwoRafMs, editedFocusMs },
  })
  // Five independent launches on the same Mac: ~34 ms to focus, ~55 ms with per-leaf caching.
  // Keep one slow outlier from moving the typical result. Also bound the slowest first opening.
  expect(slowestFirstTwoRafMs).toBeLessThan(130)
  expect(firstFocusMs).toBeLessThan(46)
  expect(firstTwoRafMs).toBeLessThan(85)
  expect(editedFocusMs).toBeLessThan(24)
})

async function renderingCounts(session: CDPSession) {
  const { metrics } = await session.send('Performance.getMetrics')
  const count = (name: string) => {
    const metric = metrics.find((item) => item.name === name)
    if (metric === undefined) throw new Error(`Missing renderer metric: ${name}`)
    return metric.value
  }
  return { layouts: count('LayoutCount'), styles: count('RecalcStyleCount') }
}

// Sum CPU time in the main, renderer and GPU processes. This excludes work on GPU hardware.
// Throttling consumes CPU itself, so take these samples only at native speed.
async function processCpu({ app }: Launched) {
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

// @requirement PRODUCT.md §20.2.9
// @requirement PRODUCT.md §22.2
for (const rate of [1, 4]) {
  test(`held Vim keys keep up in a large window at ${rate}x CPU throttling`, async ({ userDataDir }, info) => {
    const roots = Array.from({ length: 4000 }, (_, i) => ({
      id: `n${i}`,
      text: `Review the work on project ${String(i).padStart(5, '0')} before lunch`,
      children: [],
    }))
    seedDocument(userDataDir, {
      version: 7,
      document: { roots },
      location: { currentParentId: null, selectedNodeId: 'n0' },
    })

    await inLargeWindow(userDataDir, rate, async (tree, session) => {
      const { app, window } = tree
      const editor = (i: number) => window.locator(`[data-node-id="n${i}"] .node-input`)
      await expect(editor(0)).toBeFocused()
      await session.send('Performance.enable')
      const samples = await observeVerticalMotion(window)
      // Even a one-row repeat must scroll a 1200 px viewport. Start j cold, then
      // use a nonzero column for J/K to exercise measurement across all ten rows.
      const count = 80
      for (const [key, step] of [
        ['j', 1],
        ['k', -1],
        ['J', 10],
        ['K', -10],
      ] as const) {
        if (key === 'J') await window.keyboard.press('w')
        const column = Math.abs(step) === 1 ? 0 : 7
        const start = step < 0 ? -count * step : 0
        const destination = start + count * step
        const before = await renderingCounts(session)
        const cpuBefore = rate === 1 ? await processCpu(tree) : undefined

        await sendVerticalBurst(app, key, count, 16)
        await window.waitForFunction(
          ({ samples, key, count }) => (samples[key]?.length ?? 0) >= count && samples[key]![count - 1]!.feedback > 0,
          { samples, key, count },
        )
        const cpuAfter = cpuBefore ? await processCpu(tree) : undefined
        const after = await renderingCounts(session)
        const layoutsPerKey = round((after.layouts - before.layouts) / count)
        const stylesPerKey = round((after.styles - before.styles) / count)
        const series = await samples.evaluate((groups, key) => groups[key]!, key)
        const name = Math.abs(step) === 1 ? key : 'fast-' + key.toLowerCase()
        writeFileSync(info.outputPath(name + '.json'), JSON.stringify(series, null, 2))

        expect(series).toHaveLength(count)
        expect(series.every((s) => s.feedback > 0 && s.processing > 0)).toBe(true)
        for (const [i, sample] of series.entries()) {
          expect(sample).toMatchObject({
            repeat: i > 0,
            cursor: { id: 'n' + (start + step * (i + 1)), start: column, end: column + 1 },
          })
        }
        await expect(editor(destination)).toBeFocused()
        await expect(editor(destination)).toBeInViewport({ ratio: 1 })
        await expect(editor(destination)).toHaveValue(roots[destination]!.text)
        const scroll = await window.locator('.scroll-viewport').evaluate((el) => el.scrollTop)
        if (step > 0) expect(scroll).toBeGreaterThan(0)
        else expect(scroll).toBe(0)

        const firstTwoRafMs = round(series[0]!.feedback)
        const maxTwoRafMs = round(Math.max(...series.map((s) => s.feedback)))
        const { p95InputDelayMs, p95ProcessingMs, p95TwoRafMs } = motionLatency(series)
        let cpuMsPerKey: number | undefined
        if (cpuBefore && cpuAfter) {
          expect(cpuAfter.pids).toEqual(cpuBefore.pids)
          cpuMsPerKey = round((cpuAfter.ms - cpuBefore.ms) / count)
        }
        recordPerfResult({
          kind: 'state',
          scenario: `large-window-${rate}x-${name}`,
          samples: count,
          metrics: {
            maxTwoRafMs,
            p95ProcessingMs,
            p95TwoRafMs,
            layoutsPerKey,
            stylesPerKey,
            ...(cpuMsPerKey === undefined ? {} : { cpuMsPerKey }),
          },
        })
        // Bound a single first frame and queue delay directly. Their ratios vary too much with
        // frame phase for baseline comparison. Both remain available in the raw event samples.
        // J/K with a nonzero column use about five layouts per key. At column zero j/k use two to three.
        // Measuring each note in isolation took around 23. Native process CPU averaged 8–11 ms/key.
        expect.soft(maxTwoRafMs, key).toBeLessThan(120)
        expect.soft(firstTwoRafMs, key).toBeLessThan(100)
        // A slow first key can disappear from p95 or land just before a frame.
        // The first cold j took 3–4 ms at native speed and 13–16 ms under throttling.
        expect.soft(series[0]!.processing, key).toBeLessThan(rate === 1 ? 10 : 32)
        expect.soft(p95InputDelayMs, key).toBeLessThan(16)
        expect.soft(p95ProcessingMs, key).toBeLessThan(rate === 1 ? 8 : 14)
        expect.soft(p95TwoRafMs, key).toBeLessThan(60)
        expect.soft(layoutsPerKey, key).toBeGreaterThan(0)
        expect.soft(layoutsPerKey, key).toBeLessThan(8)
        if (Math.abs(step) === 1) {
          // Reading the new row before clearing the old tint takes three style passes
          // per step, plus one while scrolling. Clearing it first adds a pass to every key.
          expect.soft(stylesPerKey, key).toBeGreaterThan(0)
          expect.soft(stylesPerKey, key).toBeLessThan(4.1)
        }
        if (cpuMsPerKey !== undefined) {
          expect.soft(cpuMsPerKey, key).toBeGreaterThan(0)
          expect.soft(cpuMsPerKey, key).toBeLessThan(17)
        }
      }
      await samples.dispose()
      await session.send('Performance.disable')
    })
  })
}

// @requirement PRODUCT.md §20.2.9
// @requirement PRODUCT.md §22.2
test('entering a long Vim note stays responsive in a large window at 4x CPU throttling', async ({
  userDataDir,
}, info) => {
  const paragraph =
    'Review the draft for the next release. Check the notes for details before the meeting. ' +
    'Пожалуйста, проверьте текст. Обсудим планы на следующую неделю. '
  const article = paragraph.repeat(Math.ceil(50_000 / paragraph.length)).slice(0, 50_000)
  const roots = Array.from({ length: 4000 }, (_, i) => ({
    id: `n${i}`,
    text: i === 1 ? article : `Review the draft ${i}`,
    children: [],
  }))
  seedDocument(userDataDir, {
    version: 7,
    document: { roots },
    location: { currentParentId: null, selectedNodeId: 'n0' },
  })

  await inLargeWindow(userDataDir, 4, async ({ window }) => {
    const first = window.locator('[data-node-id="n0"] .node-input')
    const long = window.locator('[data-node-id="n1"] .node-input')
    await expect(first).toBeFocused()
    await window.keyboard.press('w')
    const samples = await observeVerticalMotion(window)
    const count = 9

    // Wait for both frames on each side. A repeat inside the same note would reuse
    // its focused layout and miss the cost of measuring it on entry.
    for (let i = 0; i < count; i++) {
      for (const key of ['j', 'k'] as const) {
        await window.keyboard.press(key)
        await window.waitForFunction(({ samples, key, i }) => (samples[key]?.[i]?.feedback ?? 0) > 0, {
          samples,
          key,
          i,
        })
        await expect(key === 'j' ? long : first).toBeFocused()
      }
    }

    const moves = await samples.jsonValue()
    await samples.dispose()
    for (const key of ['j', 'k'] as const) {
      expect(moves[key]).toHaveLength(count)
      for (const step of moves[key]!) {
        expect(step.cursor).toEqual({ id: key === 'j' ? 'n1' : 'n0', start: 7, end: 8 })
        expect(step.processing).toBeGreaterThan(0)
      }
    }
    await expect(first).toHaveValue(roots[0]!.text)
    await expect(long).toHaveValue(article)
    writeFileSync(info.outputPath('entry.json'), JSON.stringify(moves, null, 2))
    const processingMs = median(moves.j!.map((step) => step.processing))
    const twoRafMs = median(moves.j!.map((step) => step.feedback))
    recordPerfResult({
      kind: 'state',
      scenario: 'large-window-long-note-entry-4x',
      samples: count,
      metrics: { processingMs, twoRafMs },
    })

    // Across three launches, median handler time was 56–61 ms with three layouts and 32–35 ms with one.
    expect(processingMs).toBeLessThan(48)
    expect(twoRafMs).toBeLessThan(75)
  })
})

// @requirement PRODUCT.md §20.14.3
// @requirement PRODUCT.md §22.1
test('Search publishes a broad query without a long frame in a large window at 4x CPU throttling', async ({
  userDataDir,
}, info) => {
  // Mix lengths and word boundaries so the first letter matches every note in unsorted order.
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
  const roots = Array.from({ length: 100_000 }, (_, i) => ({
    id: `n${i}`,
    text: `${titles[i % titles.length]}${details[i % details.length]} ${i}`,
    children: [],
  }))
  const samples: { frameGapMs: number; completeMs: number; total: string }[] = []

  for (let run = 0; run < 3; run++) {
    const directory = join(userDataDir, String(run))
    seedDocument(directory, {
      version: 7,
      document: { roots },
      location: { currentParentId: null, selectedNodeId: 'n0' },
    })

    await inLargeWindow(directory, 4, async ({ window }) => {
      const editor = window.locator('[data-node-id="n0"] .node-input')
      await expect(editor).toBeFocused()
      await window.keyboard.press('/')
      const input = window.getByRole('searchbox')
      await expect(input).toBeFocused()
      const measurement = await input.evaluateHandle((element) => {
        const list = document.querySelector('.node-search-results')!
        const sample = { frameGapMs: 0, completeMs: 0, total: '' }
        element.addEventListener(
          'input',
          (event) => {
            let previous = event.timeStamp
            const frame = () => {
              const now = performance.now()
              if (list.getAttribute('aria-busy') === 'true') {
                previous = now
                requestAnimationFrame(frame)
                return
              }
              // Include both the last slice of ranking and the work to present the completed list.
              sample.frameGapMs = now - previous
              sample.total = document.querySelector('.node-search-position-total')?.textContent ?? ''
              requestAnimationFrame(() => {
                sample.completeMs = performance.now() - event.timeStamp
              })
            }
            requestAnimationFrame(frame)
          },
          { once: true },
        )
        return sample
      })

      await window.keyboard.press('e')
      await window.waitForFunction((sample) => sample.completeMs > 0, measurement)
      const sample = await measurement.jsonValue()
      await measurement.dispose()

      expect(sample.total).toBe(String(roots.length + 2)) // Top level and Archive also match.
      expect(sample.frameGapMs).toBeGreaterThan(0)
      await expect(input).toBeFocused()
      await window.keyboard.press('Escape')
      await expect(editor).toBeFocused()
      await expect(editor).toHaveValue(roots[0]!.text)
      samples.push(sample)
    })
  }

  writeFileSync(info.outputPath('publication.json'), JSON.stringify(samples, null, 2))
  const frameGapMs = median(samples.map((sample) => sample.frameGapMs))
  const completeMs = median(samples.map((sample) => sample.completeMs))
  recordPerfResult({
    kind: 'node-search',
    scenario: 'large-window-broad-query-4x',
    samples: samples.length,
    metrics: { frameGapMs, completeMs },
  })

  // Across three fresh launches the median frame gap was 72–76 ms with a single
  // sort, 27–34 ms with batches. Full results took about 375 ms in both cases.
  expect(frameGapMs).toBeLessThan(60)
  expect(completeMs).toBeLessThan(1500)
})
