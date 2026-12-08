import { afterEach, beforeEach, expect, it } from 'vitest'
import { collectAttachmentIds, serializeState, validatePersistedState } from '../domain/document'
import {
  BLOB_STORE,
  DATABASE_NAME,
  DOCUMENT_STORE,
  HEAD_KEY,
  deleteUnreferencedImages,
  holdStoredImages,
  openDatabase,
  stageImage,
} from './storage-schema'

// Real IndexedDB and Web Locks in Chrome: image cleanup against the stored head, an import journal and a reader that
// holds the image lock (`docs/architecture/browser.md` §13.18).

const headImageIds = (head: unknown) => collectAttachmentIds(validatePersistedState(head).document)

function headReferencing(...ids: string[]) {
  return serializeState(
    {
      roots: ids.map((id) => ({ id: `node-${id}`, text: '', attachment: { id, mimeType: 'image/png' }, children: [] })),
    },
    { currentParentId: null, selectedNodeId: `node-${ids[0]}` },
    { expandedIds: [] },
  )
}

function transact(db: IDBDatabase, run: (tx: IDBTransaction) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([DOCUMENT_STORE, BLOB_STORE], 'readwrite')
    run(tx)
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })
}

function storedImages(db: IDBDatabase): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const request = db.transaction(BLOB_STORE).objectStore(BLOB_STORE).getAllKeys()
    request.onsuccess = () => resolve(request.result.map(String).sort())
    request.onerror = () => reject(request.error)
  })
}

let db: IDBDatabase

async function store(head: unknown, images: string[]): Promise<void> {
  await transact(db, (tx) => {
    tx.objectStore(DOCUMENT_STORE).put(head, HEAD_KEY)
    for (const id of images) tx.objectStore(BLOB_STORE).put(new Uint8Array([1]), id)
  })
}

beforeEach(async () => {
  db = await openDatabase()
})

afterEach(async () => {
  db.close()
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DATABASE_NAME)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })
})

// @requirement PRODUCT.md §17
it('deletes only images that no live reference, stored head or import journal keeps', async () => {
  await store(headReferencing('saved'), ['live', 'saved', 'orphan-one', 'orphan-two'])
  await stageImage(db, 'staged', new Uint8Array([2]))

  const decided = await deleteUnreferencedImages(db, new Set(['live']), headImageIds)

  expect(decided).toBe(true)
  expect(await storedImages(db)).toEqual(['live', 'saved', 'staged'])
})

it('deletes nothing while a reader holds the image lock, and deletes after it releases', async () => {
  await store(headReferencing('live'), ['live', 'read-by-export'])
  const release = await holdStoredImages()

  const whileHeld = await deleteUnreferencedImages(db, new Set(['live']), headImageIds)
  const imagesWhileHeld = await storedImages(db)
  await release()
  const afterRelease = await deleteUnreferencedImages(db, new Set(['live']), headImageIds)

  expect(whileHeld).toBe(false)
  expect(imagesWhileHeld).toEqual(['live', 'read-by-export'])
  expect(afterRelease).toBe(true)
  expect(await storedImages(db)).toEqual(['live'])
})

it('keeps every image a reader reads after cleanup was requested during its run', async () => {
  // A backup run or an export: the head, then each image in its own transaction.
  await store(headReferencing('first', 'second'), ['first', 'second'])
  const release = await holdStoredImages()
  const read: string[] = []

  await new Promise<void>((resolve, reject) => {
    const request = db.transaction(BLOB_STORE).objectStore(BLOB_STORE).get('first')
    request.onsuccess = () => resolve(request.result !== undefined ? void read.push('first') : undefined)
    request.onerror = () => reject(request.error)
  })
  // The user deleted both nodes and the history no longer holds them.
  const cleaned = await deleteUnreferencedImages(db, new Set(), () => [])
  await new Promise<void>((resolve, reject) => {
    const request = db.transaction(BLOB_STORE).objectStore(BLOB_STORE).get('second')
    request.onsuccess = () => resolve(request.result !== undefined ? void read.push('second') : undefined)
    request.onerror = () => reject(request.error)
  })
  await release()

  expect(cleaned).toBe(false)
  expect(read).toEqual(['first', 'second'])
})

// @requirement PRODUCT.md §17
it('keeps an image written while the cleanup waits for its transaction when its id joins the keep-set', async () => {
  await store(headReferencing('live'), ['live'])
  const keep = new Set(['live'])

  // The lock is granted asynchronously, so the paste's write transaction starts first and commits first.
  const cleanup = deleteUnreferencedImages(db, keep, headImageIds)
  keep.add('pasted')
  const pasted = new Promise<void>((resolve, reject) => {
    const tx = db.transaction(BLOB_STORE, 'readwrite')
    tx.objectStore(BLOB_STORE).put(new Uint8Array([1]), 'pasted')
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })
  const decided = await cleanup
  await pasted

  expect(decided).toBe(true)
  expect(await storedImages(db)).toEqual(['live', 'pasted'])
})

it('deletes nothing when the stored head cannot be read', async () => {
  await store({ unreadable: true }, ['live', 'orphan'])

  const decided = await deleteUnreferencedImages(db, new Set(['live']), headImageIds)

  expect(decided).toBe(false)
  expect(await storedImages(db)).toEqual(['live', 'orphan'])
})
