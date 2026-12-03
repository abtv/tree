import { agendaSeed, expect, launchTree, round, seedDocument, setCalendarDate, test } from './fixtures'
import { recordPerfResult } from '../results'

type LaunchedApp = Awaited<ReturnType<typeof launchTree>>['app']

/** Counts `tree:save` calls in the main process; the renderer's `treeApi` object cannot be patched. */
async function installSaveProbe(app: LaunchedApp): Promise<void> {
  await app.evaluate(() => {
    const control = globalThis as typeof globalThis & { __agendaSaves?: number }
    control.__agendaSaves = 0
    globalThis.__treeIpc.wrap('tree:save', async (original, ...args) => {
      const result = await original(...args)
      control.__agendaSaves! += 1
      return result
    })
  })
}

async function readSaves(app: LaunchedApp): Promise<number> {
  return app.evaluate(() => (globalThis as typeof globalThis & { __agendaSaves?: number }).__agendaSaves ?? 0)
}

// @requirement PRODUCT.md §22.1
test('Agenda horizontal navigation stays responsive with bounded mounted rows and no saves', async ({
  userDataDir,
}) => {
  seedDocument(userDataDir, agendaSeed(6000))
  const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })

  await installSaveProbe(app)
  await window.keyboard.press('Meta+p')
  await window.locator('[data-node-id="dated-0"] .node-input').first().click()
  await window.keyboard.press('$')
  const keys = ['l', 'h']

  await window.evaluate((keys) => {
    const probe = { motion: [] as number[] }
    ;(window as unknown as { agendaHorizontalProbe: typeof probe }).agendaHorizontalProbe = probe
    document.addEventListener(
      'keydown',
      (event) => {
        if (keys.includes(event.key))
          requestAnimationFrame(() =>
            requestAnimationFrame(() => probe.motion.push(performance.now() - event.timeStamp)),
          )
      },
      { capture: true },
    )
  }, keys)
  for (let index = 0; index < 20; index += 1) await window.keyboard.press(keys[0]!)
  for (let index = 0; index < 20; index += 1) await window.keyboard.press(keys[1]!)
  await window.waitForFunction(
    () =>
      (window as unknown as { agendaHorizontalProbe: { motion: number[] } }).agendaHorizontalProbe.motion.length === 40,
  )
  const probe = await window.evaluate(
    () => (window as unknown as { agendaHorizontalProbe: { motion: number[] } }).agendaHorizontalProbe,
  )
  const saves = await readSaves(app)
  const sorted = probe.motion.toSorted((a, b) => a - b)

  recordPerfResult({
    kind: 'state',
    scenario: 'agenda-6000-notes-horizontal-navigation',
    samples: sorted.length,
    metrics: { motionP95Ms: round(sorted[38]!), motionMaxMs: round(sorted[39]!), saves },
  })

  expect(sorted[38]).toBeLessThan(50)
  expect(sorted[39]).toBeLessThan(100)
  expect(saves).toBe(0)
  expect(await window.locator('.agenda-notebook .node-row').count()).toBeLessThan(100)
  await expect(window.locator('[data-node-id="dated-0"] .node-input')).toBeFocused()
})

// @requirement PRODUCT.md §22.1
test('Agenda Replace row clicks stay responsive with bounded mounted rows and no saves', async ({ userDataDir }) => {
  seedDocument(userDataDir, agendaSeed(6000))
  const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })

  await installSaveProbe(app)
  await window.keyboard.press('Meta+p')
  const destination = window.locator('[data-node-id="dated-0"] .node-input').first()

  await destination.click()
  const input = window.locator('[data-node-id="dated-0"] .node-input')

  await expect(input).toBeFocused()

  await window.keyboard.press('R')
  await window.evaluate(() => {
    const samples: number[] = []
    ;(window as unknown as { agendaReplaceClicks: number[] }).agendaReplaceClicks = samples
    document.addEventListener(
      'pointerup',
      (event) => {
        requestAnimationFrame(() => requestAnimationFrame(() => samples.push(performance.now() - event.timeStamp)))
      },
      { capture: true },
    )
  })
  for (let index = 0; index < 10; index += 1) {
    await window.locator('[data-node-id="dated-1"] .node-input').click()
    await destination.click()

    await expect(input).toBeFocused()
    await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')
  }
  await window.waitForFunction(
    () => (window as unknown as { agendaReplaceClicks: number[] }).agendaReplaceClicks.length === 20,
  )
  const samples = await window.evaluate(() =>
    (window as unknown as { agendaReplaceClicks: number[] }).agendaReplaceClicks.toSorted((a, b) => a - b),
  )
  const saves = await readSaves(app)

  recordPerfResult({
    kind: 'state',
    scenario: 'agenda-6000-notes-replace-clicks',
    samples: samples.length,
    metrics: { clickP95Ms: round(samples[18]!), clickMaxMs: round(samples[19]!), saves },
  })

  expect(samples[18]).toBeLessThan(50)
  expect(samples[19]).toBeLessThan(100)
  expect(saves).toBe(0)
  expect(await window.locator('.agenda-notebook .node-row').count()).toBeLessThan(100)
})

