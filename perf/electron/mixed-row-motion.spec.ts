import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { attachmentPath, setMainWindowContentSize } from '../../e2e/electron/fixtures'
import { solidPng } from '../../e2e/electron/solid-png'
import { SAVE_IDLE_MILLISECONDS } from '../../src/application/save-policy'
import { expect, launchTree, round, seedDocument, test } from './fixtures'
import { processCpu } from './process-cpu'
import { motionLatency, observeVerticalMotion, sendVerticalBurst } from './vertical-burst'
import { recordPerfResult } from '../results'

const sentence = 'Review the draft for the next release and check the notes before the meeting. '
const images = Array.from({ length: 12 }, (_, i) => ({
  id: `picture-${i}`,
  mimeType: 'image/png' as const,
  width: 320 + 20 * (i % 4),
  height: 180,
}))
const cycles = 60

/** Short, empty, wrapped, broken, linked and expanded rows, then a row with text and an image, and an image alone. */
function mixedRows(cycle: number) {
  const row = (name: string, text: string, extra = {}) => ({ id: `${name}-${cycle}`, text, children: [], ...extra })
  return [
    row('short', `Plan the week ${cycle}`),
    row('empty', ''),
    row('wrapped', sentence.repeat(5)),
    row('breaks', `First line of note ${cycle}\nThen a second line\nAnd the last one here`),
    row('link', `Read https://example.com/plan/${cycle} before the meeting`),
    row('parent', `Project ${cycle} with details`, {
      children: [row('child', 'Call the team'), row('other', 'Send the summary')],
    }),
    row('picture', `A sketch of the plan ${cycle}`, { attachment: images[cycle % images.length] }),
    row('image', '', { attachment: images[(cycle + 5) % images.length] }),
    row('rich', `${sentence.repeat(3)}https://example.com/notes ${sentence}`),
  ]
}
const names = ['short', 'empty', 'wrapped', 'breaks', 'link', 'parent', 'child', 'other', 'picture', 'image', 'rich']
const visibleOrder = Array.from({ length: cycles }, (_, i) => names.map((name) => `${name}-${i}`)).flat()

function seedMixedRows(directory: string, plainRows = 0): void {
  const plain = Array.from({ length: plainRows }, (_, i) => ({ id: `n${i}`, text: `Review plan ${i}`, children: [] }))
  seedDocument(directory, {
    version: 7,
    document: { roots: [...Array.from({ length: cycles }, (_, i) => mixedRows(i)).flat(), ...plain] },
    view: { expandedIds: Array.from({ length: cycles }, (_, i) => `parent-${i}`) },
    location: { currentParentId: null, selectedNodeId: 'short-0' },
  })
  mkdirSync(join(directory, 'data', 'attachments'), { recursive: true })
  for (const { id, width, height } of images) writeFileSync(attachmentPath(directory, id), solidPng(width, height))
}

interface Frame {
  scroll: number
  focused: string | null
  highlighted: (string | null)[]
  /** Distance from the highlighted line to the edges of the content area. Negative when it is cut off. */
  above: number
  below: number
}

