// @editing-modes: both
import {
  describeForEachEditingMode,
  expect,
  launchTree,
  seedDocument,
  setAgendaToday,
  setMainWindowContentSize,
  test,
} from './fixtures'

describeForEachEditingMode('Agenda scroll rendering', ({ mode }) => {
  // @requirement PRODUCT.md §23.4
  // @requirement PRODUCT.md §23.6
  test(
    'keeps entries, separators and headings on the same viewport boundary as Tree',
    { tag: '@render' },
    async ({ userDataDir }) => {
      const children = Array.from({ length: 80 }, (_, index) => {
        const date = new Date(Date.UTC(2026, 9, 8 + Math.floor(index / 20))).toISOString().slice(0, 10)
        return { id: `item-${index}`, text: `Note ${index} ${date}`, children: [] }
      })
      seedDocument(userDataDir, {
        document: { roots: [{ id: 'root', text: 'Synthetic calendar', children }] },
        location: { currentParentId: 'root', selectedNodeId: 'item-0' },
      })
      const { app, window } = await launchTree(userDataDir)
      await setMainWindowContentSize(app, { width: 680, height: 620 })
      await setAgendaToday(window)
      if (mode === 'vim') await window.keyboard.press('Escape')
      const down = mode === 'vim' ? 'j' : 'ArrowDown'
      for (let step = 0; step < 30; step++) await window.keyboard.press(down)
      await window.evaluate(
        () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      )
      // Moving down, a reveal stops the bottom of its revealed rectangle on the bottom context boundary.
      // Tree Vim j/k reveal the destination text line (§20.8); other Tree commands and every single-line
      // Agenda row reveal the whole row (§23.6).
      const treeBoundary = await window
        .getByRole('textbox', { name: 'Node 31', exact: true })
        .evaluate((input, revealsLine) => {
          if (!revealsLine) return input.closest('.node-row')!.getBoundingClientRect().bottom
          const style = getComputedStyle(input)
          return input.getBoundingClientRect().bottom - Number.parseFloat(style.paddingBottom)
        }, mode === 'vim')

      await window.keyboard.press('Meta+p')
      await window.getByRole('textbox', { name: 'Agenda node item-0', exact: true }).click()
      const initialScroll = await window.locator('.scroll-viewport').evaluate((element) => element.scrollTop)
      const samples: { kind: string; bottom: number }[] = []
      for (let step = 0; step < 44; step++) {
        await window.keyboard.press(down)
        await window.evaluate(
          () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
        )
        const sample = await window.evaluate((initialScroll) => {
          const viewport = document.querySelector('.scroll-viewport')!
          if (viewport.scrollTop < initialScroll + 100) return undefined
          const row = document.querySelector<HTMLElement>('.agenda-row[aria-selected="true"]')!
          return { kind: row.dataset.agendaKey!.split(':')[0]!, bottom: row.getBoundingClientRect().bottom }
        }, initialScroll)
        if (sample !== undefined) samples.push(sample)
      }

      expect(new Set(samples.map((sample) => sample.kind))).toEqual(new Set(['node', 'separator', 'day', 'path']))
      for (const sample of samples) expect(Math.abs(sample.bottom - treeBoundary)).toBeLessThan(1)
    },
  )

  // The pinned selection differs by mode: a Vim block range or a collapsed standard caret.
  // @requirement PRODUCT.md §23.6
  test(
    'populates the viewport before a scroll event finishes without moving the pinned caret',
    {
      tag: '@render',
    },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: Array.from({ length: 1200 }, (_, index) => ({
            id: `dated-${index}`,
            text: `2026-10-08 Item ${index} Synthetic scroll rendering details`,
            children: [],
          })),
        },
        location: { currentParentId: null, selectedNodeId: 'dated-0' },
      })
      const { window } = await launchTree(userDataDir)

      await setAgendaToday(window)
      await window.keyboard.press('Meta+p')
      await window.keyboard.press('Escape')
      await window.keyboard.press(mode === 'vim' ? 'j' : 'ArrowDown')

      await expect(window.locator('.agenda-row[aria-selected="true"]')).toHaveAttribute('data-node-id', 'dated-0')

      await window.keyboard.press('ArrowRight')

      const samples = await window.evaluate(async () => {
        const viewport = document.querySelector<HTMLElement>('.scroll-viewport')!
        const selected = document.querySelector<HTMLElement>('.agenda-row[aria-selected="true"]')!
        const active = document.activeElement
        const selection = getSelection()
        const anchorNode = selection?.anchorNode
        const anchorOffset = selection?.anchorOffset
        const focusNode = selection?.focusNode
        const focusOffset = selection?.focusOffset
        const samples: {
          visible: number
          coverage: number
          expectedCoverage: number
          focused: boolean
          caret: boolean
          mounted: number
        }[] = []
        const pendingVisible: number[] = []
        for (const fraction of [0.5, 0.8, 0.15, 0.6, 1, 0]) {
          await new Promise<void>((resolve) => {
            document.addEventListener(
              'scroll',
              (event) => {
                if (event.target !== viewport) return
                const bounds = viewport.getBoundingClientRect()
                const listBounds = document.querySelector('.agenda-list')!.getBoundingClientRect()
                const rows = [...document.querySelectorAll<HTMLElement>('.agenda-row')]
                const visible = [...document.querySelectorAll<HTMLElement>('.agenda-entry')]
                  .map((row) => row.getBoundingClientRect())
                  .filter((rect) => rect.bottom > bounds.top && rect.top < bounds.bottom)
                const selection = getSelection()
                let coveredUntil = bounds.top
                let coverage = 0
                for (const rect of visible.toSorted((a, b) => a.top - b.top)) {
                  const start = Math.max(bounds.top, rect.top, coveredUntil)
                  const end = Math.min(bounds.bottom, rect.bottom)
                  coverage += Math.max(0, end - start)
                  coveredUntil = Math.max(coveredUntil, end)
                }
                samples.push({
                  visible: visible.length,
                  expectedCoverage: Math.min(bounds.bottom, listBounds.bottom) - Math.max(bounds.top, listBounds.top),
                  coverage,
                  focused: document.activeElement === active && selected.isConnected,
                  caret:
                    selection?.anchorNode === anchorNode &&
                    selection?.anchorOffset === anchorOffset &&
                    selection?.focusNode === focusNode &&
                    selection?.focusOffset === focusOffset,
                  mounted: rows.length,
                })
                resolve()
              },
              { capture: true, once: true },
            )
            viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) * fraction
            // The compositor may present this scroll offset before delivering the scroll event.
            // Keep the last painted window present until its replacement can commit.
            const bounds = viewport.getBoundingClientRect()
            pendingVisible.push(
              [...document.querySelectorAll<HTMLElement>('.agenda-row')].filter((row) => {
                const rect = row.getBoundingClientRect()
                return rect.bottom > bounds.top && rect.top < bounds.bottom
              }).length,
            )
          })
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
        }
        return { samples, pendingVisible }
      })

      for (const visible of samples.pendingVisible) expect(visible).toBeGreaterThan(5)
      for (const sample of samples.samples) {
        expect(sample.visible).toBeGreaterThan(5)
        expect(sample.coverage).toBeGreaterThanOrEqual(sample.expectedCoverage - 1)
        expect(sample.focused).toBe(true)
        expect(sample.caret).toBe(true)
        expect(sample.mounted).toBeLessThan(100)
      }
    },
  )
})
