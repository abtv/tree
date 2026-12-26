import { writeFileSync } from 'node:fs'
import { expect, launchTree, seedDocument, test } from './fixtures'
import { motionLatency, observeVerticalMotion, sendVerticalBurst } from './vertical-burst'
import { recordPerfResult } from '../results'

// @requirement PRODUCT.md §22.2
// @requirement PRODUCT.md §20.2.9
for (const { size, start, scenario, processingBudgetMs } of [
  { size: 4_000, start: 0, scenario: 'tree-vertical', processingBudgetMs: 10 },
  { size: 100_000, start: 99_500, scenario: 'tree-vertical-tail', processingBudgetMs: 10 },
]) {
  test(`held Vim vertical motions remain responsive at row ${start} of ${size}`, async ({ userDataDir }, info) => {
    const rows = Array.from({ length: size }, (_, index) => ({
      id: `review-${index}`,
      text: `https://ab Review task ${index}`,
      children: [],
    }))
    seedDocument(userDataDir, {
      document: { roots: rows },
      location: { currentParentId: null, selectedNodeId: `review-${start}` },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.focus())
    const editor = (index: number) => window.locator(`.node-row[data-node-id="review-${index}"] .node-input`)
    await expect(window.locator('.node-list-windowed')).toBeVisible()
    await expect(editor(start)).toBeFocused()

    const probe = await observeVerticalMotion(window)
    const samplesPerBurst = 40
    const interval = 16
    for (let iteration = 0; iteration < 3; iteration += 1) {
      for (const key of ['j', 'k', 'J', 'K']) {
        await sendVerticalBurst(app, key, samplesPerBurst, interval)
        const destination = start + (key === 'j' ? samplesPerBurst : key === 'J' ? samplesPerBurst * 10 : 0)
        await expect(editor(destination)).toBeFocused()
        if (iteration === 2 && (key === 'J' || key === 'K'))
          await window.screenshot({ path: info.outputPath(`${key}.png`) })
      }
    }

    await window.waitForFunction(
      (groups) => Object.values(groups).every((series) => series.every(({ feedback }) => feedback > 0)),
      probe,
    )
    const samples = await probe.jsonValue()
    await probe.dispose()
    writeFileSync(info.outputPath('vertical-samples.json'), JSON.stringify(samples, null, 2))

    expect(Object.keys(samples).sort()).toEqual(['J', 'K', 'j', 'k'])
    for (const [key, series] of Object.entries(samples)) {
      expect(series).toHaveLength(samplesPerBurst * 3)
      expect(series.every(({ processing }) => processing > 0)).toBe(true)
      const metrics = motionLatency(series)
      recordPerfResult({
        kind: 'state',
        scenario: `${scenario}-${key === key.toUpperCase() ? 'fast-' : ''}${key.toLowerCase()}`,
        samples: series.length,
        metrics,
      })
      // Keep a margin for rendering during 16 ms repeat, with room for machine-to-machine variation.
      expect.soft(metrics.p95ProcessingMs, key).toBeLessThan(processingBudgetMs)
      if (start > 0) expect.soft(metrics.p95TwoRafMs, key).toBeLessThan(60)
    }
  })
}
