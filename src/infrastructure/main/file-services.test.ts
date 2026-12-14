import { link, mkdir, mkdtemp, open, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFileServices, findNewestValidDocument } from './file-services'
import { transparentPng } from '../../shared/png-test-utils'

const mocks = vi.hoisted(() => ({
  readdir: vi.fn<(path: string) => Promise<string[]>>(),
}))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  mocks.readdir.mockImplementation((path) => actual.readdir(path))
  return {
    ...actual,
    link: vi.fn(actual.link),
    mkdir: vi.fn(actual.mkdir),
    open: vi.fn(actual.open),
    readFile: vi.fn(actual.readFile),
    readdir: mocks.readdir,
    rename: vi.fn(actual.rename),
    stat: vi.fn(actual.stat),
  } as unknown as typeof import('node:fs/promises')
})

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
  mocks.readdir.mockClear()
  vi.mocked(open).mockReset()
  vi.mocked(rename).mockReset()
})

async function servicesForTest() {
  const directory = await mkdtemp(join(tmpdir(), 'tree-file-services-'))
  temporaryDirectories.push(directory)
  return { directory, services: createFileServices(directory) }
}

function stateWithImage(id: string) {
  return {
    version: 2 as const,
    document: {
      roots: [{ id: 'root', text: '', attachment: { id, mimeType: 'image/png' as const }, children: [] }],
    },
    location: { currentParentId: null, selectedNodeId: 'root' },
  }
}

function stateWithoutImage(text = 'Plain') {
  return {
    version: 2 as const,
    document: { roots: [{ id: 'root', text, children: [] }] },
    location: { currentParentId: null, selectedNodeId: 'root' },
  }
}

async function ageFile(path: string, seconds: number): Promise<void> {
  const when = new Date(Date.now() - seconds * 1000)
  await utimes(path, when, when)
}

async function generationFiles(directory: string): Promise<string[]> {
  const names = (await readdir(directory)).filter((name) => /^document\.\d+\.json$/.test(name))
  return names.sort((left, right) => Number(left.slice(9, -5)) - Number(right.slice(9, -5)))
}

