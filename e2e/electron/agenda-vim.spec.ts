// @editing-modes: vim
import type { Locator, Page } from '@playwright/test'
import type { TreeNode } from '../../src/domain/document'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  expect,
  launchTree,
  lockSystemClipboard,
  readPersisted,
  seedDocument,
  setAgendaToday,
  setMainWindowContentSize,
  test,
  attachmentPath,
  setCursor,
} from './fixtures'
import { characterBoxes, dragText } from './text-pointer'
import { caretGeometry } from './caret-line-geometry'

const node = (id: string, text: string, children: TreeNode[] = []): TreeNode => ({ id, text, children })
const dayNumber = (month: number, day: number): number => Math.round(Date.UTC(2026, month - 1, day) / 86_400_000)
const dayKey = (month: number, day: number): string => `day:${dayNumber(month, day)}`
const nodeKey = (month: number, day: number, id: string): string => `node:${dayNumber(month, day)}:${id}`
const row = (window: Page, key: string) => window.locator(`.agenda-row[data-agenda-key="${key}"]`)
const caretOffset = (field: Locator): Promise<number> =>
  field.evaluate((element) => {
    if (element instanceof HTMLTextAreaElement) return element.selectionStart
    const selection = document.getSelection()!
    const prefix = document.createRange()
    prefix.selectNodeContents(element)
    prefix.setEnd(selection.anchorNode!, selection.anchorOffset)
    return prefix.toString().length
  })

// @requirement PRODUCT.md §23.4
test('walks wrapped visual lines with j and k before crossing Agenda nodes', async ({ userDataDir }, testInfo) => {
  const text = `2026-10-10 ${'Wrapped navigation words. '.repeat(150)}`
  seedDocument(userDataDir, {
    document: { roots: [node('wrapped', text), node('next', '2026-10-10 Next')] },
    location: { currentParentId: null, selectedNodeId: 'wrapped' },
  })
  const { window } = await launchTree(userDataDir)

  await openAndSelect(window, nodeKey(10, 10, 'wrapped'))
  const input = window.getByRole('textbox', { name: 'Agenda node wrapped', exact: true })
  await window.keyboard.press('0')
  await window.keyboard.press('j')

  await expect(input).toBeFocused()
  const secondLine = await caretOffset(input)
  expect(secondLine).toBeGreaterThan(0)

  await window.keyboard.press('k')

  await expect(input).toBeFocused()
  await expect.poll(() => caretOffset(input)).toBe(0)

  await window.keyboard.press('ArrowDown')

  await expect.poll(() => caretOffset(input)).toBe(secondLine)

  await window.keyboard.press('ArrowUp')

  await expect.poll(() => caretOffset(input)).toBe(0)

  await window.keyboard.type('10j')
  const counted = await caretOffset(window.locator('.node-input:focus'))
  await input.click()
  await window.keyboard.press('0')
  for (let index = 0; index < 10; index++) await window.keyboard.press('j')

  await expect.poll(() => caretOffset(window.locator('.node-input:focus'))).toBe(counted)

  await input.click()

  await window.keyboard.press('$')
  await window.keyboard.press('j')
  const next = window.getByRole('textbox', { name: 'Agenda node next', exact: true })

  await expect(next).toBeFocused()

  await window.keyboard.press('0')
  await window.keyboard.press('k')

  await expect(input).toBeFocused()
  expect(await caretOffset(input)).toBeGreaterThan(secondLine)
  const visible = await input.evaluate((element) => {
    const caret = document.getSelection()!.getRangeAt(0).getBoundingClientRect()
    const viewport = element.closest('.scroll-viewport')!.getBoundingClientRect()
    return caret.top >= viewport.top && caret.bottom <= viewport.bottom
  })

  expect(visible).toBe(true)
  await window.screenshot({ path: testInfo.outputPath('agenda-wrapped-vertical-arrival.png') })
  await window.emulateMedia({ colorScheme: 'dark' })
  await window.screenshot({ path: testInfo.outputPath('agenda-wrapped-vertical-arrival-dark.png') })
})

// @requirement PRODUCT.md §2.1
// @requirement PRODUCT.md §20.2.20
test('keeps the Visual selection visible on the tinted active line of an Agenda entry', async ({ userDataDir }) => {
  const text = `2026-10-10 ${'A synthetic entry with enough words to wrap. '.repeat(4)}`
  seedDocument(userDataDir, {
    document: { roots: [node('wrapped', text), node('next', '2026-10-10 Next')] },
    location: { currentParentId: null, selectedNodeId: 'wrapped' },
  })
  const { app, window } = await launchTree(userDataDir)
  await setMainWindowContentSize(app, { width: 640, height: 420 })
  const wrappedRow = row(window, nodeKey(10, 10, 'wrapped'))

  await openAndSelect(window, nodeKey(10, 10, 'wrapped'))
  await window.keyboard.type('04l')
  await window.keyboard.press('v')
  await window.keyboard.press('j')

  // The pale highlight differs from the tint by less than the default per-pixel threshold.
  await expect(wrappedRow).toHaveAttribute('style', /--active-line-top: 20px/)
  await expect(wrappedRow).toHaveScreenshot('agenda-visual-active-line-selection-light.png', { threshold: 0.02 })

  await window.emulateMedia({ colorScheme: 'dark' })

  await expect(wrappedRow).toHaveScreenshot('agenda-visual-active-line-selection-dark.png', { threshold: 0.02 })
})

