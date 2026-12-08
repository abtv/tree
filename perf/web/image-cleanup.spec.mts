/* global window, indexedDB */
import { expect, test } from '@playwright/test'
import { createStaticServer } from '../../scripts/web/static-server.mts'
import { recordPerfResult } from '../results.ts'
import {
  IMAGE_COUNT,
  LONG_TASK_CEILING_MS,
  NODE_COUNT,
  ready,
  seedLargeProfile,
  watchMainThread,
} from './large-profile.mts'

// Measures one image cleanup in the built browser package (PRODUCT §17, §22.1): it reads the stored head of the large
// profile, enumerates the stored image keys and deletes the unreferenced ones in one transaction on the main thread.
const ORPHAN_COUNT = 300
const server = createStaticServer()
let origin = ''

test.beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('The test server did not bind a TCP port')
  origin = `http://127.0.0.1:${address.port}/`
})

test.afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

const storedImageCount = (page: import('@playwright/test').Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('tree-browser-prototype')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      return await new Promise<number>((resolve, reject) => {
        const request = db.transaction('blobs').objectStore('blobs').count()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
    } finally {
      db.close()
    }
  })

test('deletes unreferenced images of a large profile without blocking the main thread', async ({ browser }) => {
  test.setTimeout(300_000)
  const context = await browser.newContext({ viewport: { width: 1100, height: 760 } })
  try {
    const page = await context.newPage()

    await page.goto(origin)
    await ready(page)
    await seedLargeProfile(page)
    await page.reload()
    await ready(page)
    // The launch cleanup finds nothing to delete in the seeded profile.
    await expect.poll(() => storedImageCount(page), { timeout: 60_000 }).toBe(IMAGE_COUNT)
    await page.evaluate(async (orphans) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tree-browser-prototype')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('blobs', 'readwrite')
        for (let index = 1; index <= orphans; index += 1)
          tx.objectStore('blobs').put(new Uint8Array([1]), `orphan-${index}`)
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
      })
      db.close()
    }, ORPHAN_COUNT)

    const stop = await watchMainThread(context, page)
    const cleanupMs = await page.evaluate(async (imageCount) => {
      const referenced = Array.from({ length: imageCount }, (_, index) => `image-${index + 1}`)
      const started = performance.now()
      await window.treeApi.cleanupAttachments(referenced)
      return Math.round(performance.now() - started)
    }, IMAGE_COUNT)
    const mainThread = await stop()

    expect(await storedImageCount(page)).toBe(IMAGE_COUNT)

    recordPerfResult({
      kind: 'web-image-cleanup',
      scenario: `nodes-${NODE_COUNT}-images-${IMAGE_COUNT}-orphans-${ORPHAN_COUNT}`,
      metrics: { cleanupMs, ...mainThread },
    })

    expect(mainThread.maxLongTaskMs, 'Image cleanup must not block typing').toBeLessThan(LONG_TASK_CEILING_MS)
  } finally {
    await context.close()
  }
})
