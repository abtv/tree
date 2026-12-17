// @editing-modes: both
import type { Locator } from '@playwright/test'
import {
  describeForEachEditingMode,
  expect,
  launchTree,
  pasteForScreenshot,
  seedDocument,
  setCursor,
  test,
  unlockSystemClipboard,
  writeClipboardImageSized,
} from './fixtures'

async function highlight(row: Locator) {
  return row.evaluate((element) => {
    const style = getComputedStyle(element, '::after')
    const bounds = element.getBoundingClientRect()
    const viewport = element.closest('.scroll-viewport')!
    const list = viewport.getBoundingClientRect()
    return {
      content: style.content,
      left: bounds.left + Number.parseFloat(style.left),
      right: bounds.left + Number.parseFloat(style.left) + Number.parseFloat(style.width),
      height: Number.parseFloat(style.height),
      top: Number.parseFloat(style.top),
      rowHeight: bounds.height,
      listLeft: list.left,
      listRight: list.left + viewport.clientWidth,
    }
  })
}

async function expectTextLine(row: Locator): Promise<void> {
  await expect
    .poll(async () => {
      const actual = await highlight(row)
      return actual.height
    })
    .toBe(20)
  const actual = await highlight(row)

  expect(Math.abs(actual.left - actual.listLeft)).toBeLessThan(1)
  expect(Math.abs(actual.right - actual.listRight)).toBeLessThan(1)
  expect(actual.rowHeight).toBeGreaterThan(actual.height)
}

async function expectImageFrame(row: Locator): Promise<void> {
  const image = await row.locator('.attachment-image').boundingBox()
  const bounds = await row.boundingBox()
  // The approved image caret has a 2px outline outside a 2px gap.
  await expect.poll(async () => (await highlight(row)).top).toBe(image!.y - bounds!.y - 4)
  const actual = await highlight(row)

  expect(actual.content).toBe('""')
  expect(Math.abs(actual.left - actual.listLeft)).toBeLessThan(1)
  expect(Math.abs(actual.right - actual.listRight)).toBeLessThan(1)
  expect(actual.height).toBe(image!.height + 8)
}

// Both modes assert Escape, the Normal block or Visual against standard editing; resizing the Electron window and the
// committed baselines keep these in Electron.
describeForEachEditingMode('active row', ({ mode, screenshotName }) => {
  // @requirement PRODUCT.md §2.1
  test(
    'highlights only the active full-width row through focus, wrapping and selection',
    { tag: '@render' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            {
              id: 'parent',
              text: 'Parent',
              children: [
                {
                  id: 'child',
                  text: 'A wrapped child with enough synthetic text to span several lines. '.repeat(5),
                  children: [],
                },
              ],
            },
            { id: 'other', text: 'Other branch', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'parent' },
      })
      const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
      const parent = window.locator('[data-node-id="parent"]')
      const other = window.locator('[data-node-id="other"]')

      await expectTextLine(parent)
      expect((await highlight(parent)).top).toBe(0)

      for (const appearance of ['light', 'dark'] as const) {
        await window.emulateMedia({ colorScheme: appearance })

        await expect(window.locator('.node-list')).toHaveScreenshot(
          screenshotName(`active-single-line-${appearance}.png`),
          { threshold: 0.02 },
        )
      }

      await other.hover()

      expect((await highlight(other)).content).toBe('none')

      await parent.locator('.node-disclosure-triangle').click()
      const child = window.locator('[data-node-id="child"]')

      await child.locator('.node-input').click()

      await expectTextLine(child)
      expect((await highlight(parent)).content).toBe('none')
      expect((await highlight(other)).content).toBe('none')
      await expect(other.locator('.node-input')).toHaveCSS('opacity', '1')
      const input = child.locator('.node-input')
      if (mode === 'vim') {
        await setCursor(input, 0)
        await window.keyboard.press('j')
      } else await input.click({ position: { x: 40, y: 30 } })
      await expect.poll(async () => (await highlight(child)).top).toBe(20)

      for (const appearance of ['light', 'dark'] as const) {
        await window.emulateMedia({ colorScheme: appearance })

        await expect(window.locator('.node-list')).toHaveScreenshot(screenshotName(`active-row-${appearance}.png`), {
          threshold: 0.02,
        })
      }
      await window.keyboard.press('Meta+a')
      await expectTextLine(child)
      expect(
        await input.evaluate((element) =>
          element instanceof HTMLTextAreaElement
            ? element.selectionEnd - element.selectionStart
            : document.getSelection()!.toString().length,
        ),
      ).toBe(
        await input.evaluate((element) =>
          element instanceof HTMLTextAreaElement ? element.value.length : element.textContent!.length,
        ),
      )
      await window.locator('.always-on-top-toggle').focus()

      expect((await highlight(child)).content).toBe('none')

      await other.locator('.node-input').focus()

      await expectTextLine(other)
      expect((await highlight(child)).content).toBe('none')

      if (mode === 'vim') {
        await window.keyboard.press('Escape')
        await window.keyboard.press('V')

        await expect(other).toHaveClass(/node-row-visual-selected/)
        expect((await highlight(other)).content).toBe('none')

        await window.keyboard.press('Escape')

        await expectTextLine(other)
      }
    },
  )
})