// @requirement PRODUCT.md §20.2.20
// @requirement PRODUCT.md §23.4
test('extends character Visual by displayed line within a multi-line Agenda entry', async ({
  userDataDir,
}, testInfo) => {
  const text = `2026-10-10 ${'Wrapped selection words. '.repeat(60)}`
  seedDocument(userDataDir, {
    document: { roots: [node('wrapped', text), node('next', '2026-10-10 Next')] },
    location: { currentParentId: null, selectedNodeId: 'wrapped' },
  })
  const { window } = await launchTree(userDataDir)
  const selectedText = (): Promise<string> => window.evaluate(() => getSelection()?.toString() ?? '')
  const wrappedRow = row(window, nodeKey(10, 10, 'wrapped'))

  await openAndSelect(window, nodeKey(10, 10, 'wrapped'))
  const input = window.getByRole('textbox', { name: 'Agenda node wrapped', exact: true })
  await window.keyboard.press('0')
  await window.keyboard.press('j')
  const secondLine = await caretOffset(input)
  await window.keyboard.press('k')

  await expect.poll(() => caretOffset(input)).toBe(0)
  expect(secondLine).toBeGreaterThan(0)

  await window.keyboard.press('v')
  await window.keyboard.press('j')

  await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
  await expect.poll(selectedText).toBe(text.slice(0, secondLine + 1))
  await expect(wrappedRow).toHaveAttribute('aria-selected', 'true')
  await window.screenshot({ path: testInfo.outputPath('agenda-visual-wrapped-selection.png') })

  await window.keyboard.press('k')

  await expect.poll(selectedText).toBe(text.slice(0, 1))

  await window.keyboard.type('9J')
  const clamped = await selectedText()

  expect(clamped.length).toBeGreaterThan(secondLine + 1)

  await window.keyboard.press('j')

  await expect(input).toBeFocused()
  await expect(wrappedRow).toHaveAttribute('aria-selected', 'true')
  expect(await selectedText()).toBe(clamped)
  await window.screenshot({ path: testInfo.outputPath('agenda-visual-wrapped-bottom.png') })
})

// @requirement PRODUCT.md §23.4
test('counted wrapped motion measures windowed Agenda destinations like repeated motion', async ({ userDataDir }) => {
  seedDocument(userDataDir, {
    document: {
      roots: Array.from({ length: 150 }, (_, index) =>
        node(`row-${index}`, `2026-10-10 Row ${index} ${'Windowed wrapped text. '.repeat(24)}`),
      ),
    },
    location: { currentParentId: null, selectedNodeId: 'row-0' },
  })
  const { window } = await launchTree(userDataDir)

  await openAndSelect(window, nodeKey(10, 10, 'row-0'))
  await window.keyboard.press('0')
  await window.keyboard.type('100j')
  const countedKey = await window.locator('.agenda-row[aria-selected="true"]').getAttribute('data-agenda-key')
  const countedCursor = await caretOffset(window.locator('.node-input:focus'))

  await window.keyboard.type('gg')
  await row(window, nodeKey(10, 10, 'row-0')).click()
  await window.keyboard.press('0')
  for (let index = 0; index < 100; index++) await window.keyboard.press('j')

  await expect(window.locator('.agenda-row[aria-selected="true"]')).toHaveAttribute('data-agenda-key', countedKey!)
  await expect.poll(() => caretOffset(window.locator('.node-input:focus'))).toBe(countedCursor)
  await expect(window.locator('.agenda-row[aria-hidden="true"]')).toHaveCount(0)
})

for (const interruption of ['pointer', 'focus'] as const) {
  // @requirement PRODUCT.md §23.4
  test(`resets the desired column after ${interruption} interrupts a selected day`, async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [node('before', `2026-10-09 ${'a'.repeat(50)}`), node('after', `2026-10-10 ${'b'.repeat(70)}`)],
      },
      location: { currentParentId: null, selectedNodeId: 'before' },
    })
    const { window } = await launchTree(userDataDir)

    await openAndSelect(window, nodeKey(10, 9, 'before'))
    await window.keyboard.press('$')
    await window.keyboard.press('j')
    await window.keyboard.press('j')
    const day = row(window, dayKey(10, 10))

    await expect(day).toHaveAttribute('aria-selected', 'true')

    if (interruption === 'pointer') await day.click()
    else {
      await window.getByRole('button', { name: 'Pin window on top' }).focus()
      await day.focus()
    }
    await window.keyboard.press('j')
    const after = window.getByRole('textbox', { name: 'Agenda node after', exact: true })

    await expect(after).toBeFocused()
    expect(await caretOffset(after)).toBeLessThan(20)
  })
}