describe('file services', () => {
  it('leaves unrelated files in the attachment directory untouched during cleanup', async () => {
    const { directory, services } = await servicesForTest()
    await services.writeAttachment('orphan', new Uint8Array([1]))
    const unrelated = join(directory, 'attachments', 'readme.txt')
    await writeFile(unrelated, 'Unrelated contents')

    await services.cleanupAttachments([])

    expect(await readFile(unrelated, 'utf8')).toBe('Unrelated contents')
    await expect(services.readAttachment('orphan')).resolves.toBeNull()
  })

  // @requirement PRODUCT.md §17
  it('reads image sizes from attachment headers, with null for missing or unreadable images', async () => {
    const { directory, services } = await servicesForTest()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await services.writeAttachment('sized', transparentPng)
    await services.writeAttachment('short', transparentPng.subarray(0, 20))
    await services.writeAttachment('other', new Uint8Array([1, 2, 3]))
    // A directory where an image should be makes its read fail with an error other than not-found.
    await mkdir(join(directory, 'attachments', 'unreadable.png'))

    try {
      const ids = ['sized', 'missing', 'short', 'unreadable', 'other', 'sized']
      const sizes = await services.readAttachmentDimensions(ids)

      expect(sizes).toEqual([{ width: 2, height: 1 }, null, null, null, null, { width: 2, height: 1 }])
      expect(errors).toHaveBeenCalledOnce()
      await expect(services.readAttachmentDimensions(['bad/id'])).rejects.toThrow('Attachment IDs')
    } finally {
      errors.mockRestore()
    }
  })

  it('reads a complete PNG header across short file reads', async () => {
    const { directory, services } = await servicesForTest()
    await services.writeAttachment('complete', transparentPng)
    const handle = await open(join(directory, 'attachments', 'complete.png'), 'r')
    const read = handle.read.bind(handle)
    vi.spyOn(handle, 'read')
    type HeaderRead = (bytes: Uint8Array, offset: number, length: number, position: number) => ReturnType<typeof read>
    vi.mocked<HeaderRead>(handle.read).mockImplementation((bytes, offset, length, position) =>
      read(bytes, offset, Math.min(length, 7), position),
    )
    vi.mocked(open).mockResolvedValueOnce(handle)

    try {
      const sizes = await services.readAttachmentDimensions(['complete'])

      expect(sizes).toEqual([{ width: 2, height: 1 }])
      expect(handle.fd).toBe(-1)
    } finally {
      await handle.close()
    }
  })

  it('logs the original filesystem failure even when persistence debugging is disabled', async () => {
    const { directory, services } = await servicesForTest()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const previous = process.env['TREE_PERSISTENCE_DEBUG']
    delete process.env['TREE_PERSISTENCE_DEBUG']
    const failure = Object.assign(new Error('image access denied'), { code: 'EACCES' })
    vi.mocked(readFile).mockRejectedValueOnce(failure)

    try {
      await expect(services.readAttachment('image')).rejects.toBe(failure)

      expect(errors).toHaveBeenCalledExactlyOnceWith(
        `[persistence] readAttachment failure paths=${join(directory, 'attachments', 'image.png')} error=image access denied`,
      )
      expect(info).not.toHaveBeenCalled()
    } finally {
      if (previous === undefined) delete process.env['TREE_PERSISTENCE_DEBUG']
      else process.env['TREE_PERSISTENCE_DEBUG'] = previous
      errors.mockRestore()
      info.mockRestore()
    }
  })

  it('reports a header open failure and closes the next image after reading its size', async () => {
    const { directory } = await servicesForTest()
    const log = vi.fn()
    const services = createFileServices(directory, log)
    const attachments = join(directory, 'attachments')
    await services.writeAttachment('good', transparentPng)
    const handle = await open(join(attachments, 'good.png'), 'r')
    const deniedPath = join(attachments, 'denied.png')
    const failure = Object.assign(new Error('permission denied'), { code: 'EACCES' })
    vi.mocked(open).mockRejectedValueOnce(failure).mockResolvedValueOnce(handle)
    log.mockClear()

    try {
      const sizes = await services.readAttachmentDimensions(['denied', 'good'])

      expect(sizes).toEqual([null, { width: 2, height: 1 }])
      expect(handle.fd).toBe(-1)
      expect(log.mock.calls.map(([event]) => event)).toEqual([
        { operation: 'readAttachmentDimensions', paths: [attachments], phase: 'start' },
        { operation: 'readAttachmentDimensions', paths: [deniedPath], phase: 'failure', error: failure.message },
        { operation: 'readAttachmentDimensions', paths: [attachments], phase: 'success' },
      ])
    } finally {
      await handle.close()
    }
  })

  it('retains a generation strictly older than 30 seconds at the exact safety boundary', async () => {
    const { directory, services } = await servicesForTest()
    const now = new Date('2026-01-01T00:01:00Z').getTime()
    for (let index = 1; index <= 22; index += 1) {
      const path = join(directory, `document.${index}.json`)
      await writeFile(path, JSON.stringify(stateWithoutImage(`Generation ${index}`)))
      // Generation numbers follow save order: 1 is the oldest, and only it is older than 30 seconds.
      const age = index >= 3 ? (23 - index) * 1000 : index === 2 ? 30_000 : 31_000
      await utimes(path, (now - age) / 1000, (now - age) / 1000)
    }
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)

    try {
      await services.save(stateWithoutImage('New'))

      expect(await generationFiles(directory)).toContain('document.1.json')
    } finally {
      clock.mockRestore()
    }
  })

  it('fails recovery when the directory cannot be enumerated', async () => {
    const { directory, services } = await servicesForTest()
    await writeFile(join(directory, 'document.json'), JSON.stringify(stateWithoutImage()))
    const failure = Object.assign(new Error('directory denied'), { code: 'EACCES' })
    mocks.readdir.mockRejectedValueOnce(failure)

    await expect(services.load()).rejects.toBe(failure)

    expect(JSON.parse(await readFile(join(directory, 'document.json'), 'utf8'))).toEqual(stateWithoutImage())
  })

  it('loads a valid primary once without renaming it', async () => {
    const { directory, services } = await servicesForTest()
    const path = join(directory, 'document.json')
    await writeFile(path, JSON.stringify(stateWithoutImage()))
    vi.mocked(readFile).mockClear()

    await expect(services.load()).resolves.toEqual(stateWithoutImage())

    expect(vi.mocked(readFile).mock.calls.filter(([file]) => file === path)).toHaveLength(1)
    expect(rename).not.toHaveBeenCalled()
  })

  it.each([
    ['document.0.json', 'document.json.bak'],
    ['document.json.bak', 'document.0.json'],
  ])('recovers generation zero with directory listing %j then %j', async (first, second) => {
    const { directory, services } = await servicesForTest()
    const when = new Date('2026-01-01T00:00:00Z')
    for (const name of [first, second]) {
      await writeFile(join(directory, name), JSON.stringify(stateWithoutImage(name)))
      await utimes(join(directory, name), when, when)
    }
    mocks.readdir.mockResolvedValueOnce([first, second])

    await expect(services.load()).resolves.toEqual(stateWithoutImage('document.0.json'))
  })

  it('preserves the newest read error when an older document fails validation', async () => {
    const { directory } = await servicesForTest()
    await writeFile(join(directory, 'document.json'), JSON.stringify(stateWithoutImage()))
    await writeFile(join(directory, 'document.1.json'), '{"version":2,"document":{"roots":"invalid"}}')
    await ageFile(join(directory, 'document.1.json'), 60)
    const failure = Object.assign(new Error('primary access denied'), { code: 'EACCES' })
    vi.mocked(readFile).mockRejectedValueOnce(failure)

    await expect(findNewestValidDocument(directory)).resolves.toEqual({ error: failure })
  })

  it('ignores a vanished candidate and preserves the first remaining read failure', async () => {
    const { directory } = await servicesForTest()
    for (const [index, name] of ['document.json', 'document.2.json', 'document.1.json'].entries()) {
      const path = join(directory, name)
      await writeFile(path, JSON.stringify(stateWithoutImage()))
      await ageFile(path, index * 60)
    }
    const denied = Object.assign(new Error('newer generation denied'), { code: 'EACCES' })
    vi.mocked(readFile)
      .mockRejectedValueOnce(Object.assign(new Error('primary removed'), { code: 'ENOENT' }))
      .mockRejectedValueOnce(denied)
      .mockRejectedValueOnce(new Error('older generation failed'))

    const result = await findNewestValidDocument(directory)

    expect(result).toEqual({ error: denied })
  })

  it.each(['document.1.json', 'document.json'])(
    'reports metadata access failure for %s instead of treating the profile as empty',
    async (name) => {
      const { directory, services } = await servicesForTest()
      await writeFile(join(directory, name), JSON.stringify(stateWithoutImage()))
      const failure = Object.assign(new Error('metadata denied'), { code: 'EACCES' })
      vi.mocked(stat).mockRejectedValueOnce(failure)

      await expect(services.load()).rejects.toBe(failure)

      expect(JSON.parse(await readFile(join(directory, name), 'utf8'))).toEqual(stateWithoutImage())
    },
  )

  it('continues recovery when a listed generation disappears before its metadata is read', async () => {
    const { directory, services } = await servicesForTest()
    await writeFile(join(directory, 'document.json'), JSON.stringify(stateWithoutImage()))
    mocks.readdir.mockResolvedValueOnce(['document.1.json'])

    await expect(services.load()).resolves.toEqual(stateWithoutImage())
  })

  it.each(['{ broken', '{"version":999}'])(
    'reports the newest candidate failure when all recovery candidates are invalid: %s',
    async (contents) => {
      const { directory } = await servicesForTest()
      await writeFile(join(directory, 'document.json'), contents)
      const expected = await findNewestValidDocument(directory)
      await writeFile(join(directory, 'document.1.json'), '{ different failure')
      await ageFile(join(directory, 'document.1.json'), 60)

      const result = await findNewestValidDocument(directory)

      expect(result).toEqual(expected)
      expect(result).toHaveProperty('error')
      expect(await readFile(join(directory, 'document.json'), 'utf8')).toBe(contents)
    },
  )

  it('preserves consecutive generations within one session without overwriting earlier states', async () => {
    const { directory, services } = await servicesForTest()

    for (const text of ['First', 'Second', 'Third', 'Fourth']) {
      await services.save(stateWithoutImage(text))
    }

    expect(await generationFiles(directory)).toEqual(['document.1.json', 'document.2.json', 'document.3.json'])
    for (const [index, text] of ['First', 'Second', 'Third'].entries()) {
      expect(JSON.parse(await readFile(join(directory, `document.${index + 1}.json`), 'utf8'))).toEqual(
        stateWithoutImage(text),
      )
    }
  })

  it.each(['prefix-document.99.json', 'document.99.json.extra'])(
    'ignores the unrelated file %s during recovery and generation numbering',
    async (name) => {
      const { directory, services } = await servicesForTest()
      const unrelated = JSON.stringify(stateWithoutImage('Unrelated'))
      await writeFile(join(directory, name), unrelated)

      await expect(services.load()).resolves.toBeNull()
      await services.save(stateWithoutImage('First'))
      await services.save(stateWithoutImage('Second'))

      expect(await generationFiles(directory)).toEqual(['document.1.json'])
      expect(await readFile(join(directory, name), 'utf8')).toBe(unrelated)
    },
  )

  it.each([
    ['document.json', 'document.json.tmp'],
    ['document.json.tmp', 'document.1.json'],
    ['document.0.json', 'document.json.bak'],
  ])('prefers %s over %s when modification times tie', async (preferred, fallback) => {
    const { directory } = await servicesForTest()
    const when = new Date('2026-01-01T00:00:00Z')
    for (const name of [fallback, preferred]) {
      await writeFile(join(directory, name), JSON.stringify(stateWithoutImage(name)))
      await utimes(join(directory, name), when, when)
    }

    await expect(findNewestValidDocument(directory)).resolves.toEqual({
      path: join(directory, preferred),
      value: stateWithoutImage(preferred),
    })
  })

  it('retains a committed save when generation enumeration fails during pruning', async () => {
    const { directory, services } = await servicesForTest()
    await services.save(stateWithoutImage('First'))
    mocks.readdir.mockRejectedValueOnce(new Error('pruning unavailable'))

    await expect(services.save(stateWithoutImage('Second'))).resolves.toBe('written')

    expect(JSON.parse(await readFile(join(directory, 'document.json'), 'utf8'))).toEqual(stateWithoutImage('Second'))
    expect(JSON.parse(await readFile(join(directory, 'document.1.json'), 'utf8'))).toEqual(stateWithoutImage('First'))
  })

  it('saves and loads a versioned state without absolute attachment paths', async () => {
    const { directory, services } = await servicesForTest()
    const state = {
      version: 1 as const,
      document: {
        roots: [{ id: 'root', text: '', attachment: { id: 'image', mimeType: 'image/png' as const }, children: [] }],
      },
      location: { currentParentId: null, selectedNodeId: 'root' },
    }

    await services.save(state)

    expect(await services.load()).toEqual(state)
    expect(await readFile(join(directory, 'document.json'), 'utf8')).not.toContain(directory)
  })

  it('serializes a concurrent load behind the save that is rotating the primary document', async () => {
    const { directory, services } = await servicesForTest()
    const previous = stateWithoutImage('Previous')

    const next = stateWithoutImage('Next')
    await services.save(previous)
    await ageFile(join(directory, 'document.json'), 10)

    const real = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    let load: Promise<unknown | null> | undefined
    let renames = 0
    vi.mocked(rename).mockImplementation(async (from, to) => {
      renames += 1
      if (renames === 1) {
        load = services.load()
        // Let an unqueued load reach its promotion rename before the save continues.
        for (let turn = 0; turn < 20; turn += 1) {
          await new Promise<void>((resolve) => setImmediate(resolve))
        }
      }
      await real.rename(from, to)
    })

    const save = services.save(next)

    await expect(save).resolves.toBe('written')
    await expect(load).resolves.toEqual(next)
    await expect(readFile(join(directory, 'document.json.tmp'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('preserves each replaced document as a numbered generation', async () => {
    const { directory, services } = await servicesForTest()
    const first = stateWithoutImage('First')
    const second = stateWithoutImage('Second')

    await services.save(first)
    await services.save(second)

    expect(JSON.parse(await readFile(join(directory, 'document.1.json'), 'utf8'))).toEqual(first)
    expect(JSON.parse(await readFile(join(directory, 'document.json'), 'utf8'))).toEqual(second)

    const restarted = createFileServices(directory)
    const third = stateWithoutImage('Third')

    await restarted.save(third)

    expect(JSON.parse(await readFile(join(directory, 'document.2.json'), 'utf8'))).toEqual(second)
  })

  it('loads the newest valid generation when the primary and temporary files are damaged', async () => {
    const { directory, services } = await servicesForTest()
    const first = stateWithoutImage('First')
    const second = stateWithoutImage('Second')

    await services.save(first)
    await services.save(second)
    await writeFile(join(directory, 'document.json'), '{ damaged')
    await writeFile(join(directory, 'document.json.tmp'), '{ damaged too')

    await expect(services.load()).resolves.toEqual(first)
    expect(JSON.parse(await readFile(join(directory, 'document.json'), 'utf8'))).toEqual(first)
  })

  it('loads a valid candidate when the promotion rename fails', async () => {
    const { directory, services } = await servicesForTest()
    const first = stateWithoutImage('First')
    const second = stateWithoutImage('Second')

    await services.save(first)
    await services.save(second)
    await writeFile(join(directory, 'document.json'), '{ damaged')
    await writeFile(join(directory, 'document.json.tmp'), '{ damaged too')
    vi.mocked(rename).mockRejectedValueOnce(new Error('disk full'))

    await expect(services.load()).resolves.toEqual(first)
    expect(JSON.parse(await readFile(join(directory, 'document.1.json'), 'utf8'))).toEqual(first)
  })

  it.each([
    { version: 1, order: ['document.1.json', 'document.2.json'] },
    { version: 1, order: ['document.2.json', 'document.1.json'] },
    { version: 2, order: ['document.1.json', 'document.2.json'] },
    { version: 2, order: ['document.2.json', 'document.1.json'] },
  ])(
    'loads the highest-numbered generation with tied times (version $version, order $order)',
    async ({ version, order }) => {
      const { directory, services } = await servicesForTest()
      const older = { ...stateWithoutImage('Older'), version }
      const newer = { ...stateWithoutImage('Newer'), version }

      await writeFile(join(directory, 'document.1.json'), JSON.stringify(older), 'utf8')
      await writeFile(join(directory, 'document.2.json'), JSON.stringify(newer), 'utf8')
      const when = new Date(Date.now() - 1_000)

      await utimes(join(directory, 'document.1.json'), when, when)
      await utimes(join(directory, 'document.2.json'), when, when)
      await writeFile(join(directory, 'document.json'), '{ damaged', 'utf8')
      mocks.readdir.mockResolvedValueOnce(order)

      await expect(services.load()).resolves.toEqual(newer)
      expect(JSON.parse(await readFile(join(directory, 'document.json'), 'utf8'))).toEqual(newer)
    },
  )

  it('loads a legacy backup as a recovery candidate', async () => {
    const { directory, services } = await servicesForTest()
    const previous = stateWithoutImage('Previous')

    await writeFile(join(directory, 'document.json.bak'), JSON.stringify(previous), 'utf8')
    await writeFile(join(directory, 'document.json'), '{ damaged')

    await expect(services.load()).resolves.toEqual(previous)
    expect(JSON.parse(await readFile(join(directory, 'document.json'), 'utf8'))).toEqual(previous)
  })

  it('protects a future primary even when a readable interrupted save has a later timestamp', async () => {
    const { directory, services } = await servicesForTest()
    const primary = join(directory, 'document.json')
    const temporary = join(directory, 'document.json.tmp')
    const future = JSON.stringify({ ...stateWithoutImage('Future notes'), version: 11 })
    const previous = JSON.stringify(stateWithoutImage('Earlier notes'))
    await writeFile(primary, future)
    const past = new Date(Date.now() - 60_000)
    await utimes(primary, past, past)
    await writeFile(temporary, previous)

    await expect(services.load()).rejects.toThrow('unsupported format')

    expect(await readFile(primary, 'utf8')).toBe(future)
    expect(await readFile(temporary, 'utf8')).toBe(previous)
  })

  it('loads and promotes a newer interrupted save over an older primary', async () => {
    const { directory, services } = await servicesForTest()
    const committed = stateWithoutImage('Committed')
    const interrupted = stateWithoutImage('Interrupted')

    await writeFile(join(directory, 'document.json'), JSON.stringify(committed), 'utf8')
    await ageFile(join(directory, 'document.json'), 60)
    await writeFile(join(directory, 'document.json.tmp'), JSON.stringify(interrupted), 'utf8')

    await expect(services.load()).resolves.toEqual(interrupted)
    expect(JSON.parse(await readFile(join(directory, 'document.json'), 'utf8'))).toEqual(interrupted)
    await expect(readFile(join(directory, 'document.json.tmp'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  // @requirement PRODUCT.md §16.1.3
  it('keeps the primary when a clock set back gives a retained generation a later write time', async () => {
    const { directory, services } = await servicesForTest()
    const before = stateWithoutImage('Saved before the clock change')
    const after = stateWithoutImage('Saved after the clock change')
    await services.save(before)
    await services.save(after)
    const generation = await stat(join(directory, 'document.1.json'))
    const behind = new Date(generation.mtimeMs - 3_600_000)
    await utimes(join(directory, 'document.json'), behind, behind)

    const loaded = await createFileServices(directory).load()

    expect(loaded).toEqual(after)
    expect(JSON.parse(await readFile(join(directory, 'document.json'), 'utf8'))).toEqual(after)
    expect(JSON.parse(await readFile(join(directory, 'document.1.json'), 'utf8'))).toEqual(before)
  })

  // @requirement PRODUCT.md §16.1.3
  it('recovers an interrupted save whose write time is earlier than a retained generation', async () => {
    const { directory, services } = await servicesForTest()
    const previous = stateWithoutImage('Previous')
    const interrupted = stateWithoutImage('Interrupted')

    await writeFile(join(directory, 'document.1.json'), JSON.stringify(previous), 'utf8')
    await writeFile(join(directory, 'document.json.tmp'), JSON.stringify(interrupted), 'utf8')
    await ageFile(join(directory, 'document.json.tmp'), 3600)

    await expect(services.load()).resolves.toEqual(interrupted)
    expect(JSON.parse(await readFile(join(directory, 'document.json'), 'utf8'))).toEqual(interrupted)
    expect(JSON.parse(await readFile(join(directory, 'document.1.json'), 'utf8'))).toEqual(previous)
  })

  // @requirement PRODUCT.md §16.1.3
  it('recovers the latest generation when a clock set back gives an earlier one a later write time', async () => {
    const { directory, services } = await servicesForTest()
    const earlier = stateWithoutImage('Earlier')
    const later = stateWithoutImage('Later')

    await writeFile(join(directory, 'document.1.json'), JSON.stringify(earlier), 'utf8')
    await writeFile(join(directory, 'document.2.json'), JSON.stringify(later), 'utf8')
    await ageFile(join(directory, 'document.2.json'), 3600)
    await writeFile(join(directory, 'document.json'), '{ damaged', 'utf8')

    await expect(services.load()).resolves.toEqual(later)
    expect(JSON.parse(await readFile(join(directory, 'document.1.json'), 'utf8'))).toEqual(earlier)
  })

  // @requirement PRODUCT.md §16.1.3
  it('retains the generation saved after a clock set back instead of pruning it first', async () => {
    const { directory, services } = await servicesForTest()
    for (let index = 1; index <= 20; index += 1) {
      const path = join(directory, `document.${index}.json`)
      await writeFile(path, JSON.stringify(stateWithoutImage(`State ${index}`)), 'utf8')
      // Written before the clock went back one hour, so these write times are ahead of the clock.
      await ageFile(path, 20 - index - 3600)
    }

    await services.save(stateWithoutImage('First after the change'))
    await services.save(stateWithoutImage('Second after the change'))

    expect(await generationFiles(directory)).toEqual(
      Array.from({ length: 20 }, (_, index) => `document.${index + 2}.json`),
    )
  })

  it.each([0, 60])('preserves a future interrupted save when the primary is %s seconds older', async (age) => {
    const { directory, services } = await servicesForTest()
    const primary = join(directory, 'document.json')
    const temporary = join(directory, 'document.json.tmp')
    const previous = JSON.stringify(stateWithoutImage('Previous'))
    const future = JSON.stringify({ ...stateWithoutImage('Latest'), version: 11 })
    const now = new Date()
    const earlier = new Date(+now - age * 1000)
    await writeFile(primary, previous)
    await writeFile(temporary, future)
    await utimes(primary, earlier, earlier)
    await utimes(temporary, now, now)

    await expect(services.load()).rejects.toThrow('unsupported format')

    expect(await readFile(primary, 'utf8')).toBe(previous)
    expect(await readFile(temporary, 'utf8')).toBe(future)
  })

  it('recovers a valid generation when the primary is structurally invalid', async () => {
    const { directory, services } = await servicesForTest()
    const recovered = stateWithoutImage('Recovered')

    await writeFile(join(directory, 'document.1.json'), JSON.stringify(recovered), 'utf8')
    await writeFile(
      join(directory, 'document.json'),
      JSON.stringify({
        version: 2,
        document: { roots: 'not an array' },
        location: { currentParentId: null, selectedNodeId: 'root' },
      }),
      'utf8',
    )

    await expect(services.load()).resolves.toEqual(recovered)
    expect(JSON.parse(await readFile(join(directory, 'document.json'), 'utf8'))).toEqual(recovered)
  })

  it('keeps referenced attachments and removes unreferenced files', async () => {
    const { services } = await servicesForTest()

    await services.writeAttachment('keep', new Uint8Array([1]))
    await services.writeAttachment('remove', new Uint8Array([2]))

    await services.cleanupAttachments(['keep'])

    expect(await services.readAttachment('keep')).toEqual(new Uint8Array([1]))
    expect(await services.readAttachment('remove')).toBeNull()
  })

  it('retains an attachment referenced only by a retained generation', async () => {
    const { directory, services } = await servicesForTest()
    const bytes = new Uint8Array([9, 9, 9])

    await services.writeAttachment('generation-image', bytes)
    await services.save(stateWithImage('generation-image'))
    await services.save(stateWithoutImage())

    const generation = JSON.parse(await readFile(join(directory, 'document.1.json'), 'utf8')) as {
      document: { roots: { attachment?: { id: string } }[] }
    }

    expect(generation.document.roots[0]?.attachment?.id).toBe('generation-image')

    await services.cleanupAttachments([])

    expect(await services.readAttachment('generation-image')).toEqual(bytes)
  })

  it('retains an attachment referenced only by the primary document', async () => {
    const { directory, services } = await servicesForTest()
    const bytes = new Uint8Array([8, 8, 8, 8])

    await services.writeAttachment('primary-image', bytes)
    await writeFile(join(directory, 'document.json'), JSON.stringify(stateWithImage('primary-image')), 'utf8')

    await services.cleanupAttachments([])

    expect(await services.readAttachment('primary-image')).toEqual(bytes)
  })

  // @requirement PRODUCT.md §27.6
  it.each([9, 10] as const)('keeps an Archive-only image through rotation in format %i', async (version) => {
    const { directory, services } = await servicesForTest()
    const png = transparentPng
    const live = stateWithoutImage()
    const deleted = { ...stateWithImage('trashed-image').document.roots[0]!, id: 'deleted' }
    const newer = Array.from({ length: version === 10 ? 500 : 0 }, (_, i) => ({
      id: `newer-${i}`,
      text: 'Newer entry',
      children: [],
    }))
    const archived = {
      ...live,
      version,
      document: { ...live.document, trash: [...newer, deleted] },
      view: { expandedIds: [] },
    }
    await services.writeAttachment('trashed-image', png)

    await services.save(archived)
    await services.cleanupAttachments([])

    expect(await services.load()).toEqual(archived)
    expect(await services.readAttachment('trashed-image')).toEqual(png)

    await services.save(live)
    await services.cleanupAttachments([])

    expect(await services.readAttachment('trashed-image')).toEqual(png)

    const [generation] = await generationFiles(directory)
    expect(JSON.parse(await readFile(join(directory, generation!), 'utf8'))).toEqual(archived)

    await rm(join(directory, generation!))
    await services.cleanupAttachments([])

    expect(await services.readAttachment('trashed-image')).toBeNull()
  })

  it('retains an attachment referenced only by the temporary recovery document', async () => {
    const { directory, services } = await servicesForTest()
    const bytes = new Uint8Array([7, 7])

    await services.writeAttachment('temporary-image', bytes)
    await writeFile(join(directory, 'document.json.tmp'), JSON.stringify(stateWithImage('temporary-image')), 'utf8')

    await services.cleanupAttachments([])

    expect(await services.readAttachment('temporary-image')).toEqual(bytes)
  })

  it('retains an attachment referenced by both the caller and a recovery document', async () => {
    const { directory, services } = await servicesForTest()
    const bytes = new Uint8Array([5])

    await services.writeAttachment('shared', bytes)
    await writeFile(join(directory, 'document.json.tmp'), JSON.stringify(stateWithImage('shared')), 'utf8')
    await writeFile(join(directory, 'document.json.bak'), JSON.stringify(stateWithImage('shared')), 'utf8')

    await services.cleanupAttachments(['shared'])

    expect(await services.readAttachment('shared')).toEqual(bytes)
  })

  it('deletes an attachment referenced by neither the caller nor a recovery document', async () => {
    const { services } = await servicesForTest()

    await services.writeAttachment('orphan', new Uint8Array([1]))

    await services.cleanupAttachments([])

    expect(await services.readAttachment('orphan')).toBeNull()
  })

  it('releases an attachment after pruning removes the generation that referenced it', async () => {
    const { directory, services } = await servicesForTest()

    await services.writeAttachment('rotated', new Uint8Array([3]))
    for (let index = 1; index <= 22; index += 1) {
      const path = join(directory, `document.${index}.json`)
      await writeFile(path, JSON.stringify(index === 1 ? stateWithImage('rotated') : stateWithoutImage()), 'utf8')
      await ageFile(path, index === 1 ? 60 : index === 2 ? 50 : 0)
    }

    await services.cleanupAttachments([])

    expect(await services.readAttachment('rotated')).not.toBeNull()

    await writeFile(join(directory, 'document.json'), JSON.stringify(stateWithoutImage('Primary')), 'utf8')
    await services.save(stateWithoutImage('Prune trigger'))
    await services.cleanupAttachments([])

    expect(await services.readAttachment('rotated')).toBeNull()
    await expect(readFile(join(directory, 'document.1.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('keeps the retention cap of young generations during pruning', async () => {
    const { directory, services } = await servicesForTest()
    for (let index = 1; index <= 22; index += 1) {
      const path = join(directory, `document.${index}.json`)
      await writeFile(path, JSON.stringify(stateWithoutImage(`State ${index}`)), 'utf8')
      await ageFile(path, 23 - index)
    }

    await writeFile(join(directory, 'document.json'), JSON.stringify(stateWithoutImage('Primary')), 'utf8')

    await services.save(stateWithoutImage('Final'))

    expect(await generationFiles(directory)).toEqual(
      Array.from({ length: 20 }, (_, index) => `document.${index + 4}.json`),
    )
  })

  it('prunes only generations older than the retained safety generation', async () => {
    const { directory, services } = await servicesForTest()
    for (let index = 1; index <= 26; index += 1) {
      await writeFile(
        join(directory, `document.${index}.json`),
        JSON.stringify(stateWithoutImage(`State ${index}`)),
        'utf8',
      )
    }
    for (let index = 1; index <= 26; index += 1) {
      await ageFile(join(directory, `document.${index}.json`), index <= 5 ? 46 - index : 27 - index)
    }

    await writeFile(join(directory, 'document.json'), JSON.stringify(stateWithoutImage('Primary')), 'utf8')

    await services.save(stateWithoutImage('Final'))

    expect(await generationFiles(directory)).toEqual(
      Array.from({ length: 23 }, (_, index) => `document.${index + 5}.json`),
    )
  })

  it('ignores absent, malformed, and unsupported recovery documents without rewriting them', async () => {
    const { directory, services } = await servicesForTest()

    await services.writeAttachment('ignored', new Uint8Array([4]))
    const malformed = '{ not valid json'
    const unsupported = '{"version":999}'

    await writeFile(join(directory, 'document.json.tmp'), malformed, 'utf8')
    await writeFile(join(directory, 'document.json.bak'), unsupported, 'utf8')

    await services.cleanupAttachments([])

    expect(await services.readAttachment('ignored')).toBeNull()
    expect(await readFile(join(directory, 'document.json.tmp'), 'utf8')).toBe(malformed)
    expect(await readFile(join(directory, 'document.json.bak'), 'utf8')).toBe(unsupported)
  })

  it('aborts cleanup before deleting anything when a recovery document cannot be read', async () => {
    const { directory, services } = await servicesForTest()
    const bytes = new Uint8Array([6])

    await services.writeAttachment('untouched', bytes)
    await mkdir(join(directory, 'document.json.bak'))

    await expect(services.cleanupAttachments([])).rejects.toThrow()

    expect(await services.readAttachment('untouched')).toEqual(bytes)
  })

  it('reads one JSON recovery candidate per path and never reads attachment contents during cleanup', async () => {
    const { directory, services } = await servicesForTest()

    await services.writeAttachment('backup-image', new Uint8Array([1]))
    const roots = Array.from({ length: 200 }, (_, rootIndex) => ({
      id: `r${rootIndex}`,
      text: `Root ${rootIndex}`,
      children: Array.from({ length: 50 }, (_, childIndex) => ({
        id: `r${rootIndex}c${childIndex}`,
        text: 'Node',
        attachment: {
          id: rootIndex === 0 && childIndex === 0 ? 'backup-image' : `image-${rootIndex}-${childIndex}`,
          mimeType: 'image/png' as const,
        },
        children: [],
      })),
    }))

    await writeFile(
      join(directory, 'document.json.bak'),
      JSON.stringify({
        version: 2,
        document: { roots },
        location: { currentParentId: null, selectedNodeId: 'r0' },
      }),
      'utf8',
    )
    vi.mocked(readFile).mockClear()

    await services.cleanupAttachments([])

    const paths = vi.mocked(readFile).mock.calls.map(([path]) => String(path))

    expect(paths).toEqual([
      join(directory, 'document.json'),
      join(directory, 'document.json.tmp'),
      join(directory, 'document.json.bak'),
    ])
    expect(paths.some((path) => path.includes('attachments'))).toBe(false)
    expect(await services.readAttachment('backup-image')).toEqual(new Uint8Array([1]))
  })

  it('returns null when no document has been saved yet', async () => {
    const { services } = await servicesForTest()

    expect(await services.load()).toBeNull()
  })

  it('propagates malformed document data instead of hiding it', async () => {
    const { directory, services } = await servicesForTest()

    await writeFile(join(directory, 'document.json'), '{ not valid json', 'utf8')

    await expect(services.load()).rejects.toThrow()
  })

  // @requirement PRODUCT.md §2.3
  it('rejects a primary with a node below level 20 and leaves it byte-for-byte unchanged', async () => {
    const { directory, services } = await servicesForTest()
    let node: { id: string; text: string; children: unknown[] } = { id: 'n20', text: 'Level 21', children: [] }
    for (let level = 19; level >= 0; level -= 1)
      node = { id: `n${level}`, text: `Level ${level + 1}`, children: [node] }
    const primary = JSON.stringify({
      version: 2,
      document: { roots: [node] },
      location: { currentParentId: null, selectedNodeId: 'n0' },
    })

    await writeFile(join(directory, 'document.json'), primary, 'utf8')

    await expect(services.load()).rejects.toThrow('Nodes cannot be nested deeper than 20 levels.')

    expect(await readFile(join(directory, 'document.json'), 'utf8')).toBe(primary)
    await expect(readFile(join(directory, 'document.json.tmp'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it.each([false, true])(
    'rejects a null primary without changing files (with recovery files: %s)',
    async (withRecovery) => {
      const { directory, services } = await servicesForTest()
      const files = new Map([[join(directory, 'document.json'), 'null']])
      if (withRecovery) {
        const state = JSON.stringify({
          version: 1,
          document: { roots: [{ id: 'root', text: 'Preserve me', children: [] }] },
          location: { currentParentId: null, selectedNodeId: 'root' },
        })
        files.set(join(directory, 'document.json.tmp'), state)
        files.set(join(directory, 'document.json.bak'), state)
      }
      for (const [path, bytes] of files) await writeFile(path, bytes)

      await expect(services.load()).rejects.toThrow('The saved document has an unsupported format.')

      for (const [path, bytes] of files) expect(await readFile(path, 'utf8')).toBe(bytes)
    },
  )

  it('recovers a durable temporary document after an interrupted replacement', async () => {
    const { directory, services } = await servicesForTest()
    const state = {
      version: 1 as const,
      document: { roots: [{ id: 'recovered', text: 'Recovered', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'recovered' },
    }

    await writeFile(join(directory, 'document.json.tmp'), JSON.stringify(state), 'utf8')

    expect(await services.load()).toEqual(state)
    expect(await readFile(join(directory, 'document.json'), 'utf8')).toContain('Recovered')
  })

  it('recovers the previous document when the primary file is damaged', async () => {
    const { directory, services } = await servicesForTest()
    const previous = {
      version: 1 as const,
      document: { roots: [{ id: 'previous', text: 'Previous', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'previous' },
    }
    const current = { ...previous, document: { roots: [{ ...previous.document.roots[0]!, text: 'Current' }] } }

    await services.save(previous)
    await services.save(current)
    await writeFile(join(directory, 'document.json'), '{ damaged', 'utf8')

    expect(await services.load()).toEqual(previous)
  })

  it('serializes concurrent document saves without losing the temporary file', async () => {
    const { services } = await servicesForTest()
    const states = Array.from({ length: 20 }, (_, index) => ({
      version: 1 as const,
      document: { roots: [{ id: `root-${index}`, text: `State ${index}`, children: [] }] },
      location: { currentParentId: null, selectedNodeId: `root-${index}` },
    }))

    await expect(Promise.all(states.map((state) => services.save(state)))).resolves.toHaveLength(states.length)
    await expect(services.load()).resolves.toEqual(expect.objectContaining({ version: 1 }))
  })

  it.each([null, { version: 999 }])(
    'leaves every file unchanged when a recovery candidate is invalid: %j',
    async (candidate) => {
      const { directory, services } = await servicesForTest()
      const primary = '{ damaged'
      const temporary = JSON.stringify(candidate)
      const backup = '{ also damaged'

      await writeFile(join(directory, 'document.json'), primary)
      await writeFile(join(directory, 'document.json.tmp'), temporary)
      await writeFile(join(directory, 'document.json.bak'), backup)

      await expect(services.load()).rejects.toThrow()

      expect(await readFile(join(directory, 'document.json'), 'utf8')).toBe(primary)
      expect(await readFile(join(directory, 'document.json.tmp'), 'utf8')).toBe(temporary)
      expect(await readFile(join(directory, 'document.json.bak'), 'utf8')).toBe(backup)
    },
  )

  it('opens a readable backup newer than an unsupported temporary document', async () => {
    const { directory, services } = await servicesForTest()
    const backup = {
      version: 1,
      document: { roots: [{ id: 'root', text: 'Recovered', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'root' },
    }

    await writeFile(join(directory, 'document.json'), '{ damaged')
    await writeFile(join(directory, 'document.json.tmp'), '{"version":999}')
    await ageFile(join(directory, 'document.json.tmp'), 60)
    await writeFile(join(directory, 'document.json.bak'), JSON.stringify(backup))

    await expect(services.load()).resolves.toEqual(backup)
    expect(JSON.parse(await readFile(join(directory, 'document.json'), 'utf8'))).toEqual(backup)
    expect(await readFile(join(directory, 'document.json.tmp'), 'utf8')).toBe('{"version":999}')
  })

  it('opens a recovery document whose referenced attachment is missing', async () => {
    const { directory, services } = await servicesForTest()
    const candidate = {
      version: 1,
      document: {
        roots: [{ id: 'root', text: '', children: [], attachment: { id: 'image', mimeType: 'image/png' } }],
      },
      location: { currentParentId: null, selectedNodeId: 'root' },
    }
    const bytes = JSON.stringify(candidate)

    await writeFile(join(directory, 'document.json.tmp'), bytes)

    await expect(services.load()).resolves.toEqual(candidate)
    expect(await readFile(join(directory, 'document.json'), 'utf8')).toBe(bytes)
  })

  it('serializes attachment writes and cleanup so overlapping cleanup cannot report ENOENT', async () => {
    const { services } = await servicesForTest()

    await services.writeAttachment('remove', new Uint8Array([1]))

    await expect(Promise.all([services.cleanupAttachments([]), services.cleanupAttachments([])])).resolves.toEqual([
      undefined,
      undefined,
    ])
  })

  it('logs operation names, paths, and failures', async () => {
    const events: Array<{ operation: string; paths: string[]; phase: string; error?: string }> = []
    const directory = await mkdtemp(join(tmpdir(), 'tree-file-services-'))

    temporaryDirectories.push(directory)
    const services = createFileServices(directory, (event) => events.push(event))

    await services.save({
      version: 1,
      document: { roots: [{ id: 'root', text: '', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'root' },
    })

    await expect(services.readAttachment('missing')).resolves.toBeNull()
    await expect(services.writeAttachment('bad/id', new Uint8Array())).rejects.toThrow('Attachment IDs')

    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ operation: 'save', phase: 'start', paths: expect.arrayContaining([directory]) }),
        expect.objectContaining({ operation: 'save', phase: 'success' }),
        { operation: 'readAttachment', phase: 'success', paths: [join(directory, 'attachments', 'missing.png')] },
        expect.objectContaining({
          operation: 'writeAttachment',
          phase: 'failure',
          paths: [join(directory, 'attachments', 'bad/id.png')],
          error: expect.any(String),
        }),
      ]),
    )
  })

  it('keeps successful persistence logs quiet unless debugging is enabled', async () => {
    const { directory, services } = await servicesForTest()
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const previousDebug = process.env['TREE_PERSISTENCE_DEBUG']
    delete process.env['TREE_PERSISTENCE_DEBUG']

    try {
      await services.save({
        version: 1,
        document: { roots: [{ id: 'root', text: '', children: [] }] },
        location: { currentParentId: null, selectedNodeId: 'root' },
      })

      expect(info).not.toHaveBeenCalled()

      process.env['TREE_PERSISTENCE_DEBUG'] = '1'

      await services.cleanupAttachments([])

      expect(info).toHaveBeenCalledWith(expect.stringContaining('[persistence] cleanupAttachments start'))

      await services.load()

      expect(info).toHaveBeenCalledWith(
        `[persistence] load start paths=${join(directory, 'document.json')},${join(directory, 'document.json.tmp')},${directory}`,
      )
    } finally {
      if (previousDebug === undefined) delete process.env['TREE_PERSISTENCE_DEBUG']
      else process.env['TREE_PERSISTENCE_DEBUG'] = previousDebug
      info.mockRestore()
    }
  })

  it('rejects unsafe attachment IDs on read and write', async () => {
    const { services } = await servicesForTest()

    await services.writeAttachment('present', new Uint8Array([1]))

    await expect(services.writeAttachment('bad/id', new Uint8Array([1]))).rejects.toThrow('Attachment IDs')
    await expect(services.readAttachment('bad/id')).rejects.toThrow('Attachment IDs')
  })
})

describe('attachment durability', () => {
  it('flushes attachment bytes and the attachments directory before reporting success', async () => {
    const { directory, services } = await servicesForTest()
    const real = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    const events: string[] = []
    const bytes = new Uint8Array([1, 2, 3])
    vi.mocked(open).mockImplementation(async (path, flags) => {
      const handle = await real.open(path, flags)
      return {
        async writeFile(contents: string | Uint8Array) {
          events.push('write')
          if (typeof contents === 'string') await handle.writeFile(contents, 'utf8')
          else await handle.writeFile(contents)
        },
        async sync() {
          events.push(flags === 'r' ? 'sync-directory' : 'sync-file')
          await handle.sync()
        },
        async close() {
          events.push(flags === 'r' ? 'close-directory' : 'close-file')
          await handle.close()
        },
      } as unknown as Awaited<ReturnType<typeof open>>
    })

    const result = await services.writeAttachment('durable', bytes)

    expect(result).toBe('written')
    expect(events).toEqual(['write', 'sync-file', 'close-file', 'sync-directory', 'close-directory'])
    expect(new Uint8Array(await readFile(join(directory, 'attachments', 'durable.png')))).toEqual(bytes)
  })

  it('propagates a file flush failure instead of reporting success', async () => {
    const { services } = await servicesForTest()
    vi.mocked(open).mockImplementationOnce(
      async () =>
        ({
          async writeFile() {},
          async sync() {
            throw new Error('attachment flush failed')
          },
          async close() {},
        }) as unknown as Awaited<ReturnType<typeof open>>,
    )

    await expect(services.writeAttachment('unflushed', new Uint8Array([1]))).rejects.toThrow('attachment flush failed')
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('propagates a directory flush failure instead of reporting success', async () => {
    const { services } = await servicesForTest()
    const real = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    let opens = 0
    vi.mocked(open).mockImplementation(async (path, flags) => {
      opens += 1
      const handle = await real.open(path, flags)
      return {
        async writeFile(contents: string | Uint8Array) {
          if (typeof contents === 'string') await handle.writeFile(contents, 'utf8')
          else await handle.writeFile(contents)
        },
        async sync() {
          if (flags === 'r') throw new Error('directory flush failed')
          await handle.sync()
        },
        async close() {
          await handle.close()
        },
      } as unknown as Awaited<ReturnType<typeof open>>
    })

    await expect(services.writeAttachment('unflushed-entry', new Uint8Array([1]))).rejects.toThrow(
      'directory flush failed',
    )
    expect(opens).toBe(2)
  })
})

describe('document save durability', () => {
  it('flushes the data directory after both renames before reporting success', async () => {
    const { services } = await servicesForTest()
    const real = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    const events: string[] = []
    vi.mocked(open).mockImplementation(async (path, flags) => {
      const handle = await real.open(path, flags)
      return {
        async writeFile(contents: string | Uint8Array) {
          events.push('write')
          if (typeof contents === 'string') await handle.writeFile(contents, 'utf8')
          else await handle.writeFile(contents)
        },
        async sync() {
          events.push(flags === 'r' ? 'sync-directory' : 'sync-file')
          await handle.sync()
        },
        async close() {
          events.push(flags === 'r' ? 'close-directory' : 'close-file')
          await handle.close()
        },
      } as unknown as Awaited<ReturnType<typeof open>>
    })
    vi.mocked(rename).mockImplementation(async (from, to) => {
      await real.rename(from, to)
      events.push(`rename:${basename(String(from))}->${basename(String(to))}`)
    })

    await services.save(stateWithoutImage('First'))

    expect(events).toEqual([
      'write',
      'sync-file',
      'close-file',
      'rename:document.json.tmp->document.json',
      'sync-directory',
      'close-directory',
    ])

    events.length = 0

    await services.save(stateWithoutImage('Second'))

    expect(events).toEqual([
      'write',
      'sync-file',
      'close-file',
      'rename:document.json->document.1.json',
      'rename:document.json.tmp->document.json',
      'sync-directory',
      'close-directory',
    ])
  })

  it('rejects the save when the data-directory flush fails and retries safely', async () => {
    const { directory, services } = await servicesForTest()
    const real = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')

    const next = stateWithoutImage('Next')
    let failDirectoryFlush = true
    vi.mocked(open).mockImplementation(async (path, flags) => {
      const handle = await real.open(path, flags)
      return {
        async writeFile(contents: string | Uint8Array) {
          if (typeof contents === 'string') await handle.writeFile(contents, 'utf8')
          else await handle.writeFile(contents)
        },
        async sync() {
          if (flags === 'r' && failDirectoryFlush) {
            failDirectoryFlush = false
            throw new Error('directory flush failed')
          }
          await handle.sync()
        },
        async close() {
          await handle.close()
        },
      } as unknown as Awaited<ReturnType<typeof open>>
    })

    await expect(services.save(next)).rejects.toThrow('directory flush failed')

    expect(JSON.parse(await readFile(join(directory, 'document.json'), 'utf8'))).toEqual(next)

    const retry = stateWithoutImage('Retry')

    await expect(services.save(retry)).resolves.toBe('written')
    expect(JSON.parse(await readFile(join(directory, 'document.1.json'), 'utf8'))).toEqual(next)
    await expect(services.load()).resolves.toEqual(retry)
  })
})

describe('save interruption recovery', () => {
  it('keeps the committed document when the temporary write is interrupted after real bytes land', async () => {
    const { directory, services } = await servicesForTest()
    const previous = stateWithoutImage('Previous')

    const next = stateWithoutImage('Next')
    await services.save(previous)

    vi.mocked(open).mockImplementationOnce(async (path) => {
      return {
        async writeFile(contents: string) {
          await writeFile(path, contents.slice(0, 24), 'utf8')
          throw new Error('simulated interruption during temporary write')
        },
        async sync() {},
        async close() {},
      } as unknown as Awaited<ReturnType<typeof open>>
    })

    await expect(services.save(next)).rejects.toThrow('simulated interruption during temporary write')

    const temporary = await readFile(join(directory, 'document.json.tmp'), 'utf8')

    expect(() => JSON.parse(temporary)).toThrow()

    const restarted = createFileServices(directory)

    await expect(restarted.load()).resolves.toEqual(previous)
  })

  it('recovers the newer interrupted save when the generation rotation is interrupted', async () => {
    const { directory, services } = await servicesForTest()
    const previous = stateWithoutImage('Previous')

    const next = stateWithoutImage('Next')
    await services.save(previous)

    vi.mocked(rename).mockImplementationOnce(async () => {
      throw new Error('simulated interruption during generation rotation')
    })

    await expect(services.save(next)).rejects.toThrow('simulated interruption during generation rotation')

    const temporaryPath = join(directory, 'document.json.tmp')

    expect(await readFile(temporaryPath, 'utf8')).toBe(JSON.stringify(next, null, 2))

    const restarted = createFileServices(directory)

    await expect(restarted.load()).resolves.toEqual(next)
    expect(JSON.parse(await readFile(join(directory, 'document.json'), 'utf8'))).toEqual(next)
    await expect(readFile(temporaryPath)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('recovers the next document when the replacement rename is interrupted after the generation is preserved', async () => {
    const { directory, services } = await servicesForTest()
    const previous = stateWithoutImage('Previous')

    const next = stateWithoutImage('Next')
    await services.save(previous)

    const real = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    let renames = 0
    vi.mocked(rename).mockImplementation(async (from, to) => {
      renames += 1
      if (renames === 2) throw new Error('simulated interruption during replacement rename')
      await real.rename(from, to)
    })

    await expect(services.save(next)).rejects.toThrow('simulated interruption during replacement rename')

    const generation = JSON.parse(await readFile(join(directory, 'document.1.json'), 'utf8'))

    expect(generation).toEqual(previous)
    await expect(readFile(join(directory, 'document.json'))).rejects.toMatchObject({ code: 'ENOENT' })

    const restarted = createFileServices(directory)

    await expect(restarted.load()).resolves.toEqual(next)
    expect(await readFile(join(directory, 'document.json'), 'utf8')).toBe(JSON.stringify(next, null, 2))
  })

  it.each([true, false])(
    'recovers the interrupted replacement after a failed rename (committed document exists: %s)',
    async (withPrimary) => {
      const { directory, services } = await servicesForTest()
      const previous = stateWithoutImage('Previous')

      const next = stateWithoutImage('Next')
      if (withPrimary) await services.save(previous)

      vi.mocked(rename).mockImplementationOnce(async () => {
        throw new Error('simulated interruption during replacement rename')
      })

      await expect(services.save(next)).rejects.toThrow('simulated interruption during replacement rename')

      const restarted = createFileServices(directory)

      await expect(restarted.load()).resolves.toEqual(next)
      expect(JSON.parse(await readFile(join(directory, 'document.json'), 'utf8'))).toEqual(next)
    },
  )

  it('saves normally again after an interrupted generation rotation', async () => {
    const { directory, services } = await servicesForTest()
    const previous = stateWithoutImage('Previous')

    await services.save(previous)
    vi.mocked(rename).mockImplementationOnce(async () => {
      throw new Error('simulated interruption during generation rotation')
    })

    await expect(services.save(stateWithoutImage('Next'))).rejects.toThrow(
      'simulated interruption during generation rotation',
    )

    const final = stateWithoutImage('Final')

    await services.save(final)

    const restarted = createFileServices(directory)

    await expect(restarted.load()).resolves.toEqual(final)
    await expect(readFile(join(directory, 'document.json.tmp'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})

// @requirement PRODUCT.md §25.4
describe('notes export and import support', () => {
  const NOW = new Date(2026, 9, 23, 14, 5, 9)

  async function archiveServicesForTest(logger: Parameters<typeof createFileServices>[1] = () => {}, fixedTime?: Date) {
    const userData = await mkdtemp(join(tmpdir(), 'tree-file-services-archive-'))
    temporaryDirectories.push(userData)
    const directory = join(userData, 'data')
    const clock = fixedTime === undefined ? {} : { now: () => fixedTime }
    const create = () => createFileServices(directory, logger, { userDataDirectory: userData, ...clock })
    return { userData, directory, services: create(), create }
  }

  async function stageImport(
    services: ReturnType<typeof createFileServices>,
    state: ReturnType<typeof stateWithImage>,
    imageId: string,
  ) {
    const staging = await services.createStagingDirectory()
    await writeFile(join(staging, 'document.json'), JSON.stringify(state))
    await writeFile(join(staging, 'attachments', `${imageId}.png`), 'imported image')
    return staging
  }

  it('identifies affected paths in recovery, cleanup, snapshot and replacement diagnostics', async () => {
    const logger = vi.fn()
    const { directory, services } = await archiveServicesForTest(logger)

    await services.load()
    await services.cleanupAttachments([])
    const snapshot = await services.snapshotDocuments()
    const staging = await stageImport(services, stateWithImage('new'), 'new')
    await services.replaceNotes(staging)

    const operations = [
      ['load', [join(directory, 'document.json'), join(directory, 'document.json.tmp'), directory]],
      ['cleanupAttachments', [join(directory, 'attachments')]],
      ['snapshotDocuments', [directory, snapshot]],
      ['replaceNotes', [directory, staging]],
    ] as const
    expect(logger.mock.calls.map(([event]) => event)).toEqual(
      operations.flatMap(([operation, paths]) => [
        { operation, paths, phase: 'start' },
        { operation, paths, phase: 'success' },
      ]),
    )
  })

  it('replaces the notes and blocks the old session until the next load', async () => {
    const { userData, directory, services, create } = await archiveServicesForTest(undefined, NOW)

    await services.load()
    await services.writeAttachment('old', new Uint8Array([1]))
    await services.save(stateWithImage('old'))
    await services.save(stateWithImage('old'))
    const imported = stateWithImage('new')
    const staging = await stageImport(services, imported, 'new')

    const folder = await services.replaceNotes(staging)

    expect(folder).toBe(join(userData, 'Replaced Notes', '2026-10-23 14-05-09'))
    expect((await readdir(folder!)).sort()).toEqual(['attachments', 'document.1.json', 'document.json'])
    await expect(services.save(stateWithoutImage('stale'))).resolves.toBe('replaced')
    await expect(services.writeAttachment('stale', new Uint8Array([1]))).resolves.toBe('replaced')

    await services.cleanupAttachments([])

    expect(await readdir(join(directory, 'attachments'))).toEqual(['new.png'])

    const reloaded = create()

    await expect(reloaded.load()).resolves.toEqual(imported)

    await services.load()
    await services.save(imported)

    // The imported notes start without the replaced generations.
    expect(await generationFiles(directory)).toEqual(['document.1.json'])
    expect(services.takeRecoveredReplacement()).toBeUndefined()
  })

  it('completes an interrupted replacement on load and reports it once', async () => {
    const { userData, directory, services, create } = await archiveServicesForTest()

    await services.load()
    await services.save(stateWithoutImage('Old'))
    const imported = stateWithImage('new')
    const staging = await stageImport(services, imported, 'new')

    await writeFile(
      join(userData, '.notes-import', 'commit.json'),
      JSON.stringify({ staging: basename(staging), replaced: 'interrupted' }),
    )

    const restarted = create()

    await expect(restarted.load()).resolves.toEqual(imported)

    expect(restarted.takeRecoveredReplacement()).toStrictEqual({
      replacedFolder: join(userData, 'Replaced Notes', 'interrupted'),
    })
    expect(restarted.takeRecoveredReplacement()).toBeUndefined()
    expect(await readdir(join(directory, 'attachments'))).toEqual(['new.png'])
  })

  // @requirement PRODUCT.md §25.4
  it('never opens the replaced notes when the imported document is damaged', async () => {
    const { userData, directory, services, create } = await archiveServicesForTest()

    await services.load()
    await services.writeAttachment('old', new Uint8Array([1]))
    await services.save(stateWithoutImage('Old'))
    await services.save(stateWithoutImage('Older generation exists'))
    const staging = await services.createStagingDirectory()
    const damaged = '{"version":2,"document":'

    await writeFile(join(staging, 'document.json'), damaged)
    await writeFile(
      join(userData, '.notes-import', 'commit.json'),
      JSON.stringify({ staging: basename(staging), replaced: 'damaged' }),
    )

    const restarted = create()
    await expect(restarted.load()).rejects.toThrow(SyntaxError)
    expect(restarted.isNotesRecoveryRequired()).toBe(false)

    // Recovery completed the replacement: the previous notes are kept aside, never reopened.
    const folder = join(userData, 'Replaced Notes', 'damaged')

    expect((await readdir(folder)).sort()).toEqual(['attachments', 'document.1.json', 'document.json'])
    expect(JSON.parse(await readFile(join(folder, 'document.json'), 'utf8'))).toEqual(
      stateWithoutImage('Older generation exists'),
    )
    expect(await readdir(join(folder, 'attachments'))).toEqual(['old.png'])
    expect(await readFile(join(directory, 'document.json'), 'utf8')).toBe(damaged)
    expect(await generationFiles(directory)).toEqual([])
    await expect(readFile(join(userData, '.notes-import', 'commit.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it.each(['replace', 'save', 'image write', 'cleanup'] as const)(
    'protects moved images when %s reaches a restarted file service before its first load',
    async (first) => {
      const { userData, directory, services, create } = await archiveServicesForTest()
      await services.load()
      await services.save(stateWithoutImage('Old'))
      const imported = stateWithImage('new')
      const staging = await stageImport(services, imported, 'new')
      const folder = join(userData, 'Replaced Notes', 'previous')
      await mkdir(folder, { recursive: true })
      await rename(join(directory, 'document.json'), join(folder, 'document.json'))
      await rename(join(directory, 'attachments'), join(folder, 'attachments'))
      await rename(join(staging, 'attachments'), join(directory, 'attachments'))
      const journal = JSON.stringify({ staging: basename(staging), replaced: 'previous' })
      await writeFile(join(userData, '.notes-import', 'commit.json'), journal)
      const restarted = create()
      const second = await stageImport(restarted, stateWithImage('second'), 'second')

      if (first === 'replace') await expect(restarted.replaceNotes(second)).rejects.toThrow('Restart Tree')
      if (first === 'save') await expect(restarted.save(stateWithoutImage('Stale'))).resolves.toBe('replaced')
      if (first === 'image write')
        await expect(restarted.writeAttachment('new', new Uint8Array())).resolves.toBe('replaced')
      await restarted.cleanupAttachments([])

      expect(await readFile(join(directory, 'attachments', 'new.png'), 'utf8')).toBe('imported image')
      expect(await readFile(join(userData, '.notes-import', 'commit.json'), 'utf8')).toBe(journal)
      expect(restarted.isNotesRecoveryRequired()).toBe(true)
      await restarted.discardStagingDirectory(second)
      await expect(restarted.load()).resolves.toEqual(imported)
      expect(restarted.isNotesRecoveryRequired()).toBe(false)
    },
  )

  it('keeps notes unchanged when the first save cannot inspect the replacement journal', async () => {
    const { userData, directory, services, create } = await archiveServicesForTest()
    const original = stateWithoutImage('Original')
    const next = stateWithoutImage('Next')
    await services.load()
    await services.save(original)
    const restarted = create()
    const denied = Object.assign(new Error('journal inspection denied'), { code: 'EACCES' })
    const journalPath = join(userData, '.notes-import', 'commit.json')
    vi.mocked(stat).mockRejectedValueOnce(denied)

    await expect(restarted.save(next)).rejects.toBe(denied)

    expect(stat).toHaveBeenLastCalledWith(journalPath)
    expect(restarted.isNotesRecoveryRequired()).toBe(true)
    await expect(restarted.save(next)).resolves.toBe('replaced')
    expect(JSON.parse(await readFile(join(directory, 'document.json'), 'utf8'))).toEqual(original)

    await expect(restarted.load()).resolves.toEqual(original)

    expect(restarted.isNotesRecoveryRequired()).toBe(false)
    vi.mocked(stat).mockClear()
    await restarted.save(next)

    expect(stat).not.toHaveBeenCalledWith(journalPath)
    expect(JSON.parse(await readFile(join(directory, 'document.json'), 'utf8'))).toEqual(next)
  })

  it('rechecks for an earlier journal before replacing notes in a loaded session', async () => {
    const { userData, directory, services } = await archiveServicesForTest()
    const original = stateWithoutImage('Original')
    await services.load()
    await services.save(original)
    const first = stateWithImage('first')
    const firstStage = await stageImport(services, first, 'first')
    const secondStage = await stageImport(services, stateWithImage('second'), 'second')
    const journalPath = join(userData, '.notes-import', 'commit.json')
    const journal = JSON.stringify({ staging: basename(firstStage), replaced: 'previous' })
    await writeFile(journalPath, journal)

    await expect(services.replaceNotes(secondStage, 'Second.zip')).rejects.toThrow('Restart Tree')

    expect(services.isNotesRecoveryRequired()).toBe(true)
    expect(await readFile(journalPath, 'utf8')).toBe(journal)
    expect(JSON.parse(await readFile(join(directory, 'document.json'), 'utf8'))).toEqual(original)
    await services.discardStagingDirectory(secondStage)
    await expect(services.load()).resolves.toEqual(first)
    expect(services.isNotesRecoveryRequired()).toBe(false)
  })

  it('does not require a restart when only abandoned-directory inspection fails', async () => {
    const { userData, services, create } = await archiveServicesForTest()
    const original = stateWithoutImage('Original')
    await services.load()
    await services.save(original)
    const restarted = create()
    const denied = Object.assign(new Error('staging directory inspection denied'), { code: 'EACCES' })
    mocks.readdir.mockRejectedValueOnce(denied)

    await expect(restarted.load()).rejects.toMatchObject({ cause: denied })

    expect(mocks.readdir).toHaveBeenLastCalledWith(join(userData, '.notes-import'))
    expect(restarted.isNotesRecoveryRequired()).toBe(false)
    await expect(restarted.load()).resolves.toEqual(original)
  })

  // @requirement PRODUCT.md §25.4
  it('reports the recovery lock as soon as loading fails on a damaged journal', async () => {
    const { userData, services, create } = await archiveServicesForTest()
    await services.load()
    await services.save(stateWithoutImage('Kept'))
    const importDirectory = join(userData, '.notes-import')
    await mkdir(importDirectory, { recursive: true })
    await writeFile(join(importDirectory, 'commit.json'), '{')
    const restarted = create()

    await expect(restarted.load()).rejects.toThrow(
      'The notes import could not be completed: The import journal is damaged.',
    )

    expect(restarted.isNotesRecoveryRequired()).toBe(true)
  })

  it('fails the load without changing files when the journal is damaged', async () => {
    const { userData, directory, services, create } = await archiveServicesForTest()

    await services.load()
    const saved = stateWithoutImage('Kept')
    await services.save(saved)
    await mkdir(join(userData, '.notes-import'), { recursive: true })
    await writeFile(join(userData, '.notes-import', 'commit.json'), '{')

    const restarted = create()
    const second = await stageImport(restarted, stateWithImage('second'), 'second')
    await writeFile(join(directory, 'attachments', 'keep.png'), 'previous image')
    const load = restarted.load()
    const replace = restarted.replaceNotes(second, 'second.zip')

    await expect(load).rejects.toMatchObject({
      message: 'The notes import could not be completed: The import journal is damaged.',
      cause: expect.objectContaining({ message: 'The import journal is damaged.' }),
    })
    await expect(replace).rejects.toThrow('Restart Tree')
    expect(restarted.isNotesRecoveryRequired()).toBe(true)
    await expect(restarted.save(stateWithoutImage('Stale'))).resolves.toBe('replaced')
    await expect(restarted.writeAttachment('keep', new Uint8Array())).resolves.toBe('replaced')
    await restarted.cleanupAttachments([])

    expect(await readFile(join(userData, '.notes-import', 'commit.json'), 'utf8')).toBe('{')
    expect(await readFile(join(directory, 'attachments', 'keep.png'), 'utf8')).toBe('previous image')
    expect(JSON.parse(await readFile(join(directory, 'document.json'), 'utf8'))).toEqual(saved)
  })

  it('keeps a staging directory that the session still uses and removes abandoned ones', async () => {
    const { userData, services, create } = await archiveServicesForTest()
    const running = await services.createStagingDirectory()
    const abandoned = await create().createStagingDirectory()

    await services.load()

    expect(await readdir(join(userData, '.notes-import'))).toEqual([basename(running)])
    await expect(stat(abandoned)).rejects.toMatchObject({ code: 'ENOENT' })

    await services.discardStagingDirectory(running)

    expect(await readdir(join(userData, '.notes-import'))).toEqual([])
    await expect(services.discardStagingDirectory(abandoned)).rejects.toThrow(
      'The directory was not created by this application session.',
    )
  })

  // @requirement PRODUCT.md §25.4
  it('keeps the old notes writable and staging available for cleanup when replacement fails before its journal', async () => {
    const { directory, services } = await archiveServicesForTest()

    await services.load()
    const saved = stateWithoutImage('Kept')
    await services.save(saved)
    const staging = await services.createStagingDirectory()

    await writeFile(join(staging, 'document.json'), JSON.stringify(stateWithoutImage('New')))
    vi.mocked(rename).mockImplementationOnce(async () => {
      throw new Error('disk full')
    })

    await expect(services.replaceNotes(staging)).rejects.toThrow('disk full')

    expect(services.isNotesRecoveryRequired()).toBe(false)
    expect(JSON.parse(await readFile(join(directory, 'document.json'), 'utf8'))).toEqual(saved)
    await expect(stat(join(staging, 'document.json'))).resolves.toBeDefined()

    const edited = stateWithoutImage('Edited after failure')

    await services.discardStagingDirectory(staging)
    await services.save(edited)

    await expect(stat(staging)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(JSON.parse(await readFile(join(directory, 'document.json'), 'utf8'))).toEqual(edited)
  })

  it('snapshots the document files so a later save cannot change what export reads', async () => {
    const { userData, directory, services } = await archiveServicesForTest()

    await services.load()
    const exported = stateWithoutImage('Exported')
    await services.save(stateWithoutImage('Earlier'))
    await services.save(exported)

    const snapshot = await services.snapshotDocuments()

    await services.save(stateWithoutImage('After the snapshot'))

    expect((await readdir(snapshot)).sort()).toEqual(['document.1.json', 'document.json'])
    expect(await findNewestValidDocument(snapshot)).toEqual({ path: join(snapshot, 'document.json'), value: exported })
    expect(JSON.parse(await readFile(join(directory, 'document.json'), 'utf8')).document.roots[0].text).toBe(
      'After the snapshot',
    )

    await services.load()

    expect(await readdir(join(userData, '.notes-export'))).toEqual([basename(snapshot)])

    await services.releaseSnapshot(snapshot)

    expect(await readdir(join(userData, '.notes-export'))).toEqual([])
  })

  it('blocks the old session after a failure past the journal until a load completes the replacement', async () => {
    const { directory, services } = await archiveServicesForTest(undefined, NOW)

    await services.load()
    await services.save(stateWithoutImage('Old'))
    const imported = stateWithImage('new')
    const staging = await stageImport(services, imported, 'new')
    const real = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (String(from) === join(staging, 'document.json')) throw new Error('interrupted')
      return real.rename(from, to)
    })

    await expect(services.replaceNotes(staging, 'Tree Notes 2026-10-20.zip')).rejects.toThrow('interrupted')
    expect(services.isNotesRecoveryRequired()).toBe(true)

    vi.mocked(rename).mockImplementation(real.rename)

    await expect(services.save(stateWithoutImage('Stale'))).resolves.toBe('replaced')
    await expect(services.writeAttachment('stale', new Uint8Array([1]))).resolves.toBe('replaced')

    await services.cleanupAttachments([])

    expect(await readdir(join(directory, 'attachments'))).toEqual(['new.png'])
    await expect(services.replaceNotes(staging)).rejects.toThrow(
      'The directory was not created by this application session.',
    )
    // The staging directory is what the next load completes from, so it cannot be discarded.
    await expect(services.discardStagingDirectory(staging)).rejects.toThrow(
      'The directory was not created by this application session.',
    )

    await expect(services.load()).resolves.toEqual(imported)
    expect(services.isNotesRecoveryRequired()).toBe(false)
    expect(services.takeRecoveredReplacement()).toStrictEqual({
      replacedFolder: join(dirname(directory), 'Replaced Notes', '2026-10-23 14-05-09'),
      archive: 'Tree Notes 2026-10-20.zip',
    })

    await services.save(imported)
  })

  it('rejects a staging path that this session did not create', async () => {
    const { userData, services } = await archiveServicesForTest()
    await services.createStagingDirectory()

    for (const path of [join(userData, '.notes-import', 'other'), join(userData, 'data'), '/']) {
      await expect(services.replaceNotes(path)).rejects.toThrow(
        'The directory was not created by this application session.',
      )
    }
  })

  it('copies an interrupted save into the snapshot, because the next save rewrites it in place', async () => {
    const { directory, services } = await archiveServicesForTest()

    await services.load()
    await services.save(stateWithoutImage('Saved'))
    const leftover = JSON.stringify(stateWithoutImage('Interrupted save'))

    await writeFile(join(directory, 'document.json.tmp'), leftover)

    const snapshot = await services.snapshotDocuments()

    await services.save(stateWithoutImage('Next save'))

    expect(await readFile(join(snapshot, 'document.json.tmp'), 'utf8')).toBe(leftover)
  })

  it('takes an empty snapshot of a new profile', async () => {
    const { services } = await archiveServicesForTest()

    const snapshot = await services.snapshotDocuments()

    expect(await readdir(snapshot)).toEqual([])
    expect(await findNewestValidDocument(snapshot)).toBeNull()
  })

  it('does not protect failed staging creation from abandoned-directory recovery', async () => {
    const { userData, services } = await archiveServicesForTest()
    const real = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    let failedPath = ''
    vi.mocked(mkdir).mockImplementationOnce(async (path) => {
      failedPath = dirname(String(path))
      throw new Error('staging unavailable')
    })

    await expect(services.createStagingDirectory()).rejects.toThrow('staging unavailable')
    expect(failedPath).not.toBe('')
    await real.mkdir(failedPath, { recursive: true })
    await services.load()

    expect(await readdir(join(userData, '.notes-import'))).toEqual([])
  })

  it('rejects a second replacement in the stale session without consuming its staging directory', async () => {
    const { services } = await archiveServicesForTest()
    await services.save(stateWithoutImage('Old'))
    const first = await stageImport(services, stateWithImage('first'), 'first')
    const second = await stageImport(services, stateWithImage('second'), 'second')
    await services.replaceNotes(first)

    await expect(services.replaceNotes(second)).rejects.toThrow('The notes were replaced.')

    expect(JSON.parse(await readFile(join(second, 'document.json'), 'utf8'))).toEqual(stateWithImage('second'))
    await expect(services.load()).resolves.toEqual(stateWithImage('first'))
    await services.discardStagingDirectory(second)
  })

  it('preserves interrupted-save timestamps and recovery precedence in an export snapshot', async () => {
    const { directory, services } = await archiveServicesForTest()
    await services.save(stateWithoutImage('Primary'))
    const temporary = join(directory, 'document.json.tmp')
    await writeFile(temporary, JSON.stringify(stateWithoutImage('Older interrupted save')))
    const accessed = new Date('2026-01-01T00:00:00Z')
    const modified = new Date('2026-01-02T00:00:00Z')
    await utimes(temporary, accessed, modified)

    const snapshot = await services.snapshotDocuments()

    const sourceTimes = await stat(temporary)
    const snapshotTimes = await stat(join(snapshot, 'document.json.tmp'))
    expect(snapshotTimes.atimeMs).toBeCloseTo(sourceTimes.atimeMs, 1)
    expect(snapshotTimes.mtimeMs).toBe(modified.getTime())
    expect(await findNewestValidDocument(snapshot)).toEqual({
      path: join(snapshot, 'document.json'),
      value: stateWithoutImage('Primary'),
    })
    await services.releaseSnapshot(snapshot)
  })

  it('removes a partial export snapshot when linking an existing document fails', async () => {
    const { userData, services } = await archiveServicesForTest()
    await services.save(stateWithoutImage('Kept'))
    const failure = Object.assign(new Error('link denied'), { code: 'EACCES' })
    vi.mocked(link).mockRejectedValueOnce(failure)

    await expect(services.snapshotDocuments()).rejects.toBe(failure)

    expect(await readdir(join(userData, '.notes-export'))).toEqual([])
    await expect(services.load()).resolves.toEqual(stateWithoutImage('Kept'))
  })

  it('continues a snapshot when a listed generation disappears before it can be linked', async () => {
    const { directory, services } = await archiveServicesForTest()
    await services.save(stateWithoutImage('Primary'))
    mocks.readdir.mockResolvedValueOnce(['document.1.json', 'document.json'])

    const snapshot = await services.snapshotDocuments()

    expect(await readdir(snapshot)).toEqual(['document.json'])
    expect(await readFile(join(snapshot, 'document.json'), 'utf8')).toBe(
      await readFile(join(directory, 'document.json'), 'utf8'),
    )
  })

  it('rejects using a live export directory as an import staging directory', async () => {
    const { services } = await archiveServicesForTest()
    await services.save(stateWithoutImage('Kept'))
    const snapshot = await services.snapshotDocuments()

    await expect(services.replaceNotes(snapshot)).rejects.toThrow(
      'The directory was not created by this application session.',
    )
    await expect(services.load()).resolves.toEqual(stateWithoutImage('Kept'))
    await services.releaseSnapshot(snapshot)
  })

  it('does not allow a released snapshot path to become owned again merely by recreating it', async () => {
    const { services } = await archiveServicesForTest()
    const snapshot = await services.snapshotDocuments()
    await services.releaseSnapshot(snapshot)
    await mkdir(snapshot)
    await writeFile(join(snapshot, 'unowned'), 'keep')

    await expect(services.releaseSnapshot(snapshot)).rejects.toThrow(
      'The directory was not created by this application session.',
    )
    expect(await readFile(join(snapshot, 'unowned'), 'utf8')).toBe('keep')
  })

  it('does not retain ownership of a consumed import staging directory', async () => {
    const { services } = await archiveServicesForTest()
    const staging = await stageImport(services, stateWithImage('imported'), 'imported')
    await services.replaceNotes(staging)
    await mkdir(staging, { recursive: true })
    await writeFile(join(staging, 'unowned'), 'keep')

    await expect(services.discardStagingDirectory(staging)).rejects.toThrow(
      'The directory was not created by this application session.',
    )
    expect(await readFile(join(staging, 'unowned'), 'utf8')).toBe('keep')
  })

  it('refuses export and import operations when no user-data directory is configured', async () => {
    const { services } = await servicesForTest()

    await expect(services.createStagingDirectory()).rejects.toThrow('Notes export and import are not configured.')
    await expect(services.snapshotDocuments()).rejects.toThrow('Notes export and import are not configured.')
  })

  it('removes a partial snapshot when the document files cannot be listed', async () => {
    const { userData, directory, services } = await archiveServicesForTest()

    await services.load()
    await services.save(stateWithoutImage('Saved'))
    const real = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    mocks.readdir.mockImplementation(async (path) => {
      if (path === directory) throw new Error('listing failed')
      return real.readdir(path)
    })

    await expect(services.snapshotDocuments()).rejects.toThrow('listing failed')

    mocks.readdir.mockImplementation((path) => real.readdir(path))

    expect(await readdir(join(userData, '.notes-export'))).toEqual([])
  })

  it('keeps pinned images during cleanup until they are released', async () => {
    const { directory, services } = await archiveServicesForTest()

    await services.load()
    await services.writeAttachment('pinned', new Uint8Array([1]))
    const unpin = services.pinAttachments(['pinned'])

    await services.cleanupAttachments([])

    expect(await readdir(join(directory, 'attachments'))).toEqual(['pinned.png'])

    unpin()
    await services.cleanupAttachments([])

    expect(await readdir(join(directory, 'attachments'))).toEqual([])
  })
})