// These assertions do not depend on an editing-mode difference, so they run once in Vim Insert or Normal mode.
// Keep the Mac emoji fallback font in this check. active-line.browser.test.tsx covers renderer-only line changes.
test.describe('active row (one editing mode)', { tag: '@render' }, () => {
  // Vim Insert covers the standard-editing caret; Normal adds the block caret on the same lines.
  test('keeps line feedback aligned with intact emoji at soft-wrap boundaries', async ({ userDataDir }) => {
    const entries = ['😀', '👩‍💻'].flatMap((emoji, group) =>
      Array.from({ length: 41 }, (_, index) => ({
        id: `emoji-${group}-${index}`,
        text: `${'A'.repeat(61 + index)}${emoji}${'B'.repeat(150)}`,
        children: [],
      })),
    )
    seedDocument(userDataDir, {
      document: { roots: entries },
      location: { currentParentId: null, selectedNodeId: entries[0]!.id },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'insert' })

    for (const state of ['insert', 'normal']) {
      if (state === 'normal') await window.keyboard.press('Escape')
      const lines = new Map<string, Set<number>>()

      for (const entry of entries) {
        const row = window.locator(`.node-row[data-node-id="${entry.id}"]`)
        const input = row.locator('textarea.node-input')
        const offset = entry.text.indexOf(entry.id.startsWith('emoji-0') ? '😀' : '👩‍💻')
        // Let the editor commit its focus change before placing the selection.
        await input.focus()
        const expected = await input.evaluate((element, offset) => {
          const field = element as HTMLTextAreaElement
          field.focus()
          field.setSelectionRange(offset, offset)

          const style = getComputedStyle(element)
          const mirror = document.createElement('div')
          for (const property of [
            'font-family',
            'font-size',
            'font-weight',
            'font-style',
            'font-variant',
            'font-stretch',
            'line-height',
            'letter-spacing',
            'word-spacing',
            'padding',
            'border',
            'box-sizing',
            'word-break',
            'overflow-wrap',
            'tab-size',
            'text-indent',
          ])
            mirror.style.setProperty(property, style.getPropertyValue(property))
          Object.assign(mirror.style, {
            position: 'fixed',
            visibility: 'hidden',
            whiteSpace: 'pre-wrap',
            width: `${element.getBoundingClientRect().width}px`,
          })
          const text = document.createTextNode(field.value)
          mirror.append(text)
          document.body.append(mirror)
          const range = document.createRange()
          range.setStart(text, offset)
          range.setEnd(text, offset + (text.data.startsWith('😀', offset) ? 2 : 5))
          const top = Math.round((range.getClientRects()[0]!.top - mirror.getBoundingClientRect().top) / 20) * 20
          range.detach()
          mirror.remove()
          return top
        }, offset)
        const group = entry.id.split('-')[1]!
        const positions = lines.get(group) ?? new Set<number>()
        positions.add(expected)
        lines.set(group, positions)

        // The active line follows the browser's selectionchange event. Poll at frame cadence first.
        await expect
          .poll(async () => (await highlight(row)).top, {
            intervals: [16, 32, 100, 250],
            message: `${state}: ${entry.id}`,
          })
          .toBe(expected)
      }

      expect([...lines.values()].every((positions) => positions.size > 1)).toBe(true)
    }
  })
})

