// @editing-modes: both
// @requirement PRODUCT.md §27.6
import type { Page } from '@playwright/test'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HISTORY_LIMIT } from '../../src/application/editor-history'
import { readArchive } from '../../src/infrastructure/archive/zip-test-utils'
import { deleteBranchFromMenu } from './delete-branch'
import {
  attachmentFiles,
  attachmentPath,
  clickApplicationMenuItem,
  closeApp,
  describeForEachEditingMode,
  documentGenerations,
  expect,
  fireIdleSave,
  firePaste,
  idleSavePoll,
  launchTree,
  lockSystemClipboard,
  node,
  pressShifted,
  readPersisted,
  seedDocument,
  setCursor,
  setMainWindowBounds,
  test,
  unlockSystemClipboard,
  writeClipboardText,
} from './fixtures'
import { solidPng } from './solid-png'

const note = (id: string, text: string) => ({ id, text, children: [] })
const archived = note('older', 'Previous outline')
const notebook = note('notebook', 'Project notebook')
const fieldNotes = {
  ...note('field', 'Field notes'),
  children: [
    note('site', 'North entrance'),
    {
      ...note('image', 'Reference image'),
      attachment: { id: 'retained-photo', mimeType: 'image/png', width: 40, height: 24 },
    },
  ],
}
const outline = (page: Page) => page.getByRole('region', { name: 'Archive', exact: true })
// The house button of the location bar; in Archive it shows the notes top level.
const topLevel = (page: Page) => page.getByRole('button', { name: 'Top level', exact: true })

async function openTrash(page: Page) {
  await page.keyboard.press('Meta+Shift+p')
  await page.getByRole('combobox', { name: 'Command' }).fill('Archive')
  const command = page.getByRole('option', { name: 'Show Archive', exact: true })
  await expect(command.locator('svg')).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(outline(page)).toBeVisible()
}

async function searchForTrash(page: Page) {
  await page.keyboard.press('Meta+f')
  await page.getByRole('searchbox').fill('Archive')
  const results = page.getByRole('listbox', { name: 'Search results' })
  await expect(results).toHaveAttribute('aria-busy', 'false')
  const destination = results.getByRole('option', { name: 'Archive', exact: true, selected: true })
  await expect(destination.locator('svg')).toBeVisible()
  await page.keyboard.press('Enter')
}

