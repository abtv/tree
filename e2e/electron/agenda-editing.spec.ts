// @editing-modes: independent
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { dayNumberOf } from '../../src/domain/calendar-date'
import { agendaDayId } from '../../src/domain/document-agenda'
import {
  clickApplicationMenuItem,
  clickApplicationMenuQuit,
  expect,
  fireIdleSave,
  firePaste,
  launchTree,
  readPersisted,
  seedDocument,
  setAgendaToday,
  setCursor,
  startRowDrag,
  test,
  unlockSystemClipboard,
  writeClipboardImageSized,
  writeClipboardText,
} from './fixtures'

const date = '2026-10-09'
const dayId = agendaDayId(dayNumberOf({ year: 2026, month: 10, day: 9 }))
const text = `${date} Prepare 2026-10-11`
const roots = [{ id: 'origin', text: 'Tree origin', children: [] }]

function seed(userDataDir: string): void {
  seedDocument(userDataDir, {
    version: 8,
    view: { expandedIds: [] },
    document: { roots, agendaDays: [{ id: dayId, text: date, children: [{ id: 'note', text, children: [] }] }] },
    location: { currentParentId: null, selectedNodeId: 'origin' },
  })
}

function editorText(input: Locator): Promise<string> {
  return input.evaluate((element) =>
    element instanceof HTMLTextAreaElement ? element.value : (element.textContent ?? ''),
  )
}

async function hold(app: ElectronApplication, channel: 'tree:read-clipboard' | 'tree:write-attachment') {
  await app.evaluate((_, channel) => {
    const state = globalThis as typeof globalThis & {
      agendaClipboardStarted?: boolean
      agendaClipboardFinished?: boolean
      releaseAgendaClipboard?: () => void
    }
    const gate = new Promise<void>((resolve) => {
      state.releaseAgendaClipboard = resolve
    })
    globalThis.__treeIpc.wrap(channel, async (original, ...args) => {
      state.agendaClipboardStarted = true
      await gate
      const result = await original(...args)
      state.agendaClipboardFinished = true
      return result
    })
  }, channel)
  return {
    waitForStart: () =>
      expect
        .poll(() =>
          app.evaluate(
            () => (globalThis as typeof globalThis & { agendaClipboardStarted?: boolean }).agendaClipboardStarted,
          ),
        )
        .toBe(true),
    release: () =>
      app.evaluate(() => {
        ;(globalThis as typeof globalThis & { releaseAgendaClipboard?: () => void }).releaseAgendaClipboard!()
      }),
    waitForFinish: () =>
      expect
        .poll(() =>
          app.evaluate(
            () => (globalThis as typeof globalThis & { agendaClipboardFinished?: boolean }).agendaClipboardFinished,
          ),
        )
        .toBe(true),
  }
}

