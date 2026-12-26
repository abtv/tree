import { writeFileSync } from 'node:fs'
import { SAVE_IDLE_MILLISECONDS } from '../../src/application/save-policy'
import { expect, largeSeed, launchTree, round, seedDocument, test } from './fixtures'
import { observeIdleSave } from './idle-save-input'
import { recordPerfResult } from '../results'

async function measureSaveResponsiveness(userDataDir: string, cpuRate: number, withArchive = false): Promise<void> {
  const seed = withArchive ? largeSeed(2_000, 5) : largeSeed(100, 100)
  const { roots } = seed.document
  seedDocument(
    userDataDir,
    withArchive
      ? { ...seed, version: 10, document: { roots: roots.slice(0, 1_000), trash: roots.slice(1_000) } }
      : seed,
  )
  const { app, window } = await launchTree(userDataDir)
  const cpuSession = cpuRate === 1 ? undefined : await window.context().newCDPSession(window)
  if (cpuSession !== undefined) await cpuSession.send('Emulation.setCPUThrottlingRate', { rate: cpuRate })
  const input = window.getByRole('textbox', { name: 'Node 1', exact: true })
  await input.focus()

  await expect(input).toBeFocused()

  await app.evaluate(() => {
    const control = globalThis as typeof globalThis & {
      __saveResponsiveness?: { started: boolean; completed: boolean }
    }
    control.__saveResponsiveness = { started: false, completed: false }
    globalThis.__treeIpc.wrap('tree:save', async (original, ...args) => {
      control.__saveResponsiveness!.started = true
      await new Promise((resolve) => setTimeout(resolve, 750))
      try {
        return await original(...args)
      } finally {
        control.__saveResponsiveness!.completed = true
      }
    })
  })
  await window.evaluate(() => {
    const paints: Record<string, number> = {}
    ;(window as unknown as { saveInputPaints: Record<string, number> }).saveInputPaints = paints
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'z' && event.key !== 'x') return
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            paints[event.key] = performance.now() - event.timeStamp
          })
        })
      },
      { capture: true },
    )
  })

  await window.keyboard.type('one two three four five six seven eight nine ')
  await window.keyboard.press('z')

  await expect
    .poll(() =>
      app.evaluate(
        () =>
          (globalThis as typeof globalThis & { __saveResponsiveness?: { started: boolean } }).__saveResponsiveness
            ?.started,
      ),
    )
    .toBe(true)

  const saveFinishedBeforeNextKey = await app.evaluate(
    () =>
      (globalThis as typeof globalThis & { __saveResponsiveness?: { completed: boolean } }).__saveResponsiveness
        ?.completed,
  )

  expect(saveFinishedBeforeNextKey).toBe(false)

  await window.keyboard.press('x')
  await window.waitForFunction(
    () => Object.keys((window as unknown as { saveInputPaints: object }).saveInputPaints).length === 2,
  )
  const paints = await window.evaluate(
    () => (window as unknown as { saveInputPaints: Record<string, number> }).saveInputPaints,
  )

  await expect
    .poll(() =>
      app.evaluate(
        () =>
          (globalThis as typeof globalThis & { __saveResponsiveness?: { completed: boolean } }).__saveResponsiveness
            ?.completed,
      ),
    )
    .toBe(true)
  await expect(input).toHaveValue(/nine zx/)

  recordPerfResult({
    kind: 'state',
    scenario: `typing-during-save-large-10000-cpu-${cpuRate}x${withArchive ? '-with-archive-1000' : ''}`,
    metrics: { triggerPaintMs: round(paints['z']!), inFlightPaintMs: round(paints['x']!) },
  })

  expect(paints['z']).toBeLessThan(100)
  expect(paints['x']).toBeLessThan(100)

  await cpuSession?.detach()
}

test('typing remains responsive during automatic save', async ({ userDataDir }) => {
  await measureSaveResponsiveness(userDataDir, 1)
})

test('typing remains responsive during automatic save with four-times renderer CPU throttling', async ({
  userDataDir,
}) => {
  await measureSaveResponsiveness(userDataDir, 4)
})