// @requirement PRODUCT.md §22.1
test('Agenda typing keeps mounted rows bounded and stays within the interactive budget', async ({ userDataDir }) => {
  seedDocument(userDataDir, agendaSeed(6000))
  const { window } = await launchTree(userDataDir, { initialMode: 'normal' })

  await window.keyboard.press('Meta+p')
  await window.locator('[data-node-id="dated-0"] .node-input').first().click()
  const input = window.locator('[data-node-id="dated-0"] .node-input')

  await expect(input).toBeFocused()

  await window.keyboard.press('A')
  await window.evaluate(() => {
    const samples: number[] = []
    ;(window as unknown as { agendaTyping: number[] }).agendaTyping = samples
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'a')
          requestAnimationFrame(() => requestAnimationFrame(() => samples.push(performance.now() - event.timeStamp)))
      },
      { capture: true },
    )
  })
  for (let index = 0; index < 30; index += 1) await window.keyboard.press('a')
  await window.waitForFunction(() => (window as unknown as { agendaTyping: number[] }).agendaTyping.length === 30)
  const samples = await window.evaluate(() =>
    (window as unknown as { agendaTyping: number[] }).agendaTyping.toSorted((a, b) => a - b),
  )

  recordPerfResult({
    kind: 'state',
    scenario: 'agenda-6000-notes-typing',
    samples: samples.length,
    metrics: { typingP95Ms: round(samples[28]!), typingMaxMs: round(samples[29]!) },
  })

  expect(samples[28]).toBeLessThan(50)
  expect(samples[29]).toBeLessThan(100)
  expect(await window.locator('.agenda-notebook .node-row').count()).toBeLessThan(100)
  await expect(input).toBeFocused()
})

// @requirement PRODUCT.md §22.1
test('Agenda keystrokes that change date recognition stay within the interactive budget and save rarely', async ({
  userDataDir,
}) => {
  seedDocument(userDataDir, agendaSeed(6000))
  const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })

  await installSaveProbe(app)
  await window.keyboard.press('Meta+p')
  await window.locator('[data-node-id="dated-0"] .node-input').first().click()
  const input = window.locator('[data-node-id="dated-0"] .node-input')

  await expect(input).toBeFocused()

  await window.keyboard.press('A')
  await window.evaluate(() => {
    const samples: number[] = []
    ;(window as unknown as { agendaDateEdit: number[] }).agendaDateEdit = samples
    let completedDate = false
    document.addEventListener(
      'keydown',
      (event) => {
        // `5` completes 2099-01-05 and the next Backspace breaks it again: both change the token's date recognition.
        const changesDate = event.key === '5' || (event.key === 'Backspace' && completedDate)
        completedDate = event.key === '5'
        if (changesDate)
          requestAnimationFrame(() => requestAnimationFrame(() => samples.push(performance.now() - event.timeStamp)))
      },
      { capture: true },
    )
  })
  for (let round = 0; round < 15; round += 1) {
    await window.keyboard.type('2099-01-05')
    for (let index = 0; index < 10; index += 1) await window.keyboard.press('Backspace')
  }
  await window.waitForFunction(() => (window as unknown as { agendaDateEdit: number[] }).agendaDateEdit.length === 30)
  const samples = await window.evaluate(() =>
    (window as unknown as { agendaDateEdit: number[] }).agendaDateEdit.toSorted((a, b) => a - b),
  )
  const saves = await readSaves(app)

  recordPerfResult({
    kind: 'state',
    scenario: 'agenda-6000-notes-date-edit',
    samples: samples.length,
    metrics: { dateEditP95Ms: round(samples[28]!), dateEditMaxMs: round(samples[29]!), saves },
  })

  expect(samples[28]).toBeLessThan(50)
  expect(samples[29]).toBeLessThan(100)
  // Recognition changes must not save per keystroke: 150 keystrokes make no more than a handful of saves.
  expect(saves).toBeLessThan(10)
  expect(await window.locator('.agenda-notebook .node-row').count()).toBeLessThan(100)
  await expect(input).toBeFocused()
})

