import type { Locator } from '@playwright/test'
import { expect, launchTree, round, seedDocument, test, wideSeed } from './fixtures'
import { recordPerfResult } from '../results'

async function caretOffset(input: Locator): Promise<number> {
  return input.evaluate((element) => {
    const selection = getSelection()!
    const before = document.createRange()
    before.selectNodeContents(element)
    before.setEnd(selection.anchorNode!, selection.anchorOffset)
    return before.toString().length
  })
}

// @requirement PRODUCT.md §22.2
test('vertical Vim motion stays responsive throughout a long row', async ({ userDataDir }, info) => {
  const words = `https://ab ${'Synthetic pasted content with ordinary words. '.repeat(1200).slice(0, 50_000)}`
  // The only `#` marks the middle, so `f#` reaches it in one motion.
  const text = `${words.slice(0, 25_000)}#${words.slice(25_001)}`
  const seed = wideSeed(100)
  const notes = seed.document as {
    roots: { id: string; text: string; children: { id: string; text: string; children: [] }[] }[]
  }
  const children = notes.roots[0]!.children
  children[0]!.text = text
  children[1]!.text = 'https://ab Short neighbor'
  for (const row of children.slice(0, 2)) Object.assign(row, { links: [{ start: 0, end: 10, url: 'https://ab' }] })
  seedDocument(userDataDir, seed)
  const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })

  {
    const view = 'tree'
    const input = window.locator('[data-node-id="c0"] .node-input')
    await input.focus()
    await expect(input).toBeFocused()
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

    for (const position of ['start', 'middle', 'end']) {
      await window.keyboard.press('0')
      if (position === 'middle') await window.keyboard.type('f#')
      if (position === 'end') await window.keyboard.press('$')
      const initial = position === 'start' ? 0 : position === 'middle' ? 25_000 : text.length - 1
      expect(await caretOffset(input)).toBe(initial)
      await window.evaluate(() => {
        const probe = globalThis as unknown as {
          longRowMotion: number[]
          longRowListener: (event: KeyboardEvent) => void
        }
        const samples: number[] = []
        probe.longRowMotion = samples
        probe.longRowListener = (event) => {
          if (!['j', 'k'].includes(event.key)) return
          requestAnimationFrame(() => requestAnimationFrame(() => samples.push(performance.now() - event.timeStamp)))
        }
        document.addEventListener('keydown', probe.longRowListener, true)
      })

      // Native main-process delivery keeps feeding keys even when the renderer falls behind.
      await app.evaluate(async ({ BrowserWindow }, position) => {
        const contents = BrowserWindow.getAllWindows()[0]!.webContents
        for (let index = 0; index < 40; index++) {
          const keyCode = index % 2 === (position === 'end' ? 1 : 0) ? 'J' : 'K'
          contents.sendInputEvent({ type: 'keyDown', keyCode })
          contents.sendInputEvent({ type: 'keyUp', keyCode })
          await new Promise((resolve) => setTimeout(resolve, 16))
        }
      }, position)
      await window.waitForFunction(
        () => (globalThis as unknown as { longRowMotion: number[] }).longRowMotion.length === 40,
      )
      const samples = await window.evaluate(() => {
        const { longRowListener, longRowMotion } = globalThis as unknown as {
          longRowListener: (event: KeyboardEvent) => void
          longRowMotion: number[]
        }
        // Setup keys for the next position are not part of this measurement.
        document.removeEventListener('keydown', longRowListener, true)
        return longRowMotion.toSorted((a, b) => a - b)
      })
      expect(samples).toHaveLength(40)

      await expect(input).toHaveText(text)
      await expect(input).toBeFocused()
      expect(await caretOffset(input)).toBe(initial)
      const metrics = { twoRafP95Ms: round(samples[38]!), twoRafMaxMs: round(samples[39]!) }
      recordPerfResult({
        kind: 'state',
        scenario: `long-row-50000-${view}-${position}`,
        samples: samples.length,
        metrics,
      })

      // Two frames are a scheduling proxy. The original linear lookup backlogged >1 s at the start.
      expect(metrics.twoRafP95Ms).toBeLessThan(50)
      expect(metrics.twoRafMaxMs).toBeLessThan(100)
    }
    await window.screenshot({ path: info.outputPath(`long-row-${view}.png`) })
  }
})