// @requirement PRODUCT.md §23.4
test('keeps horizontal image carets separate across repeated Agenda occurrences and a focused-day heading', async ({
  userDataDir,
}, testInfo) => {
  const text = '2026-10-09 2026-10-10 Shared'
  seedDocument(userDataDir, {
    document: { roots: [{ ...node('shared', text), attachment: { id: 'image', mimeType: 'image/png' } }] },
    location: { currentParentId: null, selectedNodeId: 'shared' },
  })

  mkdirSync(join(userDataDir, 'data', 'attachments'), { recursive: true })
  writeFileSync(
    attachmentPath(userDataDir, 'image'),
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
      'base64',
    ),
  )
  const { window } = await launchTree(userDataDir)

  await openAndSelect(window, nodeKey(10, 9, 'shared'))
  const firstRow = row(window, nodeKey(10, 9, 'shared'))
  const secondRow = row(window, nodeKey(10, 10, 'shared'))

  await window.keyboard.type('0l')
  await window.keyboard.press('j')

  await expect(firstRow.locator('.node-input')).toHaveClass(/node-input-image-caret/)

  await window.keyboard.press('l')
  await expect(row(window, `separator:${dayNumber(10, 10)}`)).toHaveAttribute('aria-selected', 'true')
  await window.keyboard.press('l')
  const day = row(window, dayKey(10, 10))

  await expect(day).toHaveAttribute('aria-selected', 'true')
  await expect(firstRow.locator('.node-input-image-caret')).toHaveCount(0)

  const headerLength = (await day.locator('.agenda-label').innerText()).length

  await window.keyboard.type(`${headerLength}l`)
  const second = secondRow.locator('.node-input')

  await expect(second).toBeFocused()
  await expect.poll(() => caretOffset(second)).toBe(0)

  await window.keyboard.type('$l')

  await expect(second).toHaveClass(/node-input-image-caret/)

  await window.keyboard.press('h')

  await expect.poll(() => caretOffset(second)).toBe(text.length - 1)

  await window.keyboard.press('l')

  await expect(second).toHaveClass(/node-input-image-caret/)

  await window.keyboard.press('l')
  await expect(row(window, `separator:${dayNumber(10, 11)}`)).toHaveAttribute('aria-selected', 'true')
  await window.keyboard.press('h')
  await expect(second).toHaveClass(/node-input-image-caret/)

  await window.screenshot({ path: testInfo.outputPath('agenda-horizontal-mirror-image.png') })
  await day.click()
  await window.keyboard.press('Meta+.')
  const heading = window.locator('.agenda-focused-heading')

  await window.keyboard.type('$l')

  await expect(second).toBeFocused()
  await expect.poll(() => caretOffset(second)).toBe(0)

  await window.keyboard.press('h')

  await expect(heading.locator('.agenda-caret')).toHaveCount(1)

  const label = await heading.innerText()

  await expect(heading.locator('.agenda-caret')).toHaveText(label.at(-1)!)
})

// @requirement PRODUCT.md §20.2.20
// @requirement PRODUCT.md §23.4
test('extends character Visual by displayed line within a tall row without an editor and keeps its end visible', async ({
  userDataDir,
}, testInfo) => {
  // A contextual ancestor row has no editor; in a narrow window its label wraps over several lines.
  const text = `Context ${'contextual ancestor words '.repeat(20)}`
  const items = Array.from({ length: 30 }, (_, index) => node(`item-${index}`, `2026-10-09 Item ${index}`))
  seedDocument(userDataDir, {
    document: { roots: [...items, node('context', text, [node('plan', '2026-10-10 Plan')])] },
    location: { currentParentId: null, selectedNodeId: 'item-0' },
  })
  const { app, window } = await launchTree(userDataDir)
  await setMainWindowContentSize(app, { width: 420, height: 420 })
  await openAndSelect(window, nodeKey(10, 9, 'item-29'))
  const path = window.locator('.agenda-row-path').first()
  const viewport = window.locator('.scroll-viewport')
  const selection = path.locator('.agenda-selection')
  const selectedText = async (): Promise<string> => (await selection.allTextContents()).join('')
  const scrollTop = (): Promise<number> => viewport.evaluate((element) => element.scrollTop)

  // Keyboard arrival from above reveals only the path's first line at the bottom context.
  await window.keyboard.press('0')
  for (let step = 0; step < 6 && (await path.getAttribute('aria-selected')) !== 'true'; step++)
    await window.keyboard.press('j')

  await expect(path).toHaveAttribute('aria-selected', 'true')

  // Leave only the path's first line inside the viewport, so the clamped endpoint needs a reveal.
  await viewport.evaluate((element) => {
    const bounds = element.getBoundingClientRect()
    const pathTop = element.querySelector('.agenda-row-path')!.getBoundingClientRect().top
    element.scrollTop -= bounds.bottom - 30 - pathTop
  })
  await window.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const before = await scrollTop()
  await window.keyboard.press('v')
  await window.keyboard.press('j')
  const oneLine = await selectedText()

  expect(oneLine.length).toBeGreaterThan(1)
  expect(text.startsWith(oneLine)).toBe(true)

  await window.keyboard.type('9J')

  await expect.poll(async () => (await selectedText()).length).toBeGreaterThan(oneLine.length)
  const clamped = await selectedText()
  await window.keyboard.press('j')

  expect(await selectedText()).toBe(clamped)
  await expect(path).toHaveAttribute('aria-selected', 'true')
  await expect.poll(scrollTop).toBeGreaterThan(before)
  const endVisible = await selection.last().evaluate((element) => {
    const rects = element.getClientRects()
    const end = rects[rects.length - 1]!
    const bounds = element.closest('.scroll-viewport')!.getBoundingClientRect()
    return end.top >= bounds.top && end.bottom <= bounds.bottom
  })

  expect(endVisible).toBe(true)
  await window.screenshot({ path: testInfo.outputPath('agenda-visual-path-bottom.png') })
})

