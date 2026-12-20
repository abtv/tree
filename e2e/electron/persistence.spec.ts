// @editing-modes: independent
import {
  attachmentFiles,
  attachmentPath,
  closeApp,
  configureHiddenParallelTests,
  documentPath,
  expect,
  fireIdleSave,
  firePaste,
  idleSavePoll,
  launchTree,
  node,
  parent,
  readMainWindowBounds,
  readPersisted,
  seedDocument,
  setMainWindowBounds,
  test,
  tryReadPersisted,
  tryReadWindowBounds,
  typeInto,
  unlockSystemClipboard,
  writeClipboardImage,
  writeClipboardText,
} from './fixtures'
import type { Page } from '@playwright/test'
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { onePixelPng } from '../../src/shared/png-test-utils'

function rowsSeed(count: number, suffix = '') {
  return {
    document: {
      roots: Array.from({ length: count }, (_, index) => ({
        id: `r${index}`,
        text: `Row ${index + 1} ${suffix}`.trim(),
        children: [],
      })),
    },
    location: { currentParentId: null, selectedNodeId: 'r0' },
  }
}

/** Scrolls with the mouse wheel, as a user does, in steps the windowed list can follow. */
async function wheelBy(page: Page, distance: number): Promise<void> {
  const box = page.viewportSize() ?? { width: 800, height: 600 }
  await page.mouse.move(box.width / 2, box.height / 2)
  for (let moved = 0; moved < distance; moved += 1_000) {
    await page.mouse.wheel(0, Math.min(1_000, distance - moved))
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  }
}

/** The label of a node row wholly inside the lower two thirds of the window, or '' when none is. */
function rowInViewport(page: Page): Promise<string> {
  return page.evaluate(() => {
    const rows = [...document.querySelectorAll<HTMLTextAreaElement>('.node-list textarea')]
    const row = rows.find((input) => {
      const { top, bottom } = input.getBoundingClientRect()
      return top > window.innerHeight / 3 && bottom < window.innerHeight
    })
    return row?.getAttribute('aria-label') ?? ''
  })
}

function viewportTop(locator: ReturnType<Page['getByRole']>): Promise<number> {
  return locator.evaluate((element) => {
    const row = element.closest<HTMLElement>('[data-node-id]') ?? element
    return Math.round(row.getBoundingClientRect().top)
  })
}

