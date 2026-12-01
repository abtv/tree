// @editing-modes: independent
import { expect, launchTree, seedDocument, setCursor, test } from './fixtures'

// A Tree editor holds the same collapsed caret in Vim Insert as in standard editing, so the pinned input does not differ
// by editing mode. agenda-scroll-rendering.spec.ts keeps both modes for Agenda, whose Vim selection is a Normal range.
test.describe('Tree scroll rendering', () => {
  // The Electron renderer presents each scroll offset before the scroll event that commits the next row window.
  // @requirement PRODUCT.md §20.1
  test(
    'keeps painted rows before delivery and fills each committed viewport without losing the pinned input',
    { tag: '@render' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: Array.from({ length: 9000 }, (_, index) => ({
            id: `row-${index}`,
            text: `Synthetic item ${index} with readable scroll content`,
            children: [],
          })),
        },
        location: { currentParentId: null, selectedNodeId: 'row-0' },
      })
      const { window } = await launchTree(userDataDir)

      const editor = window.getByRole('textbox', { name: 'Node 1', exact: true })
      await editor.focus()
      await setCursor(editor, 3)

      const samples = await window.evaluate(async () => {
        const viewport = document.querySelector<HTMLElement>('.scroll-viewport')!
        const active = document.activeElement
        const input = active as HTMLTextAreaElement
        const caret = [input.selectionStart, input.selectionEnd]
        const selected = document.querySelector('.node-row:has(.node-focus-marker)')!
        const samples: {
          visible: number
          coverage: number
          expected: number
          focused: boolean
          caret: boolean
          mounted: number
        }[] = []
        const pendingVisible: number[] = []
        const visibleRows = () => {
          const bounds = viewport.getBoundingClientRect()
          return [...document.querySelectorAll<HTMLElement>('.node-row')]
            .map((row) => row.getBoundingClientRect())
            .filter((rect) => rect.bottom > bounds.top && rect.top < bounds.bottom)
        }

        for (const fraction of [0.5, 0.9, 0.15, 0.6, 1, 0]) {
          await new Promise<void>((resolve) => {
            document.addEventListener(
              'scroll',
              (event) => {
                if (event.target !== viewport) return
                const bounds = viewport.getBoundingClientRect()
                const list = document.querySelector('.node-list')!.getBoundingClientRect()
                const visible = visibleRows()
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
                  coverage,
                  expected: Math.min(bounds.bottom, list.bottom) - Math.max(bounds.top, list.top),
                  focused: document.activeElement === active && selected.isConnected,
                  caret: input.selectionStart === caret[0] && input.selectionEnd === caret[1],
                  mounted: document.querySelectorAll('.node-row').length,
                })
                resolve()
              },
              { capture: true, once: true },
            )
            viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) * fraction
            pendingVisible.push(visibleRows().length)
          })
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
        }
        return { samples, pendingVisible }
      })

      expect(samples.samples).toHaveLength(6)
      for (const visible of samples.pendingVisible) expect(visible).toBeGreaterThan(5)
      for (const sample of samples.samples) {
        expect(sample.visible).toBeGreaterThan(5)
        expect(sample.coverage).toBeGreaterThanOrEqual(sample.expected - 1)
        expect(sample.focused).toBe(true)
        expect(sample.caret).toBe(true)
        expect(sample.mounted).toBeLessThan(100)
      }
    },
  )
})
