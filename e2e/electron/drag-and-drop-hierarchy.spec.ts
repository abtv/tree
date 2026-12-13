// @editing-modes: both
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  allowRendererError,
  closeApp,
  describeForEachEditingMode,
  exactMessage,
  expect,
  launchTree,
  node,
  nodeTexts,
  seedDocument,
  attachmentPath,
  startRowDrag,
  test,
} from './fixtures'
import { MAX_DOCUMENT_DEPTH } from '../../src/domain/document'

function seedAttachmentImage(userDataDir: string, attachmentId: string): void {
  mkdirSync(join(userDataDir, 'data', 'attachments'), { recursive: true })
  writeFileSync(
    attachmentPath(userDataDir, attachmentId),
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAMgAAACWCAYAAACb3McZAAABmklEQVR4nO3TMRHAIADAQOSgqYpxBQZ6WWH44fcsGfNbG/g3bgfAywwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAOQJHaVsxH0sYAAAAASUVORK5CYII=',
      'base64',
    ),
  )
}

function hierarchySeed(): { document: unknown; location: unknown } {
  return {
    document: {
      roots: [
        {
          id: 'a',
          text: 'Alpha',
          children: [
            { id: 'a1', text: 'Alpha child one', children: [] },
            { id: 'a2', text: 'Alpha child two', children: [] },
          ],
        },
        { id: 'b', text: 'Bravo', children: [] },
        { id: 'c', text: 'Charlie', children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'b' },
  }
}

function depthLimitSeed(): { version: number; document: unknown; location: unknown; view: unknown } {
  const branch = (depth: number): { id: string; text: string; children: unknown[] } => ({
    id: `depth-${depth}`,
    text: `Depth ${depth}`,
    children: depth === MAX_DOCUMENT_DEPTH ? [] : [branch(depth + 1)],
  })
  return {
    version: 3,
    document: { roots: [{ id: 'source', text: 'Source', children: [] }, branch(1)] },
    location: { currentParentId: null, selectedNodeId: 'source' },
    view: { expandedIds: Array.from({ length: MAX_DOCUMENT_DEPTH - 1 }, (_, index) => `depth-${index + 1}`) },
  }
}

async function openAlpha(window: Parameters<typeof node>[0]): Promise<void> {
  if ((await window.getByRole('button', { name: 'Collapse node 1' }).count()) === 0)
    await window.getByRole('button', { name: 'Expand node 1' }).click()
}

async function dragToGap(
  window: Parameters<typeof node>[0],
  sourceId: string,
  targetId: string,
  edge: 'top' | 'bottom',
  horizontalSteps: number,
): Promise<void> {
  const source = window.locator(`.node-row[data-node-id="${sourceId}"] .node-input`)
  const sourceBox = await source.boundingBox()
  const targetBox = await window.locator(`.node-row[data-node-id="${targetId}"]`).boundingBox()
  if (sourceBox === null || targetBox === null) throw new Error('A drag row was not rendered.')
  const pressX = sourceBox.x + 8
  await startRowDrag(window, source, { xOffset: 8 })
  const clientY = edge === 'top' ? targetBox.y + 2 : targetBox.y + targetBox.height - 2
  await window.mouse.move(pressX + horizontalSteps * 20, clientY, { steps: 5 })
}

async function dragOntoRow(window: Parameters<typeof node>[0], sourceId: string, targetId: string): Promise<void> {
  const source = window.locator(`.node-row[data-node-id="${sourceId}"] .node-input`)
  const box = await window.locator(`.node-row[data-node-id="${targetId}"]`).boundingBox()
  if (box === null) throw new Error('The receiving row was not rendered.')
  await startRowDrag(window, source)
  await window.mouse.move(box.x + 30, box.y + box.height / 2, { steps: 5 })
}

/**
 * Waits until a pointer held in the bottom auto-scroll zone has scrolled the viewport to its end.
 *
 * A held pointer inside the edge margin scrolls the list frame by frame (PRODUCT.md §20.1), moving rows
 * under it. The 21-row depth fixtures overflow the default window by a few pixels, so a target near the
 * bottom edge shifts at a frame whose timing the test does not control. Settle the scroll first, then
 * aim at the target's final position, which lies outside the zone.
 */
async function settleAtViewportEnd(window: Parameters<typeof node>[0]): Promise<void> {
  await expect
    .poll(() =>
      window.evaluate(() => {
        const viewport = document.querySelector('.scroll-viewport') as HTMLElement
        return Math.abs(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop) <= 1
      }),
    )
    .toBe(true)
}

function breadcrumbSeed(): { version: number; document: unknown; location: unknown; view: unknown } {
  return {
    version: 3,
    document: {
      roots: [
        {
          id: 'r',
          text: 'Ancestor',
          children: [
            {
              id: 'p',
              text: 'Parent',
              children: [{ id: 'x', text: 'Moved', children: [{ id: 'leaf', text: 'Subtree', children: [] }] }],
            },
            { id: 's', text: 'Sibling', children: [] },
          ],
        },
        { id: 'tail', text: 'Last root', children: [] },
      ],
    },
    location: { currentParentId: 'p', selectedNodeId: 'x' },
    view: { expandedIds: [] },
  }
}

async function hoverBreadcrumb(window: Parameters<typeof node>[0], selector: string): Promise<void> {
  const segment = await window.locator(selector).boundingBox()
  const toolbar = await window.locator('.location-bar').boundingBox()
  if (segment === null || toolbar === null) throw new Error('The breadcrumb was not rendered.')
  await window.mouse.move(segment.x + segment.width / 2, toolbar.y + toolbar.height / 2, { steps: 5 })
}

// App tests cover the full move matrix. Chromium adds real pointer capture and caret restoration.
// Electron keeps the image source, history after unrelated navigation and toolbar screenshots.
// @requirement PRODUCT.md §2.2
// @requirement PRODUCT.md §10
// @requirement PRODUCT.md §11
describeForEachEditingMode('breadcrumb drag and drop', ({ mode }) => {
  // Only Vim draws an image caret, which each remount must restore. The second drag starts from the row that the
  // first Undo focused again.
  if (mode === 'vim')
    test(
      'moves an image-only subtree from an unfocused and then a focused row onto a breadcrumb',
      { tag: ['@linux', '@input'] },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: {
            roots: [
              {
                id: 'p',
                text: 'Parent',
                children: [
                  { id: 'x', text: '', attachment: { id: 'image', mimeType: 'image/png' }, children: [] },
                  { id: 'other', text: 'Other', children: [] },
                ],
              },
            ],
          },
          location: { currentParentId: 'p', selectedNodeId: 'other' },
        })
        seedAttachmentImage(userDataDir, 'image')
        const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
        const row = window.locator('.node-row[data-node-id="x"]')
        const input = row.locator('.node-input')

        for (const focused of [false, true]) {
          if (focused) {
            await expect(input).toBeFocused()
            await expect(input).toHaveClass(/node-input-image-caret/)
          } else await expect(input).not.toBeFocused()

          // Use the visible row gutter; the collapsed editor has no separate hit area above its image.
          await startRowDrag(window, row, { xOffset: 1 })
          await hoverBreadcrumb(window, '.location-root')

          await expect(window.locator('.location-root')).toHaveClass(/location-drop-target/)

          await window.mouse.up()

          await expect(input).toBeFocused()
          await expect(window.getByAltText('Attached image')).toBeVisible()
          await expect(window.locator('.location-current')).toHaveCount(0)
          await expect(input).toHaveClass(/node-input-image-caret/)

          await window.keyboard.press('Meta+z')

          await expect(input).toBeFocused()
          await expect(window.locator('.location-current')).toHaveText('Parent')
        }
      },
    )

  // Chromium covers both Cmd history directions. Exercise Vim history after navigation in Electron.
  if (mode === 'vim')
    test(
      'finds the moved node after unrelated navigation, including Vim undo keys',
      { tag: ['@linux', '@input'] },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, breadcrumbSeed())
        const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
        const source = window.locator('.node-row[data-node-id="x"] .node-input')

        await startRowDrag(window, source)
        await hoverBreadcrumb(window, '.location-root')
        await window.mouse.up()
        await window.locator('.node-row[data-node-id="tail"] .node-enter-control').click()

        await expect(window.locator('.location-current')).toHaveText('Last root')

        await window.keyboard.press('u')

        await expect(window.locator('.location-current')).toHaveText('Parent')
        await expect(source).toBeFocused()

        await window.keyboard.press('Control+r')

        await expect(window.locator('.location-current')).toHaveCount(0)
        await expect(source).toBeFocused()

        await startRowDrag(window, source)
        await expect(window.locator('.location-root')).toBeHidden()
        await hoverBreadcrumb(window, '.location-bar')

        await expect(window.locator('body')).toHaveClass(/node-drag-invalid/)
        await expect(window.locator('.location-drop-target')).toHaveCount(0)

        await window.mouse.up()

        await expect(window.locator('.node-row').last()).toHaveAttribute('data-node-id', 'x')
      },
    )

  // The shared drop highlight uses Standard-mode baselines (docs/DEVELOPMENT.md §8).
  if (mode === 'standard')
    test(
      'highlights the full ancestor hit region in both appearances without shifting layout',
      { tag: '@render' },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, breadcrumbSeed())
        const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
        const toolbar = window.locator('.location-bar')
        const ancestor = window.locator('.location-segment[data-breadcrumb-id="r"]')
        const before = await ancestor.boundingBox()

        await startRowDrag(window, window.locator('.node-row[data-node-id="x"] .node-input'))
        await hoverBreadcrumb(window, '.location-segment[data-breadcrumb-id="r"]')

        await expect(ancestor).toHaveClass(/location-drop-target/)
        expect(await ancestor.boundingBox()).toEqual(before)

        const geometry = await ancestor.evaluate((element) => {
          const bar = element.closest('.location-bar')!.getBoundingClientRect()
          const segment = element.getBoundingClientRect()
          return { top: segment.top - bar.top, bottom: bar.bottom - segment.bottom }
        })

        expect(geometry.top).toBe(0)
        expect(geometry.bottom).toBeLessThanOrEqual(1)
        await expect(toolbar).toHaveScreenshot('breadcrumb-target-standard-light.png')

        await window.emulateMedia({ colorScheme: 'dark' })

        await expect(toolbar).toHaveScreenshot('breadcrumb-target-standard-dark.png')

        await window.keyboard.press('Escape')
        await window.mouse.up()
      },
    )
})

