// @editing-modes: independent
import type { ElectronApplication } from '@playwright/test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { historicalNotes, savedHistoricalNotes } from '../document-formats'
import { controlPostedTasksWithClock } from '../search-clock'
import { onePixelPng } from '../../src/shared/png-test-utils'
import { join } from 'node:path'
import {
  allowRendererError,
  attachmentFiles,
  attachmentPath,
  clickApplicationMenuQuit,
  closeApp,
  configureHiddenParallelTests,
  documentPath,
  expect,
  firePaste,
  launchTree,
  node,
  readPersisted,
  seedDocument,
  setCursor,
  test,
  tryReadPersisted,
  typeInto,
  unlockSystemClipboard,
  writeClipboardImage,
} from './fixtures'

// Wrap the registered handler so a delayed success still exercises the real
// validation and filesystem path. Injection is confined to the owned test app.
async function holdAttachmentWrite(app: ElectronApplication, rejectFirst = false): Promise<void> {
  await app.evaluate(({}, fail) => {
    const control = globalThis as typeof globalThis & { attachmentStarted?: boolean; releaseAttachment?: () => void }
    const gate = new Promise<void>((resolve) => {
      control.releaseAttachment = resolve
    })
    globalThis.__treeIpc.wrap('tree:write-attachment', async (original, ...args) => {
      control.attachmentStarted = true
      await gate
      if (fail) {
        fail = false
        throw new Error('attachment failed')
      }
      return original(...args)
    })
  }, rejectFirst)
}

