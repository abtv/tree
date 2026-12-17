import { mkdir, mkdtemp, open, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { readFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { serializeState, type TreeNode } from '../../../domain/document'
import { exportNotesArchive } from '../../../application/notes-archive/export-notes'
import { prepareNotesImport } from '../../../application/notes-archive/import-notes'
import { memoryFile } from '../../../application/test/zip-builder'
import { onePixelPng, pngIhdr, pngWith } from '../../../electron/main/png-test-utils'
import { createInflater } from '../../archive/zip-inflate'
import { createZipWriter } from '../../archive/zip-writer'
import { concat, readArchive } from '../../archive/zip-test-utils'
import { createFileServices } from '../file-services'
import type { ArchiveWorkerChannel, ArchiveWorkerMessage, ArchiveWorkerReply } from './archive-worker-protocol'
import * as archiveImage from './archive-image'
import { runDesktopExport } from './desktop-export-job'

const directories: string[] = []

vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return { ...actual, open: vi.fn(actual.open) }
})
vi.mock('node:fs', async (original) => {
  const actual = await original<typeof import('node:fs')>()
  return { ...actual, readFileSync: vi.fn(actual.readFileSync), writeSync: vi.fn(actual.writeSync) }
})

afterEach(async () => {
  vi.useRealTimers()
  vi.mocked(open).mockReset()
  vi.mocked(writeSync).mockReset()
  vi.mocked(readFileSync).mockReset()
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'tree-desktop-export-'))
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

/** Answers requests as the main process does and records every message in order. */
function recordingChannel(): ArchiveWorkerChannel & { messages: ArchiveWorkerMessage[] } {
  const messages: ArchiveWorkerMessage[] = []
  return {
    messages,
    post(message) {
      // Every message must survive structured cloning to the main process.
      messages.push(structuredClone(message))
    },
    async request(message) {
      messages.push(structuredClone(message))
      return { type: 'pinned' }
    },
  }
}

async function savedNotes(head: ReturnType<typeof headWithImages>, images: Record<string, Uint8Array>) {
  const userData = await temporaryDirectory()
  const data = join(userData, 'data')
  const services = createFileServices(data, () => {}, { userDataDirectory: userData })
  await services.load()
  for (const [id, bytes] of Object.entries(images)) await services.writeAttachment(id, bytes)
  await services.save(head)
  return { userData, data, services, snapshot: await services.snapshotDocuments() }
}

