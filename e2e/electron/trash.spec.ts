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

  // @requirement PRODUCT.md §27.6.1
  // Only the real renderer can check the native selection and the clipboard after real keys and a real drag.
  test(
    'selects and copies no row text with the keyboard or the pointer',
    { tag: ['@render', '@native-clipboard'] },
    async ({ userDataDir }, testInfo) => {
      seedDocument(userDataDir, {
        document: { roots: [notebook], trash: [note('first', 'Field notes'), archived] },
        location: { currentParentId: null, selectedNodeId: notebook.id },
      })
      const { app, window } = await launchTree(userDataDir)
      await openTrash(window)
      const list = outline(window)
      const first = list.locator('[data-read-only-node="first"]')
      const second = list.locator('[data-read-only-node="older"]')
      const selectedText = () => window.evaluate(() => getSelection()!.toString())
      const clipboard = () => app.evaluate(({ clipboard }) => clipboard.readText())
      await expect(first).toBeFocused()

      await writeClipboardText(app, 'Before copying')
      await window.keyboard.press('Meta+a')
      await window.keyboard.press('Shift+ArrowRight')
      await window.keyboard.press('Shift+End')
      await window.keyboard.press('Meta+c')
      // A later key is handled after the copy shortcut, so an export would have reached the clipboard by now.
      await window.keyboard.press('ArrowDown')
      await expect(second).toBeFocused()

      expect(await selectedText()).toBe('')
      expect(await clipboard()).toBe('Before copying')
      await expect(window.locator('.status-controls .vim-mode')).toHaveText('READ ONLY')
      await expect(list.locator('.node-text > *')).toHaveCount(0)

      // A drag across the text and a double click select nothing, and the press selects the row.
      const box = (await first.boundingBox())!
      await window.mouse.move(box.x + 4, box.y + box.height / 2)
      await window.mouse.down()
      await window.mouse.move(box.x + 70, box.y + box.height / 2, { steps: 4 })
      await window.mouse.up()
      await expect(first).toBeFocused()
      await second.dblclick({ position: { x: 12, y: 8 } })
      await expect(second).toBeFocused()

      expect(await selectedText()).toBe('')
      await window.keyboard.press('Meta+c')
      await window.keyboard.press('ArrowUp')
      await expect(first).toBeFocused()
      expect(await clipboard()).toBe('Before copying')
      unlockSystemClipboard()
      await window.screenshot({ path: testInfo.outputPath('no-text-selection.png') })

      // A press released on another row, and a secondary press, select the pressed row at once.
      const target = (await second.boundingBox())!
      await window.mouse.move(target.x + 4, target.y + target.height / 2)
      await window.mouse.down()
      await window.mouse.move(box.x + 40, box.y + box.height / 2, { steps: 4 })
      await window.mouse.up()
      await expect(second).toBeFocused()
      await expect(second).toHaveAttribute('data-read-only-line', '0')
      await first.click({ button: 'right', position: { x: 12, y: 8 } })
      await expect(first).toBeFocused()
      await expect(first).toHaveAttribute('data-read-only-line', '0')
      expect(await selectedText()).toBe('')
    },
  )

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
      await older.click({ position: { x: 12, y: 8 } })

      await expect(older).toBeFocused()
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
  // @requirement PRODUCT.md §27.6.1
  // Real wrapped rows change the windowed list height after a distant jump.
  test('reveals the selected Archive line after jumps and a clamped k', { tag: '@render' }, async ({ userDataDir }) => {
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
    /** Whether the tint of the selected line of a row lies wholly inside the Archive viewport. */
    const lineShown = (i: number) =>
      list.evaluate((scroller, id) => {
        const text = scroller.querySelector(`[data-read-only-node="${id}"][data-read-only-line]`)
        const row = text?.closest('.node-row')
        if (!row) return false
        const band = getComputedStyle(row, '::after')
        const top = row.getBoundingClientRect().top + parseFloat(band.top)
        const view = scroller.getBoundingClientRect()
        return band.content !== 'none' && top >= view.top && top + parseFloat(band.height) <= view.bottom
      }, `old-${i}`)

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
    await expect.poll(() => lineShown(149)).toBe(true)

    await window.keyboard.type('gg')

    await expect.poll(() => lineShown(0)).toBe(true)
    await expect.poll(offset).toBe(0)

    await list.evaluate((element) => element.scrollTo(0, 46))
    await expect.poll(offset).toBe(46)
    await window.keyboard.press('k')

    await expect.poll(offset).toBe(0)
    await expect.poll(() => lineShown(0)).toBe(true)

    // Each j shows the next display line of the wrapped row before it leaves the row.
    const first = list.locator('[data-read-only-node="old-0"]')
    const lineHeight = await first.evaluate((row) => parseFloat(getComputedStyle(row).lineHeight))
    const lines = await first.evaluate((row, height) => Math.round(row.clientHeight / height), lineHeight)
    const band = (row: Element) => parseFloat(getComputedStyle(row.closest('.node-row')!, '::after').top)
    const bandTop = () => first.evaluate(band)
    const start = await bandTop()
    for (let line = 1; line < lines; line++) {
      await window.keyboard.press('j')
      await expect.poll(bandTop).toBe(start + line * lineHeight)
      await expect(first).toBeFocused()
    }
    await window.keyboard.press('j')
    await expect(list.locator('[data-read-only-node="old-1"]')).toBeFocused()
    await window.keyboard.press('k')
    await expect(first).toBeFocused()
    await expect.poll(bandTop).toBe(start + (lines - 1) * lineHeight)
  })

  // @requirement PRODUCT.md §27.6
  // The notes editor stays mounted and inert. Only a real window verifies the returning row owns focus.
  test(
    'keeps the selected Archive line after a background deletion',
    { tag: '@input' },
    async ({ userDataDir }, testInfo) => {
      const site = note('site', 'North entrance\nSouth exit')
      const branch = { ...fieldNotes, children: [site, fieldNotes.children[1]!] }
      seedDocument(userDataDir, {
        document: { roots: [notebook, archived], trash: [branch] },
        location: { currentParentId: null, selectedNodeId: notebook.id },
      })
      mkdirSync(join(userDataDir, 'data', 'attachments'), { recursive: true })
      writeFileSync(attachmentPath(userDataDir, 'retained-photo'), solidPng(40, 24))
      const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
      await openTrash(window)
      const list = outline(window)
      const child = list.locator('[data-read-only-node="site"]')
      // The second line starts after the fourteen characters of the first and the line break.
      const secondLine = String(site.text.indexOf('South'))
      await window.keyboard.type('zajj')
      await expect(child).toBeFocused()
      // `gt` has no command; `Ctrl+o` at the top list returns to the notes place.
      await window.keyboard.type('gt')
      await expect(child).toBeFocused()
      await expect(child).toHaveAttribute('data-read-only-line', secondLine)
      await window.keyboard.press('Escape')
      await window.keyboard.press('Control+o')
      await expect(list).toHaveCount(0)
      await expect(node(window, 1)).toBeFocused()

      await window.keyboard.press('Meta+Backspace')
      await openTrash(window)

      await expect(list.locator('.node-row').first()).toHaveText(notebook.text)
      await expect(child).toBeFocused()
      await expect(child).toHaveAttribute('data-read-only-line', secondLine)
      await window.screenshot({ path: testInfo.outputPath('archive-return.png') })
      await window.keyboard.press('k')
      await expect(child).toBeFocused()
      await expect(child).toHaveAttribute('data-read-only-line', '0')
    },
  )

  // @requirement PRODUCT.md §20.2.19
  // @requirement PRODUCT.md §20.2.23
  // Only Electron can check the painted range and actual keyboard focus after switching out of inert notes.
  test('selects and cuts deleted branches', { tag: ['@render', '@boundary'] }, async ({ userDataDir }) => {
    const url = 'https://example.com'
    const link = note('link', url)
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
    // A yank of text inside the row takes nothing: the clipboard still holds the branches until the cut.
    await window.keyboard.type('yiwyw')
    await expect(focus('older')).toBeFocused()
    expect(await clipboard()).toBe(`Previous outline\n    ${url}\nSecond branch`)
    await window.keyboard.type('dddf.')
    await expect.poll(clipboard).toBe('Previous outline')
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
  // @requirement PRODUCT.md §27.6.1
  // Inspect the painted line, heading marker and link contrast together in the production renderer.
  test('draws a deleted heading and wrapped link', { tag: '@render' }, async ({ userDataDir }) => {
    const url = 'https://example.com/notes'
    const text = url + '/a-long-path-in-the-narrow-column and the words after it wrap onto a second line of the row'
    const branch = {
      id: 'trip',
      text: 'Trip 2026-12-13',
      starred: true,
      children: [
        note('path', text),
        { ...note('done', url), struckThrough: true, starred: true },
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

    // The tint follows the second display line of the row that starts with a link, and the row draws no caret.
    const path = outline(window).locator('[data-read-only-node="path"]')
    await window.keyboard.press('Enter')
    await expect(path).toBeFocused()
    await window.keyboard.press('j')
    await window.keyboard.press('End')
    await expect(path).toBeFocused()
    await expect(path).not.toHaveAttribute('data-read-only-line', '0')
    const band = await path.evaluate((row) => {
      const style = getComputedStyle(row.closest('.node-row')!, '::after')
      const lineHeight = parseFloat(getComputedStyle(row).lineHeight)
      const text = row.getBoundingClientRect().top - row.closest('.node-row')!.getBoundingClientRect().top
      return { line: (parseFloat(style.top) - text) / lineHeight, height: parseFloat(style.height) / lineHeight }
    })
    expect(band.height).toBe(1)
    expect(Math.round(band.line)).toBe(1)
    await expect(path.locator(':scope > :not(a)')).toHaveCount(0)
    await expect(outline(window).locator('a')).toHaveCount(2)
    // Keep the pointer below the captured area.
    await window.mouse.move(600, 460)

    const clip = { x: 0, y: 0, width: 660, height: 200 }
    for (const colorScheme of ['light', 'dark'] as const) {
      await window.emulateMedia({ colorScheme })
      await expect(window).toHaveScreenshot(`trash-branch-${colorScheme}.png`, { clip })
    }

    // As in notes, a plain click on a hyperlink only selects its row, and Cmd+click opens the address once.
    await app.evaluate(({ shell }) => {
      const control = globalThis as typeof globalThis & { __openedUrls?: string[] }
      control.__openedUrls = []
      shell.openExternal = async (opened: string): Promise<void> => {
        control.__openedUrls!.push(opened)
      }
    })
    const opened = () => app.evaluate(() => (globalThis as { __openedUrls?: string[] }).__openedUrls)
    const done = outline(window).locator('[data-read-only-node="done"]')
    await done.getByRole('link').click()
    await done.getByRole('link').click({ button: 'middle' })
    await expect(done).toBeFocused()
    // A later key is handled after the clicks, so an opened address would have been recorded by now.
    await window.keyboard.press('k')
    await expect(path).toBeFocused()
    expect(await opened()).toEqual([])

    await done.getByRole('link').click({ modifiers: ['Meta'] })

    await expect(done).toBeFocused()
    await expect.poll(opened).toEqual([url])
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
      const row = outline(window).locator('[data-read-only-node="old"]')
      await expect(row).toBeFocused()
      // A find motion goes nowhere in Archive, but it still takes the colon as its character.
      await window.keyboard.type('f')
      await pressShifted(window, 'Semicolon')
      await window.keyboard.type('d')

      await expect(row).toBeFocused()
      await expect(command).toHaveCount(0)

      await window.keyboard.press('Escape')
      await pressShifted(window, 'Semicolon')
      await expect(command).toBeFocused()
      await window.keyboard.press('Escape')
      await expect(row).toBeFocused()
    },
  )

  // @requirement PRODUCT.md §20.2.9
  test(
    'stops on an attached image between the lines of two rows',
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
      // The row whose text has a selected line. A row with its image selected has none.
      const text = list.locator('[data-read-only-line]')
      const row = (id: string) => list.locator(`[data-read-only-node="${id}"]`)
      await expect(list.getByRole('img', { name: 'Attached image' }).first()).toBeVisible()
      await expect(text).toHaveAttribute('data-read-only-node', photo.id)

      await window.keyboard.type('j')

      await expect(image).toBeInViewport()
      await expect(row(photo.id)).toBeFocused()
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
      await expect(text).toHaveAttribute('data-read-only-node', photo.id)
      await expect(image).toHaveCount(0)

      // The keys that crossed onto the image from inside the text stay on the line.
      await window.keyboard.type('$ll')
      await window.keyboard.press('ArrowRight')
      await expect(row(photo.id)).toBeFocused()
      await expect(text).toHaveAttribute('data-read-only-node', photo.id)
      await expect(image).toHaveCount(0)

      await window.keyboard.type('ggjj')
      await expect(row('older')).toBeFocused()
      await expect(text).toHaveAttribute('data-read-only-node', 'older')
      await expect(image).toHaveCount(0)

      await window.keyboard.press('ArrowUp')
      await expect(row(photo.id)).toBeFocused()
      await expect(image).toBeVisible()
      await window.keyboard.press('k')
      await expect(text).toHaveAttribute('data-read-only-node', photo.id)
      await expect(image).toHaveCount(0)
      await window.keyboard.press('G')
      await window.keyboard.press('j')
      await expect(row('image-only')).toBeFocused()
      await expect(image).toBeVisible()
      await expect(text).toHaveCount(0)
      await expectFrame(true)
      await window.screenshot({ path: info.outputPath('deleted-image-only.png') })
      await window.keyboard.press('k')
      await expect(row('older')).toBeFocused()

      await window.keyboard.type('ggj')
      await expect(image).toBeVisible()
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
      await pressShifted(restarted.window, 'V')
      await expect(restarted.window.locator('.status-controls .vim-mode')).toHaveText('VISUAL NODE')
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
      // The keys that moved a caret through the text stay on the row; k and j cross to the heading and back.
      await window.keyboard.type('hlwb$0')
      await expect(list.getByText('Line 1', { exact: true })).toBeFocused()
      await window.keyboard.press('k')
      await expect(list.locator('.current-parent .read-only-node')).toBeFocused()
      await window.keyboard.type('jj')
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

      await pressShifted(window, 'V')
      await window.keyboard.type(':')
      await expect(vimMode).toHaveText('VISUAL NODE')
      await expect(command).toHaveCount(0)
      await window.keyboard.press('Meta+Shift+p')
      await expect(command).toBeFocused()
      await window.keyboard.press('Escape')
      await expect(vimMode).toHaveText('VISUAL NODE')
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
