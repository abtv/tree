import { datedSeed, expect, launchTree, round, seedDocument, test } from './fixtures'
import { recordPerfResult } from '../results'

// @requirement PRODUCT.md §22.1
test('line numbers keep navigation bounded at scale', async ({ userDataDir }) => {
  const seed = datedSeed(10000)
  const date = seed.document.roots[0]!.text.slice(0, 10)
  seed.document.roots.forEach((row, index) => (row.text = `${date} Task ${index + 1}`))
  seedDocument(userDataDir, seed)
  const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
  await window.evaluate(() => {
    const samples: number[] = []
    ;(window as unknown as { numberPaints: number[] }).numberPaints = samples
    globalThis.window.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'j' || event.key === 'k')
          requestAnimationFrame(() => requestAnimationFrame(() => samples.push(performance.now() - event.timeStamp)))
      },
      true,
    )
  })

  const first = window.locator('[data-node-id="tree-0"] .node-input')
  await first.focus()

  for (const enabled of [false, true]) {
    if ((await window.evaluate(() => globalThis.window.treeApi.getLineNumbers())) !== enabled)
      await window.keyboard.press('Control+l')
    await window.evaluate(() => {
      ;(window as unknown as { numberPaints: number[] }).numberPaints.length = 0
    })
    for (let index = 0; index < 20; index++) await window.keyboard.press('j')
    for (let index = 0; index < 20; index++) await window.keyboard.press('k')
    await window.waitForFunction(() => (window as unknown as { numberPaints: number[] }).numberPaints.length === 40)
    const samples = await window.evaluate(() =>
      (window as unknown as { numberPaints: number[] }).numberPaints.toSorted((a, b) => a - b),
    )
    const mounted = await window.locator('.node-row').count()

    recordPerfResult({
      kind: 'state',
      scenario: `tree-10000-line-numbers-${enabled ? 'on' : 'off'}`,
      samples: samples.length,
      metrics: { motionP95Ms: round(samples[38]!), motionMaxMs: round(samples[39]!), mounted },
    })

    expect(samples[38]).toBeLessThan(50)
    expect(samples[39]).toBeLessThan(100)
    expect(mounted).toBeLessThan(150)
    await expect(first).toBeFocused()
  }
})