// @requirement PRODUCT.md §23.4
test('continues h and l through Agenda editors, paths and dates', async ({ userDataDir }, testInfo) => {
  seedPending(userDataDir)
  const { window } = await launchTree(userDataDir)

  await openAndSelect(window, nodeKey(10, 9, 'plan'))
  const plan = row(window, nodeKey(10, 9, 'plan')).locator('.node-input')
  const other = row(window, nodeKey(10, 9, 'other')).locator('.node-input')

  await window.keyboard.type('$l')

  await expect(other).toBeFocused()
  await expect.poll(() => caretOffset(other)).toBe(0)

  await window.keyboard.press('h')

  await expect(plan).toBeFocused()
  await expect.poll(() => caretOffset(plan)).toBe('2026-10-09 Prepare'.length - 1)

  await window.keyboard.type('0h')
  const day = row(window, dayKey(10, 9))
  const path = window.locator('.agenda-row-path').first()

  await expect(path).toHaveAttribute('aria-selected', 'true')
  await expect(path.locator('.agenda-caret')).toHaveText('t')

  await window.keyboard.press('l')

  await expect(plan).toBeFocused()
  await expect.poll(() => caretOffset(plan)).toBe(0)

  await window.keyboard.type('2l2h')
  await expect.poll(() => caretOffset(plan)).toBe(0)

  await window.keyboard.press('h')
  await expect(path).toHaveAttribute('aria-selected', 'true')
  await window.keyboard.type('0h')
  await expect(day).toHaveAttribute('aria-selected', 'true')
  await window.screenshot({ path: testInfo.outputPath('agenda-horizontal-day.png') })

  await window.keyboard.type('$vl')
  await expect(day).toHaveAttribute('aria-selected', 'true')
  await window.keyboard.press('Escape')
  await window.keyboard.type('dl')
  await expect(day).toHaveAttribute('aria-selected', 'true')
  await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
})

// @requirement PRODUCT.md §23.4
// @requirement PRODUCT.md §23.14
test('J and K navigate Agenda labels and matches by ten while V stays inactive', async ({ userDataDir }, testInfo) => {
  seedDocument(userDataDir, {
    document: { roots: Array.from({ length: 26 }, (_, i) => node(`n${i}`, `2026-10-09 Row ${i}`)) },
    location: { currentParentId: null, selectedNodeId: 'n0' },
  })
  const { window } = await launchTree(userDataDir)

  await openAndSelect(window, nodeKey(10, 9, 'n0'))
  await window.keyboard.press('Shift+J')

  await expect(row(window, nodeKey(10, 9, 'n10')).locator('.node-input')).toBeFocused()

  await window.keyboard.press('Shift+K')

  await expect(row(window, nodeKey(10, 9, 'n0')).locator('.node-input')).toBeFocused()

  await row(window, dayKey(10, 9)).locator('.agenda-label').click()
  await window.keyboard.press('Shift+J')

  await expect(row(window, nodeKey(10, 9, 'n9')).locator('.node-input')).toBeFocused()

  await window.keyboard.press('Shift+K')

  await expect(row(window, dayKey(10, 9))).toHaveAttribute('aria-selected', 'true')

  await row(window, nodeKey(10, 9, 'n0'))
    .locator('.node-input')
    .click()
  await window.keyboard.press('Escape')
  await window.keyboard.press('Shift+V')
  await window.keyboard.press('2')
  await window.keyboard.press('Shift+J')

  await expect(row(window, nodeKey(10, 9, 'n20')).locator('.node-input')).toBeFocused()
  await expect(window.locator('.agenda-row-visual-selected')).toHaveCount(0)

  await window.keyboard.press('Shift+K')

  await expect(window.locator('.agenda-row-visual-selected')).toHaveCount(0)
  await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

  await window.screenshot({ path: testInfo.outputPath('fast-agenda-normal.png') })
})
const message = (window: Page) => window.locator('.status-bar-message')
const persistedTexts = (userDataDir: string): string[] =>
  readPersisted(userDataDir).document.roots[0]!.children.map((child) => child.text)