describeForEachEditingMode('Archive history and persistence', (mode) => {
  test(
    'saves a deleted branch and its image across restart and exports from Archive',
    {
      tag: ['@boundary', '@render'],
    },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: { roots: [archived, fieldNotes, notebook] },
        location: { currentParentId: null, selectedNodeId: archived.id },
      })
      mkdirSync(join(userDataDir, 'data', 'attachments'), { recursive: true })
      writeFileSync(attachmentPath(userDataDir, 'retained-photo'), solidPng(40, 24))
      const first = await launchTree(userDataDir, { initialMode: 'normal' })
      const page = first.window
      await openTrash(page)
      const empty = outline(page).getByText('Archive is empty', { exact: true })
      await expect(empty).toBeFocused()
      await expect(empty.locator('svg')).toBeVisible()
      const area = (await outline(page).boundingBox())!
      const group = (await empty.boundingBox())!
      expect(group.x + group.width / 2).toBeCloseTo(area.x + area.width / 2, 0)
      expect(group.y + group.height / 2).toBeCloseTo(area.y + area.height / 2, 0)
      if (mode.mode === 'vim') {
        await expect(empty).toHaveScreenshot(mode.screenshotName('empty-trash.png'))

        await page.emulateMedia({ colorScheme: 'dark' })
        await expect(page.locator('html')).toHaveAttribute('data-appearance', 'system')
        const automatic = await empty.locator('svg').evaluate((icon) => getComputedStyle(icon).opacity)
        await page.evaluate(() => globalThis.window.treeApi.setAppearance('dark'))
        await expect(page.locator('html')).toHaveAttribute('data-appearance', 'dark')
        await expect(empty.locator('svg')).toHaveCSS('opacity', automatic)
        await page.evaluate(() => globalThis.window.treeApi.setAppearance('system'))
        await page.emulateMedia({ colorScheme: null })
      }

      // `Cmd+W` does nothing; `Cmd+,` at Archive's top list returns to the notes place it was opened from.
      await page.keyboard.press('Meta+w')
      await expect(empty).toBeFocused()
      await page.keyboard.press('Meta+,')
      await expect(outline(page)).toHaveCount(0)
      await expect(node(page, 1)).toBeFocused()
      await expect(node(page, 1)).toHaveValue(archived.text)
      const remove = async (shortcut: string) => {
        if (mode.mode === 'vim') await page.keyboard.press(shortcut)
        else await deleteBranchFromMenu(first.app)
      }
      await remove('Meta+Backspace')
      await expect(node(page, 1)).toHaveValue('Field notes')
      // Vim also accepts Shift+Cmd+Backspace (PRODUCT §8.1).
      await remove('Shift+Meta+Backspace')
      await expect(node(page, 1)).toHaveValue('Project notebook')

      await openTrash(page)
      const rows = outline(page).locator('.node-row .node-text')
      await expect(rows).toHaveText(['Field notes', 'Previous outline'])
      await page.keyboard.press('Meta+Backspace')
      await expect(rows).toHaveCount(2)
      await page.keyboard.press('Meta+z')
      await expect(outline(page)).toHaveCount(0)
      await expect(node(page, 1)).toBeFocused()
      await expect(node(page, 1)).toHaveValue('Field notes')
      await openTrash(page)
      await expect(rows).toHaveText(['Previous outline'])
      await page.keyboard.press('Meta+Shift+z')
      await expect(outline(page)).toHaveCount(0)
      await expect(node(page, 1)).toHaveValue('Project notebook')
      await openTrash(page)
      await closeApp(first.app)

      // Whether Archive is shown is not saved: a launch opens the notes.
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
      await setMainWindowBounds(app, { width: 720, height: 540 })
      const list = outline(window)
      await expect(node(window, 1)).toBeFocused()
      await expect(node(window, 1)).toHaveValue('Project notebook')
      await expect(list).toHaveCount(0)
      await openTrash(window)
      await expect(list.getByText('North entrance')).toHaveCount(0)
      await window.keyboard.press('Meta+z')
      await expect(list).toBeVisible()
      await list.getByRole('button', { name: 'Expand node 1' }).click()
      await expect(list.getByText('North entrance')).toBeVisible()
      const image = list.getByRole('img', { name: 'Attached image' })
      await expect(image).toBeVisible()
      await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(40)
      if (mode.mode === 'vim') {
        // Exercise native focus traversal back from the preview without a text click resetting the command.
        const row = list.getByText('Reference image', { exact: true })
        await row.click()
        await window.keyboard.press('d')
        await image.click()
        await expect(window.getByRole('dialog', { name: 'Image preview' })).toBeVisible()
        await window.keyboard.press('Escape')
        await expect(list.getByRole('button', { name: 'Open image preview' })).toBeFocused()
        const tint = () => row.evaluate((text) => getComputedStyle(text.closest('.node-row')!, '::after').content)
        expect(await tint()).toBe('none')
        await window.keyboard.press('Shift+Tab')
        await expect(row).toBeFocused()
        expect(await tint()).not.toBe('none')
        await window.keyboard.press('d')
        await expect(row).toBeFocused()
        await window.keyboard.press('Escape')
        await window.keyboard.type('gg')
      }
      await window.mouse.move(520, 260)

      if (mode.mode === 'vim')
        for (const appearance of ['white', 'light', 'gray', 'dark'] as const) {
          await window.evaluate((value) => globalThis.window.treeApi.setAppearance(value), appearance)
          await window.emulateMedia({ colorScheme: appearance === 'dark' ? 'dark' : 'light' })
          await expect(window.locator('html')).toHaveAttribute('data-appearance', appearance)
          await expect(window).toHaveScreenshot(mode.screenshotName(`trash-${appearance}.png`), {
            clip: { x: 0, y: 0, width: 720, height: 250 },
          })
        }

      const path = join(userDataDir, 'Notes.zip')
      await app.evaluate(({ dialog }, destination) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination })
      }, path)
      await clickApplicationMenuItem(app, 'File', 'Export Notes…')

      await expect(window.locator('.data-activity')).toContainText('Exported')
      await expect(list).toBeVisible()
      const entries = readArchive(new Uint8Array(readFileSync(path)))
      expect([...entries.keys()]).toEqual(['document.json'])
      const exported = JSON.parse(new TextDecoder().decode(entries.get('document.json')))
      expect(exported.document).toEqual({ roots: [notebook] })
      expect(exported.view.workspaceTabs).toBeUndefined()
    },
  )
})