function recoverySeed(withImage: boolean) {
  return {
    document: {
      roots: [
        {
          id: 'root',
          text: 'Recover me',
          children: [],
          ...(withImage ? { attachment: { id: 'kept', mimeType: 'image/png' } } : {}),
        },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'root' },
  }
}

/** Seeds an older retained generation whose node still holds an image, with the image file. */
function seedImageGeneration(userDataDir: string): void {
  seedDocument(userDataDir, recoverySeed(true))
  const generation = join(userDataDir, 'data', 'document.1.json')

  writeFileSync(generation, readFileSync(documentPath(userDataDir)))
  const past = new Date(Date.now() - 60_000)

  utimesSync(generation, past, past)
  mkdirSync(join(userDataDir, 'data', 'attachments'), { recursive: true })
  writeFileSync(attachmentPath(userDataDir, 'kept'), onePixelPng)
}

// The maximum-depth rules live in `editor-store.test.ts`, `use-node-input-bindings.vim-structure.test.tsx`,
// `document-serialization.test.ts` and `file-services.test.ts` (an over-depth file stays unchanged).
// `drag-and-drop-hierarchy.spec.ts` keeps the real over-depth operation error.
test.describe('persistence', { tag: '@boundary' }, () => {
  configureHiddenParallelTests()

  test(
    'rejects unsafe persisted attachment ids and link destinations before writing',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      const { window } = await launchTree(userDataDir)
      // A new profile writes its first document after the window is ready.
      await expect.poll(() => existsSync(documentPath(userDataDir))).toBe(true)
      const before = readFileSync(documentPath(userDataDir))
      const invalidStates = [
        {
          version: 2,
          document: {
            roots: [{ id: 'root', text: '', attachment: { id: '../escape', mimeType: 'image/png' }, children: [] }],
          },
          location: { currentParentId: null, selectedNodeId: 'root' },
        },
        {
          version: 2,
          document: {
            roots: [
              { id: 'root', text: 'unsafe', links: [{ start: 0, end: 6, url: 'javascript:alert(1)' }], children: [] },
            ],
          },
          location: { currentParentId: null, selectedNodeId: 'root' },
        },
      ]

      for (const state of invalidStates) {
        const result = await window.evaluate(async (payload) => {
          try {
            await (globalThis as typeof globalThis & { treeApi: { save(value: unknown): Promise<void> } }).treeApi.save(
              payload,
            )
            return 'resolved'
          } catch {
            return 'rejected'
          }
        }, state)

        expect(result).toBe('rejected')
        expect(readFileSync(documentPath(userDataDir))).toEqual(before)
      }
    },
  )

  test('does not surface a save error during rapid edits', { tag: '@linux' }, async ({ userDataDir }) => {
    const { window } = await launchTree(userDataDir)

    await window.clock.install()
    const text = 'rapid '.repeat(100)

    await typeInto(node(window, 1), text)
    await fireIdleSave(window)

    await expect.poll(() => tryReadPersisted(userDataDir)?.document.roots[0]?.text, idleSavePoll).toBe(text)
  })

  for (const { name, seed, distance } of [
    { name: 'a short list', seed: () => rowsSeed(120), distance: 1_200 },
    { name: 'a windowed list', seed: () => rowsSeed(1_000), distance: 20_000 },
    // Wrapped rows are much taller than the windowed list's row estimate, so after a relaunch the
    // page offset of the saved view differs from the one it was saved at.
    {
      name: 'a windowed list of wrapped rows',
      seed: () => rowsSeed(700, 'wrapped words '.repeat(40)),
      distance: 30_000,
    },
  ]) {
    test(`restores where the selected row sat in the window after two relaunches in ${name}`, async ({
      userDataDir,
    }) => {
      seedDocument(userDataDir, seed())
      const first = await launchTree(userDataDir)

      await wheelBy(first.window, distance)

      // Select a row inside the viewport so focusing it does not move the page. A windowed list mounts
      // the rows for the new offset only after its scroll handler runs.
      await expect.poll(() => rowInViewport(first.window)).not.toBe('')

      const label = await rowInViewport(first.window)
      const selected = (page: Page) => page.getByRole('textbox', { name: label, exact: true })

      await selected(first.window).click()

      await expect(selected(first.window)).toBeFocused()

      const savedTop = await viewportTop(selected(first.window))

      await closeApp(first.app)

      expect(readPersisted(userDataDir).view?.selectedRowTop).toBe(savedTop)

      // Relaunch twice without touching the page: the view must survive both. Normal mode starts
      // without the Insert keypress, which as user input would end the restore early.
      for (let relaunch = 0; relaunch < 2; relaunch += 1) {
        const next = await launchTree(userDataDir, { initialMode: 'normal' })

        await expect(selected(next.window)).toBeFocused()
        await expect.poll(() => viewportTop(selected(next.window))).toBe(savedTop)

        await closeApp(next.app)

        expect(readPersisted(userDataDir).view?.selectedRowTop).toBe(savedTop)
      }
    })
  }

  test(
    'shows the selected row at the window edge when scrolling had moved it off-screen',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, rowsSeed(120))
      const first = await launchTree(userDataDir)
      const firstRow = (page: Page) => page.getByRole('textbox', { name: 'Node 1', exact: true })

      await expect(firstRow(first.window)).toBeFocused()

      await wheelBy(first.window, 2_000)

      await expect(firstRow(first.window)).not.toBeInViewport()

      const contentTop = await first.window.evaluate(
        () => document.querySelector('.scroll-viewport')?.getBoundingClientRect().top ?? 0,
      )

      await closeApp(first.app)

      // The nearest edge is the top of the content area, directly below the toolbar.
      expect(contentTop).toBeGreaterThan(0)
      expect(readPersisted(userDataDir).view?.selectedRowTop).toBe(contentTop)

      const second = await launchTree(userDataDir)

      await expect(firstRow(second.window)).toBeFocused()
      await expect(firstRow(second.window)).toBeInViewport()
    },
  )

  // @requirement PRODUCT.md §16.1.4
  test('restores the minimum window size and position after restart', async ({ userDataDir }) => {
    const first = await launchTree(userDataDir)
    const requestedBounds = { x: 120, y: 140, width: 320, height: 320 }

    await setMainWindowBounds(first.app, requestedBounds)

    await expect.poll(() => tryReadWindowBounds(userDataDir)).toEqual(requestedBounds)

    await closeApp(first.app)
    const second = await launchTree(userDataDir)
    const restoredBounds = await readMainWindowBounds(second.app)

    expect(restoredBounds).toEqual(expect.objectContaining(requestedBounds))
  })

  test('restores an image attachment after restart', async ({ userDataDir }) => {
    const first = await launchTree(userDataDir)

    await writeClipboardImage(first.app)
    await firePaste(node(first.window, 1))

    const image = first.window.getByAltText('Attached image')

    await expect(image).toBeVisible()
    // The browser decoded the pasted bytes, not only laid out an image element.
    expect(await image.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)

    unlockSystemClipboard()

    await expect.poll(() => attachmentFiles(userDataDir)).toHaveLength(1)
    await expect
      .poll(() => tryReadPersisted(userDataDir)?.document.roots[0]?.attachment?.id)
      .toEqual(expect.any(String))

    const attachmentId = readPersisted(userDataDir).document.roots[0]!.attachment!.id

    await closeApp(first.app)
    const second = await launchTree(userDataDir)

    await expect(second.window.getByAltText('Attached image')).toBeVisible()
    expect(attachmentFiles(userDataDir)).toEqual([`${attachmentId}.png`])
  })

  test('restores a pasted hyperlink after restart', { tag: '@linux' }, async ({ userDataDir }) => {
    const first = await launchTree(userDataDir)

    await writeClipboardText(first.app, 'https://example.com')
    await firePaste(node(first.window, 1))

    await expect(first.window.getByRole('link', { name: 'https://example.com' })).toBeVisible()

    unlockSystemClipboard()

    await closeApp(first.app)
    const second = await launchTree(userDataDir)

    await expect(second.window.getByRole('link', { name: 'https://example.com' })).toBeVisible()
  })

  // A real deletion that leaves the image only in a generation is covered by `attachment-cleanup.spec.ts`;
  // this case keeps the cleanup that a restarted application runs with no undo history.
  test(
    'retains an attachment referenced only by a generation across restart',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      seedImageGeneration(userDataDir)
      seedDocument(userDataDir, recoverySeed(false))
      const { app, window } = await launchTree(userDataDir)

      await expect(node(window, 1)).toHaveValue('Recover me')
      await expect(window.getByAltText('Attached image')).toHaveCount(0)
      await expect.poll(() => attachmentFiles(userDataDir)).toEqual(['kept.png'])

      await closeApp(app)

      expect(readPersisted(userDataDir).document.roots[0]?.attachment).toBeUndefined()
      expect(attachmentFiles(userDataDir)).toEqual(['kept.png'])
    },
  )

  test(
    'recovers a generation document including its image after the primary is damaged',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      seedImageGeneration(userDataDir)
      writeFileSync(documentPath(userDataDir), '{ damaged')
      const { app, window } = await launchTree(userDataDir)

      await expect(node(window, 1)).toHaveValue('Recover me')
      await expect(window.getByAltText('Attached image')).toBeVisible()
      expect(attachmentFiles(userDataDir)).toEqual(['kept.png'])

      await closeApp(app)
    },
  )
})