// @requirement PRODUCT.md §22.1
test('Agenda open, scroll, week switching and vertical motion stay responsive in a large calendar week', async ({
  userDataDir,
}) => {
  const today = new Date(2026, 9, 8, 12)
  seedDocument(userDataDir, agendaSeed(6000, today))
  const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })

  await setCalendarDate(window, today)
  await installSaveProbe(app)
  await window.evaluate(() => {
    const probe = { open: [] as number[], motion: [] as number[], weeks: [] as number[], measureWeeks: false }
    ;(window as unknown as { agendaProbe: typeof probe }).agendaProbe = probe
    document.addEventListener(
      'keydown',
      (event) => {
        const samples =
          event.metaKey && event.key === 'p'
            ? probe.open
            : probe.measureWeeks && ['ArrowUp', 'ArrowDown'].includes(event.key)
              ? probe.weeks
              : ['j', 'k'].includes(event.key)
                ? probe.motion
                : undefined
        if (samples !== undefined)
          requestAnimationFrame(() => requestAnimationFrame(() => samples.push(performance.now() - event.timeStamp)))
      },
      { capture: true },
    )
  })
  await window.keyboard.press('Meta+p')

  await expect(window.getByLabel('Agenda week', { exact: true })).toBeVisible()
  await expect(window.locator('.agenda-notebook-heading[data-selected="true"]')).toBeFocused()

  await window.waitForFunction(
    () => (window as unknown as { agendaProbe: { open: number[] } }).agendaProbe.open.length === 1,
  )
  const scroll = await window.evaluate(async () => {
    const viewport = document.querySelector<HTMLElement>('.scroll-viewport')!
    const start = performance.now()
    viewport.scrollTop = viewport.scrollHeight / 2
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const elapsed = performance.now() - start
    viewport.scrollTop = 0
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    return elapsed
  })
  await window.keyboard.press('ArrowDown')
  for (let index = 0; index < 20; index += 1) await window.keyboard.press('j')
  for (let index = 0; index < 20; index += 1) await window.keyboard.press('k')
  await window.waitForFunction(
    () => (window as unknown as { agendaProbe: { motion: number[] } }).agendaProbe.motion.length === 40,
  )

  await window.keyboard.type('99j')
  await window.keyboard.type('99k')
  await window.waitForFunction(
    () => (window as unknown as { agendaProbe: { motion: number[] } }).agendaProbe.motion.length === 42,
  )

  const sunday = window.getByRole('textbox', { name: 'Sun Oct 11', exact: true })
  const monday = window.getByRole('textbox', { name: 'Mon Oct 12', exact: true })
  await sunday.focus()
  await window.evaluate(() => {
    ;(window as unknown as { agendaProbe: { measureWeeks: boolean } }).agendaProbe.measureWeeks = true
  })
  for (let index = 0; index < 10; index += 1) {
    await window.keyboard.press('ArrowDown')
    await expect(monday).toBeFocused()
    await window.keyboard.press('ArrowUp')
    await expect(sunday).toBeFocused()
  }
  await window.waitForFunction(
    () => (window as unknown as { agendaProbe: { weeks: number[] } }).agendaProbe.weeks.length === 20,
  )

  const startDay = Number(await sunday.getAttribute('data-day'))
  const distantDay = window.locator(`.agenda-notebook-heading[data-day="${startDay + 1_000_000}"]`)
  await window.keyboard.type('1000000j')
  await expect(distantDay).toBeFocused()
  await window.waitForFunction(
    () => (window as unknown as { agendaProbe: { motion: number[] } }).agendaProbe.motion.length === 43,
  )

  const probe = await window.evaluate(
    () => (window as unknown as { agendaProbe: { open: number[]; motion: number[]; weeks: number[] } }).agendaProbe,
  )
  const saves = await readSaves(app)
  const sorted = probe.motion.slice(0, 40).toSorted((a, b) => a - b)
  const countedMotionMs = Math.max(...probe.motion.slice(40, 42))
  const emptyDateRunMs = probe.motion[42]!

  recordPerfResult({
    kind: 'state',
    scenario: 'agenda-6000-notes',
    samples: sorted.length,
    metrics: {
      openPaintMs: round(probe.open[0]!),
      scrollPaintMs: round(scroll),
      countedMotionMs: round(countedMotionMs),
      emptyDateRunMs: round(emptyDateRunMs),
      motionP95Ms: round(sorted[38]!),
      motionMaxMs: round(sorted[39]!),
      weekSwitchMaxMs: round(Math.max(...probe.weeks)),
      saves,
    },
  })

  expect(probe.open[0]).toBeLessThan(100)
  expect(scroll).toBeLessThan(100)
  expect(countedMotionMs).toBeLessThan(100)
  expect(emptyDateRunMs).toBeLessThan(100)
  expect(Math.max(...probe.weeks)).toBeLessThan(100)
  expect(sorted[38]).toBeLessThan(50)
  expect(sorted[39]).toBeLessThan(100)
  expect(saves).toBe(0)
  expect(await window.locator('.agenda-notebook .node-row').count()).toBeLessThan(100)
  await expect(window.locator('.agenda-notebook-heading[data-selected="true"]')).toBeFocused()
})