test.describe('Active visual line in Vim', () => {
  test(
    'follows decorated multiline text through image entry and resize',
    { tag: ['@boundary', '@render', '@native-clipboard'] },
    async ({ userDataDir }) => {
      const text = `https://ab ${'Wrapped shared text. '.repeat(20)}2026-10-09`
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'wrapped', text, links: [{ start: 0, end: 10, url: 'https://ab' }], children: [] },
            { id: 'other', text: 'Other', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'wrapped' },
      })
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
      // The solid image has no text. Keep recognition timing out of the caret snapshots.
      await app.evaluate(() => {
        globalThis.__treeIpc.wrap('tree:image-to-text', () => [])
      })
      const treeRow = window.locator('.node-row[data-node-id="wrapped"]')
      const editor = treeRow.locator('.node-input')
      await expect(editor).toHaveAttribute('contenteditable', 'true')
      await window.keyboard.press('j')

      await expectTextLine(treeRow)
      await expect.poll(async () => (await highlight(treeRow)).top).toBe(20)

      await writeClipboardImageSized(app, 160, 100)
      await window.keyboard.press('Meta+v')
      await expect(treeRow.locator('.attachment-button')).toBeVisible()
      await window.keyboard.press('$')
      await window.keyboard.press('l')

      await expect(editor).toHaveClass(/node-input-image-caret/)
      await expectImageFrame(treeRow)

      await window.keyboard.press('h')

      await expectTextLine(treeRow)

      expect((await highlight(window.locator('.node-row[data-node-id="other"]'))).content).toBe('none')

      await window.setViewportSize({ width: 700, height: 700 })

      await expectTextLine(treeRow)
    },
  )
})

describeForEachEditingMode('image-only active row', ({ mode, screenshotName }) => {
  // @requirement PRODUCT.md §2.1
  test(
    'keeps the image at the row top until its empty editor opens',
    { tag: ['@boundary', '@render', '@clipboard-pixels'] },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'image', text: '', children: [{ id: 'child', text: 'Image child', children: [] }] },
            { id: 'neighbor', text: '📥 Neighbor', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'image' },
      })
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
      const row = window.locator('.node-row[data-node-id="image"]')
      const input = row.locator('.node-input')
      const neighbor = window.locator('.node-row[data-node-id="neighbor"] .node-input')
      // The solid image has no text. Keep the recognition indicator out of the layout snapshot.
      await app.evaluate(() => {
        globalThis.__treeIpc.wrap('tree:image-to-text', () => [])
      })
      await writeClipboardImageSized(app, 160, 100)
      await pasteForScreenshot(window)
      await expect(row.locator('.attachment-image')).toBeVisible()
      unlockSystemClipboard()
      await expect(row.locator('.attachment-button')).not.toHaveAttribute('data-recognition-incomplete', 'true')

      await neighbor.focus()
      const imageTop = () =>
        row.evaluate(
          (element) =>
            element.querySelector('.attachment-image')!.getBoundingClientRect().top -
            element.getBoundingClientRect().top,
        )

      await expect.poll(imageTop).toBe(0)

      await input.focus()
      if (mode === 'vim') {
        await expectImageFrame(row)
        await expect.poll(imageTop).toBe(0)
      } else {
        await expectTextLine(row)
        await expect.poll(imageTop).toBe(26)
      }

      for (const appearance of ['light', 'dark'] as const) {
        await window.emulateMedia({ colorScheme: appearance })
        await expect(window.locator('.scroll-viewport')).toHaveScreenshot(
          screenshotName(`image-only-frame-${appearance}.png`),
          {
            threshold: 0.02,
          },
        )
      }

      if (mode === 'vim') {
        await window.keyboard.press('i')

        await expectTextLine(row)
        await expect.poll(imageTop).toBe(26)

        await window.keyboard.press('Escape')

        await expectImageFrame(row)
        await expect.poll(imageTop).toBe(0)
      }
    },
  )
})