test.describe('Archive in standard editing', () => {
  test.use({ editingMode: 'standard' })

  // Only the real renderer can check the selection after native focus and clipboard dispatch.
  test('copies the selected row', { tag: ['@render', '@native-clipboard'] }, async ({ userDataDir }, testInfo) => {
    seedDocument(userDataDir, {
      document: { roots: [notebook], trash: [note('first', 'Field notes'), archived] },
      location: { currentParentId: null, selectedNodeId: notebook.id },
    })
    const { app, window } = await launchTree(userDataDir)
    await openTrash(window)
    const list = outline(window)
    const selection = list.locator('.row-selection')
    const second = list.locator('[data-read-only-node="older"]')

    await window.evaluate(() => {
      document.addEventListener('copy', (event) => event.preventDefault(), true)
    })
    await window.keyboard.press('Meta+a')
    await expect(selection).toHaveText('Field notes')
    await expect(window.locator('.status-controls .vim-mode')).toHaveText('READ ONLY')
    await window.screenshot({ path: testInfo.outputPath('selected-first.png') })
    await writeClipboardText(app, 'Before copying')
    await window.keyboard.press('Meta+c')
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('Field notes')
    unlockSystemClipboard()
    await expect(selection).toHaveText('Field notes')

    await window.keyboard.press('ArrowDown')
    await expect(second).toBeFocused()
    await expect(selection).toHaveCount(0)
    await window.evaluate(() => globalThis.window.treeApi.setAppearance('dark'))
    await window.emulateMedia({ colorScheme: 'dark' })
    await expect(window.locator('html')).toHaveAttribute('data-appearance', 'dark')
    await window.keyboard.press('Meta+a')
    await expect(selection).toHaveText('Previous outline')
    await window.screenshot({ path: testInfo.outputPath('selected-second.png') })
  })

  // @requirement PRODUCT.md §20.14
  // @requirement PRODUCT.md §20.2.28
  test(
    'returns to the Archive row after closing Search and the command panel',
    { tag: ['@linux', '@input'] },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: { roots: [notebook], trash: [fieldNotes, archived] },
        location: { currentParentId: null, selectedNodeId: notebook.id },
      })
      const { window } = await launchTree(userDataDir)
      await openTrash(window)
      const search = window.getByRole('searchbox', { name: 'Search query' })
      const older = outline(window).locator('[data-read-only-node="older"]')
      const command = window.getByRole('combobox', { name: 'Command' })
      await older.click({ position: { x: 12, y: 8 } })
      await expect(older).toBeFocused()

      await window.keyboard.press('Meta+f')
      await expect(search).toBeFocused()
      await search.fill('North entrance')
      await window.keyboard.press('Escape')

      await expect(search).toHaveCount(0)
      await expect(older).toBeFocused()

      await window.keyboard.press('Meta+Shift+p')
      await expect(command).toBeFocused()
      await window.keyboard.press('Escape')

      await expect(older).toBeFocused()

      // A cancelled query is not kept for the next Search.
      await window.keyboard.press('Meta+f')
      await expect(search).toHaveValue('')
      await window.keyboard.press('Escape')
      await older.dblclick({ position: { x: 12, y: 8 } })

      await expect(older).toBeFocused()
      await expect(older.locator('.row-selection')).toHaveText('Previous')
    },
  )

  // @requirement PRODUCT.md §27.6
  // Only the real clipboard IPC can hold a paste open while the native menu changes the view.
  test(
    'finishes a delayed paste before showing Archive and leaves it with the house button',
    { tag: ['@linux', '@boundary'] },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: { roots: [note('alpha', 'Alpha')] },
        location: { currentParentId: null, selectedNodeId: 'alpha' },
      })
      const { app, window } = await launchTree(userDataDir)
      const gate = await app.evaluateHandle(() => {
        const control = { reading: false, release() {} }
        const wait = new Promise<void>((resolve) => {
          control.release = resolve
        })
        globalThis.__treeIpc.wrap('tree:read-clipboard', async () => {
          control.reading = true
          await wait
          return { kind: 'text', text: 'X\nY' }
        })
        return control
      })
      const field = node(window, 1)
      await setCursor(field, 2)

      await firePaste(field)
      await expect.poll(() => gate.evaluate((control) => control.reading)).toBe(true)
      await clickApplicationMenuItem(app, 'Outline', 'Show Archive')
      await gate.evaluate((control) => control.release())

      await expect(outline(window)).toBeVisible()
      await topLevel(window).click()
      await expect(outline(window)).toHaveCount(0)
      await expect(node(window, 1)).toHaveValue('AlX')
      await expect(window.locator('.node-input:focus')).toHaveCount(1)
    },
  )
})