/** Reads the state each frame was painted with, right after that frame. */
function observeFrames(window: Page) {
  return window.evaluateHandle(() => {
    const probe = { frames: [] as Frame[], running: true }
    const viewport = document.querySelector<HTMLElement>('.scroll-viewport')!
    const channel = new MessageChannel()
    channel.port1.onmessage = () => {
      const area = viewport.getBoundingClientRect()
      const rows = [...document.querySelectorAll<HTMLElement>('[data-active-line]')]
      const line = (name: string) => Number.parseFloat(rows[0]?.style.getPropertyValue(`--active-line-${name}`) ?? '')
      const top = (rows[0]?.getBoundingClientRect().top ?? Number.NaN) + line('top')
      probe.frames.push({
        scroll: viewport.scrollTop,
        focused: document.activeElement?.closest('.node-row')?.getAttribute('data-node-id') ?? null,
        highlighted: rows.map((row) => row.getAttribute('data-node-id')),
        above: top - area.top,
        below: area.bottom - top - line('height'),
      })
    }
    const frame = () => {
      if (!probe.running) return
      channel.port2.postMessage(undefined)
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
    return probe
  })
}

function twoFrames(window: Page) {
  return window.evaluate(
    () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  )
}

// @requirement PRODUCT.md §20.2.9
// @requirement PRODUCT.md §20.8
// @requirement PRODUCT.md §22.2
test('held Vim keys take the same route as single steps through mixed rows, also after a reversal and a resize', async ({
  userDataDir,
}, info) => {
  seedMixedRows(userDataDir)
  const tree = await launchTree(userDataDir, { initialMode: 'normal' })
  const { app, window } = tree
  const first = window.locator('[data-node-id="short-0"] .node-input')
  const probe = await observeVerticalMotion(window)
  const count = 60

  // Start at the third word, midway across the line, so short rows have to clamp the column and long ones restore it.
  const start = async () => {
    for (const key of ['g', 'g', '0', 'w', 'w']) await window.keyboard.press(key)
    await expect(first).toBeFocused()
    await twoFrames(window)
    await probe.evaluate((groups) => {
      for (const key of Object.keys(groups)) delete groups[key]
    })
  }
  const samples = async (key: string, count: number) => {
    await window.waitForFunction(
      ({ probe, key, count }) => probe[key]?.length === count && probe[key].every((s) => s.feedback > 0),
      { probe, key, count },
    )
    return probe.evaluate((groups, key) => groups[key]!, key)
  }

  // The wide pass comes first and meets every image before it has loaded. The narrow one follows a resize.
  for (const width of [1200, 520]) {
    await setMainWindowContentSize(app, { width, height: 700 })
    await window.waitForFunction((width) => innerWidth === width, width)
    await start()
    const observed = await observeFrames(window)
    const cpuBefore = await processCpu(tree)
    await sendVerticalBurst(app, 'j', count, 16)
    await sendVerticalBurst(app, 'k', count, 16)
    const down = await samples('j', count)
    const up = await samples('k', count)
    const cpuAfter = await processCpu(tree)
    const frames = await observed.evaluate((p) => {
      p.running = false
      return p.frames
    })
    await observed.dispose()

    await start()
    for (const key of ['j', 'k'])
      for (let step = 0; step < count; step += 1) {
        await window.keyboard.press(key)
        await twoFrames(window)
      }
    const single = {
      down: (await samples('j', count)).map(({ cursor }) => cursor),
      up: (await samples('k', count)).map(({ cursor }) => cursor),
    }

    await start()
    await sendVerticalBurst(app, 'J', count / 10, 33)
    const fastDown = await samples('J', count / 10)
    await sendVerticalBurst(app, 'K', count / 10, 33)
    const fastUp = await samples('K', count / 10)

    await start()
    await window.keyboard.press('/')
    await expect(window.getByRole('searchbox')).toBeFocused()
    await window.keyboard.type('plan')
    await window.keyboard.press('Escape')
    await sendVerticalBurst(app, 'j', count / 2, 16)
    const afterSearch = await samples('j', count / 2)
    writeFileSync(info.outputPath(`route-${width}.json`), JSON.stringify({ single, down, up, frames }, null, 1))
    await window.screenshot({ path: info.outputPath(`route-${width}.png`) })

    // The single steps have an expectation of their own: every visible row in order, each image as one step.
    const rows = single.down.map((c) => c!.id!).filter((id, i, all) => id !== all[i - 1])
    expect(rows).toEqual(visibleOrder.slice(1, rows.length + 1))
    const at = (id: string) => single.down.filter((c) => c!.id === id)
    expect(at('empty-0')).toEqual([{ id: 'empty-0', start: 0, end: 0 }])
    expect(at('wrapped-0').length).toBeGreaterThan(width === 520 ? 5 : 1)
    expect(at('wrapped-0')[0]!.start).toBeGreaterThan(0)
    expect(at('breaks-0')).toHaveLength(3)
    expect(at('picture-0').map((c) => c!.image)).toEqual([undefined, true])
    expect(at('image-0').map((c) => c!.image)).toEqual([true])
    expect(at('rich-0')[0]!.start).toBe(0)

    expect(down.map(({ cursor }) => cursor)).toEqual(single.down)
    expect(up.map(({ cursor }) => cursor)).toEqual(single.up)
    const everyTenth = (route: typeof single.down) => route.filter((_, i) => i % 10 === 9)
    expect(fastDown.map(({ cursor }) => cursor)).toEqual(everyTenth(single.down))
    expect(fastUp.map(({ cursor }) => cursor)).toEqual(everyTenth(single.up))
    expect(afterSearch.map(({ cursor }) => cursor)).toEqual(single.down.slice(0, count / 2))

    // One highlight, on the focused row and in view in every painted frame. The page only turns around once.
    expect(frames.length).toBeGreaterThan(count)
    expect(frames.filter((f) => f.highlighted.length !== 1 || f.highlighted[0] !== f.focused)).toEqual([])
    expect(frames.filter((f) => !(f.above >= 0 && f.below >= 0))).toEqual([])
    const lowest = Math.max(...frames.map((f) => f.scroll))
    const turn = frames.findIndex((f) => f.scroll === lowest)
    expect(lowest).toBeGreaterThan(0)
    const backwards = frames.filter((f, i) => {
      const moved = i === 0 ? 0 : f.scroll - frames[i - 1]!.scroll
      return i <= turn ? moved < -0.5 : moved > 0.5
    })
    expect(backwards).toEqual([])

    expect(cpuAfter.pids).toEqual(cpuBefore.pids)
    const cpuMsPerKey = round((cpuAfter.ms - cpuBefore.ms) / (2 * count))
    const metrics = motionLatency([...down, ...up])
    recordPerfResult({
      kind: 'state',
      scenario: `mixed-rows-vertical-${width}`,
      samples: 2 * count,
      metrics: { ...metrics, cpuMsPerKey },
    })
    // Plain rows cost the same: 7.5–8.4 ms of process CPU and under 3 ms of handling on an M4 (2026-12-27).
    expect.soft(metrics.p95ProcessingMs).toBeLessThan(8)
    expect.soft(metrics.p95InputDelayMs).toBeLessThan(16)
    expect.soft(metrics.p95TwoRafMs).toBeLessThan(60)
    expect.soft(cpuMsPerKey).toBeLessThan(17)
  }
})

// @requirement PRODUCT.md §20.14
// @requirement PRODUCT.md §22.1
test('an edit, a Search refined during its save and held motion stay prompt and reopen in the same place', async ({
  userDataDir,
}, info) => {
  seedMixedRows(userDataDir, 100_000)
  const tree = await launchTree(userDataDir, { initialMode: 'normal' })
  const { app, window } = tree
  const row = (page: Page, id: string) => page.locator(`[data-node-id="${id}"] .node-input`)
  await expect(row(window, 'short-0')).toBeFocused()
  const saves = await app.evaluateHandle(() => {
    const saves = { started: 0, completed: 0 }
    globalThis.__treeIpc.wrap('tree:save', async (original, ...args) => {
      saves.started += 1
      const result = await original(...args)
      saves.completed += 1
      return result
    })
    return saves
  })
  const probe = await window.evaluateHandle((policy) => {
    const probe = { delays: [] as { key: string; ms: number }[], pendingAtSave: false }
    const schedule = globalThis.setTimeout.bind(globalThis)
    // The save begins while the query below is being typed.
    globalThis.setTimeout = ((handler: () => void, timeout?: number, ...args: unknown[]) =>
      timeout === policy
        ? schedule(() => {
            probe.pendingAtSave ||= document.activeElement?.matches('.node-search-input') === true
            handler()
          }, 200)
        : schedule(handler, timeout, ...args)) as typeof globalThis.setTimeout
    globalThis.addEventListener(
      'keydown',
      (event) => {
        if (event.isTrusted) probe.delays.push({ key: event.key, ms: performance.now() - event.timeStamp })
      },
      true,
    )
    return probe
  }, SAVE_IDLE_MILLISECONDS)
  const motion = await observeVerticalMotion(window)
  const count = 30

  const cpu: number[] = []
  for (let run = 0; run < 5; run += 1) {
    const completed = await saves.evaluate((s) => s.completed)
    const before = await processCpu(tree)
    // The main process types: an edit, then `/` and a query that is refined twice while the save runs.
    await app.evaluate(async ({ BrowserWindow }) => {
      const { webContents } = BrowserWindow.getAllWindows()[0]!
      for (const keyCode of ['i', 'x', 'Escape', '/', 'e', 'p', 'Backspace', 'Backspace', 'p', 'l', 'Escape']) {
        webContents.sendInputEvent({ type: 'keyDown', keyCode })
        if (keyCode.length === 1) webContents.sendInputEvent({ type: 'char', keyCode })
        webContents.sendInputEvent({ type: 'keyUp', keyCode })
        await new Promise((resolve) => setTimeout(resolve, 40))
      }
    })
    await sendVerticalBurst(app, 'j', count, 16)
    await sendVerticalBurst(app, 'k', count, 16)
    await expect(row(window, 'short-0')).toBeFocused()
    await expect.poll(() => saves.evaluate((s) => s.started === s.completed && s.completed)).toBeGreaterThan(completed)
    const after = await processCpu(tree)
    expect(after.pids).toEqual(before.pids)
    if (run > 0) cpu.push(after.ms - before.ms)
  }
  await sendVerticalBurst(app, 'j', count, 16)
  await window.waitForFunction(({ motion, total }) => motion['j']?.length === total, { motion, total: count * 6 })
  const destination = (await motion.evaluate((groups) => groups['j']!.at(-1)!.cursor))!.id!
  const { delays, pendingAtSave } = await probe.jsonValue()
  writeFileSync(info.outputPath('delays.json'), JSON.stringify(delays, null, 1))

  expect(pendingAtSave).toBe(true)
  expect(destination).not.toBe('short-0')
  await expect(row(window, destination)).toBeFocused()

  // `launchTree` closes the running application first, which flushes the last position.
  const reopened = await launchTree(userDataDir, { initialMode: 'normal' })
  await expect(row(reopened.window, destination)).toBeFocused()
  for (const key of ['g', 'g']) await reopened.window.keyboard.press(key)
  await expect(row(reopened.window, 'short-0')).toHaveValue('xxxxxPlan the week 0')

  const ordered = delays.map(({ ms }) => ms).sort((a, b) => a - b)
  const metrics = {
    maxDelayMs: round(ordered.at(-1)!),
    p95DelayMs: round(ordered[Math.ceil(ordered.length * 0.95) - 1]!),
    cpuMs: round(cpu.sort((a, b) => a - b)[Math.floor(cpu.length / 2)]!),
  }
  recordPerfResult({ kind: 'state', scenario: 'edit-search-save-motion-100000', samples: cpu.length, metrics })
  expect(metrics.p95DelayMs).toBeLessThan(16)
})
