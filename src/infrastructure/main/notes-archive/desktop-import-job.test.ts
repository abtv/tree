import { mkdir, mkdtemp, open, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { openSync, closeSync, readSync, truncateSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync, zlibSync } from 'fflate'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { serializeState, type TreeNode } from '../../../domain/document'
import { exportNotesArchive } from '../../../application/notes-archive/export-notes'
import { buildZip } from '../../../application/test/zip-builder'
import {
  ENCRYPTED_ARCHIVE_MESSAGE,
  NOT_AN_ARCHIVE_MESSAGE,
  damagedEntryMessage,
} from '../../../application/notes-archive/zip-reader'
import { onePixelPng, pngIhdr, pngWith, transparentPng } from '../../../electron/main/png-test-utils'
import { createZipWriter } from '../../archive/zip-writer'
import { concat } from '../../archive/zip-test-utils'
import type { ArchiveWorkerChannel, ArchiveWorkerMessage, ArchiveWorkerReply } from './archive-worker-protocol'
import { descriptorArchiveFile, runDesktopImport } from './desktop-import-job'

const directories: string[] = []

vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return { ...actual, open: vi.fn(actual.open) }
})
vi.mock('node:fs', async (original) => {
  const actual = await original<typeof import('node:fs')>()
  return { ...actual, readSync: vi.fn(actual.readSync) }
})

afterEach(async () => {
  vi.mocked(open).mockReset()
  vi.mocked(readSync).mockReset()
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'tree-desktop-import-'))
  directories.push(directory)
  return directory
}

function headWithImages(ids: string[], text = 'Root') {
  const roots: TreeNode[] = [
    { id: 'root', text, children: [] },
    ...ids.map((id) => ({
      id: `node-${id}`,
      text: id,
      attachment: { id, mimeType: 'image/png' as const },
      children: [],
    })),
  ]
  return serializeState({ roots }, { currentParentId: null, selectedNodeId: 'root' }, { expandedIds: [] })
}

async function browserArchive(head: unknown, images: Record<string, Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  await exportNotesArchive(
    { readHead: async () => head, readImage: async (id) => images[id], isUsableImage: async () => true },
    createZipWriter((chunk) => chunks.push(chunk.slice())),
  )
  return concat(chunks)
}

interface Setup {
  readonly archive: Uint8Array
  /** Files of the current notes in the snapshot that main takes after staging. */
  readonly current?: Record<string, string>
  readonly replyOverride?: ArchiveWorkerReply
}

async function runImport({ archive, current = {}, replyOverride }: Setup) {
  const directory = await temporaryDirectory()
  const archivePath = join(directory, 'Tree Notes 2026-10-20.zip')
  await writeFile(archivePath, archive)
  const staging = join(directory, 'staging')
  await mkdir(join(staging, 'attachments'), { recursive: true })
  const snapshot = join(directory, 'snapshot')
  await mkdir(snapshot)
  for (const [name, contents] of Object.entries(current)) await writeFile(join(snapshot, name), contents)
  const messages: ArchiveWorkerMessage[] = []
  const channel: ArchiveWorkerChannel = {
    post: (message) => messages.push(structuredClone(message)),
    async request(message) {
      messages.push(structuredClone(message))
      if (message.type !== 'staged') throw new Error(`Unexpected request ${message.type}`)
      return replyOverride ?? { type: 'count', snapshotDirectory: snapshot }
    },
  }
  await runDesktopImport({ type: 'import', archivePath, stagingDirectory: staging }, channel)
  return { messages, staging, archivePath }
}

const finalMessage = (messages: ArchiveWorkerMessage[]) => messages.at(-1)

