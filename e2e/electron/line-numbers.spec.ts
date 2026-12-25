// @editing-modes: both
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import {
  closeApp,
  describeForEachEditingMode,
  expect,
  fireIdleSave,
  launchTree,
  node,
  pressShifted,
  readPersisted,
  seedDocument,
  setCursor,
  setMainWindowBounds,
  test,
} from './fixtures'

// Only compact Vim releases the number column. Observe real scroll events and document writes.
// @requirement PRODUCT.md §2.1.1
test(
  'hiding numbers at the bottom of a compact Vim window does not save reflow',
  { tag: '@boundary' },
  async ({ userDataDir }) => {
    const roots = Array.from({ length: 40 }, (_, i) => ({ id: `row-${i}`, text: 'x'.repeat(20 + i), children: [] }))
    seedDocument(userDataDir, {
      document: { roots },
      location: { currentParentId: null, selectedNodeId: 'row-0' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await setMainWindowBounds(app, { width: 320, height: 320 })
    await expect.poll(() => window.evaluate(() => innerWidth)).toBe(320)
    await window.clock.install()
    await window.keyboard.press('Control+l')
    await expect(window.locator('.line-number')).toHaveCount(roots.length)
    const viewport = window.locator('.scroll-viewport')
    const scrollTop = () => viewport.evaluate((element) => element.scrollTop)
    const nextScroll = () =>
      viewport.evaluateHandle((element) => ({
        done: new Promise<void>((resolve) => element.addEventListener('scroll', () => resolve(), { once: true })),
      }))
    const navigation = await nextScroll()
    await pressShifted(window, 'G')
    await expect(node(window, roots.length)).toBeFocused()
    await navigation.evaluate((event) => event.done)
    await expect.poll(scrollTop).toBeGreaterThan(0)
    const before = await scrollTop()
    await fireIdleSave(window)
    await window.evaluate(() => globalThis.window.treeApi.load())
    const saves = await app.evaluateHandle(() => {
      const probe = { count: 0 }
      globalThis.__treeIpc.wrap('tree:save', (save, ...args) => {
        probe.count++
        return save(...args)
      })
      return probe
    })

    const reflow = await nextScroll()
    await window.keyboard.press('Control+l')
    await expect(window.locator('.line-number')).toHaveCount(0)
    await expect.poll(scrollTop).toBeLessThan(before)
    await reflow.evaluate((event) => event.done)
    await fireIdleSave(window)
    await window.evaluate(() => globalThis.window.treeApi.load())

    expect(await saves.evaluate((probe) => probe.count)).toBe(0)

    const after = await scrollTop()
    const wheel = await nextScroll()
    await window.mouse.move(150, 150)
    await window.mouse.wheel(0, -100)
    await expect.poll(scrollTop).toBeLessThan(after)
    await wheel.evaluate((event) => event.done)
    await fireIdleSave(window)
    await window.evaluate(() => globalThis.window.treeApi.load())

    expect(await saves.evaluate((probe) => probe.count)).toBe(1)
  },
)

// The full-width layout, saved preference and command panel toggle are shared across modes.
describeForEachEditingMode('line numbers', ({ mode, screenshotName }) => {
  if (mode !== 'standard') return
  // @requirement PRODUCT.md §2.1
  // @requirement PRODUCT.md §2.1.1
  // @requirement PRODUCT.md §20.2.28
  test(
    'toggles through Control+L and the command panel, preserving selection and saved preference',
    {
      tag: ['@boundary', '@render'],
    },
    async ({ userDataDir }) => {
      const date = '2026-10-08'
      seedDocument(userDataDir, {
        document: {
          roots: [
            {
              id: 'parent',
              text: 'A synthetic project with a wrapped description. '.repeat(7),
              children: [{ id: 'child', text: `${date} Review the draft`, children: [] }],
            },
            { id: 'second', text: `${date} Send the draft`, children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'parent' },
      })
      const original = readPersisted(userDataDir).document
      const first = await launchTree(userDataDir)
      const { window } = first
      const editor = node(window, 1)
      await editor.focus()
      await setCursor(editor, 4)
      const selection = () =>
        editor.evaluate((element) => {
          const input = element as HTMLTextAreaElement
          return [input.selectionStart, input.selectionEnd]
        })
      const before = await selection()
      const beforeNumbers = await outlineGeometry(window)
      await window.clock.install()

      await window.keyboard.press('Control+l')

      await expect(window.locator('.line-number')).toHaveText(['1', '2'])
      await expect(editor).toBeFocused()
      expect(await selection()).toEqual(before)
      expect(await outlineGeometry(window)).toEqual(beforeNumbers)
      await expect(() =>
        expect(JSON.parse(readFileSync(join(userDataDir, 'data', 'line-numbers.json'), 'utf8'))).toBe(true),
      ).toPass({ timeout: 10_000 })

      await window.getByRole('button', { name: 'Expand node 1', exact: true }).click()

      await expect(window.locator('.line-number')).toHaveText(['1', '2', '3'])
      await expectCompactNumbering(window)

      await expect(window.locator('.node-list')).toHaveScreenshot(screenshotName('line-numbers-tree-light.png'))
      await window.evaluate(() => globalThis.window.treeApi.setAppearance('dark'))
      await window.emulateMedia({ colorScheme: 'dark' })
      await expect(window.locator('.node-list')).toHaveScreenshot(screenshotName('line-numbers-tree-dark.png'))
      await editor.focus()
      const expandedGeometry = await outlineGeometry(window)
      await window.keyboard.press('Control+l')

      await expect(window.locator('.line-number')).toHaveCount(0)
      expect(await outlineGeometry(window)).toEqual(expandedGeometry)

      await window.keyboard.press('Control+l')
      await fireIdleSave(window)
      await window.evaluate(() => globalThis.window.treeApi.load())

      expect(readPersisted(userDataDir).document).toEqual(original)

      await closeApp(first.app)
      const second = await launchTree(userDataDir)

      await expect(second.window.locator('.line-number')).not.toHaveCount(0)

      await node(second.window, 1).focus()
      await second.window.keyboard.press('Meta+Shift+p')
      await second.window.getByRole('combobox', { name: 'Command' }).fill('toggle-line-numbers')

      await expect(second.window.locator('#command-toggle-line-numbers .command-state')).toHaveText('✓')
      await expect(second.window.locator('#command-toggle-line-numbers .command-shortcut')).toHaveText('⌃L')

      await second.window.keyboard.press('Enter')

      await expect(second.window.locator('.line-number')).toHaveCount(0)
      await expect(node(second.window, 1)).toBeFocused()
      await expect.poll(() => second.window.evaluate(() => globalThis.window.treeApi.getLineNumbers())).toBe(false)

      await closeApp(second.app)
      const third = await launchTree(userDataDir)

      await expect(third.window.locator('.line-number')).toHaveCount(0)
    },
  )
})

// The compact window uses the desktop font and the native frame. Only Vim can
// release the number column because standard editing keeps its drag handle there.
describeForEachEditingMode('compact desktop layout', ({ mode, screenshotName }) => {
  // @requirement PRODUCT.md §2.1.1
  test(
    'fits the number column to the editing mode at 400 points and below',
    { tag: '@render' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        version: 7,
        document: {
          roots: [
            { id: 'first', text: 'Add a focus mode for small windows', children: [] },
            { id: 'second', text: 'Color themes', children: [{ id: 'child', text: 'Choose a color', children: [] }] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'first' },
        view: { expandedIds: ['second'] },
      })
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal', appearance: 'light' })
      const editor = node(window, 1)
      const position = () => editor.evaluate((field) => (field as HTMLTextAreaElement).selectionStart)
      const geometry = () =>
        window.evaluate(() => {
          const inputs = Array.from(document.querySelectorAll('.node-row .node-input'))
          const left = inputs.map(
            (input) => input.getBoundingClientRect().left + parseFloat(getComputedStyle(input).paddingLeft),
          )
          return {
            start: left[0],
            indent: left[2]! - left[1]!,
            trailing: innerWidth - inputs[0]!.getBoundingClientRect().right,
          }
        })
      await editor.focus()
      await setCursor(editor, 5)
      await window.mouse.move(290, 290)

      for (const width of [320, 401, 400]) {
        await setMainWindowBounds(app, { width, height: 320 })
        await expect.poll(() => window.evaluate(() => innerWidth)).toBe(width)
        const narrow = width <= 400
        const compactVim = narrow && mode === 'vim'
        const plain = { start: compactVim ? 42 : 68, indent: narrow ? 14 : 20, trailing: compactVim ? 12 : 28 }
        await expect.poll(geometry).toEqual(plain)

        await window.keyboard.press('Control+l')

        await expect(window.locator('.line-number')).toHaveCount(3)
        await expect.poll(geometry).toEqual({ ...plain, start: compactVim ? 56 : 68 })
        await expect(editor).toBeFocused()
        expect(await position()).toBe(5)
        if (width === 320 && compactVim) {
          await expect(window.locator('.node-list')).toHaveScreenshot(screenshotName('compact-numbered.png'))
        }

        await window.keyboard.press('Control+l')

        await expect(window.locator('.line-number')).toHaveCount(0)
        await expect.poll(geometry).toEqual(plain)
        await expect(editor).toBeFocused()
        expect(await position()).toBe(5)
        if (width === 320 && compactVim) {
          await expect(window.locator('.node-list')).toHaveScreenshot(screenshotName('compact-plain.png'))
        }
      }
    },
  )
})

test.describe('windowed line numbers', () => {
  test.use({ editingMode: 'vim' })
  // @requirement PRODUCT.md §2.1
  // @requirement PRODUCT.md §2.1.1
  // @requirement PRODUCT.md §22.1
  test(
    'keeps full-list indices while mounting a bounded window',
    { tag: ['@linux', '@render'] },
    async ({ userDataDir }) => {
      const date = '2026-10-08'
      seedDocument(userDataDir, {
        document: {
          roots: Array.from({ length: 9000 }, (_, i) => ({ id: `n${i}`, text: `${date} Task ${i + 1}`, children: [] })),
        },
        location: { currentParentId: null, selectedNodeId: 'n8500' },
      })
      const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
      await node(window, 8501).focus()

      // The focused row can mount alone before the initial scroll replaces the first rows.
      await expect(window.locator('[data-node-id="n0"]')).toHaveCount(0)
      await expect(node(window, 8501)).toBeInViewport()
      const treeGeometry = await outlineGeometry(window)

      await window.keyboard.press('Control+l')

      await expect(window.locator('[data-node-id="n8500"] .line-number')).toHaveText('8501')
      expect(await outlineGeometry(window)).toEqual(treeGeometry)
      expect(await window.locator('.line-number').count()).toBeLessThan(150)
      await expectCompactNumbering(window)

      await window.keyboard.press('G')

      await expect(window.locator('[data-node-id="n8999"] .line-number')).toHaveText('9000')
      await expect(window.locator('[data-node-id="n8999"] .node-input')).toBeInViewport()
      expect(await window.locator('.line-number').count()).toBeLessThan(150)

      await window.keyboard.press('g')
      await window.keyboard.press('g')

      await expect(window.locator('[data-node-id="n0"] .line-number')).toHaveText('1')
      expect(await window.locator('.line-number').count()).toBeLessThan(150)
    },
  )
})

// The helpers find and measure the rows in one page evaluation. `evaluateAll` queries the rows and evaluates them
// in two steps, between which the windowed list can unmount a row; a detached row measures as an empty box at 0.
async function expectCompactNumbering(window: Page): Promise<void> {
  const geometry = await window.evaluate(() =>
    [...document.querySelectorAll('.node-row')].map((row) => {
      const number = row.querySelector('.line-number')!.getBoundingClientRect()
      const editor = row.querySelector('.node-input')!
      const text = editor.getBoundingClientRect()
      const textLeft = text.left + Number.parseFloat(getComputedStyle(editor).paddingLeft)
      const bullet = row.querySelector('.node-enter-control')!.getBoundingClientRect()
      const disclosure = row.querySelector('.node-disclosure-triangle')?.getBoundingClientRect()

      return {
        numberLeft: number.left,
        numberRight: number.right,
        numberTop: number.top,
        textTop: text.top,
        textLeft,
        outlineGap:
          textLeft -
          number.right -
          (Number.parseFloat(getComputedStyle(row).getPropertyValue('--row-depth')) || 0) * 20,
        bulletLeft: bullet.left,
        bulletRight: bullet.right,
        disclosureLeft: disclosure?.left,
        disclosureRight: disclosure?.right,
      }
    }),
  )

  expect([...new Set(geometry.map((row) => row.numberRight))]).toHaveLength(1)
  for (const row of geometry) {
    expect(row.numberLeft).toBeGreaterThanOrEqual(0)
    expect(row.numberRight).toBeLessThan(row.bulletLeft)
    expect(row.bulletRight).toBeLessThan(row.textLeft)
    expect(Math.abs(row.numberTop - row.textTop)).toBeLessThan(1)
    expect(row.outlineGap).toBe(40)
    if (row.disclosureLeft !== undefined) {
      expect(row.disclosureLeft).toBeGreaterThanOrEqual(row.numberRight)
      expect(row.disclosureRight).toBeLessThan(row.bulletLeft)
    }
  }
}

async function outlineGeometry(window: Page) {
  return window.evaluate(() =>
    [...document.querySelectorAll('.node-row')].map((row) => {
      const editor = row.querySelector('.node-input') ?? row
      const text = editor.getBoundingClientRect()
      return {
        id: row.getAttribute('data-node-id'),
        left: text.left,
        right: text.right,
        height: text.height,
      }
    }),
  )
}
