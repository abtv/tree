import { writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, launchTree, seedDocument, test } from './fixtures'
import { holdTabShortcut, openPlaceTabs, tabSeed } from './workspace-tab-fixtures'
import { recordPerfResult } from '../results'

interface CadenceProbe {
  inputs: number
  frames: number
  switches: { frame: number; active: number }[]
  released: boolean
  afterRelease: number
}

const readProbe = (window: Page): Promise<CadenceProbe> =>
  window.evaluate(() => (globalThis as unknown as { tabCadenceProbe: CadenceProbe }).tabCadenceProbe)

for (const vimEnabled of [true, false]) {
  // @requirement PRODUCT.md §27.2
  test(`native tab autorepeat leaves rendering opportunities (${vimEnabled ? 'vim' : 'standard'})`, async ({
    userDataDir,
  }) => {
    seedDocument(userDataDir, tabSeed())
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal', vimEnabled })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.focus())
    await openPlaceTabs(app, window)
    await window.evaluate(() => {
      const probe: CadenceProbe = { inputs: 0, frames: 0, switches: [], released: false, afterRelease: 0 }
      Object.assign(globalThis, { tabCadenceProbe: probe })
      const frame = (): void => {
        probe.frames++
        if (!probe.released) requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
      globalThis.addEventListener(
        'keydown',
        (event) => {
          if (event.isTrusted && event.code === 'BracketRight') probe.inputs++
        },
        true,
      )
      globalThis.addEventListener(
        'keyup',
        (event) => {
          if (event.code === 'BracketRight') probe.released = true
        },
        true,
      )
      const activeIndex = (): number =>
        [...document.querySelectorAll('.workspace-tab')].findIndex((tab) =>
          tab.classList.contains('workspace-tab-active'),
        )
      let active = activeIndex()
      new MutationObserver(() => {
        const next = activeIndex()
        if (next === active) return
        active = next
        probe.switches.push({ frame: probe.frames, active })
        if (probe.released) probe.afterRelease++
      }).observe(document.querySelector('.title-bar-tabs')!, {
        subtree: true,
        attributes: true,
        attributeFilter: ['class'],
      })
    })

    // Native input keeps arriving independently of renderer progress. Frame indices are scheduling
    // evidence, not a physical presentation timestamp or a machine-specific frame-rate budget.
    const sent = await holdTabShortcut(app, ']', 1000)
    await expect.poll(async () => (await readProbe(window)).released).toBe(true)
    const probe = await readProbe(window)
    const minFramesBetweenSwitches = Math.min(
      ...probe.switches.slice(1).map((change, index) => change.frame - probe.switches[index]!.frame),
    )
    writeFileSync(test.info().outputPath('cadence-probe.json'), JSON.stringify({ sent, ...probe }, null, 2))
    recordPerfResult({
      kind: 'state',
      scenario: `workspace-tab-cadence-${vimEnabled ? 'vim' : 'standard'}`,
      samples: probe.inputs,
      metrics: { inputs: probe.inputs, tabSwitches: probe.switches.length, minFramesBetweenSwitches },
    })

    expect(probe.inputs).toBe(sent)
    expect(probe.switches.length).toBeGreaterThan(5)
    expect(probe.switches.length).toBeLessThan(probe.inputs)
    expect(minFramesBetweenSwitches).toBeGreaterThanOrEqual(2)

    await window.waitForTimeout(100)
    const settled = await readProbe(window)

    expect(settled.afterRelease).toBe(0)
    expect(settled.switches).toHaveLength(probe.switches.length)
    await expect(window.locator('.agenda-notebook')).toHaveCount(probe.switches.at(-1)?.active === 2 ? 1 : 0)
    expect(await window.evaluate(() => document.activeElement?.matches('.node-input,.agenda-notebook-heading'))).toBe(
      true,
    )
  })
}
