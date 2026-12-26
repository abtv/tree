import type { Locator, TestInfo } from '@playwright/test'
import { expect, launchTree, round, seedDocument, test, wideSeed } from './fixtures'
import { recordPerfResult } from '../results'

interface MotionProbe {
  longRowMotion: number[]
  offsets: number[]
  longRowListener: (event: KeyboardEvent) => void
}

async function caretOffset(input: Locator): Promise<number> {
  return input.evaluate((element) => {
    if (element instanceof HTMLTextAreaElement) return element.selectionStart
    const selection = getSelection()!
    const before = document.createRange()
    before.selectNodeContents(element)
    before.setEnd(selection.anchorNode!, selection.anchorOffset)
    return before.toString().length
  })
}

// @requirement PRODUCT.md §22.2
test('vertical Vim motion stays responsive throughout a long row', async ({ userDataDir }, info) => {
  await measureLongRow(userDataDir, info, 'tree')
})

// @requirement PRODUCT.md §22.2
test('vertical Vim motion stays responsive in a long plain row with four-times CPU throttling', async ({
  userDataDir,
}, info) => {
  await measureLongRow(userDataDir, info, 'plain-throttled')
})

// @requirement PRODUCT.md §22.2
test('horizontal Vim motion crosses a line break promptly in a note with many lines', async ({ userDataDir }, info) => {
  await measureLongRow(userDataDir, info, 'multiline-horizontal')
})

// @requirement PRODUCT.md §22.2
test('ten-line Vim motion keeps the column near the end of a long wrapped note', async ({ userDataDir }, info) => {
  await measureLongRow(userDataDir, info, 'ten-lines')
})

async function measureLongRow(
  userDataDir: string,
  info: TestInfo,
  view: 'tree' | 'plain-throttled' | 'multiline-horizontal' | 'ten-lines',
): Promise<void> {
  const plain = view !== 'tree'
  const horizontal = view === 'multiline-horizontal'
  const tenLines = view === 'ten-lines'
  const content = 'Synthetic pasted content with ordinary words. '.repeat(1200).slice(0, 50_000)
  const words = plain ? content : `https://ab ${content}`
  // The only `#` marks the middle, so `f#` reaches it in one motion.
  const text = horizontal
    ? ('a\n' + 'A pasted paragraph with a line break.\n'.repeat(1500)).slice(0, 50_000)
    : `${words.slice(0, 25_000)}#${words.slice(25_001)}`
  const seed = wideSeed(100)
  const notes = seed.document as {
    roots: { id: string; text: string; children: { id: string; text: string; children: [] }[] }[]
  }
  const children = notes.roots[0]!.children
  children[0]!.text = text
  children[1]!.text = 'https://ab Short neighbor'
  seedDocument(userDataDir, seed)
  const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })

  const session = plain ? await window.context().newCDPSession(window) : undefined
  // Both repeated geometry work and checking every line break can exceed the repeat interval.
  await session?.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  try {
    const input = window.locator('[data-node-id="c0"] .node-input')
    await input.focus()
    await expect(input).toBeFocused()
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

    const positions = horizontal ? ['start'] : tenLines ? ['end'] : ['start', 'middle', 'end']
    for (const position of positions) {
      const keys = horizontal ? ['l', 'h'] : tenLines ? ['K', 'J'] : position === 'end' ? ['k', 'j'] : ['j', 'k']
      await window.keyboard.press('0')
      if (position === 'middle') await window.keyboard.type('f#')
      if (position === 'end') await window.keyboard.press('$')
      const initial = position === 'start' ? 0 : position === 'middle' ? 25_000 : text.length - 1
      expect(await caretOffset(input)).toBe(initial)
      await input.evaluate((field, keys) => {
        const probe = globalThis as unknown as MotionProbe
        const samples: number[] = []
        probe.longRowMotion = samples
        probe.offsets = []
        probe.longRowListener = (event) => {
          if (!keys.includes(event.key)) return
          // A fast no-op would also finish at the original offset after each pair.
          if (event.target === field && field instanceof HTMLTextAreaElement) probe.offsets.push(field.selectionStart)
          requestAnimationFrame(() => requestAnimationFrame(() => samples.push(performance.now() - event.timeStamp)))
        }
        document.addEventListener('keydown', probe.longRowListener, true)
      }, keys)

      // Native main-process delivery keeps feeding keys even when the renderer falls behind.
      await app.evaluate(async ({ BrowserWindow }, keys) => {
        const contents = BrowserWindow.getAllWindows()[0]!.webContents
        for (let index = 0; index < 40; index++) {
          const key = keys[index % 2]!
          const keyCode = key.toUpperCase()
          const modifiers: 'shift'[] = key === keyCode ? ['shift'] : []
          contents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
          contents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
          await new Promise((resolve) => setTimeout(resolve, 16))
        }
      }, keys)
      await window.waitForFunction(() => (globalThis as unknown as MotionProbe).longRowMotion.length === 40)
      const { samples, offsets } = await window.evaluate(() => {
        const { longRowListener, longRowMotion, offsets } = globalThis as unknown as MotionProbe
        // Setup keys for the next position are not part of this measurement.
        document.removeEventListener('keydown', longRowListener, true)
        return { samples: longRowMotion.toSorted((a, b) => a - b), offsets }
      })
      expect(samples).toHaveLength(40)
      await expect(input).toBeFocused()
      expect(await caretOffset(input)).toBe(initial)

      if (plain) {
        await expect(input).toHaveValue(text)
        expect(offsets).toHaveLength(40)
        // K must visit the same display line and column as ten single moves at the current window width.
        if (tenLines) {
          for (let step = 0; step < 10; step++) await window.keyboard.press('k')
          expect(await caretOffset(input)).toBe(offsets[1])
        }
        for (let index = 0; index < offsets.length; index += 2) {
          expect(offsets[index]).toBe(initial)
          if (horizontal) expect(offsets[index + 1]).toBe(2)
          else if (tenLines) {
            expect(offsets[index + 1]).toBeLessThan(initial)
            expect(offsets[index + 1]).toBe(offsets[1])
          } else if (position === 'end') expect(offsets[index + 1]).toBeLessThan(initial)
          else expect(offsets[index + 1]).toBeGreaterThan(initial)
        }
      } else await expect(input).toHaveText(text)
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
  } finally {
    await session?.detach()
  }
}
