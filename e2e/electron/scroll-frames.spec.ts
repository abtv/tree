// @editing-modes: independent
import type { ElectronApplication, Page, TestInfo } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  agendaDay,
  clickApplicationMenuItem,
  expect,
  launchTree,
  seedDocument,
  setAgendaToday,
  setMainWindowContentSize,
  test,
} from './fixtures'

// Pixel checks deliberately use dense synthetic text in light appearance. Every 48px band in
// the central viewport must contain ink; the toolbar, fades, scrollbar and end padding are excluded.
// Screencast is sampled compositor output, not a guarantee of observing every displayed frame.
async function capture(
  app: ElectronApplication,
  page: Page,
  info: TestInfo,
  stage: string,
  action: () => Promise<void>,
  region = { left: 100, top: 120, width: 380, height: 192 },
  waitForBlank = false,
): Promise<void> {
  const session = await page.context().newCDPSession(page)
  const frames: string[] = []
  const acknowledgements: Promise<unknown>[] = []
  let overflow = false
  session.on('Page.screencastFrame', (frame: { data: string; sessionId: number }) => {
    if (frames.length < 180) frames.push(frame.data)
    else overflow = true
    acknowledgements.push(session.send('Page.screencastFrameAck', { sessionId: frame.sessionId }))
  })
  try {
    const readFailures = (images: string[]) =>
      app.evaluate(
        ({ nativeImage }, { images, region }) => {
          return images.flatMap((data, index) => {
            const image = nativeImage.createFromBuffer(Buffer.from(data, 'base64'))
            const { width, height } = image.getSize()
            if (width < region.left + region.width || height < region.top + region.height) return [{ index, band: -1 }]
            const bitmap = image.toBitmap()
            const missing: { index: number; band: number }[] = []
            for (let top = region.top; top < region.top + region.height; top += 48) {
              let ink = 0
              for (let y = top; y < top + 48; y++) {
                for (let x = region.left; x < region.left + region.width; x++) {
                  const offset = (y * width + x) * 4
                  if (Math.min(bitmap[offset]!, bitmap[offset + 1]!, bitmap[offset + 2]!) < 150) ink++
                }
              }
              if (ink < 30) missing.push({ index, band: top })
            }
            return missing
          })
        },
        { images, region },
      )

    await session.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 })
    let firstPainted = -1
    // A DOM check can observe Agenda while the compositor still presents the previous Tree view.
    // Start the gesture only after the screencast has shown content in every measured band.
    await expect
      .poll(
        async () => {
          const initialFrames = frames.slice()
          if (initialFrames.length === 0) return -1

          const missing = new Set((await readFailures(initialFrames)).map(({ index }) => index))
          firstPainted = initialFrames.findIndex((_, index) => !missing.has(index))
          return firstPainted
        },
        { message: `${stage}: the starting view must be painted before the action` },
      )
      .toBeGreaterThanOrEqual(0)
    const before = frames.length
    const sampledFrames = () => frames.slice(firstPainted)

    await action()

    await expect.poll(() => frames.length).toBeGreaterThan(before)
    // A frame delivered during the action can still precede its paint. Negative controls
    // must observe the obstruction in compositor output before ending the capture.
    if (waitForBlank) await expect.poll(async () => (await readFailures(sampledFrames())).length).toBeGreaterThan(0)
    await session.send('Page.stopScreencast')
    await Promise.all(acknowledgements)
    expect(overflow, 'Capture must remain bounded without silently discarding frames').toBe(false)

    const sampled = sampledFrames()
    const failures = await readFailures(sampled)
    const reportPath = info.outputPath(`${stage}-frames.json`)
    writeFileSync(reportPath, JSON.stringify({ captured: sampled.length, beforeFirstPaint: firstPainted, failures }))
    await info.attach(`${stage}-frames`, { path: reportPath, contentType: 'application/json' })
    for (const index of new Set([0, sampled.length - 1, ...failures.map((failure) => failure.index)])) {
      const path = info.outputPath(`${stage}-${index}.png`)
      writeFileSync(path, Buffer.from(sampled[index]!, 'base64'))
      await info.attach(`${stage}-${index}`, { path, contentType: 'image/png' })
    }
    expect(failures, `${stage}: every captured central band must contain painted content`).toEqual([])
  } finally {
    await session.detach()
  }
}