function seedPending(userDataDir: string): void {
  seedDocument(userDataDir, {
    document: {
      roots: [
        node('context', 'Context', [
          node('plan', '2026-10-09 Prepare', [node('step', 'Step')]),
          node('other', '2026-10-09 Other'),
          node('later', '2026-10-16 Later'),
        ]),
        node('far', '2026-12-01 Far'),
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'context' },
  })
}

for (const part of ['upper', 'lower'] as const) {
  // @requirement PRODUCT.md §20.2.6
  // @requirement PRODUCT.md §20.8
  test(`defers revealing an oversized Agenda row clicked in the ${part} part of the viewport`, async ({
    userDataDir,
  }, testInfo) => {
    const text = `2026-10-10 ${'Synthetic wrapped Agenda text. '.repeat(120)}`
    seedDocument(userDataDir, {
      document: { roots: [node('wrapped', text), node('next', '2026-10-10 Next')] },
      location: { currentParentId: null, selectedNodeId: 'wrapped' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await setMainWindowContentSize(app, { width: 640, height: 420 })
    await setAgendaToday(window)
    await window.keyboard.press('Meta+p')
    const input = window.getByRole('textbox', { name: 'Agenda node wrapped', exact: true })
    const viewport = window.locator('.scroll-viewport')
    const scrollTop = () => viewport.evaluate((element) => element.scrollTop)
    await expect(input).not.toBeFocused()
    const [{ top, bottom }, before] = await input.evaluate((element) => {
      const viewport = element.closest('.scroll-viewport')!
      const { top, bottom } = viewport.getBoundingClientRect()
      viewport.scrollTop += element.getBoundingClientRect().top - top + 25
      return [{ top, bottom }, viewport.scrollTop] as const
    })
    const boxes = await characterBoxes(input)
    const inViewport = (box: (typeof boxes)[number]) => box.left > 120 && box.top > top + 80 && box.bottom <= bottom - 4
    const offset = part === 'upper' ? boxes.findIndex(inViewport) : boxes.findLastIndex(inViewport)
    expect(offset).toBeGreaterThan(0)
    const box = boxes[offset]!
    if (part === 'lower') expect(bottom - box.bottom).toBeLessThan(30)
    await window.mouse.move((box.left + box.right) / 2, (box.top + box.bottom) / 2)

    await window.mouse.down()
    await expect(input).toBeFocused()
    const whileHeld = await scrollTop()
    await window.mouse.up()

    expect(whileHeld).toBe(before)
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
    await expect.poll(scrollTop).toBeLessThan(before)
    const caret = await caretGeometry(window)
    expect(caret.offset).toBe(offset)
    expect(caret.top).toBeGreaterThanOrEqual(0)
    expect(caret.bottom).toBeGreaterThanOrEqual(0)
    expect(await window.evaluate(() => getSelection()?.toString())).toBe(text[offset])
    await window.screenshot({ path: testInfo.outputPath(`agenda-click-${part}-after-reveal.png`) })
  })
}

// @requirement PRODUCT.md §20.2.6
test('enters character Visual from a pointer drag in an Agenda editor', async ({ userDataDir }) => {
  seedDocument(userDataDir, {
    document: {
      roots: [node('first', '2026-10-10 alpha beta gamma'), node('second', '2026-10-10 delta epsilon zeta')],
    },
    location: { currentParentId: null, selectedNodeId: 'first' },
  })
  const { window } = await launchTree(userDataDir)
  await openAndSelect(window, nodeKey(10, 10, 'first'))
  const first = window.getByRole('textbox', { name: 'Agenda node first', exact: true })
  const second = window.getByRole('textbox', { name: 'Agenda node second', exact: true })
  const selected = () => window.evaluate(() => getSelection()?.toString())

  // A drag includes the characters under the press and the pointer, as in Vim.
  await dragText(window, first, 20, 17)

  await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
  expect(await selected()).toBe('beta')

  await window.keyboard.press('h')

  expect(await selected()).toBe(' beta')

  await dragText(window, second, 17, 23)

  await expect(second).toBeFocused()
  await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
  expect(await selected()).toBe('epsilon')

  // Visual `d` also writes the system clipboard.
  await lockSystemClipboard()
  await window.keyboard.press('d')

  await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
  await expect(second).toHaveText('2026-10-10 delta  zeta')
})

// @requirement PRODUCT.md §20.2.6
test('places the Normal block on the Agenda character under a click on its right half or past the line end', async ({
  userDataDir,
}) => {
  seedDocument(userDataDir, {
    document: { roots: [node('first', '2026-10-10 alpha beta gamma')] },
    location: { currentParentId: null, selectedNodeId: 'first' },
  })
  const { window } = await launchTree(userDataDir)
  await openAndSelect(window, nodeKey(10, 10, 'first'))
  const first = window.getByRole('textbox', { name: 'Agenda node first', exact: true })
  const boxes = await characterBoxes(first)
  const y = (boxes[18]!.top + boxes[18]!.bottom) / 2
  const caret = () =>
    first.evaluate((element) => {
      const prefix = document.createRange()
      prefix.selectNodeContents(element)
      const range = getSelection()!.getRangeAt(0)
      prefix.setEnd(range.startContainer, range.startOffset)
      return [prefix.toString().length, range.toString()]
    })

  // The right half of `e` is still `e`, as in Vim.
  await window.mouse.click(boxes[18]!.left + (boxes[18]!.right - boxes[18]!.left) * 0.8, y)

  await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
  expect(await caret()).toEqual([18, 'e'])

  // Past the end of the line, the click is on its last character.
  const box = (await first.boundingBox())!
  await window.mouse.click(box.x + box.width - 3, y)

  expect(await caret()).toEqual([26, 'a'])
})

/** Open Agenda, put the focus in a direct match's editor and return to Normal. */
async function openAndSelect(window: Page, key: string): Promise<void> {
  await setAgendaToday(window)
  await window.keyboard.press('Meta+p')
  await row(window, key).click()
  await row(window, key).locator('.node-input').click()
  await window.keyboard.press('Escape')
}

test.describe('Agenda Vim commands', () => {
  for (const command of ['ArrowDown', 'ArrowUp', 'Meta+p', 'Meta+.', 'Meta+z', 'Meta+Shift+z', 'Meta+,']) {
    test(`ends read-only Replace before keyboard command ${command}`, async ({ userDataDir }) => {
      seedPending(userDataDir)
      const { window } = await launchTree(userDataDir)

      await openAndSelect(window, nodeKey(10, 9, 'plan'))
      if (command === 'Meta+,') {
        await row(window, dayKey(10, 9)).click()
        await window.keyboard.press('Meta+.')
        await row(window, nodeKey(10, 9, 'plan')).click()
        await row(window, nodeKey(10, 9, 'plan'))
          .locator('.node-input')
          .focus()
      }

      await window.keyboard.press('R')
      await row(window, dayKey(10, 9)).click()

      await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')

      await window.keyboard.press(command)

      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

      if (command === 'ArrowDown') {
        await expect(window.locator('.agenda-row-path[aria-selected="true"]')).toBeFocused()

        await window.keyboard.press('ArrowDown')

        await expect(row(window, nodeKey(10, 9, 'plan')).locator('.node-input')).toBeFocused()

        await window.keyboard.press('i')
        await window.keyboard.type('Q')

        await expect(row(window, nodeKey(10, 9, 'plan')).locator('.node-input')).toContainText('Q')
      }
    })
  }

  for (const pending of [false, true]) {
    test(`preserves Replace through Agenda row clicks and read-only rows (pending ${pending})`, async ({
      userDataDir,
    }) => {
      seedPending(userDataDir)
      const { window } = await launchTree(userDataDir)

      await openAndSelect(window, nodeKey(10, 9, 'plan'))
      const editor = row(window, nodeKey(10, 9, 'plan')).locator('.node-input')

      await setCursor(editor, 11)
      await window.keyboard.press('R')
      if (pending) await window.keyboard.type('X')

      const separator = window.locator('.agenda-row-separator').first()
      await separator.click()

      await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')
      await expect(separator).toBeFocused()
      const caret = separator.locator('.agenda-caret')
      await expect(caret).toHaveCSS('border-left-style', 'solid')
      await expect(caret).toHaveCSS('border-left-width', '1px')
      expect((await caret.boundingBox())!.height).toBeGreaterThan(0)
      await window.screenshot({ path: test.info().outputPath(`replace-separator-${pending}.png`) })

      await row(window, dayKey(10, 9)).locator('.agenda-label').click()

      await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')
      await expect(row(window, dayKey(10, 9))).toBeFocused()

      await window.keyboard.type('ZY')

      await expect(row(window, dayKey(10, 9))).toHaveAttribute('aria-selected', 'true')

      if (pending) await expect(window.locator('.agenda-list')).toHaveScreenshot('agenda-replace-readonly-row.png')

      const destination = row(window, nodeKey(10, 9, 'other'))

      await destination.locator('.node-enter-control').click()

      await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')

      const nextInput = destination.locator('.node-input')

      await expect(nextInput).toBeFocused()
      if (pending) await expect(window.locator('.agenda-list')).toHaveScreenshot('agenda-replace-editable-row.png')

      await window.keyboard.type('Y')

      await expect(nextInput).toHaveText('Y026-10-09 Other')

      await window.keyboard.press('Escape')
      await window.keyboard.press('Meta+z')

      await expect(destination.locator('.node-input')).toHaveText('2026-10-09 Other')

      await row(window, nodeKey(10, 9, 'plan')).click()

      await expect(row(window, nodeKey(10, 9, 'plan')).locator('.node-input')).toHaveText(
        `2026-10-09 ${pending ? 'X' : 'P'}repare`,
      )
    })
  }

  test('keeps Replace through an inactive occurrence and a focused-day heading, then resumes editing', async ({
    userDataDir,
  }) => {
    seedDocument(userDataDir, {
      document: { roots: [node('multi', '2026-10-09 2026-10-10 Shared'), node('other', '2026-10-09 Other')] },
      location: { currentParentId: null, selectedNodeId: 'multi' },
    })
    const { window } = await launchTree(userDataDir)

    await openAndSelect(window, nodeKey(10, 9, 'multi'))
    await window.keyboard.press('R')
    await row(window, nodeKey(10, 10, 'multi'))
      .locator('.node-enter-control')
      .click()

    await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')

    const active = row(window, nodeKey(10, 10, 'multi')).locator('.node-input')

    await expect(active).toBeFocused()

    await window.keyboard.type('X')

    await expect(active).toHaveText('X026-10-09 2026-10-10 Shared')

    await window.keyboard.press('Escape')
    await window.keyboard.press('Meta+z')
    await row(window, dayKey(10, 9)).click()
    await window.keyboard.press('Meta+.')
    const editor = row(window, nodeKey(10, 9, 'other')).locator('.node-input')

    await row(window, nodeKey(10, 9, 'other')).click()
    await editor.focus()

    await window.keyboard.press('R')
    await row(window, dayKey(10, 9)).click()

    await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')

    await window.keyboard.type('Z')

    await expect(row(window, dayKey(10, 9))).toHaveAttribute('aria-selected', 'true')

    await row(window, nodeKey(10, 9, 'other'))
      .locator('.node-enter-control')
      .click()

    await expect(editor).toBeFocused()

    await window.keyboard.type('Y')

    await expect(editor).toHaveText('Y026-10-09 Other')

    await window.keyboard.press('Escape')

    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

    await window.keyboard.press('R')
    await row(window, dayKey(10, 9)).click()

    await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')

    // A press on a blank area, such as the mode indicator, keeps the row's focus and its mode (PRODUCT §20).
    await window.getByLabel('Vim mode').click()

    await expect(row(window, dayKey(10, 9))).toBeFocused()
    await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')

    await window.keyboard.press('Escape')

    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
  })

  test('lands boundary and viewport motions on destination text before its image', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [{ ...node('image', '  2026-10-09 Image'), attachment: { id: 'image', mimeType: 'image/png' } }],
      },
      location: { currentParentId: null, selectedNodeId: 'image' },
    })

    mkdirSync(join(userDataDir, 'data', 'attachments'), { recursive: true })
    writeFileSync(
      attachmentPath(userDataDir, 'image'),
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
        'base64',
      ),
    )
    const { window } = await launchTree(userDataDir)

    await openAndSelect(window, nodeKey(10, 9, 'image'))
    await row(window, dayKey(10, 9)).click()
    await window.keyboard.press('Meta+.')
    const editor = row(window, nodeKey(10, 9, 'image')).locator('.node-input')

    await editor.click()
    await window.keyboard.press('Escape')
    const cursor = () =>
      editor.evaluate((element) => {
        const selection = document.getSelection()!
        const range = document.createRange()
        range.selectNodeContents(element)
        range.setEnd(selection.anchorNode!, selection.anchorOffset)
        return range.toString().length
      })
    for (const keys of [['G'], ['L'], ['Control+d']]) {
      await setCursor(editor, 8)
      for (const key of keys) await window.keyboard.press(key)

      await expect(editor).toBeFocused()
      await expect.poll(cursor).toBe(2)
      await expect(editor).not.toHaveClass(/node-input-image-caret/)
    }

    await window.keyboard.press('g')
    await window.keyboard.press('g')

    await expect(row(window, dayKey(10, 9))).toHaveAttribute('aria-selected', 'true')

    await window.keyboard.press('Control+d')

    await expect(editor).toBeFocused()
    await expect.poll(cursor).toBe(2)
  })

  // @requirement PRODUCT.md §23.4
  // @requirement PRODUCT.md §20.2.9
  test('vertical navigation enters and leaves images and counts them like repeated motions', async ({
    userDataDir,
  }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          node('before', '2026-10-09 Before'),
          { ...node('image', '2026-10-09 Image'), attachment: { id: 'image', mimeType: 'image/png' } },
          node('after', '2026-10-09 After'),
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'before' },
    })

    mkdirSync(join(userDataDir, 'data', 'attachments'), { recursive: true })
    writeFileSync(
      attachmentPath(userDataDir, 'image'),
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
        'base64',
      ),
    )
    const { window } = await launchTree(userDataDir)

    const treeInput = window.locator('.node-row[data-node-id="image"] .node-input')
    await treeInput.click()
    await window.keyboard.press('Escape')
    await window.keyboard.type('05l')
    await window.keyboard.press('j')
    await window.keyboard.press('k')
    await window.keyboard.type('2j')

    await expect(window.locator('.node-row[data-node-id="after"] .node-input')).toBeFocused()
    expect(await caretOffset(window.locator('.node-row[data-node-id="after"] .node-input'))).toBe(0)

    await window.keyboard.press('k')
    await window.keyboard.press('k')

    const returnedColumn = await caretOffset(treeInput)

    expect(returnedColumn).toBe(0)

    await openAndSelect(window, nodeKey(10, 9, 'image'))
    const imageRow = row(window, nodeKey(10, 9, 'image'))
    const input = imageRow.locator('.node-input')
    const image = imageRow.getByRole('button', { name: 'Open image preview' })
    const offset = async (): Promise<number> =>
      input.evaluate((element) => {
        if (element instanceof HTMLTextAreaElement) return element.selectionStart
        const selection = document.getSelection()!
        const range = document.createRange()
        range.selectNodeContents(element)
        range.setEnd(selection.anchorNode!, selection.anchorOffset)
        return range.toString().length
      })

    await window.keyboard.type('05l')

    expect(await offset()).toBe(5)

    await window.keyboard.press('j')

    await expect(image).toHaveClass(/attachment-image-caret/)
    await expect(imageRow).toHaveAttribute('aria-selected', 'true')

    await window.keyboard.press('k')

    await expect(image).not.toHaveClass(/attachment-image-caret/)
    expect(await offset()).toBe(5)

    await window.keyboard.type('2j')

    await expect(row(window, nodeKey(10, 9, 'after'))).toHaveAttribute('aria-selected', 'true')

    await window.keyboard.press('k')

    await expect(image).toHaveClass(/attachment-image-caret/)

    await window.keyboard.press('k')

    await expect(image).not.toHaveClass(/attachment-image-caret/)
    expect(await offset()).toBe(returnedColumn)

    await row(window, dayKey(10, 9)).click()
    await window.keyboard.press('Meta+.')
    await window.keyboard.press('G')

    await expect(row(window, nodeKey(10, 9, 'after'))).toHaveAttribute('aria-selected', 'true')

    await window.keyboard.type('07l')
    await window.keyboard.press('j')
    await window.keyboard.press('j')
    const afterInput = row(window, nodeKey(10, 9, 'after')).locator('.node-input')

    expect(
      await afterInput.evaluate((element) => {
        const range = document.createRange()
        range.selectNodeContents(element)
        const selection = document.getSelection()!
        range.setEnd(selection.anchorNode!, selection.anchorOffset)
        return range.toString().length
      }),
    ).toBe(7)

    await window.keyboard.type('2k')

    await expect(imageRow).toHaveAttribute('aria-selected', 'true')
    await expect(image).not.toHaveClass(/attachment-image-caret/)

    await window.keyboard.type('2j')

    await expect(row(window, nodeKey(10, 9, 'after'))).toHaveAttribute('aria-selected', 'true')

    const imageIndex = await imageRow.evaluate((element) =>
      [...document.querySelectorAll('.agenda-row')].indexOf(element),
    )

    await window.keyboard.type(`${imageIndex + 1}G`)

    await expect(image).not.toHaveClass(/attachment-image-caret/)
    expect(await offset()).toBe(0)

    await window.keyboard.press('j')

    await expect(image).toHaveClass(/attachment-image-caret/)

    await window.keyboard.press('L')

    await expect(row(window, nodeKey(10, 9, 'after'))).toHaveAttribute('aria-selected', 'true')
  })

  // @requirement PRODUCT.md §23.9
  // @requirement PRODUCT.md §23.10
  test('Normal Enter opens links and images without splitting or leaving Agenda', async ({ userDataDir }) => {
    const url = 'https://example.com'
    const text = `2026-10-09 ${url}`
    seedDocument(userDataDir, {
      document: {
        roots: [
          {
            id: 'linked',
            text,
            children: [],
            links: [{ start: 11, end: text.length, url }],
            attachment: { id: 'image', mimeType: 'image/png' },
          },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'linked' },
    })

    mkdirSync(join(userDataDir, 'data', 'attachments'), { recursive: true })
    writeFileSync(
      attachmentPath(userDataDir, 'image'),
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
        'base64',
      ),
    )
    const { window, app } = await launchTree(userDataDir)

    await app.evaluate(({ shell }) => {
      const state = globalThis as typeof globalThis & { agendaOpenedUrls?: string[] }
      state.agendaOpenedUrls = []
      shell.openExternal = async (url) => {
        state.agendaOpenedUrls!.push(url)
      }
    })
    await openAndSelect(window, nodeKey(10, 9, 'linked'))
    const input = row(window, nodeKey(10, 9, 'linked')).locator('.node-input')

    await setCursor(input, 12)
    await window.keyboard.press('Enter')

    await expect
      .poll(() => app.evaluate(() => (globalThis as { agendaOpenedUrls?: string[] }).agendaOpenedUrls))
      .toEqual(['https://example.com/'])
    await expect(input).toBeFocused()

    await window.keyboard.press('2')
    await window.keyboard.press('Enter')

    expect(await app.evaluate(() => (globalThis as { agendaOpenedUrls?: string[] }).agendaOpenedUrls)).toHaveLength(1)

    await window.keyboard.press('$')
    await window.keyboard.press('l')

    await expect(row(window, nodeKey(10, 9, 'linked')).getByRole('button', { name: 'Open image preview' })).toHaveClass(
      /attachment-image-caret/,
    )

    await window.keyboard.press('Enter')

    await expect(window.getByRole('dialog', { name: 'Image preview' })).toBeVisible()
    await expect(window.getByRole('img', { name: 'Attached image preview' })).toBeVisible()

    await window.keyboard.press('Escape')

    await expect(input).toBeFocused()
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
    await expect(window.locator('.agenda-list')).toBeVisible()
    expect(readPersisted(userDataDir).document.roots).toHaveLength(1)
    expect(readPersisted(userDataDir).document.roots[0]!.text).toBe(text)
  })

  // @requirement PRODUCT.md §23.14

  // @requirement PRODUCT.md §23.14

  // @requirement PRODUCT.md §23.14

  // @requirement PRODUCT.md §23.11

  // @requirement PRODUCT.md §23.11

  // @requirement PRODUCT.md §23.13

  // @requirement PRODUCT.md §23.13

  // @requirement PRODUCT.md §23.13

  // @requirement PRODUCT.md §23.13
  test('p without a pending move changes nothing on a day and with a node register', async ({ userDataDir }) => {
    seedPending(userDataDir)
    const { window } = await launchTree(userDataDir)

    await openAndSelect(window, nodeKey(10, 9, 'plan'))
    await window.keyboard.press('p')
    await window.keyboard.press('P')
    await row(window, dayKey(10, 10)).locator('.agenda-label').click()
    await window.keyboard.press('p')

    await expect(message(window)).toHaveCount(0)
    expect(persistedTexts(userDataDir)).toEqual(['2026-10-09 Prepare', '2026-10-09 Other', '2026-10-16 Later'])
    await expect(row(window, nodeKey(10, 9, 'plan'))).toHaveCount(1)
  })

  // @requirement PRODUCT.md §23.13
})