// @requirement PRODUCT.md §24.3
describe('desktop export job', () => {
  it('reports a stopped export when PNG validation fails after reading the image', async () => {
    const { userData, data, snapshot } = await savedNotes(headWithImages(['a']), { a: onePixelPng })
    const temporaryPath = join(userData, '.archive.tmp')
    const channel = recordingChannel()
    const validate = vi.spyOn(archiveImage, 'canDecodeImage').mockRejectedValueOnce(new Error('decoder unavailable'))

    try {
      await runDesktopExport(
        { type: 'export', snapshotDirectory: snapshot, attachmentsDirectory: join(data, 'attachments'), temporaryPath },
        channel,
      )

      expect(channel.messages.at(-1)).toEqual({ type: 'error', message: 'The export stopped unexpectedly.' })
      expect(channel.messages.some(({ type }) => type === 'written')).toBe(false)
    } finally {
      validate.mockRestore()
    }
  })

  it('omits malformed and undecodable images while retaining a good PNG', async () => {
    const { userData, data, snapshot } = await savedNotes(headWithImages(['bad', 'decode', 'good']), {
      decode: onePixelPng,
      good: onePixelPng,
    })
    const temporaryPath = join(userData, '.archive.tmp')
    const attachmentsDirectory = join(data, 'attachments')
    await writeFile(join(attachmentsDirectory, 'bad.png'), new Uint8Array([1, 2, 3]))
    const channel = recordingChannel()
    const damaged = pngWith([
      ['IHDR', pngIhdr(1, 1)],
      ['IDAT', [1, 2, 3]],
      ['IEND', []],
    ])
    await writeFile(join(attachmentsDirectory, 'decode.png'), damaged)
    const request = vi.spyOn(channel, 'request')

    await runDesktopExport(
      { type: 'export', snapshotDirectory: snapshot, attachmentsDirectory, temporaryPath },
      channel,
    )

    const archive = readArchive(new Uint8Array(await readFile(temporaryPath)))
    expect([...archive.keys()]).toEqual(['document.json', 'attachments/good.png'])
    expect(archive.get('attachments/good.png')).toEqual(onePixelPng)
    expect(request).toHaveBeenCalledExactlyOnceWith({
      type: 'pin',
      ids: expect.arrayContaining(['bad', 'decode', 'good']),
    })
    expect(channel.messages.at(-1)).toMatchObject({
      type: 'written',
      summary: { imageCount: 1, missingImageCount: 2 },
    })
  })

  it('waits for the main process to pin the images before opening the archive', async () => {
    const { userData, data, snapshot } = await savedNotes(headWithImages(['a']), { a: onePixelPng })
    const temporaryPath = join(userData, '.archive.tmp')
    const channel = recordingChannel()
    let acknowledge!: (reply: ArchiveWorkerReply) => void
    const reply = new Promise<ArchiveWorkerReply>((resolve) => {
      acknowledge = resolve
    })
    const request = vi.spyOn(channel, 'request').mockReturnValueOnce(reply)

    const exporting = runDesktopExport(
      { type: 'export', snapshotDirectory: snapshot, attachmentsDirectory: join(data, 'attachments'), temporaryPath },
      channel,
    )
    try {
      await vi.waitFor(() => expect(request).toHaveBeenCalledWith({ type: 'pin', ids: ['a'] }))

      await expect(readFile(temporaryPath)).rejects.toMatchObject({ code: 'ENOENT' })
      expect(readFileSync).not.toHaveBeenCalled()
      expect(channel.messages).toEqual([])
    } finally {
      acknowledge({ type: 'pinned' })
      await exporting
    }

    expect(channel.messages.at(-1)).toMatchObject({ type: 'written', summary: { imageCount: 1 } })
  })

  it('reports a failed archive flush instead of announcing a completed export', async () => {
    const { userData, data, snapshot } = await savedNotes(headWithImages([]), {})
    const temporaryPath = join(userData, '.archive.tmp')
    const real = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    let output: Awaited<ReturnType<typeof open>> | undefined
    vi.mocked(open).mockImplementation(async (path, flags, mode) => {
      const file = await real.open(path, flags, mode)
      if (path === temporaryPath) {
        output = file
        vi.spyOn(file, 'sync').mockRejectedValue(new Error('flush failed'))
      }
      return file
    })
    const channel = recordingChannel()

    try {
      await runDesktopExport(
        { type: 'export', snapshotDirectory: snapshot, attachmentsDirectory: join(data, 'attachments'), temporaryPath },
        channel,
      )

      expect(channel.messages.at(-1)).toEqual({
        type: 'error',
        message: 'The archive could not be saved: flush failed',
      })
      expect(channel.messages.some((message) => message.type === 'written')).toBe(false)
    } finally {
      await output?.close()
    }
  })

  it.each([null, undefined, 'read failed', { code: 'EACCES' }])(
    'reports an unexpected image-read failure without treating it as a missing image: %j',
    async (failure) => {
      const { userData, data, snapshot } = await savedNotes(headWithImages(['a']), {})
      const channel = recordingChannel()
      vi.mocked(readFileSync).mockImplementationOnce(() => {
        throw failure
      })

      await runDesktopExport(
        {
          type: 'export',
          snapshotDirectory: snapshot,
          attachmentsDirectory: join(data, 'attachments'),
          temporaryPath: join(userData, '.archive.tmp'),
        },
        channel,
      )

      expect(channel.messages.at(-1)).toEqual({
        type: 'error',
        message: `The notes could not be read: ${String(failure)}`,
      })
      expect(channel.messages.some((message) => message.type === 'written')).toBe(false)
    },
  )

  it('reports a disk-write failure and closes the incomplete archive', async () => {
    const { userData, data, snapshot } = await savedNotes(headWithImages([]), {})
    const channel = recordingChannel()
    const temporaryPath = join(userData, '.archive.tmp')
    vi.mocked(writeSync).mockImplementationOnce(() => {
      throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
    })

    await runDesktopExport(
      { type: 'export', snapshotDirectory: snapshot, attachmentsDirectory: join(data, 'attachments'), temporaryPath },
      channel,
    )

    expect(channel.messages.at(-1)).toEqual({ type: 'error', message: 'The archive could not be saved: disk full' })
    expect(channel.messages.some((message) => message.type === 'written')).toBe(false)
    const index = vi.mocked(open).mock.calls.findIndex(([path]) => path === temporaryPath)
    expect(index).toBeGreaterThanOrEqual(0)
    expect((await vi.mocked(open).mock.results[index]!.value).fd).toBe(-1)
  })

  it('flushes and closes the archive before reporting that it was written', async () => {
    const { userData, data, snapshot } = await savedNotes(headWithImages([]), {})
    const temporaryPath = join(userData, '.archive.tmp')
    const real = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    const events: string[] = []
    vi.mocked(open).mockImplementation(async (path, flags, mode) => {
      const file = await real.open(path, flags, mode)
      if (String(path) === temporaryPath) {
        const sync = file.sync.bind(file)
        const close = file.close.bind(file)
        vi.spyOn(file, 'sync').mockImplementation(async () => {
          await sync()
          events.push('synced')
        })
        vi.spyOn(file, 'close').mockImplementation(async () => {
          await close()
          events.push('closed')
        })
      }
      return file
    })
    const channel = recordingChannel()
    const post = channel.post
    channel.post = (message) => {
      if (message.type === 'written') events.push('written')
      post(message)
    }

    await runDesktopExport(
      { type: 'export', snapshotDirectory: snapshot, attachmentsDirectory: join(data, 'attachments'), temporaryPath },
      channel,
    )

    expect(events).toEqual(['synced', 'closed', 'written'])
    expect(channel.messages.at(-1)).toMatchObject({ type: 'written' })
  })

  it('reports percentage progress without flooding the main process for many images', async () => {
    const ids = Array.from({ length: 201 }, (_, index) => `image-${index}`)
    const { userData, data, snapshot } = await savedNotes(headWithImages(ids), {})
    const channel = recordingChannel()

    await runDesktopExport(
      {
        type: 'export',
        snapshotDirectory: snapshot,
        attachmentsDirectory: join(data, 'attachments'),
        temporaryPath: join(userData, '.archive.tmp'),
      },
      channel,
    )

    const progress = channel.messages.filter((message) => message.type === 'progress')
    expect(progress).toHaveLength(101)
    expect(progress[0]).toEqual({ type: 'progress', imagesDone: 0, imageCount: 201 })
    expect(progress.at(-1)).toEqual({ type: 'progress', imagesDone: 201, imageCount: 201 })
    expect(progress.map(({ imagesDone }) => Math.floor((imagesDone * 100) / 201))).toEqual(
      Array.from({ length: 101 }, (_, percent) => percent),
    )
    expect(channel.messages.at(-1)).toMatchObject({ type: 'written' })
  })

  it('writes the same archive as the browser even after a partial file write', async () => {
    // ZIP headers include wall-clock timestamps; both exports must use the same instant.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-14T12:00:00Z'))
    const head = headWithImages(['a', 'missing'], 'Exported')
    const { userData, data, snapshot } = await savedNotes(head, { a: onePixelPng })
    const temporaryPath = join(userData, '.archive.tmp')
    const channel = recordingChannel()
    const real = await vi.importActual<typeof import('node:fs')>('node:fs')
    vi.mocked(writeSync).mockImplementationOnce((fd, bytes: NodeJS.ArrayBufferView | string, offset) => {
      if (typeof bytes === 'string') throw new Error('Expected archive bytes')
      return real.writeSync(fd, bytes, offset, 1)
    })

    await runDesktopExport(
      { type: 'export', snapshotDirectory: snapshot, attachmentsDirectory: join(data, 'attachments'), temporaryPath },
      channel,
    )

    const archive = new Uint8Array(await readFile(temporaryPath))

    expect(channel.messages[0]).toEqual({ type: 'pin', ids: expect.arrayContaining(['a', 'missing']) })
    expect(channel.messages.at(-1)).toEqual({
      type: 'written',
      summary: { imageCount: 1, missingImageCount: 1, archiveBytes: archive.byteLength },
    })
    expect(channel.messages.filter((message) => message.type === 'progress')).toEqual([
      { type: 'progress', imagesDone: 0, imageCount: 2 },
      { type: 'progress', imagesDone: 1, imageCount: 2 },
      { type: 'progress', imagesDone: 2, imageCount: 2 },
    ])

    const browserChunks: Uint8Array[] = []

    await exportNotesArchive(
      {
        readHead: async () => head,
        readImage: async (id) => (id === 'a' ? onePixelPng : undefined),
        isUsableImage: async () => true,
      },
      createZipWriter((chunk) => browserChunks.push(chunk.slice())),
    )

    expect(archive).toEqual(concat(browserChunks))

    const images = new Map<string, Uint8Array>()
    const prepared = await prepareNotesImport(memoryFile(archive), {
      createInflater,
      validateImage: async () => {},
      images: {
        readImage: async (id) => images.get(id),
        writeImage: async (id, bytes) => void images.set(id, bytes),
        removeImages: async () => {},
      },
    })

    expect(prepared.head).toEqual(head)
    expect(images.get('a')).toEqual(onePixelPng)
  })

  it('exports the newest stored version that opens', async () => {
    const snapshot = await temporaryDirectory()
    const older = headWithImages([], 'Older generation')

    await writeFile(join(snapshot, 'document.3.json'), JSON.stringify(older))
    await utimes(join(snapshot, 'document.3.json'), 1_000, 1_000)
    await writeFile(join(snapshot, 'document.json'), '{"version":1,"document":')
    const temporaryPath = join(snapshot, '.archive.tmp')
    const channel = recordingChannel()

    await runDesktopExport(
      { type: 'export', snapshotDirectory: snapshot, attachmentsDirectory: join(snapshot, 'none'), temporaryPath },
      channel,
    )

    expect(channel.messages.at(-1)).toMatchObject({ type: 'written' })

    const prepared = await prepareNotesImport(memoryFile(new Uint8Array(await readFile(temporaryPath))), {
      createInflater,
      validateImage: async () => {},
      images: { readImage: async () => undefined, writeImage: async () => {}, removeImages: async () => {} },
    })

    expect(prepared.head).toEqual(older)
    expect(channel.messages.filter((message) => message.type === 'progress')).toEqual([
      { type: 'progress', imagesDone: 0, imageCount: 0 },
    ])
  })

  it('refuses missing or invalid notes before creating a file or pinning images', async () => {
    for (const [files, message] of [
      [{}, 'There are no saved notes to export.'],
      [{ 'document.json': '{"version":1}' }, 'The saved notes are invalid, so they cannot be exported.'],
      [{ 'document.json': '{' }, 'The saved notes are invalid, so they cannot be exported.'],
    ] as const) {
      const snapshot = await temporaryDirectory()
      for (const [name, contents] of Object.entries(files)) await writeFile(join(snapshot, name), contents)
      const temporaryPath = join(snapshot, '.archive.tmp')
      const channel = recordingChannel()

      await runDesktopExport(
        { type: 'export', snapshotDirectory: snapshot, attachmentsDirectory: snapshot, temporaryPath },
        channel,
      )

      expect(channel.messages).toEqual([{ type: 'error', message }])
      expect(await readdir(snapshot)).toEqual(Object.keys(files))
    }
  })

  it('reports a file that cannot be written as an archive that could not be saved', async () => {
    const { userData, data, snapshot } = await savedNotes(headWithImages([]), {})
    const channel = recordingChannel()

    await runDesktopExport(
      {
        type: 'export',
        snapshotDirectory: snapshot,
        attachmentsDirectory: join(data, 'attachments'),
        temporaryPath: join(userData, 'missing-folder', '.archive.tmp'),
      },
      channel,
    )

    expect(channel.messages.at(-1)).toEqual({
      type: 'error',
      message: expect.stringMatching(/^The archive could not be saved: ENOENT/),
    })
  })

  it('never overwrites an existing temporary file', async () => {
    const { userData, data, snapshot } = await savedNotes(headWithImages([]), {})
    const temporaryPath = join(userData, '.archive.tmp')

    await writeFile(temporaryPath, 'someone else')
    const channel = recordingChannel()

    await runDesktopExport(
      { type: 'export', snapshotDirectory: snapshot, attachmentsDirectory: join(data, 'attachments'), temporaryPath },
      channel,
    )

    expect(channel.messages.at(-1)).toEqual({
      type: 'error',
      message: expect.stringMatching(/^The archive could not be saved: EEXIST/),
    })
    expect(await readFile(temporaryPath, 'utf8')).toBe('someone else')
  })

  it('reports an image that cannot be read as notes that could not be read', async () => {
    const { userData, data, snapshot } = await savedNotes(headWithImages(['a']), {})

    await mkdir(join(data, 'attachments', 'a.png'))
    const channel = recordingChannel()

    await runDesktopExport(
      {
        type: 'export',
        snapshotDirectory: snapshot,
        attachmentsDirectory: join(data, 'attachments'),
        temporaryPath: join(userData, '.archive.tmp'),
      },
      channel,
    )

    expect(channel.messages.at(-1)).toEqual({
      type: 'error',
      message: expect.stringMatching(/^The notes could not be read: EISDIR/),
    })
  })
})
