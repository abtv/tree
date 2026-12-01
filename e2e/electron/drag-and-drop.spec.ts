// @editing-modes: both
import {
  describeForEachEditingMode,
  dragSelectText,
  expect,
  launchTree,
  node,
  nodeTexts,
  seedDocument,
  setCursor,
  startRowDrag,
  test,
  type Launched,
} from './fixtures'

const HOLD_MS = 500

async function launchSiblings(userDataDir: string): Promise<Launched> {
  seedDocument(userDataDir, {
    document: {
      roots: ['A', 'B', 'C', 'D'].map((text) => ({ id: text.toLowerCase(), text, children: [] })),
    },
    location: { currentParentId: null, selectedNodeId: 'd' },
  })
  const launched = await launchTree(userDataDir)
  const last = node(launched.window, 4)

  await setCursor(last, 1)

  await expect(last).toBeFocused()
  await expect(last).toHaveJSProperty('selectionStart', 1)
  return launched
}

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

const selectionOf = (field: ReturnType<typeof node>): Promise<number[]> =>
  field.evaluate((element) => {
    const input = element as HTMLTextAreaElement
    return [input.selectionStart, input.selectionEnd]
  })

const selectionColors = (field: ReturnType<typeof node>) =>
  field.evaluate((element) => {
    const style = element.ownerDocument.defaultView?.getComputedStyle(element, '::selection')
    return { background: style?.backgroundColor, color: style?.color }
  })

// A press in an editor is a pointer path that differs by editing mode, so these native caret and selection cases run
// in both. `src/renderer/NodeList.test.tsx` owns the hold tolerance, release in place and hover reset rules, and
// `src/renderer/App.test.tsx` owns the Escape order between an active drag and visible Find.
describeForEachEditingMode('drag and drop', ({ mode }) => {
  // The native press focuses the unfocused editor before the hold starts; Vim also runs its Normal pointer transition.
  test(
    'keeps the mode and restores the caret when a drag starts on an unfocused row',
    { tag: '@input' },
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
      const { window } = await launchTree(userDataDir, { initialMode: 'normal' })

      if (mode === 'vim') await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      else await expect(window.getByLabel('Vim mode')).toHaveCount(0)

      const first = window.locator('.node-row').nth(0).locator('.node-input')

      await first.click()

      await expect(first).toBeFocused()

      const source = window.locator('.node-row').nth(2).locator('.node-input')

      expect(await source.evaluate((element) => document.activeElement === element)).toBe(false)

      await startRowDrag(window, source)

      await expect(window.locator('.node-row-dragging')).toHaveCount(1)

      const frozen = await selectionOf(source)

      expect(frozen[0]).toBe(frozen[1])
      expect(await source.evaluate((element) => document.activeElement === element)).toBe(false)

      await window.keyboard.press('Escape')
      await window.mouse.up()

      await expect(source).toBeFocused()
      if (mode === 'vim') await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      else await expect(window.getByLabel('Vim mode')).toHaveCount(0)
      expect(await selectionOf(source)).toEqual(frozen)
      await expect(first).not.toBeFocused()
      expect(await nodeTexts(window)).toEqual(['A', 'B', 'C', 'D'])
    },
  )

  test('places the caret on a quick click without reordering', async ({ userDataDir }) => {
    const { window } = await launchSiblings(userDataDir)

    const input = window.locator('.node-row').nth(2).locator('.node-input')
    const box = await input.boundingBox()
    if (box === null) throw new Error('The third row was not rendered.')

    await window.mouse.click(box.x + box.width - 6, box.y + box.height / 2)

    await expect(input).toBeFocused()
    await expect(input).toHaveJSProperty('selectionStart', 1)
    await expect(window.locator('.node-row-dragging')).toHaveCount(0)
    expect(await nodeTexts(window)).toEqual(['A', 'B', 'C', 'D'])
  })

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

  test(
    'keeps the selection collapsed while dragging a node across the text',
    { tag: '@input' },
    async ({ userDataDir }) => {
      seedRoots(userDataDir, ['Alpha text one', 'Bravo text two', 'Charlie text three', 'Delta text four'])
      const { window } = await launchTree(userDataDir)
      const rows = window.locator('.node-row')
      const source = rows.nth(3).locator('.node-input')

      await expect(source).toBeFocused()
      await expect(source).toHaveValue('Delta text four')

      await window.evaluate(() => {
        const control = globalThis as typeof globalThis & { __selectionDuringDrag?: unknown[] }
        control.__selectionDuringDrag = []
        const sample = (): void => {
          if (document.body.classList.contains('node-drag-active')) {
            for (const element of document.querySelectorAll('.node-input')) {
              if (element instanceof HTMLTextAreaElement && element.selectionStart !== element.selectionEnd) {
                control.__selectionDuringDrag!.push([element.selectionStart, element.selectionEnd])
              }
            }
          }
          requestAnimationFrame(sample)
        }
        requestAnimationFrame(sample)
      })

      const box = await source.boundingBox()
      if (box === null) throw new Error('The fourth row was not rendered.')
      const x = box.x + 60
      const y = box.y + box.height / 2

      await startRowDrag(window, source, { xOffset: 60 })

      await expect(window.locator('.node-row-dragging')).toHaveCount(1)

      const frozen = await selectionOf(source)

      expect(frozen[0]).toBe(frozen[1])
      expect(await source.evaluate((element) => document.activeElement === element)).toBe(false)

      await window.mouse.move(x + 120, y, { steps: 20 })

      expect(await selectionOf(source)).toEqual(frozen)

      await window.mouse.move(x - 60, y - 20, { steps: 20 })

      expect(await selectionOf(source)).toEqual(frozen)

      const target = await rowBox(window, 0)

      await window.mouse.move(target.x + 10, target.y + 4, { steps: 5 })
      await window.mouse.up()

      await expect
        .poll(() => nodeTexts(window))
        .toEqual(['Delta text four', 'Alpha text one', 'Bravo text two', 'Charlie text three'])

      const moved = window.locator('.node-row').nth(0).locator('.node-input')

      const after = await selectionOf(moved)

      expect(after[0]).toBe(after[1])
      expect(await moved.evaluate((element) => document.activeElement === element)).toBe(true)
      expect(
        await window.evaluate(
          () => (globalThis as typeof globalThis & { __selectionDuringDrag?: unknown[] }).__selectionDuringDrag,
        ),
      ).toEqual([])
    },
  )
})