// @requirement PRODUCT.md §24.4
describe('desktop import job', () => {
  it('closes the image and archive handles when an image cannot be flushed', async () => {
    const archive = await browserArchive(headWithImages(['a']), { a: onePixelPng })
    const real = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    const closed: string[] = []
    vi.mocked(open).mockImplementation(async (path, flags, mode) => {
      const file = await real.open(path, flags, mode)
      const close = file.close.bind(file)
      vi.spyOn(file, 'close').mockImplementation(async () => {
        await close()
        closed.push(String(path))
      })
      if (String(path).endsWith('a.png')) vi.spyOn(file, 'sync').mockRejectedValue(new Error('image flush failed'))
      return file
    })

    const { messages, staging, archivePath } = await runImport({ archive })

    expect(finalMessage(messages)).toMatchObject({
      type: 'error',
      message: expect.stringContaining('image flush failed'),
    })
    expect(closed).toEqual([join(staging, 'attachments', 'a.png'), archivePath])
    expect(await readdir(staging)).toEqual(['attachments'])
  })

  it('refuses truncated scanlines before staging an image or document', async () => {
    const data = pngWith([
      ['IHDR', pngIhdr(1, 2)],
      ['IDAT', [...zlibSync(new Uint8Array(5))]],
      ['IEND', []],
    ])
    const archive = await browserArchive(headWithImages(['a']), { a: data })

    const { messages, staging } = await runImport({ archive })

    expect(finalMessage(messages)).toMatchObject({
      type: 'error',
      message: expect.stringContaining('Attachment data is not a decodable PNG image.'),
    })
    expect(await readdir(staging)).toEqual(['attachments'])
    expect(await readdir(join(staging, 'attachments'))).toEqual([])
  })

  it('reports a document flush failure without announcing that staging is complete', async () => {
    const archive = await browserArchive(headWithImages(['a']), { a: onePixelPng })
    const real = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(open).mockImplementation(async (path, flags, mode) => {
      const file = await real.open(path, flags, mode)
      if (String(path).endsWith('document.json')) vi.spyOn(file, 'sync').mockRejectedValue(new Error('disk full'))
      return file
    })

    const { messages, staging } = await runImport({ archive })

    expect(finalMessage(messages)).toEqual({ type: 'error', message: 'The archive could not be imported: disk full' })
    expect(messages.some((message) => message.type === 'staged' || message.type === 'prepared')).toBe(false)
    expect(new Uint8Array(await readFile(join(staging, 'attachments', 'a.png')))).toEqual(onePixelPng)
  })

  it('refuses a mismatched current-note count reply instead of reporting prepared notes', async () => {
    const archive = await browserArchive(headWithImages([]), {})

    const { messages } = await runImport({ archive, replyOverride: { type: 'pinned' } })

    expect(finalMessage(messages)).toMatchObject({
      type: 'error',
      message: expect.stringContaining('The current notes could not be counted.'),
    })
    expect(messages.some((message) => message.type === 'prepared')).toBe(false)
  })

  it('reports every percentage once while importing more than one hundred images', async () => {
    const ids = Array.from({ length: 201 }, (_, index) => `image-${index}`)
    const images = Object.fromEntries(ids.map((id) => [id, onePixelPng]))
    const archive = await browserArchive(headWithImages(ids), images)

    const { messages } = await runImport({ archive })

    const progress = messages.filter((message) => message.type === 'progress')
    expect(progress).toHaveLength(101)
    expect(progress[0]).toEqual({ type: 'progress', imagesDone: 0, imageCount: 201 })
    expect(progress.at(-1)).toEqual({ type: 'progress', imagesDone: 201, imageCount: 201 })
    expect(progress.map(({ imagesDone }) => Math.floor((imagesDone * 100) / 201))).toEqual(
      Array.from({ length: 101 }, (_, percent) => percent),
    )
    expect(finalMessage(messages)).toMatchObject({ type: 'prepared', incoming: { imageCount: 201 } })
  })

  it('stages a browser-written archive and reports both note counts', async () => {
    const incoming = headWithImages(['a', 'b', 'missing'], 'Imported')
    const archive = await browserArchive(incoming, { a: onePixelPng, b: transparentPng })
    const current = JSON.stringify(headWithImages(['old']))

    const { messages, staging } = await runImport({ archive, current: { 'document.json': current } })

    expect(finalMessage(messages)).toEqual({
      type: 'prepared',
      fileBytes: archive.byteLength,
      incoming: { nodeCount: 4, imageCount: 2, missingImageCount: 1 },
      current: { nodeCount: 2, imageCount: 1 },
    })
    expect(new Uint8Array(await readFile(join(staging, 'attachments', 'b.png')))).toEqual(transparentPng)
    expect(messages.filter((message) => message.type === 'staged')).toHaveLength(1)
    expect(JSON.parse(await readFile(join(staging, 'document.json'), 'utf8'))).toEqual(incoming)
    expect((await readdir(join(staging, 'attachments'))).sort()).toEqual(['a.png', 'b.png'])
    expect(new Uint8Array(await readFile(join(staging, 'attachments', 'a.png')))).toEqual(onePixelPng)
  })

  it('reports missing and unopenable current notes', async () => {
    const archive = await browserArchive(headWithImages([]), {})
    for (const [current, expected] of [
      [{}, 'none'],
      [{ 'document.json': '{' }, 'invalid'],
    ] as const) {
      const { messages } = await runImport({ archive, current })

      expect(finalMessage(messages)).toMatchObject({ type: 'prepared', current: expected })
      expect(messages.filter((message) => message.type === 'progress')).toEqual([
        { type: 'progress', imagesDone: 0, imageCount: 0 },
      ])
    }
  })

  it('rejects a corrupt image stream before staging the document', async () => {
    const data = pngWith([
      ['IHDR', pngIhdr(1, 1)],
      ['IDAT', [1, 2, 3]],
      ['IEND', []],
    ])
    const archive = await browserArchive(headWithImages(['a']), { a: data })

    const { messages, staging } = await runImport({ archive })

    expect(finalMessage(messages)).toEqual({
      type: 'error',
      message: '“attachments/a.png” is not a usable image. Attachment data is not a decodable PNG image.',
    })
    expect(await readdir(staging)).toEqual(['attachments'])
  })

  it('rejects an image with an invalid PNG structure before staging', async () => {
    const archive = buildZip([
      { name: 'document.json', data: new TextEncoder().encode(JSON.stringify(headWithImages(['a']))) },
      { name: 'attachments/a.png', data: new Uint8Array([1, 2, 3]) },
    ])

    const { messages, staging } = await runImport({ archive })

    expect(finalMessage(messages)).toEqual({
      type: 'error',
      message: '“attachments/a.png” is not a usable image. Attachment data is not a valid PNG image.',
    })
    expect(await readdir(join(staging, 'attachments'))).toEqual([])
  })

  it('rejects hostile and unsupported archives with the browser reasons', async () => {
    const document = new TextEncoder().encode(JSON.stringify(headWithImages([])))
    const bomb = new Uint8Array(8 * 1024 * 1024)
    const newer = new TextEncoder().encode(JSON.stringify({ ...headWithImages([]), version: 99 }))
    for (const [archive, message] of [
      [new Uint8Array(30), NOT_AN_ARCHIVE_MESSAGE],
      [buildZip([{ name: 'document.json', data: document, flags: 0x0001 }]), ENCRYPTED_ARCHIVE_MESSAGE],
      [
        buildZip([{ name: 'document.json', method: 8, data: deflateSync(bomb), crc32: 0, size: 1000 }]),
        damagedEntryMessage('document.json'),
      ],
      [
        buildZip([{ name: 'document.json', data: newer }]),
        'document.json does not contain valid Tree notes. The saved document has an unsupported format.',
      ],
    ] as const) {
      const { messages, staging } = await runImport({ archive })

      expect(finalMessage(messages)).toEqual({ type: 'error', message })
      expect(await readdir(staging)).toEqual(['attachments'])
    }
  })

  it('reports an archive that cannot be opened', async () => {
    const directory = await temporaryDirectory()
    const messages: ArchiveWorkerMessage[] = []

    await runDesktopImport(
      { type: 'import', archivePath: join(directory, 'gone.zip'), stagingDirectory: directory },
      { post: (message) => messages.push(message), request: async () => ({ type: 'pinned' }) },
    )

    expect(messages).toEqual([
      { type: 'error', message: expect.stringMatching(/^The archive could not be imported: ENOENT/) },
    ])
  })

  it('fills an exact range after a short read and detects a file that shrinks', async () => {
    const directory = await temporaryDirectory()
    const path = join(directory, 'archive.zip')
    await writeFile(path, new Uint8Array([1, 2, 3, 4, 5, 6]))
    const descriptor = openSync(path, 'r')
    try {
      const file = descriptorArchiveFile(descriptor)
      const real = await vi.importActual<typeof import('node:fs')>('node:fs')
      type RangeRead = (fd: number, bytes: Uint8Array, offset: number, length: number, position: number) => number
      vi.mocked<RangeRead>(readSync).mockImplementationOnce((fd, bytes, offset, _length, position) =>
        real.readSync(fd, bytes, offset, 1, position),
      )

      expect(file.size).toBe(6)
      expect(await file.read(2, 3)).toEqual(new Uint8Array([3, 4, 5]))

      truncateSync(path, 4)

      await expect(file.read(2, 3)).rejects.toThrow('The file changed while it was being read.')
    } finally {
      closeSync(descriptor)
    }
  })
})