test.describe('persistence reliability regressions', { tag: '@boundary' }, () => {
  configureHiddenParallelTests()

  // `document-serialization.test.ts` opens every historical format and `e2e/web/storage.spec.mts` saves
  // each one. The oldest format, the written format and the format of the removed Agenda (ADR 0040) keep the
  // real file, header-read IPC, quit and restart path.
  for (const version of [1, 7, 8]) {
    // @requirement PRODUCT.md §16.1.3
    test(`opens format ${version} directly and preserves the notes on save @linux`, async ({ userDataDir }) => {
      seedDocument(userDataDir, historicalNotes(version))
      mkdirSync(join(userDataDir, 'data', 'attachments'), { recursive: true })
      const image = attachmentPath(userDataDir, 'diagram')
      writeFileSync(image, onePixelPng)
      const { app, window } = await launchTree(userDataDir, { vimPreference: false })
      const entry = window.locator('[data-node-id="entry"] .node-input')
      await expect(entry).toBeFocused()
      await expect(entry).toHaveValue('Notes\n第二行')
      await expect(window.getByAltText('Attached image')).toBeVisible()

      await setCursor(entry, 'Notes\n第二行'.length)
      await window.keyboard.type('!')
      const closed = app.waitForEvent('close')
      await clickApplicationMenuQuit(app)
      await closed

      const expected = savedHistoricalNotes(version, '!')
      expect(readPersisted(userDataDir)).toMatchObject({
        version: 7,
        location: expected.location,
        view: expected.view ?? { expandedIds: [] },
      })
      expect(readPersisted(userDataDir).document).toEqual(expected.document)
      expect(readPersisted(userDataDir).view).not.toHaveProperty('agendaFolds')
      expect(readFileSync(image)).toEqual(Buffer.from(onePixelPng))
      if (version === 1) {
        const reopened = await launchTree(userDataDir, { vimPreference: false })
        await expect(reopened.window.locator('[data-node-id="entry"] .node-input')).toHaveValue('Notes\n第二行!')
        await expect(reopened.window.getByAltText('Attached image')).toBeVisible()
        await reopened.window.locator('[data-node-id="entry"] .node-input').fill('Notes\n第二行!!')
        const done = reopened.app.waitForEvent('close')
        await clickApplicationMenuQuit(reopened.app)
        await done
        const saved = readPersisted(userDataDir)
        expect(saved.document).toEqual(savedHistoricalNotes(1, '!!').document)
        expect(saved.location).toEqual(expected.location)
        expect(readFileSync(image)).toEqual(Buffer.from(onePixelPng))
      }
    })
  }

  test(
    'rejects a null primary and preserves recovery documents through quit',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: { roots: [{ id: 'root', text: 'Preserve me', children: [] }] },
        location: { currentParentId: null, selectedNodeId: 'root' },
      })
      const backup = readFileSync(documentPath(userDataDir), 'utf8')
      const files = [
        [documentPath(userDataDir), 'null'],
        [`${documentPath(userDataDir)}.tmp`, backup],
        [`${documentPath(userDataDir)}.bak`, backup],
      ] as const
      for (const [path, bytes] of files) writeFileSync(path, bytes)

      const { app, window } = await launchTree(userDataDir, { expectReady: false })

      await expect(window.getByRole('alert')).toContainText('The saved document has an unsupported format.')
      await expect(window.getByRole('textbox')).toHaveCount(0)

      await closeApp(app)

      for (const [path, bytes] of files) expect(readFileSync(path, 'utf8')).toBe(bytes)
    },
  )

  test(
    'keeps invalid recovery files unchanged when the document cannot open',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: { roots: [{ id: 'root', text: '', children: [] }] },
        location: { currentParentId: null, selectedNodeId: 'root' },
      })
      const files = [
        [documentPath(userDataDir), '{ damaged'],
        [`${documentPath(userDataDir)}.tmp`, '{"version":999}'],
        [`${documentPath(userDataDir)}.bak`, '{ damaged backup'],
      ] as const
      for (const [path, bytes] of files) writeFileSync(path, bytes)

      const { window } = await launchTree(userDataDir, { expectReady: false })

      await expect(window.getByRole('alert')).toContainText('Tree could not open this document')
      for (const [path, bytes] of files) expect(readFileSync(path, 'utf8')).toBe(bytes)
    },
  )

  // Candidate ordering, validation and promotion rules use real files in `file-services.test.ts`; this
  // case keeps one real startup recovery, its missing-image display and a usable editor.
  // @requirement PRODUCT.md §16.1.3
  test('opens a recovery document whose image is missing', { tag: '@linux' }, async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [{ id: 'root', text: '', children: [], attachment: { id: 'missing', mimeType: 'image/png' } }],
      },
      location: { currentParentId: null, selectedNodeId: 'root' },
    })
    const candidate = readFileSync(documentPath(userDataDir))

    writeFileSync(`${documentPath(userDataDir)}.tmp`, candidate)
    writeFileSync(documentPath(userDataDir), '{ damaged')

    const { window } = await launchTree(userDataDir)

    await expect(window.getByText('Image could not be loaded.')).toBeVisible()
    expect(readFileSync(documentPath(userDataDir))).toEqual(candidate)

    await typeInto(node(window, 1), 'still editable')

    await expect(node(window, 1)).toHaveValue('still editable')
  })

  test('keeps a failed save visible and runs deferred cleanup after a successful save', async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir)

    await expect(() => expect(readPersisted(userDataDir).document.roots[0]?.text).toBe('')).toPass({ timeout: 10_000 })

    allowRendererError(/^Changes could not be saved: save blocked$/)
    allowRendererError(/^Operation failed: image blocked$/)
    allowRendererError(/^Operation failed: save blocked$/)
    await app.evaluate(({ ipcMain }) => {
      const control = globalThis as typeof globalThis & { restoreSave?: () => void; cleanupCount?: number }
      const save = globalThis.__treeIpc.get('tree:save')
      if (save === undefined) throw new Error('Save handler is unavailable.')
      control.restoreSave = () => {
        ipcMain.removeHandler('tree:save')
        ipcMain.handle('tree:save', save)
      }
      const cleanup = globalThis.__treeIpc.get('tree:cleanup-attachments')
      if (cleanup === undefined) throw new Error('Cleanup handler is unavailable.')
      globalThis.__treeIpc.wrap('tree:cleanup-attachments', async (original, ...args) => {
        const result = await original(...args)
        control.cleanupCount = (control.cleanupCount ?? 0) + 1
        return result
      })
      globalThis.__treeIpc.wrap('tree:save', () => {
        throw new Error('save blocked')
      })
      globalThis.__treeIpc.wrap('tree:write-attachment', () => {
        throw new Error('image blocked')
      })
    })
    const initialText = 'unsaved one two three four five six seven eight nine'
    const recoveryText = ' recovered ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen'

    await typeInto(node(window, 1), initialText)

    await expect(window.getByText(/Changes could not be saved:/)).toBeVisible()

    // The startup persistence cycle always runs one attachment cleanup, and the serialized
    // persistence queue orders it before this save failure. Reset the count once the failure is
    // visible so the assertion below proves no cleanup runs after the failure becomes visible,
    // instead of racing the startup cleanup that the wrapper in this test may have installed too
    // late to see.
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & { cleanupCount?: number }).cleanupCount = 0
    })
    await writeClipboardImage(app)
    await firePaste(node(window, 1))

    await expect(window.getByText(/Operation failed:.*image blocked/)).toBeVisible()

    unlockSystemClipboard()

    expect(
      await app.evaluate(() => (globalThis as typeof globalThis & { cleanupCount?: number }).cleanupCount ?? 0),
    ).toBe(0)

    await clickApplicationMenuQuit(app)

    await expect(window.getByText(/^Operation failed:.*save blocked$/)).toBeVisible()
    await expect(
      window.getByText('Operation failed: The application could not finish saving before quit.'),
    ).toHaveCount(0)

    expect(app.process().exitCode).toBeNull()

    await app.evaluate(() => (globalThis as typeof globalThis & { restoreSave?: () => void }).restoreSave?.())
    await typeInto(node(window, 1), recoveryText)

    await expect(window.getByText(/Changes could not be saved:/)).toHaveCount(0)
    await expect
      .poll(() => app.evaluate(() => (globalThis as typeof globalThis & { cleanupCount?: number }).cleanupCount ?? 0))
      .toBeGreaterThan(0)

    const closed = new Promise<void>((resolve) => app.once('close', resolve))

    await clickApplicationMenuQuit(app)
    await closed

    expect(readPersisted(userDataDir).document.roots[0]?.text).toBe(`${initialText}${recoveryText}`)
  })

  // @requirement PRODUCT.md §16.1.2
  test(
    'saves typing during emoji-history persistence before menu quit and restart',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: { roots: [{ id: 'root', text: '', children: [] }] },
        location: { currentParentId: null, selectedNodeId: 'root' },
      })
      const { app, window } = await launchTree(userDataDir)
      await window.clock.install()
      await app.evaluate(() => {
        const control = globalThis as typeof globalThis & { emojiStarted?: boolean; releaseEmoji?: () => void }
        const gate = new Promise<void>((resolve) => {
          control.releaseEmoji = resolve
        })
        globalThis.__treeIpc.wrap('tree:set-emoji-history', async (original, ...args) => {
          control.emojiStarted = true
          await gate
          return original(...args)
        })
      })
      await typeInto(node(window, 1), ':rocket')
      await window.keyboard.press('Enter')
      await expect(node(window, 1)).toHaveValue(/🚀/)
      const before = await node(window, 1).inputValue()
      await expect
        .poll(() => app.evaluate(() => (globalThis as typeof globalThis & { emojiStarted?: boolean }).emojiStarted))
        .toBe(true)
      // The renderer clock is installed, so only the quit flush can save the document from here on.
      await app.evaluate(() => {
        const control = globalThis as typeof globalThis & { quitSaved?: boolean }
        globalThis.__treeIpc.wrap('tree:save', async (original, ...args) => {
          const result = await original(...args)
          control.quitSaved = true
          return result
        })
      })

      await clickApplicationMenuQuit(app)
      await expect
        .poll(() => app.evaluate(() => (globalThis as typeof globalThis & { quitSaved?: boolean }).quitSaved))
        .toBe(true)
      await typeInto(node(window, 1), ' late')
      const closed = new Promise<void>((resolve) => app.once('close', resolve))
      await app.evaluate(() => (globalThis as typeof globalThis & { releaseEmoji?: () => void }).releaseEmoji?.())
      await closed

      expect(readPersisted(userDataDir).document.roots[0]?.text).toBe(`${before} late`)

      const restarted = await launchTree(userDataDir)

      await expect(node(restarted.window, 1)).toHaveValue(`${before} late`)
    },
  )

  test(
    'keeps the saved selection when a Find repeat starts during the final quit save',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'a', text: 'Origin', children: [] },
            { id: 'b', text: 'Target', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'a' },
      })
      const { app, window } = await launchTree(userDataDir, { vimPreference: false })
      const origin = window.locator('[data-node-id="a"] .node-input')
      await window.keyboard.press('Meta+f')
      await window.getByRole('textbox', { name: 'Search', exact: true }).fill('Target')
      await window.keyboard.press('Enter')
      await expect(window.locator('[data-node-id="b"] .node-focus-marker')).toHaveCount(1)
      await window.keyboard.press('Escape')
      await origin.click()
      await window.clock.install()
      await window.clock.pauseAt(new Date(Date.now() + 1000))
      await controlPostedTasksWithClock(window)
      const gate = await app.evaluateHandle(() => {
        const state = { saving: false, confirming: false, finishSave() {}, finishQuit() {} }
        const save = new Promise<void>((resolve) => {
          state.finishSave = resolve
        })
        const quit = new Promise<void>((resolve) => {
          state.finishQuit = resolve
        })
        globalThis.__treeIpc.wrap('tree:save', async (original, ...args) => {
          state.saving = true
          await save
          return original(...args)
        })
        globalThis.__treeIpc.wrap('tree:quit', async (original, ...args) => {
          state.confirming = true
          await quit
          return original(...args)
        })
        return state
      })
      await origin.fill('Origin edited')
      await clickApplicationMenuQuit(app)
      await expect.poll(() => gate.evaluate((state) => state.saving)).toBe(true)

      await window.keyboard.press('Meta+g')
      await gate.evaluate((state) => state.finishSave())
      await expect.poll(() => gate.evaluate((state) => state.confirming)).toBe(true)
      await window.clock.runFor(100)
      await expect(window.locator('[data-node-id="a"] .node-focus-marker')).toHaveCount(1)
      const closed = app.waitForEvent('close')
      await gate.evaluate((state) => state.finishQuit())
      await closed

      expect(readPersisted(userDataDir).location.selectedNodeId).toBe('a')
      const reopened = await launchTree(userDataDir, { vimPreference: false })
      const restored = reopened.window.locator('[data-node-id="a"] .node-input')
      await expect(restored).toBeFocused()
      await expect(restored).toHaveValue('Origin edited')
    },
  )

  test('waits for an image paste before menu quit and restores the image on restart', async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir)

    await expect(() => expect(readPersisted(userDataDir).document.roots[0]?.text).toBe('')).toPass({ timeout: 10_000 })

    await holdAttachmentWrite(app)
    await writeClipboardImage(app)
    await firePaste(node(window, 1))

    await expect
      .poll(() =>
        app.evaluate(() => (globalThis as typeof globalThis & { attachmentStarted?: boolean }).attachmentStarted),
      )
      .toBe(true)

    await window.evaluate(() => {
      const control = globalThis as typeof globalThis & {
        quitRequested?: boolean
        treeApi: { onQuitRequested(listener: () => void): () => void }
      }
      control.treeApi.onQuitRequested(() => {
        control.quitRequested = true
      })
    })
    await clickApplicationMenuQuit(app)

    await expect
      .poll(() => window.evaluate(() => (globalThis as typeof globalThis & { quitRequested?: boolean }).quitRequested))
      .toBe(true)
    expect(app.process().exitCode).toBeNull()

    const closed = new Promise<void>((resolve) => app.once('close', resolve))

    await app.evaluate(() =>
      (globalThis as typeof globalThis & { releaseAttachment?: () => void }).releaseAttachment?.(),
    )
    await closed
    const attachment = readPersisted(userDataDir).document.roots[0]?.attachment

    expect(attachment?.id).toEqual(expect.any(String))
    expect(attachmentFiles(userDataDir)).toContain(`${attachment?.id}.png`)

    const restarted = await launchTree(userDataDir)

    await expect(restarted.window.getByAltText('Attached image')).toBeVisible()
  })

  test('cancels quit when the pending image fails and allows a successful paste and quit retry', async ({
    userDataDir,
  }) => {
    const { app, window } = await launchTree(userDataDir)

    allowRendererError(/^Operation failed: attachment failed$/)
    await holdAttachmentWrite(app, true)
    await writeClipboardImage(app)
    await firePaste(node(window, 1))

    await expect
      .poll(() =>
        app.evaluate(() => (globalThis as typeof globalThis & { attachmentStarted?: boolean }).attachmentStarted),
      )
      .toBe(true)

    // The attachment handler has received the image bytes; the delayed write no longer reads
    // the clipboard. Let other workers use it while this test exercises quit failure.
    unlockSystemClipboard()
    await window.evaluate(() => {
      const control = globalThis as typeof globalThis & {
        quitRequested?: boolean
        treeApi: { onQuitRequested(listener: () => void): () => void }
      }
      control.treeApi.onQuitRequested(() => {
        control.quitRequested = true
      })
    })

    await clickApplicationMenuQuit(app)

    await expect
      .poll(() => window.evaluate(() => (globalThis as typeof globalThis & { quitRequested?: boolean }).quitRequested))
      .toBe(true)

    await app.evaluate(() =>
      (globalThis as typeof globalThis & { releaseAttachment?: () => void }).releaseAttachment?.(),
    )

    await expect(window.getByText(/Operation failed:.*attachment failed/)).toBeVisible()
    await expect(
      window.getByText('Operation failed: The application could not finish saving before quit.'),
    ).toHaveCount(0)

    expect(app.process().exitCode).toBeNull()

    await writeClipboardImage(app)
    await firePaste(node(window, 1))

    await expect(window.getByAltText('Attached image')).toBeVisible()

    unlockSystemClipboard()
    const closed = new Promise<void>((resolve) => app.once('close', resolve))

    await clickApplicationMenuQuit(app)
    await closed

    expect(readPersisted(userDataDir).document.roots[0]?.attachment?.id).toEqual(expect.any(String))
  })

  test(
    'retries the volume save for words inserted after an earlier successful snapshot',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      const { app, window } = await launchTree(userDataDir)

      await expect(() => expect(readPersisted(userDataDir).document.roots[0]?.text).toBe('')).toPass({
        timeout: 10_000,
      })

      allowRendererError(/^Changes could not be saved: second save failed$/)

      await app.evaluate(() => {
        const control = globalThis as typeof globalThis & {
          saveCalls?: number
          firstSaveStarted?: boolean
          releaseFirstSave?: () => void
        }
        control.saveCalls = 0
        const gate = new Promise<void>((resolve) => {
          control.releaseFirstSave = resolve
        })
        globalThis.__treeIpc.wrap('tree:save', async (original, ...args) => {
          control.saveCalls = (control.saveCalls ?? 0) + 1
          if (control.saveCalls === 1) {
            control.firstSaveStarted = true
            await gate
            return original(...args)
          }
          if (control.saveCalls === 2) throw new Error('second save failed')
          return original(...args)
        })
      })

      const tenWords = 'one two three four five six seven eight nine ten'

      await typeInto(node(window, 1), `${tenWords} `)

      await expect
        .poll(() =>
          app.evaluate(() => (globalThis as typeof globalThis & { firstSaveStarted?: boolean }).firstSaveStarted),
        )
        .toBe(true)

      await typeInto(node(window, 1), `${tenWords} `)
      await app.evaluate(() =>
        (globalThis as typeof globalThis & { releaseFirstSave?: () => void }).releaseFirstSave?.(),
      )

      await expect(window.getByText(/^Changes could not be saved: second save failed$/)).toBeVisible()

      await typeInto(node(window, 1), 'eleven ')

      await expect
        .poll(() => app.evaluate(() => (globalThis as typeof globalThis & { saveCalls?: number }).saveCalls ?? 0))
        .toBeGreaterThanOrEqual(3)

      const expectedText = await node(window, 1).inputValue()
      const closed = new Promise<void>((resolve) => app.once('close', resolve))

      await clickApplicationMenuQuit(app)
      await closed

      expect(readPersisted(userDataDir).document.roots[0]?.text).toBe(expectedText)

      const restarted = await launchTree(userDataDir)

      await expect(node(restarted.window, 1)).toHaveValue(expectedText)
    },
  )

  test('restores a completed image paste after abrupt process termination', async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir)

    await expect(() => expect(readPersisted(userDataDir).document.roots[0]?.text).toBe('')).toPass({ timeout: 10_000 })

    await writeClipboardImage(app)
    await firePaste(node(window, 1))

    await expect(window.getByAltText('Attached image')).toBeVisible()
    await expect
      .poll(() => tryReadPersisted(userDataDir)?.document.roots[0]?.attachment?.id ?? null, { timeout: 10_000 })
      .not.toBeNull()

    const attachmentId = readPersisted(userDataDir).document.roots[0]?.attachment?.id

    expect(attachmentId).toEqual(expect.any(String))

    const attachmentPath = join(userDataDir, 'data', 'attachments', `${attachmentId}.png`)

    await expect.poll(() => existsSync(attachmentPath)).toBe(true)

    const stored = readFileSync(attachmentPath)

    const child = app.process()
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))

    child.kill('SIGKILL')
    await exited

    await closeApp(app)

    const restarted = await launchTree(userDataDir)

    await expect(restarted.window.getByAltText('Attached image')).toBeVisible()
    expect(readPersisted(userDataDir).document.roots[0]?.attachment?.id).toBe(attachmentId)
    expect(readFileSync(attachmentPath)).toEqual(stored)
  })

  test('keeps an image referenced by a save that is edited while its flush is pending', async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir)

    await expect(() => expect(readPersisted(userDataDir).document.roots[0]?.text).toBe('')).toPass({ timeout: 10_000 })

    await app.evaluate(() => {
      const control = globalThis as typeof globalThis & {
        cleanupCount?: number
        releaseSave?: () => void
        saveStarted?: boolean
        savedAttachmentId?: string
      }
      const gate = new Promise<void>((resolve) => {
        control.releaseSave = resolve
      })
      globalThis.__treeIpc.wrap('tree:save', async (original, ...args) => {
        const state = (typeof args[1] === 'string' ? JSON.parse(args[1]) : args[1]) as {
          document?: { roots?: { attachment?: { id?: string } }[] }
        }
        const attachmentId = state.document?.roots?.[0]?.attachment?.id
        if (attachmentId !== undefined) control.savedAttachmentId = attachmentId
        control.saveStarted = true
        await gate
        return original(...args)
      })
      globalThis.__treeIpc.wrap('tree:cleanup-attachments', async (original, ...args) => {
        const result = await original(...args)
        control.cleanupCount = (control.cleanupCount ?? 0) + 1
        return result
      })
    })

    await writeClipboardImage(app)
    await firePaste(node(window, 1))

    await expect
      .poll(() => app.evaluate(() => (globalThis as typeof globalThis & { saveStarted?: boolean }).saveStarted))
      .toBe(true)

    const attachmentId = await app.evaluate(
      () => (globalThis as typeof globalThis & { savedAttachmentId?: string }).savedAttachmentId,
    )

    expect(attachmentId).toEqual(expect.any(String))

    const attachmentPath = join(userDataDir, 'data', 'attachments', `${attachmentId}.png`)

    await expect.poll(() => existsSync(attachmentPath)).toBe(true)
    await expect(window.getByAltText('Attached image')).toBeVisible()

    await node(window, 1).focus()

    await window.keyboard.press('Meta+z')

    await expect(window.getByAltText('Attached image')).toHaveCount(0)

    await typeInto(node(window, 1), 'after undo')
    await window.keyboard.press('Meta+Shift+z')

    await expect(window.getByAltText('Attached image')).toHaveCount(0)

    await app.evaluate(() => (globalThis as typeof globalThis & { releaseSave?: () => void }).releaseSave?.())
    const cleanupsBefore = await app.evaluate(
      () => (globalThis as typeof globalThis & { cleanupCount?: number }).cleanupCount ?? 0,
    )

    await typeInto(node(window, 1), ' one two three four five six seven eight nine ten')

    await expect
      .poll(() => app.evaluate(() => (globalThis as typeof globalThis & { cleanupCount?: number }).cleanupCount ?? 0))
      .toBeGreaterThan(cleanupsBefore)
    expect(existsSync(attachmentPath)).toBe(true)

    await closeApp(app)
  })
})