// The active drag's reorder, cancellation and caret restoration assert no difference between the editing modes
// except the Vim mode itself, which Escape and an editor press could change, so they run once in Vim editing.
test.describe('drag and drop (Vim editing only)', () => {
  // @requirement PRODUCT.md §11
  // @requirement PRODUCT.md §20.2.6
  test(
    'reorders a focused sibling after holding the pointer and keeps Normal mode after clicking or moving it',
    { tag: '@input' },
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

  test(
    'cancels an active drag with Escape without moving and keeps the caret and mode',
    { tag: '@input' },
    async ({ userDataDir }) => {
      const { window } = await launchSiblings(userDataDir)

      const source = window.locator('.node-row').nth(2).locator('.node-input')
      const box = await source.boundingBox()
      if (box === null) throw new Error('The third row was not rendered.')

      await window.mouse.click(box.x + box.width - 6, box.y + box.height / 2)

      await expect(source).toBeFocused()
      await expect(source).toHaveJSProperty('selectionStart', 1)
      await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')

      await startRowDrag(window, source)

      await expect(window.locator('.node-row-dragging')).toHaveCount(1)

      const frozen = await selectionOf(source)

      expect(frozen[0]).toBe(frozen[1])
      expect(await source.evaluate((element) => document.activeElement === element)).toBe(false)

      const target = await rowBox(window, 1)

      await window.mouse.move(target.x + 8, target.y + 4, { steps: 5 })

      await expect(window.locator('.node-row-drop-before, .node-row-drop-after')).toHaveCount(1)

      await window.keyboard.press('Escape')

      await expect(window.locator('.node-row-dragging')).toHaveCount(0)
      await expect(window.locator('.node-row-drop-before, .node-row-drop-after')).toHaveCount(0)
      await expect(window.locator('body')).not.toHaveClass(/node-drag-active/)
      expect(await source.evaluate((element) => document.activeElement === element)).toBe(false)

      // The button is still held: moving across the text must not start a native selection before the release.
      await window.mouse.move(target.x + 180, target.y + 40, { steps: 10 })

      expect(await source.evaluate((element) => document.activeElement === element)).toBe(false)
      expect(
        await source.evaluate((element) => {
          const input = element as HTMLTextAreaElement
          return input.selectionEnd - input.selectionStart
        }),
      ).toBe(0)

      await window.mouse.up()

      await expect(source).toBeFocused()
      expect(await selectionOf(source)).toEqual(frozen)
      await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')
      expect(await nodeTexts(window)).toEqual(['A', 'B', 'C', 'D'])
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
