// @editing-modes: independent
import { writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { test, expect, launchTree, seedDocument, setMainWindowBounds } from './fixtures'
import { controlPostedTasksWithClock } from '../search-clock'

// node-search-context.test.ts, node-search-query.test.ts and GlobalSearchPopup.test.tsx own the literal smart-case
// matching, highlight and first-Escape rules; App.global-search.test.tsx draws ancestor and title highlights through
// the real popup and store. global-search-results.browser.test.tsx covers desktop geometry, selection and focus.
// Keep appearance changes, snapshots, clock-controlled search and continuous frame checks here.
test.describe('Search popup geometry (mode-independent)', () => {
  for (const appearance of ['light', 'dark'] as const) {
    // @requirement PRODUCT.md §20.14
    // @requirement PRODUCT.md §20.14.2
    test(
      `presents separated results and a selected fragment in ${appearance}`,
      { tag: '@render' },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: {
            roots: [
              {
                id: 'project',
                text: 'Example project updates #alpha #beta #gamma',
                children: [
                  { id: 'note', text: 'Example note\nAdditional context for the selected result', children: [] },
                ],
              },
              { id: 'task', text: 'Example task', children: [] },
            ],
          },
          location: { currentParentId: null, selectedNodeId: 'project' },
        })
        const { app, window } = await launchTree(userDataDir, { appearance })
        await window.emulateMedia({ colorScheme: appearance })
        // Opening Search before the renderer handles resize can recenter it after
        // results arrive, making this snapshot depend on native event timing.
        await window.evaluate(() => {
          const state = globalThis as typeof globalThis & { searchResizeReady?: Promise<void> }
          state.searchResizeReady = new Promise<void>((resolve) => {
            const resized = () => {
              if (innerWidth !== 700 || innerHeight !== 740) return
              removeEventListener('resize', resized)
              requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
            }
            addEventListener('resize', resized)
            resized()
          })
        })
        await setMainWindowBounds(app, { width: 700, height: 740 })
        await window.evaluate(async () => {
          const state = globalThis as typeof globalThis & { searchResizeReady?: Promise<void> }
          await state.searchResizeReady
          delete state.searchResizeReady
        })
        await window.keyboard.press('Meta+f')
        const popup = window.getByRole('dialog', { name: 'Search' })
        const input = popup.getByRole('searchbox')
        await input.fill('Example')
        const results = popup.getByRole('listbox', { name: 'Search results' })
        // The two top-level results form one run, shorter first; the child's run follows (§20.14.3).
        await expect(results.locator('.recent-node-text')).toHaveText([
          'Example task',
          'Example project updates #alpha #beta #gamma',
          /^Example note\nAdditional context/,
        ])
        await window.keyboard.press('ArrowDown')
        await window.keyboard.press('ArrowDown')
        await expect(results.getByRole('option')).toHaveCount(3)

        await expect(results.locator('.recent-node-row').nth(2)).toHaveAttribute('aria-selected', 'true')
        const rows = await results.locator('.recent-node-row').evaluateAll((elements) =>
          elements.map((element) => {
            const bounds = element.getBoundingClientRect()
            return { top: bounds.top, bottom: bounds.bottom, height: bounds.height }
          }),
        )
        expect(rows[2]!.height).toBeGreaterThan(rows[1]!.height)
        const pathBox = (await results.locator('.recent-node-path').boundingBox())!
        expect(pathBox.y).toBeGreaterThan(rows[2]!.top)
        expect(pathBox.y + pathBox.height).toBeLessThanOrEqual(rows[2]!.bottom)
        expect(rows[2]!.top).toBeGreaterThan(rows[1]!.bottom)
        for (const match of await results.locator('.recent-node-text .node-search-match').all()) {
          await expect(match).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        }
        const pathMatch = results.locator('.recent-node-path .node-search-match')
        await expect(pathMatch).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        await expect(pathMatch).toHaveCSS(
          'color',
          await results
            .locator('.recent-node-text .node-search-match')
            .first()
            .evaluate((element) => getComputedStyle(element).color),
        )
        await expect(popup).toHaveCSS('width', '668px')
        await expect(window).toHaveScreenshot(`search-results-presentation-${appearance}.png`)

        await input.fill('tes')
        await expect(results.locator('.recent-node-row')).toHaveCount(1)
        await expect(results.locator('.recent-node-row')).toHaveAttribute('aria-selected', 'true')
        await expect(popup).toHaveScreenshot(`search-selected-fragment-${appearance}.png`)

        await setMainWindowBounds(app, { width: 1904, height: 1194 })
        await expect(popup).toHaveCSS('width', '690px')
        await expect(results.locator('.recent-node-row')).toHaveCount(1)
        await expect(input).toBeFocused()
        await window.keyboard.press('Escape')
        await expect(popup).toHaveCount(0)
      },
    )
  }

  // @requirement PRODUCT.md §20.14.2
  test(
    'opens a starred note from its path after wrapping back to the first result @linux',
    {
      tag: '@render',
    },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: Array.from({ length: 18 }, (_, index) => ({
            id: `parent-${index}`,
            text: `Project ${String(index).padStart(2, '0')}`,
            children: [{ id: `star-${index}`, text: `Starred item ${index}`, starred: true, children: [] }],
          })),
        },
        location: { currentParentId: null, selectedNodeId: 'parent-0' },
      })
      const { app, window } = await launchTree(userDataDir)
      await setMainWindowBounds(app, { width: 1156, height: 860 })
      await window.evaluate(() => globalThis.window.treeApi.setAppearance('gray'))
      await expect(window.locator('html')).toHaveAttribute('data-appearance', 'gray')
      await window.keyboard.press('Meta+f')
      const list = window.getByRole('listbox', { name: 'Search results' })
      const selected = list.locator('[aria-selected="true"]')

      await expect(selected).toHaveText('Top level')
      await expect(list).toHaveAttribute('data-scroll-after', '')
      expect(await list.evaluate((element) => element.scrollTop), 'initial scroll').toBe(0)

      await window.keyboard.press('ArrowUp')
      await expect(selected).toHaveAccessibleDescription('Project 17')
      await expect(selected.locator('.recent-node-text')).toHaveText('Starred item 17')
      await window.keyboard.press('ArrowDown')
      await expect(selected).toHaveText('Top level')
      await window.keyboard.press('ArrowDown')
      await expect(selected).toHaveText('Archive')
      await window.keyboard.press('ArrowDown')
      await expect(selected).toHaveAccessibleDescription('Project 00')
      await expect(selected.locator('.recent-node-text')).toHaveText('Starred item 0')

      const atStart = await list.evaluate((element) => {
        const heading = element.querySelector('.node-search-results-heading')!.getBoundingClientRect()
        return { scrollTop: element.scrollTop, headingInset: heading.top - element.getBoundingClientRect().top }
      })
      expect(atStart.scrollTop).toBe(0)
      expect(atStart.headingInset).toBeGreaterThanOrEqual(0)
      await expect(list).not.toHaveAttribute('data-scroll-before')
      const entries = list.locator('.recent-node-entry')
      await expect(entries.first().locator('.recent-node-group-divider')).toHaveCount(0)
      // The dividers above and below the selected row stay visible.
      for (const index of [2, 3, 4]) {
        await expect(entries.nth(index).locator('.recent-node-group-divider')).toHaveCSS('border-top-width', '1px')
      }
      const sectionHeading = window.getByRole('dialog', { name: 'Search' }).locator('.node-search-results-heading')
      await expect(sectionHeading).toHaveCSS('border-bottom-width', '0px')

      await selected.locator('.recent-node-path').click()
      // A leaf opens selected in its parent (§20.14.7).
      const heading = window.getByRole('textbox', { name: 'Current parent', exact: true })
      await expect(heading).toHaveValue('Project 00')
      await expect(window.locator('[data-node-id="star-0"] .node-input')).toBeFocused()
    },
  )

  // @requirement PRODUCT.md §20.14.2
  test(
    'shows an excerpt containing a distant match across navigation, resize and appearances @linux',
    {
      tag: '@render',
    },
    async ({ userDataDir }) => {
      const longText = `${'Introduction without the query\n'.repeat(45)}needle at the end`
      // The other rows contain the term only inside a word, so the long note, the only strong match, leads (§20.14.3).
      seedDocument(userDataDir, {
        document: {
          roots: Array.from({ length: 80 }, (_, index) => ({
            id: `n${index}`,
            text: index === 0 ? longText : `xneedle ${index} ${'wrapped content '.repeat(index % 3 === 0 ? 15 : 0)}`,
            children: [],
          })),
        },
        location: { currentParentId: null, selectedNodeId: 'n0' },
      })
      const { window, app } = await launchTree(userDataDir)
      await window.keyboard.press('Meta+f')
      await expect(window.getByLabel('Result position')).toHaveText('1 / 2')
      const input = window.getByRole('searchbox')
      await input.fill('needle')
      const list = window.getByRole('listbox', { name: 'Search results' })
      const selected = list.locator('[aria-selected="true"]')
      await expect(window.getByLabel('Result position')).toHaveText('1 / 80')
      await expect(selected.locator('.recent-node-text')).toHaveText(/^….+needle at the end$/s)

      const matchVisible = async () => {
        await expect
          .poll(async () =>
            selected.evaluate((element) => {
              const match = element.querySelector('.node-search-match')?.getBoundingClientRect()
              const viewport = element.closest('.node-search-results')!.getBoundingClientRect()
              return match !== undefined && match.top >= viewport.top + 11 && match.bottom <= viewport.bottom - 11
            }),
          )
          .toBe(true)
        await expect(input).toBeFocused()
        expect(await list.getByRole('option').count()).toBeLessThanOrEqual(40)
      }
      await matchVisible()
      for (const appearance of ['light', 'dark'] as const) {
        await window.evaluate((value) => globalThis.window.treeApi.setAppearance(value), appearance)
        await window.emulateMedia({ colorScheme: appearance })
        await matchVisible()
      }

      await list.hover()
      await window.mouse.wheel(0, -5000)
      await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(0)
      await window.evaluate(
        () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      )
      expect(await list.evaluate((element) => element.scrollTop)).toBe(0)
      await input.press('Space')
      await expect(input).toHaveValue('needle ')
      await window.evaluate(
        () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      )
      expect(await list.evaluate((element) => element.scrollTop)).toBe(0)
      await input.press('Backspace')
      await expect(input).toHaveValue('needle')
      await window.keyboard.press('ArrowDown')
      await expect(window.getByLabel('Result position')).toHaveText('2 / 80')
      await matchVisible()
      await window.keyboard.press('ArrowUp')
      await expect(window.getByLabel('Result position')).toHaveText('1 / 80')
      await matchVisible()

      await window.keyboard.press('ArrowUp')
      await expect(window.getByLabel('Result position')).toHaveText('80 / 80')
      await matchVisible()
      await setMainWindowBounds(app, { width: 520, height: 520 })
      await matchVisible()
      await window.keyboard.press('ArrowDown')
      await expect(window.getByLabel('Result position')).toHaveText('1 / 80')
      await matchVisible()
      await window.keyboard.press('ArrowDown')
      await expect(window.getByLabel('Result position')).toHaveText('2 / 80')
      await matchVisible()

      await input.fill('absent')
      await expect(window.getByText('No results', { exact: true })).toBeVisible()
      await input.fill('')
      await expect(window.getByLabel('Result position')).toHaveText('1 / 2')
      await window.keyboard.press('Escape')
      await expect(window.getByRole('textbox', { name: 'Node 1', exact: true })).toBeFocused()
    },
  )

  // @requirement PRODUCT.md §20.14
  test('keeps the scrolled result list in place until a refinement completes @linux', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: Array.from({ length: 21 }, (_, i) => ({ id: `n${i}`, text: `Result node ${i}`, children: [] })),
      },
      location: { currentParentId: null, selectedNodeId: 'n0' },
    })
    const { window } = await launchTree(userDataDir)
    await window.keyboard.press('Meta+f')
    const input = window.getByRole('searchbox')
    await input.fill('res')
    await expect(window.getByLabel('Result position')).toHaveText('1 / 21')
    await input.press('ArrowUp')
    await expect(window.getByLabel('Result position')).toHaveText('21 / 21')
    const popup = window.getByRole('dialog', { name: 'Search' })
    const results = window.getByRole('listbox', { name: 'Search results' })
    const last = results.locator('[data-result-id="n20"] [role="option"]')
    const scrollTop = () => results.evaluate((element) => element.scrollTop)
    const before = await popup.boundingBox()
    const beforeScroll = await scrollTop()
    const beforeRow = await last.boundingBox()
    expect(beforeScroll).toBeGreaterThan(0)
    expect(beforeRow).not.toBeNull()

    // A space does not change the effective query or replace its completed results.
    await input.press('Space')
    await expect(input).toHaveValue('res ')
    await expect(results).toHaveAttribute('aria-busy', 'false')
    expect(await scrollTop()).toBe(beforeScroll)
    await expect(last).toHaveAttribute('aria-selected', 'true')
    expect(await last.boundingBox()).toEqual(beforeRow)
    await input.press('Backspace')
    await expect(input).toHaveValue('res')
    expect(await scrollTop()).toBe(beforeScroll)

    await window.clock.install()
    await window.clock.pauseAt(Date.now() + 1000)
    await controlPostedTasksWithClock(window)

    await input.press('u')
    await expect(results).toHaveAttribute('aria-busy', 'true')

    expect(await popup.boundingBox()).toEqual(before)
    expect(await scrollTop()).toBe(beforeScroll)
    expect(await last.boundingBox()).toEqual(beforeRow)
    expect(await window.getByRole('option').count()).toBeLessThanOrEqual(40)
    await expect(window.getByLabel('Result position')).toHaveText('21 / 21')
    await input.press('ArrowUp')
    await input.press('Enter')
    await expect(input).toBeFocused()
    await expect(last).toHaveAttribute('aria-selected', 'true')
    await window.clock.resume()
    await expect(results).toHaveAttribute('aria-busy', 'false')
    await expect(window.getByLabel('Result position')).toHaveText('1 / 21')
    expect(await scrollTop()).toBe(0)
    expect(await popup.boundingBox()).toEqual(before)
  })

  // @requirement PRODUCT.md §20.14
  test(
    'keeps selection visible in every animation frame during repeated arrow scrolling',
    { tag: ['@linux', '@render'] },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: Array.from({ length: 100 }, (_, i) => ({ id: `n${i}`, text: `Result node ${i}`, children: [] })),
        },
        location: { currentParentId: null, selectedNodeId: 'n0' },
      })
      const { window } = await launchTree(userDataDir)
      const rendererErrors: string[] = []
      window.on('console', (message) => {
        if (message.type() === 'error') rendererErrors.push(message.text())
      })
      await window.keyboard.press('Meta+f')
      await window.getByRole('searchbox').fill('result')
      await expect(window.getByLabel('Result position')).toHaveText('1 / 100')

      // One appearance: the probe checks geometry, scrolling and typography, which no appearance changes.
      const session = await window.context().newCDPSession(window)
      const frames: string[] = []
      const acknowledgements: Promise<unknown>[] = []
      session.on('Page.screencastFrame', (frame: { data: string; sessionId: number }) => {
        frames.push(frame.data)
        acknowledgements.push(session.send('Page.screencastFrameAck', { sessionId: frame.sessionId }))
      })
      await session.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 })
      await window.evaluate(() => {
        const state = { active: true, count: 0, failures: [] as string[], jumps: [] as string[] }
        Object.assign(window, { searchFrameProbe: state })
        const list = () => document.querySelector('.node-search-results')
        const typography = (): string => {
          const text = list()?.querySelector('[aria-selected="true"] .recent-node-text')
          if (!text) return 'none'
          const style = getComputedStyle(text)
          return `${style.font} ${style.letterSpacing} ${text.getBoundingClientRect().height}`
        }
        const initialTypography = typography()
        // A held arrow moves the selection one result per repeat, so it may scroll by at most one result row plus
        // the popup's 12 px edge inset (RESULT_EDGE_INSET), never by a jump that places the result at an edge.
        // Each keydown measures the previous step. The final return to the first result
        // reveals the heading as well, so check its exact scroll position below.
        const rowHeight = list()?.querySelector('[aria-selected="true"]')?.getBoundingClientRect().height ?? 0
        const limit = rowHeight + 12
        if (rowHeight === 0) state.failures.push('no selected row to measure')
        let previousScroll = list()?.scrollTop ?? 0
        const checkScroll = () => {
          const scrollTop = list()?.scrollTop ?? 0
          if (state.active && Math.abs(scrollTop - previousScroll) > limit) {
            state.jumps.push(`${previousScroll} -> ${scrollTop} (limit ${limit})`)
          }
          previousScroll = scrollTop
        }
        addEventListener('keydown', checkScroll, true)
        const sample = (): void => {
          const rows = list()?.querySelectorAll('[aria-selected="true"]')
          const viewport = list()?.getBoundingClientRect()
          const row = rows?.[0]?.getBoundingClientRect()
          state.count++
          if (
            rows?.length !== 1 ||
            !row ||
            !viewport ||
            row.top < viewport.top - 1 ||
            row.bottom > viewport.bottom + 1
          ) {
            state.failures.push(
              `frame ${state.count}: selected=${rows?.length}, top=${row?.top}, bottom=${row?.bottom}`,
            )
          }
          const current = typography()
          if (current !== initialTypography) state.failures.push(`frame ${state.count}: typography ${current}`)
          if (state.active) requestAnimationFrame(sample)
        }
        requestAnimationFrame(sample)
      })

      for (const direction of ['ArrowDown', 'ArrowUp']) {
        for (let step = 0; step < 65; step++) {
          await window.keyboard.down(direction)
          // Preserve every trusted repeat and observe a rendered frame before the next one.
          await window.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
        }
        await window.keyboard.up(direction)
        await expect(window.getByLabel('Result position')).toHaveText(
          direction === 'ArrowDown' ? '66 / 100' : '1 / 100',
        )
      }
      const probe = await window.evaluate(() => {
        const state = (
          window as unknown as {
            searchFrameProbe: { active: boolean; count: number; failures: string[]; jumps: string[] }
          }
        ).searchFrameProbe
        state.active = false
        const list = document.querySelector('.node-search-results')!
        const heading = list.querySelector('.node-search-results-heading')!
        return {
          ...state,
          scroll: list.scrollTop,
          headingInset: heading.getBoundingClientRect().top - list.getBoundingClientRect().top,
        }
      })
      await session.send('Page.stopScreencast')
      // Detaching rejects an acknowledgement that is still pending.
      await Promise.all(acknowledgements)
      await session.detach()
      frames.forEach((data, index) => {
        writeFileSync(test.info().outputPath(`arrows-${index}.png`), Buffer.from(data, 'base64'))
      })

      expect(rendererErrors).toEqual([])
      expect(probe.count).toBeGreaterThan(100)
      expect(probe.failures).toEqual([])
      expect(probe.jumps).toEqual([])
      expect(probe.scroll).toBe(0)
      expect(probe.headingInset).toBeGreaterThanOrEqual(0)
      expect(frames.length).toBeGreaterThan(20)
    },
  )

  // @requirement PRODUCT.md §20.14
  test(
    'keeps every result counter column in place through repeated arrows and query changes @linux',
    { tag: '@render' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: Array.from({ length: 36 }, (_, group) => ({
            id: `p${group}`,
            text: `Project ${group}`,
            children: Array.from({ length: 4 }, (_, index) => ({
              id: `p${group}-${index}`,
              text: `Needle ${group}-${index}\n${'Wrapped detail '.repeat(index % 2 === 0 ? 12 : 1)}`,
              children: [],
            })),
          })),
        },
        location: { currentParentId: null, selectedNodeId: 'p0' },
      })
      const { app, window } = await launchTree(userDataDir)
      await setMainWindowBounds(app, { width: 700, height: 740 })
      await window.evaluate(() => globalThis.window.treeApi.setAppearance('gray'))
      await expect(window.locator('html')).toHaveAttribute('data-appearance', 'gray')
      await window.keyboard.press('Meta+f')
      const popup = window.getByRole('dialog', { name: 'Search' })
      const input = popup.getByRole('searchbox')
      const list = popup.getByRole('listbox', { name: 'Search results' })
      const position = popup.getByLabel('Result position')
      await input.fill('Needle')
      await expect(position).toHaveText('1 / 144')
      // Fixed columns: the counter box, the position's units digit, the separator and the total's leading digit.
      const counterGeometry = () =>
        position.evaluate((counter) => {
          const characterX = (node: Node, offset: number) => {
            const range = document.createRange()
            range.setStart(node, offset)
            range.setEnd(node, offset + 1)
            return range.getBoundingClientRect().x
          }
          const { x, y, width, height } = counter.getBoundingClientRect()
          const [index, separator, total] = Array.from(counter.childNodes)
          const indexText = index!.firstChild!
          return {
            label: counter.textContent,
            geometry: {
              x,
              y,
              width,
              height,
              unitsDigit: characterX(indexText, indexText.textContent!.length - 1),
              separator: characterX(separator!, separator!.textContent!.indexOf('/')),
              totalStart: characterX(total!.firstChild!, 0),
            },
          }
        })
      const initial = await counterGeometry()
      expect(initial.label).toBe('1 / 144')
      // Text ranges can differ by one 1/64 px layout unit between glyphs; anything visible is a movement.
      const offset = (geometry: typeof initial.geometry) =>
        Math.max(
          ...Object.entries(geometry).map(([key, value]) =>
            Math.abs(value - initial.geometry[key as keyof typeof geometry]),
          ),
        )

      for (const direction of ['ArrowDown', 'ArrowUp']) {
        const samples = []
        for (let step = 0; step < 24; step++) {
          await window.keyboard.down(direction)
          samples.push(await counterGeometry())
        }
        await window.keyboard.up(direction)

        const labels = samples.map(({ label }) => label)
        expect(labels).toContain('10 / 144')
        expect(labels).toContain('9 / 144')
        expect(labels.filter((label) => label === '5 / 144')).toHaveLength(1)
        const moved = samples.find(({ geometry }) => offset(geometry) > 0.1)
        expect.soft(moved?.geometry, moved?.label).toBeUndefined()
        if (direction === 'ArrowDown') expect(await list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
      }

      await expect(position).toHaveText('1 / 144')
      // The 180-node document reserves three digits, so totals with fewer digits leave every column in place.
      for (const [query, label] of [
        ['-0', '1 / 36'],
        ['35-0', '1 / 1'],
        ['Needle', '1 / 144'],
      ] as const) {
        await input.fill(query)
        await expect(position).toHaveText(label)
        await expect(list).toHaveAttribute('aria-busy', 'false')
        expect.soft(offset((await counterGeometry()).geometry), query).toBeLessThanOrEqual(0.1)
      }
      await expect(input).toBeFocused()
      expect(await list.evaluate((element) => element.scrollTop)).toBe(0)
    },
  )

  // @requirement PRODUCT.md §20.14
  test('keeps the popup and input stationary while refining queries and avoids contradictory feedback @linux', async ({
    userDataDir,
  }) => {
    seedDocument(userDataDir, {
      document: {
        roots: Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, text: `Alpha ${i} #p${i}`, children: [] })),
      },
      location: { currentParentId: null, selectedNodeId: 'n0' },
    })
    const { window } = await launchTree(userDataDir)
    await window.keyboard.press('Meta+f')
    const popup = window.getByRole('dialog', { name: 'Search' })
    const input = popup.getByRole('searchbox')
    const initialPopup = (await popup.boundingBox())!
    const initialInput = await input.boundingBox()
    await window.evaluate(() => {
      const popup = document.querySelector('.global-search-popup')!
      const input = popup.querySelector('input')!
      const probe = { flashes: 0, lostFocus: false, detached: false, frames: 0, active: true }
      const sample = () => {
        if (!probe.active) return
        probe.frames++
        if (popup.textContent?.includes('Searching…')) probe.flashes++
        probe.lostFocus ||= document.activeElement !== input
        probe.detached ||= !input.isConnected || !popup.isConnected
        requestAnimationFrame(sample)
      }
      requestAnimationFrame(sample)
      Object.assign(window, { globalSearchFeedbackProbe: probe })
    })
    const fillAndSample = async (query: string) => {
      await input.fill(query)
      // Fast queries can finish before the next frame, especially in a hidden window. Let the
      // running probe observe at least one frame for this query before moving to the next one.
      await window.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
    }
    const viewportHeight = await window.evaluate(() => innerHeight)
    expect(Math.abs(initialPopup.y - viewportHeight * 0.08)).toBeLessThanOrEqual(1)

    for (const query of ['al', 'Alpha', 'Alpha 11', 'missing', '#p', '#p1', '']) {
      await fillAndSample(query)
      await expect(popup.getByText('Searching…', { exact: true })).toHaveCount(0)
      const box = (await popup.boundingBox())!
      expect
        .soft({ x: box.x, y: box.y, width: box.width }, query)
        .toEqual({ x: initialPopup.x, y: initialPopup.y, width: initialPopup.width })
      expect.soft(await input.boundingBox(), query).toEqual(initialInput)
      if (query === '#p') {
        await expect(popup.getByLabel('Result position')).toHaveText('1 / 12')
        await expect.soft(popup.getByText('No results', { exact: true })).toHaveCount(0)
      }
      if (query === '#p1') {
        await expect(popup.getByText('Results', { exact: true })).toBeVisible()
        await expect(popup.locator('[aria-selected="true"]')).toHaveCount(1)
        await expect(popup.getByText('↑↓ Select ↵ Open Esc Close')).toBeVisible()
        await expect(input).toHaveValue('#p1')
        await expect(popup.getByLabel('Result position')).toHaveText('1 / 3')
      }
    }
    await fillAndSample('Alpha')
    await expect(popup.getByLabel('Result position')).toHaveText('1 / 12')
    expect(await popup.getByRole('option').count()).toBeLessThanOrEqual(40)
    const manyHeight = (await popup.boundingBox())!.height
    await fillAndSample('Alpha 11')
    await expect(popup.getByRole('option')).toHaveCount(1)
    expect((await popup.boundingBox())!.height).toBeLessThan(manyHeight)
    const probe = await window.evaluate(() => {
      const probe = (
        window as unknown as {
          globalSearchFeedbackProbe: {
            flashes: number
            lostFocus: boolean
            detached: boolean
            frames: number
            active: boolean
          }
        }
      ).globalSearchFeedbackProbe
      probe.active = false
      return probe
    })
    expect(probe.frames).toBeGreaterThan(0)
    expect(probe.flashes).toBe(0)
    expect(probe.lostFocus).toBe(false)
    expect(probe.detached).toBe(false)
  })
})