// Every case decodes the Electron compositor's screencast frames while the window scrolls or resizes.
// src/renderer/global-search-window.browser.test.tsx owns Search's mounted-row limit in a tall page.
// @requirement PRODUCT.md §20.14
test(
  'Search paints continuous results during arrows, wheel reversal, refinement and resize',
  {
    tag: '@render',
  },
  async ({ userDataDir }, info) => {
    seedDocument(userDataDir, {
      document: {
        roots: Array.from({ length: 1000 }, (_, index) => ({
          id: `n${index}`,
          text: `Result node ${index} Synthetic searchable content`,
          children: [],
        })),
      },
      location: { currentParentId: null, selectedNodeId: 'n0' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal', appearance: 'light' })
    await window.emulateMedia({ colorScheme: 'light' })
    await setMainWindowContentSize(app, { width: 800, height: 600 })
    await window.keyboard.press('Meta+;')
    const input = window.getByRole('searchbox')
    const results = window.getByRole('listbox', { name: 'Search results' })
    await input.fill('Result')
    await expect(window.getByLabel('Result position')).toHaveText('1 / 1000')
    const measureRegion = () =>
      results.evaluate((element) => {
        const rect = element.getBoundingClientRect()
        // Keep two complete bands inside the list, away from its header and edge fades.
        return { left: Math.ceil(rect.left + 24), top: Math.ceil(rect.top + 48), width: 360, height: 96 }
      })
    let region = await measureRegion()

    await capture(
      app,
      window,
      info,
      'search-arrows',
      async () => {
        for (const key of ['ArrowDown', 'ArrowUp']) {
          for (let index = 0; index < 35; index++) {
            await window.keyboard.press(key)
            await window.waitForTimeout(10)
          }
        }
      },
      region,
    )
    await expect(window.getByLabel('Result position')).toHaveText('1 / 1000')

    await window.mouse.move(region.left + 100, region.top + 30)
    await capture(
      app,
      window,
      info,
      'search-wheel',
      async () => {
        for (const delta of [400, 400, 400, -400, -400]) {
          const before = await results.evaluate((element) => element.scrollTop)
          await window.mouse.wheel(0, delta)
          const position = () => results.evaluate((element) => element.scrollTop)
          if (delta > 0) await expect.poll(position).toBeGreaterThan(before)
          else await expect.poll(position).toBeLessThan(before)
        }
      },
      region,
    )
    expect(await results.getByRole('option').count()).toBeLessThanOrEqual(40)
    await expect(input).toBeFocused()

    await capture(
      app,
      window,
      info,
      'search-jumps',
      async () => {
        for (const fraction of [0.8, 0.1, 1, 0]) {
          const visibleBeforeDelivery = await results.evaluate((element, fraction) => {
            element.scrollTop = (element.scrollHeight - element.clientHeight) * fraction
            const bounds = element.getBoundingClientRect()
            return [...element.querySelectorAll('[role="option"]')].filter((row) => {
              const rect = row.getBoundingClientRect()
              return rect.bottom > bounds.top && rect.top < bounds.bottom
            }).length
          }, fraction)
          expect(visibleBeforeDelivery, 'Retain results before the native scroll event is delivered').toBeGreaterThan(1)
          await window.evaluate(
            () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
          )
        }
      },
      region,
    )

    await capture(
      app,
      window,
      info,
      'search-refinement',
      async () => {
        await input.fill('Result node')
        await expect(window.getByLabel('Result position')).toHaveText('1 / 1000')
        await expect(input).toHaveValue('Result node')
      },
      region,
    )

    await capture(
      app,
      window,
      info,
      'search-resize',
      async () => {
        await setMainWindowContentSize(app, { width: 760, height: 560 })
      },
      region,
    )
    region = await measureRegion()
    await expect(input).toBeFocused()

    await expect(
      capture(
        app,
        window,
        info,
        'search-negative-control',
        async () => {
          await window.evaluate((region) => {
            const mask = document.createElement('div')
            mask.id = 'scroll-test-mask'
            mask.style.cssText = `position:fixed;left:${region.left}px;top:${region.top}px;width:${region.width}px;height:48px;background:white;z-index:99999`
            document.body.append(mask)
          }, region)
        },
        region,
        true,
      ),
    ).rejects.toThrow('every captured central band must contain painted content')
    await window.evaluate(() => document.getElementById('scroll-test-mask')?.remove())
    await window.keyboard.press('Escape')
    await expect(window.getByRole('dialog', { name: 'Search' })).toHaveCount(0)
    await expect(window.locator('.node-input:focus')).toContainText('Result node 0')
  },
)

// @requirement PRODUCT.md §20.12
test(
  'inline emoji completion retains painted options during rapid wheel reversals and jumps',
  {
    tag: '@render',
  },
  async ({ userDataDir }, info) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'draft', text: 'Plan ', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'draft' },
    })
    const { app, window } = await launchTree(userDataDir, { appearance: 'light', vimPreference: false })
    await setMainWindowContentSize(app, { width: 800, height: 600 })
    const input = window.locator('[data-node-id="draft"] .node-input')
    await expect(input).toBeFocused()
    await window.keyboard.press('Meta+ArrowRight')
    await window.keyboard.type(':')
    const popup = window.locator('.date-popup')
    const options = window.getByRole('listbox', { name: 'Emoji suggestions' }).getByRole('option')
    const size = Number(await options.first().getAttribute('aria-setsize'))
    expect(size).toBeGreaterThan(1000)
    const selected = popup.getByRole('option', { selected: true })
    await expect(selected).toHaveAttribute('aria-posinset', '1')
    const region = await popup.evaluate((element) => {
      const rect = element.getBoundingClientRect()
      return { left: Math.ceil(rect.left + 6), top: Math.ceil(rect.top + 24), width: 140, height: 96 }
    })
    const top = () => popup.evaluate((element) => element.scrollTop)
    await window.mouse.move(region.left + 40, region.top + 10)
    await capture(
      app,
      window,
      info,
      'inline-emoji-wheel',
      async () => {
        for (const delta of [900, 900, -1000, 1200, -900]) {
          const before = await top()
          await window.mouse.wheel(0, delta)
          if (delta > 0) await expect.poll(top).toBeGreaterThan(before)
          else await expect.poll(top).toBeLessThan(before)
        }
      },
      region,
    )

    const retainedOptions = await popup.evaluate((element) => {
      element.scrollTop = element.scrollHeight
      const bounds = element.getBoundingClientRect()
      return [...element.querySelectorAll('[role="option"]')].filter((option) => {
        const row = option.getBoundingClientRect()
        return row.bottom > bounds.top && row.top < bounds.bottom
      }).length
    })
    expect(retainedOptions).toBeGreaterThanOrEqual(5)
    await expect(options.last()).toHaveAttribute('aria-posinset', String(size))
    expect(await options.count()).toBeLessThanOrEqual(13)
    await expect(input).toBeFocused()
    await window.keyboard.press('ArrowUp')
    await expect(selected).toHaveAttribute('aria-posinset', String(size))
    await window.keyboard.press('Enter')
    await expect(popup).toHaveCount(0)
    await expect(input).not.toHaveText('Plan :')
    await expect(input).toBeFocused()
  },
)