// Restoring the document, current parent and selection reads the saved file in either editing mode. The
// assertions check neither the startup mode nor the restored caret, so the case runs once.
test.describe('persistence of the selection', { tag: '@boundary' }, () => {
  configureHiddenParallelTests()

  // @requirement PRODUCT.md §16
  // @requirement PRODUCT.md §16.1.4
  // @requirement PRODUCT.md §18
  test(
    'restores the document, current parent, and selected node after restart',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      const first = await launchTree(userDataDir)

      await typeInto(node(first.window, 1), 'Projects')
      await first.window.keyboard.press('Meta+.')
      await first.window.keyboard.press('Enter')
      await typeInto(node(first.window, 1), 'Work')

      await closeApp(first.app)
      const persisted = readPersisted(userDataDir)

      expect(persisted.document.roots[0]?.text).toBe('Projects')

      const parentId = persisted.document.roots[0]!.id
      const childId = persisted.document.roots[0]!.children[0]!.id

      expect(persisted.document.roots[0]!.children[0]!.text).toBe('Work')
      expect(persisted.location).toEqual({ currentParentId: parentId, selectedNodeId: childId })

      const second = await launchTree(userDataDir)

      await expect(parent(second.window)).toHaveValue('Projects')
      await expect(node(second.window, 1)).toHaveValue('Work')
      await expect(node(second.window, 1)).toBeFocused()
    },
  )
})