test.describe('Opened results', () => {
  async function visitSearch(window: Page, result: string): Promise<void> {
    await window.keyboard.press('Meta+f')
    const popup = window.getByRole('dialog', { name: 'Search', exact: true })
    if (result !== 'Top level') await popup.getByRole('searchbox').fill(result)
    await popup.getByRole('option', { name: result, exact: true }).click()
  }

  // @requirement PRODUCT.md §20.14
  test(
    'keeps the scroll position for a result inside the viewport and scrolls to one outside it',
    { tag: ['@linux', '@render'] },
    async ({ userDataDir }) => {
      const children = Array.from({ length: 150 }, (_, i) => ({ id: `r${i}`, text: `Search row ${i}`, children: [] }))
      seedDocument(userDataDir, {
        document: { roots: [{ id: 'a', text: 'Parent', children }] },
        location: { currentParentId: 'a', selectedNodeId: 'r0' },
      })
      const { window } = await launchTree(userDataDir, { vimPreference: false })
      const viewport = window.locator('.scroll-viewport')
      const scrollTop = () => viewport.evaluate((element) => element.scrollTop)
      await viewport.evaluate((element) => (element.scrollTop = 1400))
      await expect(window.locator('[data-node-id="r60"]')).toBeInViewport({ ratio: 1 })
      const original = await scrollTop()

      await visitSearch(window, 'Search row 60')

      await expect(window.locator('[data-node-id="r60"] .node-input')).toBeFocused()
      expect(await scrollTop()).toBe(original)

      await visitSearch(window, 'Search row 61')

      await expect(window.locator('[data-node-id="r61"] .node-input')).toBeFocused()
      expect(await scrollTop()).toBe(original)

      await visitSearch(window, 'Search row 149')

      await expect(window.locator('[data-node-id="r149"]')).toBeInViewport({ ratio: 1 })
      expect(await scrollTop()).toBeGreaterThan(original)
    },
  )
})
