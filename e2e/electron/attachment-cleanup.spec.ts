// @editing-modes: independent
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { TRASH_LIMIT } from '../../src/domain/document-types'
import {
  attachmentFiles,
  attachmentPath,
  documentGenerations,
  expect,
  fireIdleSave,
  firePaste,
  launchTree,
  node,
  readPersisted,
  seedDocument,
  test,
  tryReadPersisted,
  typeInto,
  writeClipboardImage,
} from './fixtures'

async function cleanupAttachments(window: Page, referencedIds: string[]): Promise<void> {
  await window.evaluate(async (ids) => {
    const api = (globalThis as unknown as { treeApi: { cleanupAttachments(referencedIds: string[]): Promise<void> } })
      .treeApi
    await api.cleanupAttachments(ids)
  }, referencedIds)
}

async function countCleanups(app: ElectronApplication): Promise<void> {
  await app.evaluate(() => {
    const control = globalThis as typeof globalThis & { cleanupCount?: number }
    control.cleanupCount = 0
    globalThis.__treeIpc.wrap('tree:cleanup-attachments', async (original, ...args) => {
      const result = await original(...args)
      control.cleanupCount = (control.cleanupCount ?? 0) + 1
      return result
    })
  })
}

function readCleanupCount(app: ElectronApplication): Promise<number> {
  return app.evaluate(() => (globalThis as typeof globalThis & { cleanupCount?: number }).cleanupCount ?? 0)
}

test.describe('attachment cleanup', { tag: '@boundary' }, () => {
  // @requirement PRODUCT.md §17
  test('retains a deleted image in Trash and recovery generations and removes it after both release it', async ({
    userDataDir,
  }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'notes', text: 'Notes', children: [] },
          { id: 'image', text: '', children: [] },
          {
            id: 'bulk',
            text: 'Bulk deletion',
            children: Array.from({ length: TRASH_LIMIT }, (_, index) => ({
              id: `bulk-${index}`,
              text: `Draft ${index}`,
              children: [],
            })),
          },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'image' },
    })
    const { app, window } = await launchTree(userDataDir)

    await countCleanups(app)

    await node(window, 2).focus()

    await writeClipboardImage(app)
    await firePaste(node(window, 2))

    await expect(window.getByAltText('Attached image')).toHaveCount(1)
    await expect
      .poll(() => tryReadPersisted(userDataDir)?.document.roots[1]?.attachment?.id)
      .toEqual(expect.any(String))

    const attachmentId = readPersisted(userDataDir).document.roots[1]!.attachment!.id

    expect(existsSync(attachmentPath(userDataDir, attachmentId))).toBe(true)

    // Delete the image-bearing node through the UI and trigger a volume save.
    await node(window, 2).press('Backspace')

    await expect(window.locator('[aria-label^="Node "]')).toHaveCount(2)

    const cleanupsBefore = await readCleanupCount(app)

    await typeInto(node(window, 1), ' one two three four five six seven eight nine ten')

    await expect.poll(() => tryReadPersisted(userDataDir)?.document.roots.length ?? 0).toBe(2)
    expect(readPersisted(userDataDir).document.trash?.[0]?.attachment?.id).toBe(attachmentId)

    // The automatic cleanup retains the attachment while its branch is in Trash.
    await expect.poll(() => readCleanupCount(app)).toBeGreaterThan(cleanupsBefore)
    expect(attachmentFiles(userDataDir)).toContain(`${attachmentId}.png`)

    await window.clock.install()
    await node(window, 2).press('Meta+.')
    await window.keyboard.press('Escape')
    await window.keyboard.type(`${TRASH_LIMIT}dd`)
    await expect(window.getByRole('textbox', { name: 'Node 1', exact: true })).toHaveCount(0)
    await fireIdleSave(window)

    await expect.poll(() => tryReadPersisted(userDataDir)?.document.trash?.length).toBe(TRASH_LIMIT)
    expect(readPersisted(userDataDir).document.trash?.some((branch) => branch.id === 'image')).toBe(false)
    // The renderer supplies no references here. Main still protects the image in a saved generation.
    await cleanupAttachments(window, [])

    expect(attachmentFiles(userDataDir)).toContain(`${attachmentId}.png`)

    // With the recovery generations gone and no live references passed, cleanup removes it.
    for (const generation of documentGenerations(userDataDir)) {
      rmSync(join(userDataDir, 'data', generation), { force: true })
    }

    await cleanupAttachments(window, [])

    await expect.poll(() => attachmentFiles(userDataDir)).not.toContain(`${attachmentId}.png`)
  })
})