test.describe('Archive Vim navigation', () => {
  test.use({ editingMode: 'vim' })

  // @requirement PRODUCT.md §20.8
  // Real wrapped rows change the windowed list height after a distant jump.
  test('reveals the Archive caret after jumps and a clamped k', { tag: '@render' }, async ({ userDataDir }) => {
    const trash = Array.from({ length: 150 }, (_, i) =>
      note('old-' + i, 'Create a new project with a long wrapping title '.repeat(3) + i),
    )
    seedDocument(userDataDir, {
      document: { roots: [notebook], trash },
      location: { currentParentId: null, selectedNodeId: notebook.id },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await setMainWindowBounds(app, { width: 480, height: 320 })
    await openTrash(window)
    const list = outline(window)
    const offset = () => list.evaluate((element) => element.scrollTop)
    const caret = (i: number) => list.locator(`[data-read-only-node="old-${i}"] .row-caret`)

    await window.keyboard.type('G')

    const last = list.locator('[data-read-only-node="old-149"]')
    await expect(last).toBeFocused()
    expect(
      await last.evaluate((row) => row.clientHeight / parseFloat(getComputedStyle(row).lineHeight)),
    ).toBeGreaterThan(1)
    // Let the virtual list commit its measured heights before checking the destination.
    await window.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
    await expect(caret(149)).toBeInViewport({ ratio: 1 })

    await window.keyboard.type('gg')

    await expect(caret(0)).toBeInViewport({ ratio: 1 })
    await expect.poll(offset).toBe(0)

    await list.evaluate((element) => element.scrollTo(0, 46))
    await expect.poll(offset).toBe(46)
    await window.keyboard.press('k')

    await expect.poll(offset).toBe(0)
    await expect(caret(0)).toBeInViewport({ ratio: 1 })
  })

  // @requirement PRODUCT.md §27.6
  // The notes editor stays mounted and inert. Only a real window verifies the returning row owns focus.
  test('keeps the Archive caret after a background deletion', { tag: '@input' }, async ({ userDataDir }, testInfo) => {
    seedDocument(userDataDir, {
      document: { roots: [notebook, archived], trash: [fieldNotes] },
      location: { currentParentId: null, selectedNodeId: notebook.id },
    })
    mkdirSync(join(userDataDir, 'data', 'attachments'), { recursive: true })
    writeFileSync(attachmentPath(userDataDir, 'retained-photo'), solidPng(40, 24))
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await openTrash(window)
    const list = outline(window)
    const child = list.locator('[data-read-only-node="site"]')
    await window.keyboard.type('zaj0ll')
    await expect(child).toBeFocused()
    // `gt` has no command; `Ctrl+o` at the top list returns to the notes place.
    await window.keyboard.type('gt')
    await expect(child).toBeFocused()
    await expect(child.locator('.row-caret')).toHaveText('r')
    await window.keyboard.press('Escape')
    await window.keyboard.press('Control+o')
    await expect(list).toHaveCount(0)
    await expect(node(window, 1)).toBeFocused()

    await window.keyboard.press('Meta+Backspace')
    await openTrash(window)

    await expect(list.locator('.node-row').first()).toHaveText(notebook.text)
    await expect(child).toBeFocused()
    await expect(child.locator('.row-caret')).toHaveText('r')
    await window.screenshot({ path: testInfo.outputPath('archive-return.png') })
    await window.keyboard.press('l')
    await expect(child.locator('.row-caret')).toHaveText('t')
  })

  // @requirement PRODUCT.md §20.2.19
  // @requirement PRODUCT.md §20.2.23
  // Only Electron can check the painted range and actual keyboard focus after switching out of inert notes.
  test('selects and cuts deleted branches', { tag: ['@render', '@boundary'] }, async ({ userDataDir }) => {
    const url = 'https://example.com'
    const link = { ...note('link', url), links: [{ start: 0, end: url.length, url }] }
    const branch = { ...archived, children: [link] }
    const second = { ...note('second', 'Second branch'), struckThrough: true }
    seedDocument(userDataDir, {
      document: { roots: [notebook], trash: [branch, second, note('third', 'Last branch')] },
      location: { currentParentId: null, selectedNodeId: notebook.id },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await setMainWindowBounds(app, { width: 660, height: 480 })
    await openTrash(window)
    const list = outline(window)
    const selected = list.locator('.node-row-visual-selected')
    const focus = (id: string) => list.locator(`[data-read-only-node="${id}"]`)

    await window.keyboard.type('za')
    await pressShifted(window, 'V')
    await window.keyboard.press('j')

    await expect(window.locator('.vim-mode')).toHaveText('VISUAL NODE')
    await expect(focus('second')).toBeFocused()
    await expect(selected).toHaveCount(3)
    for (const colorScheme of ['light', 'dark'] as const) {
      await window.emulateMedia({ colorScheme })
      await expect(window).toHaveScreenshot(`trash-visual-${colorScheme}.png`)
    }
    await window.keyboard.press('o')
    await expect(focus('older')).toBeFocused()
    await lockSystemClipboard()
    await window.keyboard.press('y')
    const clipboard = () => app.evaluate(({ clipboard }) => clipboard.readText())
    await expect.poll(clipboard).toBe(`Previous outline\n    ${url}\nSecond branch`)
    await expect(selected).toHaveCount(0)
    await window.keyboard.type('yiw')
    await expect.poll(clipboard).toBe('Previous')
    await window.keyboard.type('dddf.')
    await expect(focus('second')).toBeFocused()
    await window.keyboard.press('.')
    await expect(focus('third')).toBeFocused()
    await expect.poll(clipboard).toBe('Second branch')
    await unlockSystemClipboard()
    await window.keyboard.type('u')
    await window.keyboard.press('Control+o')
    await expect(node(window, 1)).toBeFocused()
    await window.keyboard.type('x')
    await openTrash(window)
    await expect(focus('second')).toBeFocused()

    const status = window.locator('.status-bar')
    const notice = status.getByText('Archived nodes are read-only', { exact: true })
    await expect(notice).toHaveCount(0)
    const mode = status.locator('.vim-mode')
    const modeBefore = await mode.boundingBox()

    await window.keyboard.press('i')

    await expect(notice).toBeVisible()
    await expect(focus('second')).toBeFocused()
    await expect(mode).toHaveText('NORMAL')
    await expect(mode).toBeVisible()
    expect(await mode.boundingBox()).toEqual(modeBefore)
    const left = await status.evaluate(
      (bar) => bar.getBoundingClientRect().left + parseFloat(getComputedStyle(bar).paddingLeft),
    )
    expect((await notice.boundingBox())!.x).toBe(left)
    for (const colorScheme of ['light', 'dark'] as const) {
      await window.emulateMedia({ colorScheme })
      await expect(status).toHaveScreenshot(`trash-read-only-${colorScheme}.png`)
    }

    await window.keyboard.press('.')
    await expect(focus('second')).toHaveText('Second branch')
    await window.keyboard.press('Control+o')
    await expect(node(window, 1)).toHaveValue('roject notebook')
  })

  // @requirement PRODUCT.md §2.1
  // @requirement PRODUCT.md §2.5
  // Inspect the painted line, heading marker and link contrast together in the production renderer.
  test('draws a deleted heading and wrapped link', { tag: '@render' }, async ({ userDataDir }) => {
    const url = 'https://example.com/notes'
    const link = { start: 0, end: url.length, url }
    const text = url + '/a-long-path-that-wraps-in-the-narrow-column'
    const branch = {
      id: 'trip',
      text: 'Trip 2026-12-13',
      starred: true,
      children: [
        // The first address has no saved link range: its text alone makes it a hyperlink (PRODUCT §13).
        note('path', text),
        { ...note('done', url), links: [link], struckThrough: true, starred: true },
        note('date', 'Check 2026-02-31'),
      ],
    }
    seedDocument(userDataDir, {
      document: { roots: [notebook], trash: [branch] },
      location: { currentParentId: null, selectedNodeId: notebook.id },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await setMainWindowBounds(app, { width: 660, height: 480 })
    await openTrash(window)

    await window.keyboard.press('Enter')
    await window.keyboard.press('End')
    await expect(outline(window).locator('.row-caret')).toHaveText('n')
    await expect(outline(window).locator('a')).toHaveCount(2)
    // Keep the pointer below the captured area.
    await window.mouse.move(600, 460)

    const clip = { x: 0, y: 0, width: 660, height: 200 }
    for (const colorScheme of ['light', 'dark'] as const) {
      await window.emulateMedia({ colorScheme })
      await expect(window).toHaveScreenshot(`trash-branch-${colorScheme}.png`, { clip })
    }
  })

  // @requirement PRODUCT.md §20.2.28
  test(
    'routes a shifted colon to the active Vim editor or deleted row',
    { tag: ['@linux', '@input'] },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: { roots: [note('one', 'At 10:30')], trash: [note('old', 'At 11:45')] },
        location: { currentParentId: null, selectedNodeId: 'one' },
      })
      const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
      const editor = node(window, 1)
      const command = window.getByRole('combobox', { name: 'Command' })
      await editor.focus()

      await window.keyboard.type('0f')
      await pressShifted(window, 'Semicolon')

      await expect(editor).toBeFocused()
      expect(await editor.evaluate((field: HTMLTextAreaElement) => field.selectionStart)).toBe(5)

      await openTrash(window)
      const list = outline(window)
      await window.keyboard.type('0f')
      await pressShifted(window, 'Semicolon')

      await expect(list.locator('.row-caret')).toHaveText(':')
      await expect(command).toHaveCount(0)

      await pressShifted(window, 'Semicolon')
      await expect(command).toBeFocused()
      await window.keyboard.press('Escape')
      await window.keyboard.press('l')
      await expect(list.locator('.row-caret')).toHaveText('4')
    },
  )

  // @requirement PRODUCT.md §20.2.9
  test(
    'crosses an attached image with horizontal and vertical motions',
    { tag: ['@input', '@render', '@boundary'] },
    async ({ userDataDir }, info) => {
      const photo = fieldNotes.children[1]!
      const imageOnly = { ...photo, id: 'image-only', text: '' }
      seedDocument(userDataDir, {
        document: { roots: [notebook], trash: [photo, archived, imageOnly] },
        location: { currentParentId: null, selectedNodeId: notebook.id },
      })
      mkdirSync(join(userDataDir, 'data', 'attachments'), { recursive: true })
      writeFileSync(attachmentPath(userDataDir, 'retained-photo'), solidPng(40, 24))
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
      await openTrash(window)
      const list = outline(window)
      const image = list.locator('.attachment-image-caret')
      const text = list.locator('.row-caret')
      await expect(list.getByRole('img', { name: 'Attached image' }).first()).toBeVisible()

      await window.keyboard.type('llj')

      await expect(image).toBeInViewport()
      await expect(text).toHaveCount(0)
      await pressShifted(window, 'V')
      await window.keyboard.press('k')
      await window.keyboard.press('Escape')
      await expect(image).toBeInViewport()
      const expectFrame = async (imageOnly: boolean) => {
        const frame = await image.evaluate((button) => {
          const row = button.closest('.node-row')!
          const style = getComputedStyle(row, '::after')
          const { top, height } = button.getBoundingClientRect()
          return {
            offset: top - row.getBoundingClientRect().top,
            height,
            band: { top: parseFloat(style.top), height: parseFloat(style.height) },
          }
        })
        if (imageOnly) expect(frame.offset).toBe(0)
        expect(frame.band).toEqual({ top: frame.offset - 4, height: frame.height + 8 })
      }
      await expectFrame(false)
      await window.screenshot({ path: info.outputPath('deleted-image-caret.png') })
      await window.keyboard.press('u')
      await window.keyboard.press('Control+r')
      await expect(image).toBeVisible()
      await window.keyboard.press('k')
      await expect(text).toHaveText('f')
      await expect(image).toHaveCount(0)

      for (const keys of ['$ll', 'jj']) {
        await window.keyboard.type('gg' + keys)
        await expect(list.locator('[data-read-only-node="older"]')).toBeFocused()
        await expect(text).toHaveText('P')
        await expect(image).toHaveCount(0)
      }

      await window.keyboard.press('ArrowLeft')
      await expect(image).toBeVisible()
      await window.keyboard.press('h')
      await expect(text).toHaveText('e')
      await window.keyboard.type('ll')
      await window.keyboard.press('ArrowUp')
      await expect(image).toBeVisible()
      await window.keyboard.press('k')
      await expect(text).toHaveText('R')
      await window.keyboard.press('G')
      await window.keyboard.press('j')
      await expect(list.locator('[data-read-only-node="image-only"]')).toBeFocused()
      await expect(image).toBeVisible()
      await expect(text).toHaveCount(0)
      await expectFrame(true)
      await window.screenshot({ path: info.outputPath('deleted-image-only.png') })
      await window.keyboard.press('k')
      await expect(list.locator('[data-read-only-node="older"]')).toBeFocused()

      await window.keyboard.type('gg$l')
      const hasPng = () =>
        app.evaluate(async ({ clipboard }) => (await clipboard.read()).some((item) => item.types.includes('image/png')))
      await lockSystemClipboard()
      for (const keys of ['yy', 'dd']) {
        await writeClipboardText(app, 'Before copying')
        await window.keyboard.type(keys)
        await expect.poll(hasPng).toBe(true)
      }
      unlockSystemClipboard()
      await expect(list.locator('[data-read-only-node="older"]')).toBeFocused()
    },
  )

  // @requirement PRODUCT.md §16.1.4
  // Only Electron lays out the hidden notes viewport while the quit flush captures its position.
  test(
    'saves the notes heading while Archive scrolls',
    { tag: ['@linux', '@boundary'] },
    async ({ userDataDir }, info) => {
      const children = Array.from({ length: 100 }, (_, i) => note(`old-${i}`, `Archived row ${i + 1}`))
      const location = { currentParentId: notebook.id, selectedNodeId: notebook.id }
      seedDocument(userDataDir, {
        document: {
          roots: [{ ...notebook, children: [note('live', 'Current row')] }],
          trash: [{ ...archived, children }],
        },
        location,
      })
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
      const headingTop = (page: Page) =>
        page.locator('.scroll-viewport .current-parent').evaluate((row) => Math.round(row.getBoundingClientRect().top))
      const top = await headingTop(window)

      await openTrash(window)
      await window.keyboard.press('Enter')
      await expect(outline(window).getByText('Archived row 1', { exact: true })).toBeFocused()
      // Opening Archive saves nothing by itself; an Archive cut makes the quit flush save the notes place.
      await window.keyboard.press('d')
      await window.keyboard.press('d')
      await expect(outline(window).getByText('Archived row 2', { exact: true })).toBeFocused()
      await outline(window).evaluate((list) => list.scrollTo(0, list.scrollHeight))
      await expect(outline(window).locator('.current-parent')).not.toBeInViewport()
      await closeApp(app)

      expect(readPersisted(userDataDir)).toMatchObject({ location, view: { selectedRowTop: top } })
      // A launch opens the notes, never Archive.
      const next = await launchTree(userDataDir, { initialMode: 'normal' })
      await expect(outline(next.window)).toHaveCount(0)
      await expect(next.window.locator('.scroll-viewport .current-parent-input')).toBeFocused()
      expect(await headingTop(next.window)).toBe(top)
      await next.window.screenshot({ path: info.outputPath('notes-heading.png') })
    },
  )

  // @requirement PRODUCT.md §17
  test(
    'keeps a cut image after history and backups release it',
    { tag: ['@linux', '@boundary'] },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: { roots: [notebook], trash: [fieldNotes] },
        location: { currentParentId: null, selectedNodeId: notebook.id },
      })
      mkdirSync(join(userDataDir, 'data', 'attachments'), { recursive: true })
      const png = solidPng(40, 24)
      writeFileSync(attachmentPath(userDataDir, 'retained-photo'), png)
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
      await window.clock.install()
      await openTrash(window)
      await lockSystemClipboard()
      writeFileSync(attachmentPath(userDataDir, 'before-cut'), png)
      await window.keyboard.type('dd')
      await expect(outline(window).getByText('Archive is empty')).toBeFocused()
      await window.keyboard.press('Meta+,')
      await expect(outline(window)).toHaveCount(0)
      await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('Field notes')
      unlockSystemClipboard()
      await fireIdleSave(window)
      await expect.poll(() => attachmentFiles(userDataDir), idleSavePoll).toEqual(['retained-photo.png'])

      // Only this isolated profile's old generations still refer to the cut branch on disk.
      for (const generation of documentGenerations(userDataDir)) {
        rmSync(join(userDataDir, 'data', generation))
      }
      writeFileSync(attachmentPath(userDataDir, 'after-cut'), png)
      for (let edit = 0; edit < HISTORY_LIMIT; edit++) await window.keyboard.press('Meta+Enter')
      await fireIdleSave(window)

      await expect.poll(() => attachmentFiles(userDataDir), idleSavePoll).toEqual(['retained-photo.png'])
      await window.keyboard.type('pza')
      await expect(window.getByRole('img', { name: 'Attached image' })).toBeVisible()
    },
  )

  // @requirement PRODUCT.md §27.6
  // @requirement PRODUCT.md §20.2.22
  test('yanks a deleted branch over a prior cut', { tag: ['@linux', '@boundary'] }, async ({ userDataDir }) => {
    const branch = { ...archived, children: [note('child', 'Nested row')] }
    seedDocument(userDataDir, {
      document: { roots: [note(fieldNotes.id, fieldNotes.text), notebook], trash: [branch] },
      location: { currentParentId: null, selectedNodeId: fieldNotes.id },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const clipboard = () => app.evaluate(({ clipboard }) => clipboard.readText())
    await node(window, 1).focus()
    await lockSystemClipboard()
    await window.keyboard.type('dd')
    await expect.poll(clipboard).toBe('Field notes')
    await openTrash(window)

    await window.keyboard.type('jyy')

    await expect.poll(clipboard).toBe('Previous outline\n    Nested row')
    unlockSystemClipboard()
    await window.keyboard.press('Control+o')
    await window.keyboard.type('p')
    await expect(node(window, 2)).toHaveValue('Previous outline')
    await window.keyboard.type('za')
    await expect(node(window, 3)).toHaveValue('Nested row')
    await openTrash(window)
    await expect(outline(window).locator('.node-row .node-text')).toHaveText(['Field notes', 'Previous outline'])
  })

  // @requirement PRODUCT.md §27.6
  // @requirement PRODUCT.md §20.2.21
  test(
    'moves cut branches between notes and Archive across restarts',
    { tag: ['@linux', '@boundary'] },
    async ({ userDataDir }, testInfo) => {
      seedDocument(userDataDir, {
        document: { roots: [fieldNotes, notebook], trash: [archived] },
        location: { currentParentId: null, selectedNodeId: fieldNotes.id },
      })
      mkdirSync(join(userDataDir, 'data', 'attachments'), { recursive: true })
      writeFileSync(attachmentPath(userDataDir, 'retained-photo'), solidPng(40, 24))
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
      const rows = outline(window).locator('.node-row .node-text')
      const clipboard = () => app.evaluate(({ clipboard }) => clipboard.readText())
      await node(window, 1).focus()
      await lockSystemClipboard()

      await window.keyboard.type('dd')
      await expect.poll(clipboard).toBe('Field notes')
      unlockSystemClipboard()
      await openTrash(window)
      await expect(rows).toHaveText(['Field notes', 'Previous outline'])
      await window.keyboard.press('Control+o')
      await window.keyboard.type('p')
      await expect(node(window, 2)).toHaveValue('Field notes')
      await openTrash(window)
      await expect(rows).toHaveText(['Previous outline'])

      await window.keyboard.press('u')
      await expect(node(window, 1)).toHaveValue('Project notebook')
      await openTrash(window)
      await window.keyboard.type('zajj')
      await expect(rows.nth(2)).toBeFocused()
      await lockSystemClipboard()
      await window.keyboard.type('dd')
      await expect.poll(clipboard).toBe('Reference image')
      unlockSystemClipboard()

      await expect(rows).toHaveText(['Field notes', 'North entrance', 'Previous outline'])
      await expect(rows.nth(1)).toBeFocused()
      await expect(window.locator('.status-controls .vim-mode')).toHaveText('NORMAL')
      await window.screenshot({ path: testInfo.outputPath('after-deleted-cut.png') })
      await window.keyboard.press('u')
      await expect(outline(window)).toBeVisible()
      await expect(rows.nth(2)).toHaveText('Reference image')
      await expect(rows.nth(2)).toBeFocused()
      await window.screenshot({ path: testInfo.outputPath('after-deleted-undo.png') })
      await window.keyboard.press('Control+r')
      await expect(rows).toHaveText(['Field notes', 'North entrance', 'Previous outline'])
      await expect(rows.nth(1)).toBeFocused()
      await window.keyboard.press('Control+o')
      await window.keyboard.type('P')
      await expect(node(window, 1)).toHaveValue('Reference image')
      await expect(window.getByRole('img', { name: 'Attached image' })).toBeVisible()
      await closeApp(app)

      const restarted = await launchTree(userDataDir, { initialMode: 'normal' })
      await expect(node(restarted.window, 1)).toHaveValue('Reference image')
      await expect(restarted.window.getByRole('img', { name: 'Attached image' })).toBeVisible()
      await openTrash(restarted.window)
      await restarted.window.keyboard.type('za')
      await expect(outline(restarted.window).locator('.node-row .node-text')).toHaveText([
        'Field notes',
        'North entrance',
        'Previous outline',
      ])
      await restarted.window.keyboard.type('dj')
      await expect(outline(restarted.window).getByText('Archive is empty')).toBeFocused()
      await restarted.window.keyboard.press('u')
      await expect(outline(restarted.window)).toBeVisible()
      await expect(outline(restarted.window).getByText('Field notes', { exact: true })).toBeFocused()
      await expect(outline(restarted.window).locator('.node-row .node-text')).toHaveText([
        'Field notes',
        'North entrance',
        'Previous outline',
      ])
      await restarted.window.keyboard.press('v')
      await expect(restarted.window.locator('.status-controls .vim-mode')).toHaveText('VISUAL')
      await restarted.window.keyboard.press('Meta+Shift+z')
      await expect(outline(restarted.window).getByText('Archive is empty')).toBeFocused()
      await expect(restarted.window.locator('.status-controls .vim-mode')).toHaveText('READ ONLY')
      await restarted.window.screenshot({ path: testInfo.outputPath('after-deleted-redo.png') })
      await restarted.window.keyboard.press('u')
      await expect(outline(restarted.window).getByText('Field notes', { exact: true })).toBeFocused()
    },
  )

  test(
    'uses Vim navigation, view switching and shared history in a long deleted branch',
    {
      tag: ['@linux', '@input', '@render'],
    },
    async ({ userDataDir }, testInfo) => {
      const children = Array.from({ length: 5_000 }, (_, index) => note(`child-${index}`, `Line ${index + 1}`))
      seedDocument(userDataDir, {
        document: { roots: [{ ...fieldNotes, children }, notebook] },
        location: { currentParentId: null, selectedNodeId: fieldNotes.id },
      })
      const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
      await node(window, 1).focus()
      await window.keyboard.press('Meta+Backspace')
      const pin = window.locator('.always-on-top-toggle')
      const pinLeft = await pin.evaluate((button) => button.getBoundingClientRect().left)
      await openTrash(window)
      const list = outline(window)
      const command = window.getByRole('combobox', { name: 'Command' })
      const vimMode = window.locator('.status-controls .vim-mode')
      await expect(list.getByText('Field notes', { exact: true })).toBeFocused()
      expect(await pin.evaluate((button) => button.getBoundingClientRect().left)).toBe(pinLeft)
      expect(await vimMode.evaluate((badge) => innerWidth - badge.getBoundingClientRect().right)).toBe(16)
      await window.screenshot({ path: testInfo.outputPath('deleted-status.png') })

      await window.keyboard.press('Enter')
      await expect(list.getByText('Line 1', { exact: true })).toBeFocused()
      await window.keyboard.press('h')
      await expect(list.locator('.current-parent .read-only-node')).toBeFocused()
      await window.keyboard.type('lllllll')
      await expect(list.getByText('Line 2', { exact: true })).toBeFocused()
      await window.keyboard.type('gg')
      await expect(list.locator('.current-parent .read-only-node')).toBeFocused()
      await window.keyboard.press('j')
      await expect(list.getByText('Line 1', { exact: true })).toBeFocused()
      await window.keyboard.press('d')
      await window.getByRole('button', { name: 'Archive', exact: true }).click()
      await expect(list.getByText('Field notes', { exact: true })).toBeFocused()
      await window.keyboard.press('d')
      await expect(list.getByText('Field notes', { exact: true })).toBeFocused()
      await window.keyboard.press('Escape')

      await window.keyboard.type('v:')
      await expect(vimMode).toHaveText('VISUAL')
      await expect(command).toHaveCount(0)
      await window.keyboard.press('Meta+Shift+p')
      await expect(command).toBeFocused()
      await window.keyboard.press('Escape')
      await expect(vimMode).toHaveText('VISUAL')
      await expect(list.getByText('Field notes', { exact: true })).toBeFocused()
      await window.keyboard.press('Escape')
      await window.keyboard.press(':')
      await expect(command).toBeFocused()
      await window.keyboard.press('Escape')

      await window.keyboard.type('zad')
      await window.keyboard.press('Meta+Shift+p')
      await expect(command).toBeFocused()
      await window.keyboard.press('Escape')
      await window.keyboard.press('j')
      await expect(list.getByText('Line 1', { exact: true })).toBeFocused()
      await window.keyboard.press('G')

      await expect(list.getByText('Line 5000', { exact: true })).toBeFocused()
      await expect(list.getByText('Line 5000', { exact: true })).toBeInViewport()
      expect(await list.locator('.node-row').count()).toBeLessThan(120)
      await window.keyboard.type('K'.repeat(10))
      const match = list.locator('[data-read-only-node="child-4899"]')
      await expect(match).toHaveText('Line 4900')
      await expect(match).toBeFocused()
      await expect(match).toBeInViewport()
      await window.keyboard.press('Control+o')
      await expect(list).toHaveCount(0)
      await expect(node(window, 1)).toBeFocused()
      expect(await pin.evaluate((button) => button.getBoundingClientRect().left)).toBe(pinLeft)
      await window.screenshot({ path: testInfo.outputPath('notes-status.png') })
      await openTrash(window)
      await expect(match).toBeFocused()
      await expect(match).toBeInViewport()
      await window.keyboard.type('du')
      await expect(list).toBeVisible()
      await window.keyboard.press('u')
      await expect(list).toHaveCount(0)
      await expect(node(window, 1)).toBeFocused()
      await expect(node(window, 1)).toHaveValue('Field notes')

      await searchForTrash(window)
      await expect(list.getByText('Archive is empty')).toBeFocused()
      await window.keyboard.press('Control+r')
      await expect(list).toHaveCount(0)
      await expect(node(window, 1)).toHaveValue('Project notebook')
    },
  )

  // @requirement PRODUCT.md §20.14
  // @requirement PRODUCT.md §27.6
  test(
    'opens Search in Archive from the native menu, / and Cmd+F, and searches the shown view',
    { tag: ['@linux', '@input', '@boundary'] },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [notebook],
          trash: [note('kept', 'Kept row'), note('alpha', 'Deleted alpha'), note('beta', 'Deleted beta')],
        },
        location: { currentParentId: null, selectedNodeId: notebook.id },
      })
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
      await openTrash(window)
      const list = outline(window)
      const search = window.getByRole('searchbox', { name: 'Search query' })
      const dialog = window.getByRole('dialog', { name: 'Search' })
      const kept = list.locator('[data-read-only-node="kept"]')
      const next = list.locator('[data-read-only-node="beta"]')
      await expect(kept).toBeFocused()

      // `n`, `N`, `Cmd+G` and `Shift+Cmd+G` have no command.
      await window.keyboard.type('nN')
      await window.keyboard.press('Meta+g')
      await window.keyboard.press('Meta+Shift+g')
      await expect(kept).toBeFocused()
      await expect(search).toHaveCount(0)

      // Opening Search drops a pending cut.
      await window.keyboard.press('d')
      await clickApplicationMenuItem(app, 'Edit', 'Search…')

      await expect(search).toBeFocused()
      // Search follows the main view: Archive lists deleted rows and no note.
      await search.fill('Project notebook')
      await expect(dialog.getByText('No results')).toBeVisible()
      await window.keyboard.press('Escape')
      await expect(kept).toBeFocused()
      await window.keyboard.press('d')
      await window.keyboard.press('Escape')
      await expect(list.locator('[data-read-only-node]')).toHaveCount(3)

      await window.keyboard.press('/')
      await expect(search).toBeFocused()
      await expect(search).toHaveValue('')
      await search.fill('Deleted beta')
      await expect(dialog.locator('.recent-node-text', { hasText: 'Deleted beta' })).toBeVisible()
      await window.keyboard.press('Enter')
      await expect(list).toBeVisible()
      await expect(next).toBeFocused()

      // The Top level destination leaves Archive for the notes top level.
      await window.keyboard.press('Meta+f')
      await dialog.getByRole('option', { name: 'Top level', exact: true }).click()
      await expect(list).toHaveCount(0)
      await expect(window.locator('[data-node-id="notebook"] .node-input')).toBeFocused()
      await window.keyboard.press('Meta+f')
      await search.fill('Deleted beta')
      await expect(dialog.getByText('No results')).toBeVisible()
      await search.fill('Project notebook')
      await expect(dialog.locator('.recent-node-text', { hasText: 'Project notebook' })).toBeVisible()
    },
  )
})