// @requirement PRODUCT.md §22.1
test('typing remains responsive during a save with 1000 roots in Archive', async ({ userDataDir }) => {
  await measureSaveResponsiveness(userDataDir, 4, true)
})

// @requirement PRODUCT.md §22.1
test('a Vim key that meets the start of an idle save does not wait for a check of the whole document', async ({
  userDataDir,
}, info) => {
  const roots = Array.from({ length: 100_000 }, (_, i) => ({ id: `n${i}`, text: `Note ${i}`, children: [] }))
  seedDocument(userDataDir, {
    version: 7,
    document: { roots },
    location: { currentParentId: null, selectedNodeId: 'n0' },
  })
  const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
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
  const probe = await observeIdleSave(app, window, {
    policyMilliseconds: SAVE_IDLE_MILLISECONDS,
    idleMilliseconds: 500,
  })
  const samples: Record<'text' | 'structure' | 'selection', { delayMs: number; blockMs: number }[]> = {
    text: [],
    structure: [],
    selection: [],
  }

  const kinds = ['text', 'selection', 'structure', 'structure', 'selection', 'text'] as const
  for (const kind of [...kinds, ...kinds]) {
    const completed = await saves.evaluate((s) => s.completed)
    await probe.evaluate((p) => Object.assign(p, { started: 0, delayMs: 0, blockMs: 0 }))
    if (kind === 'selection') await window.keyboard.press('k')
    else {
      await window.keyboard.press(kind === 'text' ? 'i' : 'o')
      await window.keyboard.press('x')
      await window.keyboard.press('Escape')
    }

    // The second save belongs to `j`. After it the document is saved and the next sample starts clean.
    await window.waitForFunction((p) => p.started === 2, probe)
    await expect.poll(() => saves.evaluate((s) => s.completed)).toBe(completed + 2)
    const { delayMs, blockMs } = await probe.jsonValue()
    expect(delayMs, kind).toBeGreaterThan(0)
    expect(blockMs, kind).toBeGreaterThan(0)
    samples[kind].push({ delayMs, blockMs })
  }
  await probe.dispose()
  await saves.dispose()
  writeFileSync(info.outputPath('idle-save.json'), JSON.stringify(samples, null, 2))

  // Each measured key moved to the next seeded note, also from a row that `o` had added. Four of them only undid `k`.
  const last = window.locator('[data-node-id="n8"] .node-input')
  await expect(last).toBeFocused()
  await expect(last).toHaveValue('Note 8')

  const median = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!
  const delay = (kind: keyof typeof samples) => round(median(samples[kind].map((s) => s.delayMs)))
  const metrics = {
    textDelayMs: delay('text'),
    structureDelayMs: delay('structure'),
    selectionDelayMs: delay('selection'),
    textBlockMs: round(median(samples.text.map((s) => s.blockMs))),
  }
  recordPerfResult({ kind: 'state', scenario: 'vim-key-at-idle-save-100000', samples: samples.text.length, metrics })

  // Checking every node after a text edit held the key for 12–17 ms. Without it the key waits as long as after a
  // selection change: one 3 ms slice of encoding. A structural edit still needs the check, so it has no such limit.
  expect(metrics.textDelayMs).toBeLessThan(8)
  expect(metrics.textBlockMs).toBeLessThan(8)
  expect(metrics.structureDelayMs).toBeLessThan(40)
})