// @requirement PRODUCT.md §2.4
// @requirement PRODUCT.md §11
// @requirement PRODUCT.md §20.2.8
// `NodeList.test.tsx` and `drop-targets.test.ts` own gap levels, outdents, moves into expanded branches, invalid row and
// gap targets, and Escape cancellation. `editor-store.test.ts` owns the depth error of every move target.
describeForEachEditingMode('hierarchy drag and drop', ({ mode }) => {
  // Chromium covers plain row drops, gutter selection, editing modes, fold opening and history.
  // Vim presses V first, so each mode has its own rendered state and baseline.
  test(
    'outlines only the receiving row in both appearances and keeps the edge band as a gap',
    { tag: '@render' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, hierarchySeed())
      const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
      const target = window.locator('.node-row[data-node-id="c"]')
      const before = await target.boundingBox()
      if (before === null) throw new Error('The leaf row was not rendered.')
      if (mode === 'vim') await window.keyboard.press('V')

      await dragOntoRow(window, 'b', 'c')

      await expect(target).toHaveClass(/node-row-drop-on/)
      await expect(window.locator('.node-row-drop-on')).toHaveCount(1)
      await expect(window.locator('.node-row-drop-before, .node-row-drop-after')).toHaveCount(0)
      expect(await target.boundingBox()).toEqual(before)

      const captureNodeList = async (appearance: 'light' | 'dark') => {
        const bounds = await window.locator('.node-list').boundingBox()
        if (bounds === null) throw new Error('The node list was not visible for its screenshot.')

        await expect(window).toHaveScreenshot(`hierarchy-row-target-${mode}-${appearance}.png`, { clip: bounds })
      }

      await captureNodeList('light')
      await window.emulateMedia({ colorScheme: 'dark' })
      const darkBox = await target.boundingBox()
      if (darkBox === null) throw new Error('The dark receiving row was not rendered.')

      await window.mouse.move(darkBox.x + 30, darkBox.y + darkBox.height / 2)

      await expect(target).toHaveClass(/node-row-drop-on/)

      await captureNodeList('dark')

      await expect(target).toHaveClass(/node-row-drop-on/)

      await window.emulateMedia({ colorScheme: 'light' })

      const edgeBox = await target.boundingBox()
      if (edgeBox === null) throw new Error('The receiving row was not rendered after appearance switching.')

      await window.mouse.move(edgeBox.x + 30, edgeBox.y + 2)

      await expect(target).toHaveClass(/node-row-drop-before/)
      await expect(window.locator('.node-row-drop-on')).toHaveCount(0)

      await window.mouse.move(edgeBox.x + 30, edgeBox.y + edgeBox.height / 2)

      await expect(target).toHaveClass(/node-row-drop-on/)

      await window.mouse.up()

      await expect(window.locator('.node-row[data-node-id="b"]')).toHaveAttribute('data-depth', '1')
      await expect.poll(() => nodeTexts(window)).toEqual(['Alpha', 'Charlie', 'Bravo'])
      if (mode === 'vim') await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
    },
  )

  // Vim presses V first, so each mode has its own rendered state and baseline.
  test(
    'nests at the selected gap level, supports undo and redo, and survives restart',
    { tag: ['@render', '@boundary'] },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, hierarchySeed())
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })

      await openAlpha(window)

      await node(window, 4).focus()
      if (mode === 'vim') await window.keyboard.press('V')

      await dragToGap(window, 'b', 'b', 'top', 1)
      const movedRow = window.locator('.node-row[data-node-id="b"]')

      await expect(movedRow).toHaveClass(/node-row-drop-before/)

      const captureNodeList = async (appearance: 'light' | 'dark') => {
        const bounds = await window.locator('.node-list').boundingBox()
        if (bounds === null) throw new Error('The node list was not visible for its screenshot.')

        await expect(window).toHaveScreenshot(`hierarchy-level-marker-${mode}-${appearance}.png`, { clip: bounds })
      }

      await captureNodeList('light')

      const geometry = await movedRow.evaluate((row) => {
        const rowBox = row.getBoundingClientRect()
        const left = Number.parseFloat(getComputedStyle(row, '::before').left)
        const child = document.querySelector('[data-node-id="a1"]')!.getBoundingClientRect()
        return { childLeft: child.left, rowLeft: rowBox.left, markerLeft: left }
      })

      expect(geometry.rowLeft + geometry.markerLeft).toBeCloseTo(geometry.childLeft, 0)

      await window.emulateMedia({ colorScheme: 'dark' })
      await captureNodeList('dark')
      await window.emulateMedia({ colorScheme: 'light' })
      await window.mouse.up()

      await expect(movedRow).toHaveAttribute('data-depth', '1')
      if (mode === 'vim') await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

      await window.keyboard.press('Meta+z')

      await expect(movedRow).toHaveAttribute('data-depth', '0')

      await window.keyboard.press('Meta+Shift+z')

      await expect(movedRow).toHaveAttribute('data-depth', '1')

      await closeApp(app)
      const reopened = await launchTree(userDataDir, { initialMode: 'normal' })

      await openAlpha(reopened.window)

      await expect(reopened.window.locator('.node-row[data-node-id="b"]')).toHaveAttribute('data-depth', '1')
    },
  )
})

