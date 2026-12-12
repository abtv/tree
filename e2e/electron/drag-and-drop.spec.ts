// @editing-modes: both
import {
  describeForEachEditingMode,
  dragSelectText,
  expect,
  launchTree,
  node,
  nodeTexts,
  seedDocument,
  startRowDrag,
  test,
  type Launched,
} from './fixtures'

const HOLD_MS = 500

/** Seeds one root per text, ids from each first word, with the last root selected. */
function seedRoots(userDataDir: string, texts: string[]): void {
  const roots = texts.map((text) => ({ id: text.split(' ')[0]!.toLowerCase(), text, children: [] }))
  seedDocument(userDataDir, {
    document: { roots },
    location: { currentParentId: null, selectedNodeId: roots.at(-1)!.id },
  })
}

async function rowBox(
  window: Launched['window'],
  index: number,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await window.locator('.node-row').nth(index).boundingBox()
  if (box === null) throw new Error(`Node row ${index + 1} was not rendered.`)
  return box
}

const selectionColors = (field: ReturnType<typeof node>) =>
  field.evaluate((element) => {
    const style = element.ownerDocument.defaultView?.getComputedStyle(element, '::selection')
    return { background: style?.backgroundColor, color: style?.color }
  })

// Keep the clock-controlled text press in both editing modes. Chromium covers cancellation,
// caret restoration and every rendered frame of the collapsed selection in row-drag.browser.test.tsx.
describeForEachEditingMode('drag and drop', () => {
  test('keeps a pressed drag as a text selection instead of starting a node drag', async ({ userDataDir }) => {
    seedRoots(userDataDir, ['Forest', 'Second', 'Third'])
    const { window } = await launchTree(userDataDir)
    const source = window.locator('.node-row').nth(2).locator('.node-input')

    await expect(source).toBeFocused()
    await expect(source).toHaveValue('Third')

    const box = await source.boundingBox()
    if (box === null) throw new Error('The third row was not rendered.')

    await window.mouse.move(box.x + 10, box.y + box.height / 2)
    // The hold timer must not run on wall-clock time here: a slow driver round trip between the press
    // and the first move would let the hold elapse and start a node drag, which is a different
    // gesture. A paused clock makes "moved before the hold elapsed" independent of driver latency.
    await window.clock.install()
    await window.clock.pauseAt(Date.now() + 60_000)
    await window.mouse.down()
    await window.mouse.move(box.x + 55, box.y + box.height / 2, { steps: 4 })

    await window.clock.runFor(HOLD_MS)

    await expect(window.locator('.node-row-dragging')).toHaveCount(0)
    await expect(window.locator('body')).not.toHaveClass(/node-drag-active/)
    expect(
      await source.evaluate((element) => {
        const input = element as HTMLTextAreaElement
        return input.selectionEnd - input.selectionStart
      }),
    ).toBeGreaterThan(0)

    await window.mouse.up()

    await expect.poll(() => nodeTexts(window)).toEqual(['Forest', 'Second', 'Third'])
    expect(
      await source.evaluate((element) => {
        const input = element as HTMLTextAreaElement
        return input.selectionEnd - input.selectionStart
      }),
    ).toBeGreaterThan(0)
  })
})

// The held sibling reordering path must return to Normal in the real renderer.
test.describe('drag and drop (Vim editing only)', () => {
  // @requirement PRODUCT.md §11
  // @requirement PRODUCT.md §20.2.6
  test(
    'reorders a focused sibling after holding the pointer and keeps Normal mode after clicking or moving it',
    { tag: ['@linux', '@input'] },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'a', text: 'A', children: [] },
            { id: 'b', text: 'B', children: [] },
            { id: 'c', text: 'C', children: [] },
            { id: 'd', text: 'D', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'd' },
      })
      const { window } = await launchTree(userDataDir, { initialMode: 'normal', vimPreference: true })

      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

      const source = window.locator('.node-row').nth(3)
      const sourceBox = await source.locator('.node-input').boundingBox()
      if (sourceBox === null) throw new Error('The fourth row was not rendered.')

      await window.mouse.click(sourceBox.x + 8, sourceBox.y + sourceBox.height / 2)

      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

      await startRowDrag(window, source.locator('.node-input'))

      await expect(window.locator('.node-row-dragging')).toHaveCount(1)
      await expect(window.locator('body')).toHaveClass(/node-drag-active/)
      await expect(source).toHaveCSS('cursor', 'not-allowed')

      const target = await rowBox(window, 1)

      await window.mouse.move(target.x + 8, target.y + 4, { steps: 5 })

      await expect(window.locator('.node-row-drop-before, .node-row-drop-after')).toHaveCount(1)
      await expect(source).toHaveCSS('cursor', 'grabbing')

      await window.mouse.up()

      await expect.poll(() => nodeTexts(window)).toEqual(['A', 'D', 'B', 'C'])
      await expect(window.locator('.node-row-dragging')).toHaveCount(0)
      await expect(window.locator('body')).not.toHaveClass(/node-drag-active/)

      const moved = window.locator('.node-row').nth(1).locator('.node-input')

      await expect(moved).toBeFocused()
      await expect(moved).toHaveValue('D')
      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
    },
  )
})

test.describe('text selection highlight in standard editing', () => {
  test.use({ editingMode: 'standard' })

  // @requirement PRODUCT.md §20.5
  test(
    'renders a multi-character text selection with the shared highlight pair in both appearances',
    { tag: '@render' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: { roots: [{ id: 'first', text: 'With images', children: [] }] },
        location: { currentParentId: null, selectedNodeId: 'first' },
      })
      const { window } = await launchTree(userDataDir)
      const editor = node(window, 1)
      await editor.focus()

      await dragSelectText(window, editor, 6, 70)

      expect(
        await editor.evaluate(
          (element) => (element as HTMLTextAreaElement).selectionEnd - (element as HTMLTextAreaElement).selectionStart,
        ),
      ).toBeGreaterThan(1)
      expect(await selectionColors(editor)).toEqual({ background: 'rgb(241, 228, 189)', color: 'rgb(59, 56, 51)' })
      await expect(editor).toHaveScreenshot('standard-text-selection-light.png')

      await window.emulateMedia({ colorScheme: 'dark' })

      expect(await selectionColors(editor)).toEqual({ background: 'rgb(43, 43, 43)', color: 'rgb(240, 223, 175)' })
      await expect(editor).toHaveScreenshot('standard-text-selection-dark.png')

      await window.emulateMedia({ colorScheme: 'light' })
    },
  )
})