// @requirement PRODUCT.md §22.1
test('global search refinements remain responsive while a 50000-node save finishes', async ({ userDataDir }) => {
  seedDocument(userDataDir, {
    document: {
      roots: Array.from({ length: 500 }, (_, group) => ({
        id: `group-${group}`,
        text: `Group ${group}`,
        children: Array.from({ length: 100 }, (_, row) => {
          const index = 100 * group + row
          return {
            id: `row-${index}`,
            text: `Unique row ${index}. ${'synthetic release details '.repeat(9)}`,
            children: [],
          }
        }),
      })),
    },
    location: { currentParentId: 'group-0', selectedNodeId: 'row-0' },
  })
  const { app, window } = await launchTree(userDataDir, { vimEnabled: false })
  const editor = window.getByRole('textbox', { name: 'Node 1', exact: true })
  const input = window.getByRole('searchbox')
  const list = window.getByRole('listbox', { name: 'Search results' })
  const saves = await app.evaluateHandle(() => {
    const completed: number[] = []
    globalThis.__treeIpc.wrap('tree:save', async (original, ...args) => {
      const result = await original(...args)
      completed.push(Date.now())
      return result
    })
    return completed
  })

  await window.evaluate((idleMs) => {
    const probe = { delay: 0, paints: [] as number[] }
    ;(globalThis as unknown as { searchSaveProbe: typeof probe }).searchSaveProbe = probe
    const renderer = globalThis as unknown as Window
    const schedule = renderer.setTimeout.bind(renderer)
    // Align the real idle save with the input burst, or deliberately place it after the control burst.
    renderer.setTimeout = (handler, timeout, ...args) =>
      schedule(handler, timeout === idleMs && probe.delay > 0 ? probe.delay : timeout, ...args)
    document.addEventListener(
      'input',
      (event) => {
        if (!(event.target instanceof HTMLInputElement) || event.target.type !== 'search') return
        requestAnimationFrame(() => requestAnimationFrame(() => probe.paints.push(performance.now() - event.timeStamp)))
      },
      true,
    )
  }, SAVE_IDLE_MILLISECONDS)

  const burst = async () => {
    for (let step = 0; step < 10; step += 1) {
      await window.keyboard.press('Meta+f')
      await input.fill('release')
      await input.fill(`absent probe ${step}`)
      await input.fill('Unique row 49999')
      if (step !== 9) await input.press('Escape')
    }
    await expect(list).toHaveAttribute('aria-busy', 'false')
    await expect(list.getByRole('option', { selected: true })).toContainText('Unique row 49999.')
    await expect(input).toBeFocused()
    await input.press('Escape')
    await expect(editor).toBeFocused()
  }

  const p95: number[] = []
  try {
    await expect(editor).toBeFocused()
    await burst()
    for (const [index, delay] of [95, 2500, 2500, 95].entries()) {
      await window.evaluate((delay) => {
        const probe = (globalThis as unknown as { searchSaveProbe: { delay: number; paints: number[] } })
          .searchSaveProbe
        probe.delay = delay
        probe.paints.length = 0
      }, delay)
      await editor.evaluate((element: HTMLTextAreaElement) => {
        element.setSelectionRange(element.value.length, element.value.length)
      })
      await window.keyboard.insertText(String(index))
      const start = Date.now()
      await burst()
      const end = Date.now()

      await expect.poll(() => saves.evaluate((completed, index) => completed[index], index)).toBeTruthy()
      const savedAt = await saves.evaluate((completed, index) => completed[index]!, index)
      expect(savedAt).toBeGreaterThan(start)
      expect(savedAt < end).toBe(delay === 95)
      const paints = await window.evaluate(
        () => (globalThis as unknown as { searchSaveProbe: { paints: number[] } }).searchSaveProbe.paints,
      )
      expect(paints).toHaveLength(30)
      p95.push(paints.toSorted((a, b) => a - b)[28]!)
    }
    await expect(window.getByRole('textbox', { name: 'Current parent', exact: true })).toHaveValue('Group 0')
  } finally {
    await saves.dispose()
  }

  const overlapP95 = Math.max(p95[0]!, p95[3]!)
  const controlP95 = Math.max(p95[1]!, p95[2]!)
  recordPerfResult({
    kind: 'state',
    scenario: 'global-search-refinement-during-save-50000',
    metrics: { overlapP95Ms: round(overlapP95), controlP95Ms: round(controlP95) },
  })
  // Detect an extra 60 Hz frame over the same-run control, with slack for faster displays.
  expect(overlapP95).toBeLessThanOrEqual(Math.max(45, controlP95 + 12))
})