test.describe('Agenda native clipboard', { tag: '@boundary' }, () => {
  test.use({ editingMode: 'standard' })

  // @requirement PRODUCT.md §23.9
  test('keeps the day selection when a clipboard read finishes after leaving a note', async ({ userDataDir }) => {
    seed(userDataDir)
    const original = readPersisted(userDataDir).document
    const { app, window } = await launchTree(userDataDir)
    await window.clock.install()
    await setAgendaToday(window)
    await clickApplicationMenuItem(app, 'View', 'Agenda')
    const input = window.locator('[data-node-id="note"] .node-input')
    await setCursor(input, 11)
    const gate = await hold(app, 'tree:read-clipboard')
    await writeClipboardText(app, 'ignored paste')
    await firePaste(input)
    await gate.waitForStart()

    const heading = window.getByRole('textbox', { name: 'Fri Oct 9', exact: true })
    await heading.click()
    await gate.release()
    await gate.waitForFinish()
    unlockSystemClipboard()
    await fireIdleSave(window)
    await window.evaluate(() =>
      (globalThis as typeof globalThis & { treeApi: { load(): Promise<unknown> } }).treeApi.load(),
    )

    await expect(heading).toBeFocused()
    await expect(heading).toHaveAttribute('data-selected', 'true')
    expect(await editorText(input)).toBe(text)
    expect(readPersisted(userDataDir).document).toEqual(original)
  })

  // @requirement PRODUCT.md §23.9
  // @requirement PRODUCT.md §16.1
  test('waits on native quit for a pending image write and reopens the correct note', async ({ userDataDir }) => {
    seed(userDataDir)
    const { app, window } = await launchTree(userDataDir)
    await setAgendaToday(window)
    await clickApplicationMenuItem(app, 'View', 'Agenda')
    const input = window.locator('[data-node-id="note"] .node-input')
    await setCursor(input, text.length)
    const gate = await hold(app, 'tree:write-attachment')
    await writeClipboardImageSized(app, 80, 80)
    await firePaste(input)
    await gate.waitForStart()
    unlockSystemClipboard()
    const closed = new Promise<void>((resolve) => app.once('close', resolve))

    await clickApplicationMenuQuit(app)
    await gate.release()
    await closed

    const persisted = readPersisted(userDataDir)
    expect(persisted.document.roots).toEqual(roots)
    expect(persisted.document.agendaDays).toMatchObject([
      { id: dayId, children: [{ id: 'note', text, attachment: { mimeType: 'image/png' } }] },
    ])
    const restarted = await launchTree(userDataDir)
    // The reopened Agenda tab shows the launch's actual Today (§27.1); reopen Agenda under the test clock.
    await expect(restarted.window.getByLabel('Agenda week')).toHaveCount(1)
    await clickApplicationMenuItem(restarted.app, 'File', 'Close Tab')
    await setAgendaToday(restarted.window)
    await clickApplicationMenuItem(restarted.app, 'View', 'Agenda')
    await expect(restarted.window.locator('[data-node-id="note"]').getByAltText('Attached image')).toBeVisible()
  })

  // @requirement PRODUCT.md §23.8
  // @requirement PRODUCT.md §23.9
  test('uses ordinary Cut, Paste and history on a note in the week', async ({ userDataDir }) => {
    seed(userDataDir)
    const { app, window } = await launchTree(userDataDir)
    await setAgendaToday(window)
    await clickApplicationMenuItem(app, 'View', 'Agenda')
    const input = window.locator('[data-node-id="note"] .node-input')
    await window.evaluate(() => {
      for (const name of ['cut', 'copy', 'paste'])
        document.addEventListener(name, (event) => event.preventDefault(), true)
    })
    await input.click()
    await expect(input).toBeFocused()
    await setCursor(input, 11)
    await writeClipboardText(app, 'READY ')
    await window.keyboard.press('Meta+v')
    const withPaste = `${date} READY Prepare 2026-10-11`

    await expect.poll(() => editorText(input)).toBe(withPaste)
    await window.keyboard.press('Meta+z')
    await expect.poll(() => editorText(input)).toBe(text)
    await window.keyboard.press('Meta+Shift+z')
    await expect.poll(() => editorText(input)).toBe(withPaste)

    await setCursor(input, 11)
    await window.keyboard.press('Shift+ArrowRight')
    await window.keyboard.press('Meta+x')

    await expect.poll(() => editorText(input)).toBe(`${date} EADY Prepare 2026-10-11`)
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('R')
    unlockSystemClipboard()

    await window.keyboard.press('Meta+z')
    await expect.poll(() => editorText(input)).toBe(withPaste)
  })
})