// One real drag past the depth limit offers the deepest row middle, then releases on the gap after it and keeps the
// operation error path; the auto-scroll under the held pointer depends on the Electron window. `editor-store.test.ts`
// owns the same error for every move target.
// @requirement PRODUCT.md §2.3
// @requirement PRODUCT.md §11
test.describe('hierarchy drag depth limit', () => {
  test(
    'offers an over-depth row target and reports an over-depth gap drop without changing the document',
    {
      tag: ['@linux', '@input'],
    },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, depthLimitSeed())
      const { window } = await launchTree(userDataDir, { initialMode: 'normal' })

      allowRendererError(exactMessage('Operation failed: Nodes cannot be nested deeper than 20 levels.'))

      const last = window.locator(`.node-row[data-node-id="depth-${MAX_DOCUMENT_DEPTH}"]`)
      const source = window.locator('.node-row[data-node-id="source"] .node-input')
      const sourceBox = await source.boundingBox()
      const lastBox = await last.boundingBox()
      if (sourceBox === null || lastBox === null) throw new Error('The depth-limit drag rows were not rendered.')

      await startRowDrag(window, source, { xOffset: 8 })
      await window.mouse.move(sourceBox.x + 8 + 20 * 20, lastBox.y + lastBox.height - 2, { steps: 5 })
      await settleAtViewportEnd(window)
      const settledBox = await last.boundingBox()
      if (settledBox === null) throw new Error('The last depth-limit row was not rendered after auto-scroll.')

      await window.mouse.move(settledBox.x + 30, settledBox.y + settledBox.height / 2)

      await expect(last).toHaveClass(/node-row-drop-on/)
      await expect(window.locator('.node-row-drop-on')).toHaveCount(1)

      await window.mouse.move(sourceBox.x + 8 + 20 * 20, settledBox.y + settledBox.height - 2)

      await expect(window.locator('.node-row-drop-after')).toHaveCount(1)

      await window.mouse.up()

      await expect(window.getByRole('alert')).toHaveText(
        'Operation failed: Nodes cannot be nested deeper than 20 levels.',
      )
      await expect(source).toHaveValue('Source')
      await expect(window.locator('.node-row[data-node-id="source"]')).toHaveAttribute('data-depth', '0')
    },
  )
})