// @requirement PRODUCT.md §23.1
test(
  'Tree and Agenda paint continuous content during rapid view changes from a distant Tree row',
  {
    tag: '@render',
  },
  async ({ userDataDir }, info) => {
    seedDocument(userDataDir, {
      version: 8,
      document: {
        roots: Array.from({ length: 1000 }, (_, index) => ({
          id: `switch-${index}`,
          text: `2026-10-08 Switch row ${index} ${'Readable wrapped content. '.repeat(1 + (index % 8))}`,
          children: [],
        })),
        agendaDays: [
          agendaDay(
            '2026-10-08',
            Array.from({ length: 1000 }, (_, index) => ({
              id: `calendar-${index}`,
              text: `Calendar note ${index} ${'Readable wrapped content. '.repeat(1 + (index % 8))}`,
              children: [],
            })),
          ),
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'switch-769' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal', appearance: 'light' })
    await setAgendaToday(window)
    await setMainWindowContentSize(app, { width: 720, height: 560 })
    const origin = window.locator('.node-row[data-node-id="switch-769"] .node-input')
    const todayRow = window.locator('.agenda-notebook-heading[aria-current="date"][data-selected="true"]')
    await expect(origin).toBeFocused()
    await expect(origin).toBeInViewport()

    await capture(app, window, info, 'rapid-view-changes', async () => {
      for (let switchIndex = 0; switchIndex < 13; switchIndex++) {
        await clickApplicationMenuItem(app, 'View', switchIndex % 2 === 0 ? 'Agenda' : 'Tree')
        if (switchIndex % 2 === 0) await expect(todayRow).toBeInViewport()
        else {
          await expect(origin).toBeFocused()
          await expect(origin).toBeInViewport()
        }
        // Allow the visible compositor to sample each handoff, not just the ending Tree state.
        await window.waitForTimeout(24)
      }
    })
    await clickApplicationMenuItem(app, 'View', 'Tree')
    await expect(origin).toBeFocused()
    await expect(origin).toBeInViewport()
  },
)

for (const view of ['Tree', 'Agenda'] as const) {
  // @requirement PRODUCT.md §20.1
  // @requirement PRODUCT.md §23.6
  test(
    `${view} paints continuous content during wheel reversal, resize and delayed image growth`,
    {
      tag: '@render',
    },
    async ({ userDataDir }, info) => {
      const rows = Array.from({ length: 1000 }, (_, index) => ({
        id: `n${index}`,
        text: `2026-10-08 Synthetic row ${index} ${'Readable wrapped content. '.repeat(3 + (index % 4))}`,
        ...(index === 999 ? { attachment: { id: 'late', mimeType: 'image/png' } } : {}),
        children: [],
      }))
      seedDocument(userDataDir, {
        version: 8,
        document: {
          roots: view === 'Tree' ? rows : [{ id: 'origin', text: 'Tree origin', children: [] }],
          agendaDays: view === 'Agenda' ? [agendaDay('2026-10-08', rows)] : [],
        },
        location: { currentParentId: null, selectedNodeId: view === 'Tree' ? 'n0' : 'origin' },
      })
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal', appearance: 'light' })
      await window.emulateMedia({ colorScheme: 'light' })
      await setMainWindowContentSize(app, { width: 640, height: 500 })
      const image = await app.evaluate(({ nativeImage }) => {
        let release!: () => void
        const pending = new Promise<void>((resolve) => {
          release = resolve
        })
        ;(globalThis as unknown as { releaseScrollImage: () => void }).releaseScrollImage = release
        globalThis.__treeIpc.wrap('tree:read-attachment', async (invoke, ...args) => {
          await pending
          return invoke(...args)
        })
        const bitmap = Buffer.alloc(200 * 150 * 4, 80)
        for (let offset = 3; offset < bitmap.length; offset += 4) bitmap[offset] = 255
        const png = nativeImage.createFromBitmap(bitmap, { width: 200, height: 150 }).toPNG()
        return {
          png: png.toString('base64'),
          pixel: Array.from(nativeImage.createFromBuffer(png).toBitmap().subarray(0, 4)),
        }
      })

      // The ink detector needs an opaque dark fixture, including after its PNG round trip.
      expect(image.pixel).toEqual([80, 80, 80, 255])

      mkdirSync(join(userDataDir, 'data', 'attachments'), { recursive: true })
      writeFileSync(join(userDataDir, 'data', 'attachments', 'late.png'), Buffer.from(image.png, 'base64'))
      if (view === 'Agenda') {
        await setAgendaToday(window)
        await clickApplicationMenuItem(app, 'View', 'Agenda')
        await window.keyboard.press('Escape')
        await window.keyboard.press('j')
      }
      const editor = window.locator('.node-input:focus')
      await expect(editor).toContainText('Synthetic row 0')
      await window.mouse.move(400, 250)

      await capture(app, window, info, 'wheel', async () => {
        for (const delta of [600, 600, 600, 600, -600, -600, 600, -600]) {
          const scrollTop = () => window.locator('.scroll-viewport').evaluate((element) => element.scrollTop)
          const before = await scrollTop()
          await window.mouse.wheel(0, delta)
          // Sustain the gesture across compositor updates rather than checking only its final state.
          await window.waitForTimeout(35)
          if (delta > 0) await expect.poll(scrollTop).toBeGreaterThan(before)
          else await expect.poll(scrollTop).toBeLessThan(before)
        }
      })
      await expect(editor).toContainText('Synthetic row 0')

      await capture(app, window, info, 'resize', async () => {
        await setMainWindowContentSize(app, { width: 800, height: 600 })
        await window.mouse.wheel(0, 800)
        await setMainWindowContentSize(app, { width: 640, height: 500 })
        await window.mouse.wheel(0, -800)
      })
      await expect(editor).toContainText('Synthetic row 0')

      await window.keyboard.press('G')
      await expect(editor).toContainText('Synthetic row 999')
      const row = window.locator('.node-row[data-node-id="n999"]')
      const beforeImage = await row.evaluate((element) => element.getBoundingClientRect().height)
      await capture(app, window, info, 'image', async () => {
        await app.evaluate(() => (globalThis as unknown as { releaseScrollImage: () => void }).releaseScrollImage())
        await expect(window.getByAltText('Attached image')).toBeVisible()
        await expect
          .poll(() => row.evaluate((element) => element.getBoundingClientRect().height))
          .toBeGreaterThan(beforeImage + 100)
        await window.mouse.wheel(0, -150)
      })
      await expect(editor).toContainText('Synthetic row 999')

      // This painted obstruction leaves row geometry intact. The pixel detector must reject an
      // internal blank band even though both the topmost and bottommost rows remain visible.
      await expect(
        capture(
          app,
          window,
          info,
          'negative-control',
          async () => {
            await window.evaluate(() => {
              const mask = document.createElement('div')
              mask.id = 'scroll-test-mask'
              mask.style.cssText =
                'position:fixed;left:100px;top:168px;width:380px;height:48px;background:white;z-index:99999'
              document.body.append(mask)
            })
          },
          undefined,
          true,
        ),
      ).rejects.toThrow('every captured central band must contain painted content')
      await window.evaluate(() => document.getElementById('scroll-test-mask')?.remove())
    },
  )
}