test.describe('Agenda composition in Vim Insert', { tag: '@input' }, () => {
  test.use({ editingMode: 'vim' })

  // @requirement PRODUCT.md §23.9
  test('keeps Chromium composition and repeated key input continuous in decorated text', async ({ userDataDir }) => {
    seed(userDataDir)
    const { app, window } = await launchTree(userDataDir)
    await setAgendaToday(window)
    await clickApplicationMenuItem(app, 'View', 'Agenda')
    const input = window.locator('[data-node-id="note"] .node-input')
    await input.click()
    await window.keyboard.press('Escape')
    await window.keyboard.press('i')
    await setCursor(input, 11)
    const session = await window.context().newCDPSession(window)

    await session.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 })

    await expect.poll(() => editorText(input)).toBe(`${date} にPrepare 2026-10-11`)
    await session.send('Input.insertText', { text: '日本' })
    await expect.poll(() => editorText(input)).toBe(`${date} 日本Prepare 2026-10-11`)
    await expect(input).toBeFocused()

    await window.keyboard.down('a')
    await window.keyboard.down('a')
    await window.keyboard.down('a')
    await window.keyboard.up('a')

    await expect.poll(() => editorText(input)).toBe(`${date} 日本aaaPrepare 2026-10-11`)
    await session.detach()
  })
})

/**
 * Holds a note until its drag starts, then moves the pointer to `y` in the press column, which keeps the
 * note's level.
 */
async function holdNoteAt(window: Page, nodeId: string, y: number): Promise<void> {
  const source = window.locator(`.node-row[data-node-id="${nodeId}"] .node-input`)
  const box = await source.boundingBox()
  if (box === null) throw new Error(`Note ${nodeId} was not rendered.`)
  await startRowDrag(window, source)
  await window.mouse.move(box.x + 8, y, { steps: 5 })
}

test.describe('Agenda note dragging', { tag: '@input' }, () => {
  test.use({ editingMode: 'standard' })

  // Each day's list captures the pointer for its own drag, also while the pointer crosses another day.
  // `drop-targets.test.ts` and `editor-store-agenda-notebook.test.ts` own the target and day rules.
  // @requirement PRODUCT.md §11
  // @requirement PRODUCT.md §23.12
  test('reorders notes within a day and keeps a note in its day when released over another date', async ({
    userDataDir,
  }) => {
    const thursdayId = agendaDayId(dayNumberOf({ year: 2026, month: 10, day: 8 }))
    seedDocument(userDataDir, {
      version: 8,
      view: { expandedIds: [] },
      document: {
        roots,
        agendaDays: [
          {
            id: thursdayId,
            text: '2026-10-08',
            children: [
              { id: 'first', text: 'First note', children: [] },
              { id: 'second', text: 'Second note', children: [] },
            ],
          },
          { id: dayId, text: date, children: [{ id: 'note', text, children: [] }] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'origin' },
    })
    const { app, window } = await launchTree(userDataDir)
    await setAgendaToday(window)
    await clickApplicationMenuItem(app, 'View', 'Agenda')
    const row = (nodeId: string): Locator => window.locator(`.node-row[data-node-id="${nodeId}"]`)
    const order = (): Promise<(string | undefined)[]> =>
      window.locator('.node-row').evaluateAll((rows) => rows.map((element) => (element as HTMLElement).dataset.nodeId))
    const second = row('second').locator('.node-input')
    await second.click()
    await expect(second).toBeFocused()
    const firstBox = (await row('first').boundingBox())!

    await holdNoteAt(window, 'second', firstBox.y + 2)
    await window.mouse.up()

    await expect.poll(order).toEqual(['second', 'first', 'note'])
    await expect(second).toBeFocused()

    const otherDayBox = (await row('note').boundingBox())!
    await holdNoteAt(window, 'first', otherDayBox.y + otherDayBox.height / 2)
    await expect(window.locator('body')).toHaveClass(/node-drag-active/)

    await window.mouse.up()
    await fireIdleSave(window)
    await window.evaluate(() =>
      (globalThis as typeof globalThis & { treeApi: { load(): Promise<unknown> } }).treeApi.load(),
    )

    expect(await order()).toEqual(['second', 'first', 'note'])
    expect(readPersisted(userDataDir).document.agendaDays).toMatchObject([
      {
        id: thursdayId,
        children: [
          { id: 'second', children: [] },
          { id: 'first', children: [] },
        ],
      },
      { id: dayId, children: [{ id: 'note', text, children: [] }] },
    ])
  })
})
