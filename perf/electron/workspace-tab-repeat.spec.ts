import type { Page } from '@playwright/test'
import { expect, launchTree, seedDocument, test } from './fixtures'
import { activeTab, holdTabShortcut, openPlaceTabs, tabPlaces, tabSeed } from './workspace-tab-fixtures'
import { recordPerfResult } from '../results'

const HOLD_MS = 5000

interface TabRepeatProbe {
  releases: number[]
  motions: { delay: number; feedback: number; row?: string | undefined }[]
}

const readProbe = (window: Page): Promise<TabRepeatProbe> =>
  window.evaluate(() => (globalThis as unknown as { tabRepeatProbe: TabRepeatProbe }).tabRepeatProbe)

for (const vimEnabled of [true, false]) {
  for (const destination of tabPlaces) {
    // @requirement PRODUCT.md §27.2
    test(`held next and previous tab shortcuts leave the ${destination} tab responsive (${vimEnabled ? 'vim' : 'standard'})`, async ({
      userDataDir,
    }, info) => {
      seedDocument(userDataDir, tabSeed())
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal', vimEnabled })
      await openPlaceTabs(app, window)
      await window.evaluate(() => {
        const probe: TabRepeatProbe = { releases: [], motions: [] }
        Object.assign(globalThis, { tabRepeatProbe: probe })
        globalThis.addEventListener(
          'keyup',
          (event) => {
            if (event.code === 'BracketLeft' || event.code === 'BracketRight')
              probe.releases.push(performance.now() - event.timeStamp)
          },
          true,
        )
        document.addEventListener(
          'keydown',
          (event) => {
            if (!['j', 'k', 'ArrowDown', 'ArrowUp'].includes(event.key)) return
            const sample: TabRepeatProbe['motions'][number] = {
              delay: performance.now() - event.timeStamp,
              feedback: 0,
            }
            probe.motions.push(sample)
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                sample.feedback = performance.now() - event.timeStamp
                const row = document.activeElement?.closest<HTMLElement>('.node-row,.agenda-notebook-heading')
                sample.row = row?.dataset.day ?? row?.dataset.nodeId
              }),
            )
          },
          true,
        )
      })

      const nextPresses = await holdTabShortcut(app, ']', HOLD_MS)
      await expect.poll(async () => (await readProbe(window)).releases.length).toBe(1)
      const previousPresses = await holdTabShortcut(app, '[', HOLD_MS)
      await expect.poll(async () => (await readProbe(window)).releases.length).toBe(2)

      // Single presses of Show Next Tab reach the destination, whichever tab the held keys left active.
      const target = tabPlaces.indexOf(destination)
      for (let step = 0; step < tabPlaces.length && (await activeTab(window)) !== target; step++) {
        await window.keyboard.press('Meta+Shift+BracketRight')
      }
      expect(await activeTab(window)).toBe(target)
      const motions = await app.evaluate(async ({ BrowserWindow }, vimEnabled) => {
        const contents = BrowserWindow.getAllWindows()[0]!.webContents
        let motions = 0
        await new Promise<void>((resolve) => {
          const timer = setInterval(() => {
            const down = Math.floor(motions / 10) % 2 === 0
            const keyCode = vimEnabled ? (down ? 'J' : 'K') : down ? 'Down' : 'Up'
            contents.sendInputEvent({ type: 'keyDown', keyCode })
            contents.sendInputEvent({ type: 'keyUp', keyCode })
            if (++motions === 100) {
              clearInterval(timer)
              resolve()
            }
          }, 10)
        })
        return motions
      }, vimEnabled)
      await window.waitForFunction((count) => {
        const samples = (globalThis as unknown as { tabRepeatProbe: TabRepeatProbe }).tabRepeatProbe.motions
        return samples.length === count && samples.every((sample) => sample.feedback > 0)
      }, motions)

      const { releases, motions: samples } = await readProbe(window)
      const maxRelease = Math.max(...releases)
      const maxDelay = Math.max(...samples.map((sample) => sample.delay))
      const maxFeedback = Math.max(...samples.map((sample) => sample.feedback))
      recordPerfResult({
        kind: 'state',
        scenario: `workspace-tab-repeat-${destination}-${vimEnabled ? 'vim' : 'standard'}`,
        samples: samples.length,
        metrics: {
          nextPresses,
          previousPresses,
          maxReleaseInputDelayMs: maxRelease,
          maxInputDelayMs: maxDelay,
          maxTwoRafMs: maxFeedback,
        },
      })
      // A slow producer can conceal a renderer backlog instead of exercising it.
      expect(nextPresses).toBeGreaterThanOrEqual(1250)
      expect(previousPresses).toBeGreaterThanOrEqual(1250)
      expect(maxRelease).toBeLessThan(250)
      expect(maxDelay).toBeLessThan(250)
      expect(maxFeedback).toBeLessThan(300)
      expect(new Set(samples.map((sample) => sample.row).filter(Boolean)).size).toBeGreaterThan(1)
      expect(await activeTab(window)).toBe(target)
      await expect(window.locator('.agenda-notebook')).toHaveCount(destination === 'agenda' ? 1 : 0)
      expect(await window.evaluate(() => document.activeElement?.matches('.node-input,.agenda-notebook-heading'))).toBe(
        true,
      )
      await window.screenshot({ path: info.outputPath('recovery.png') })
    })
  }
}
