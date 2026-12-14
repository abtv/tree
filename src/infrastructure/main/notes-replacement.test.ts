import { mkdir, mkdtemp, open, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  commitReplacement,
  isDocumentFileName,
  nodeReplacementFileSystem,
  notesLayout,
  recoverReplacement,
  replacedFolderName,
  ReplacementIncompleteError,
  type NotesLayout,
  type ReplacementFileSystem,
} from './notes-replacement'

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, open: vi.fn(actual.open) }
})

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
  vi.mocked(open).mockReset()
  vi.restoreAllMocks()
})

const NOW = new Date(2026, 9, 23, 14, 5, 9)
const FOLDER = '2026-10-23 14-05-09'

async function userData(): Promise<NotesLayout> {
  const root = await mkdtemp(join(tmpdir(), 'tree-notes-replacement-'))
  roots.push(root)
  const data = join(root, 'data')
  await mkdir(join(data, 'attachments'), { recursive: true })
  await writeFile(join(data, 'appearance.json'), '"dark"')
  await writeFile(join(data, 'window-bounds.json'), '{"width":800}')
  return notesLayout(root, data)
}

async function seedOldNotes(layout: NotesLayout): Promise<void> {
  for (const name of [
    'document.json',
    'document.json.tmp',
    'document.json.bak',
    'document.3.json',
    'document.4.json',
  ]) {
    await writeFile(join(layout.dataDirectory, name), `old ${name}`)
  }
  await writeFile(join(layout.dataDirectory, 'attachments', 'old.png'), 'old image')
}

async function stage(layout: NotesLayout, name = 'staged'): Promise<string> {
  const directory = join(layout.importDirectory, name)
  await mkdir(join(directory, 'attachments'), { recursive: true })
  await writeFile(join(directory, 'document.json'), 'new document')
  await writeFile(join(directory, 'attachments', 'new.png'), 'new image')
  return name
}

async function sortedEntries(path: string): Promise<string[]> {
  return (await readdir(path)).sort()
}

// @requirement PRODUCT.md §25.4
describe('notes replacement', () => {
  it.each([false, true])('closes the durable journal handle after flushing (failure=%s)', async (fails) => {
    const layout = await userData()
    const path = join(layout.userDataDirectory, 'journal.tmp')
    const handle = await open(path, 'w')
    const sync = vi.spyOn(handle, 'sync')
    const close = vi.spyOn(handle, 'close')
    const failure = new Error('flush failed')
    if (fails) sync.mockRejectedValueOnce(failure)
    vi.mocked(open).mockResolvedValueOnce(handle)

    try {
      const pending = nodeReplacementFileSystem.writeDurableFile(path, 'journal contents')
      if (fails) await expect(pending).rejects.toBe(failure)
      else await pending

      expect(sync).toHaveBeenCalledOnce()
      expect(close).toHaveBeenCalledOnce()
      expect(close.mock.invocationCallOrder[0]).toBeGreaterThan(sync.mock.invocationCallOrder[0]!)
      await expect(nodeReplacementFileSystem.readFile(path)).resolves.toBe('journal contents')
    } finally {
      await handle.close()
    }
  })

  it.each([false, true])('closes a directory handle after flushing (failure=%s)', async (fails) => {
    const layout = await userData()
    const handle = await open(layout.userDataDirectory, 'r')
    const sync = vi.spyOn(handle, 'sync')
    const close = vi.spyOn(handle, 'close')
    const failure = new Error('directory flush failed')
    if (fails) sync.mockRejectedValueOnce(failure)
    vi.mocked(open).mockResolvedValueOnce(handle)

    try {
      const pending = nodeReplacementFileSystem.syncDirectory(layout.userDataDirectory)
      if (fails) await expect(pending).rejects.toBe(failure)
      else await pending

      expect(sync).toHaveBeenCalledOnce()
      expect(close).toHaveBeenCalledOnce()
      expect(close.mock.invocationCallOrder[0]).toBeGreaterThan(sync.mock.invocationCallOrder[0]!)
    } finally {
      await handle.close()
    }
  })

  it.each([
    { cause: new Error('disk full'), message: 'disk full' },
    { cause: 'volume disconnected', message: 'volume disconnected' },
  ])('preserves the original cause and error identity for $message', ({ cause, message }) => {
    const error = new ReplacementIncompleteError(cause)

    expect(error.name).toBe('ReplacementIncompleteError')
    expect(error.message).toBe(message)
    expect(error.cause).toBe(cause)
  })

  it('recovers single-segment staging and backup names beginning with dots', async () => {
    const layout = await userData()
    await seedOldNotes(layout)
    await stage(layout, '..staged')
    await writeFile(
      join(layout.importDirectory, 'commit.json'),
      JSON.stringify({ staging: '..staged', replaced: '.backup' }),
    )

    const recovery = await recoverReplacement(nodeReplacementFileSystem, layout, new Set())

    expect(recovery).toEqual({ completed: true, replacedFolder: join(layout.replacedNotesDirectory, '.backup') })
    expect(await readFile(join(layout.dataDirectory, 'document.json'), 'utf8')).toBe('new document')
  })

  it.each([
    ['journal', Object.assign(new Error('access denied'), { code: 'EACCES' })],
    ['directory', Object.assign(new Error('access denied'), { code: 'EACCES' })],
    ['journal', null],
    ['journal', 'access denied'],
    ['directory', null],
    ['directory', 'access denied'],
  ] as const)('preserves staging after a %s access error (%j)', async (operation, failure) => {
    const layout = await userData()
    await stage(layout)
    const fs: ReplacementFileSystem = {
      ...nodeReplacementFileSystem,
      readFile: async (path) => {
        if (operation === 'journal') throw failure
        return nodeReplacementFileSystem.readFile(path)
      },
      readdir: async (path) => {
        if (operation === 'directory') throw failure
        return nodeReplacementFileSystem.readdir(path)
      },
    }

    const recovery = recoverReplacement(fs, layout, new Set())
    if (operation === 'journal') {
      await expect(recovery).rejects.toBeInstanceOf(ReplacementIncompleteError)
      await expect(recovery).rejects.toHaveProperty('cause', failure)
    } else {
      await expect(recovery).rejects.toBe(failure)
    }

    expect(await readFile(join(layout.importDirectory, 'staged', 'document.json'), 'utf8')).toBe('new document')
  })

  it('recognizes every document file and names the folder in local time', () => {
    for (const name of ['document.json', 'document.json.tmp', 'document.json.bak', 'document.12.json']) {
      expect(isDocumentFileName(name)).toBe(true)
    }
    for (const name of [
      'appearance.json',
      'document.json.tmp.old',
      'document.x.json',
      'attachments',
      'old-document.json',
    ]) {
      expect(isDocumentFileName(name)).toBe(false)
    }
    expect(replacedFolderName(NOW)).toBe(FOLDER)
  })

  it('moves every previous document file and image into Replaced Notes and keeps preferences', async () => {
    const layout = await userData()
    await seedOldNotes(layout)
    const before = {
      document: (await stat(join(layout.dataDirectory, 'document.json'))).ino,
      attachments: (await stat(join(layout.dataDirectory, 'attachments'))).ino,
    }
    const staged = await stage(layout)

    const folder = await commitReplacement(nodeReplacementFileSystem, layout, staged, NOW)

    expect(folder).toBe(join(layout.replacedNotesDirectory, FOLDER))
    expect(await sortedEntries(folder!)).toEqual([
      'attachments',
      'document.3.json',
      'document.4.json',
      'document.json',
      'document.json.bak',
      'document.json.tmp',
    ])
    expect(await readFile(join(folder!, 'attachments', 'old.png'), 'utf8')).toBe('old image')
    // Moved, not copied: the same files now live in the folder.
    expect((await stat(join(folder!, 'document.json'))).ino).toBe(before.document)
    expect((await stat(join(folder!, 'attachments'))).ino).toBe(before.attachments)
    expect(await sortedEntries(layout.dataDirectory)).toEqual([
      'appearance.json',
      'attachments',
      'document.json',
      'window-bounds.json',
    ])
    expect(await readFile(join(layout.dataDirectory, 'document.json'), 'utf8')).toBe('new document')
    expect(await sortedEntries(join(layout.dataDirectory, 'attachments'))).toEqual(['new.png'])
    expect(await readFile(join(layout.dataDirectory, 'appearance.json'), 'utf8')).toBe('"dark"')
    expect(await readFile(join(layout.dataDirectory, 'window-bounds.json'), 'utf8')).toBe('{"width":800}')
    expect(await readdir(layout.importDirectory)).toEqual([])
  })

  it('adds a number when a Replaced Notes folder of that time exists', async () => {
    const layout = await userData()

    await mkdir(join(layout.replacedNotesDirectory, FOLDER), { recursive: true })
    await mkdir(join(layout.replacedNotesDirectory, `${FOLDER} 2`))
    await seedOldNotes(layout)

    const folder = await commitReplacement(nodeReplacementFileSystem, layout, await stage(layout), NOW)

    expect(folder).toBe(join(layout.replacedNotesDirectory, `${FOLDER} 3`))
    expect(await readdir(join(layout.replacedNotesDirectory, FOLDER))).toEqual([])
  })

  it('creates no folder when there were no previous notes', async () => {
    const layout = await userData()

    const folder = await commitReplacement(nodeReplacementFileSystem, layout, await stage(layout), NOW)

    expect(folder).toBeNull()
    await expect(stat(layout.replacedNotesDirectory)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await sortedEntries(join(layout.dataDirectory, 'attachments'))).toEqual(['new.png'])
  })

  it('replaces the notes of a new profile that has no data directory yet', async () => {
    const layout = await userData()

    await rm(layout.dataDirectory, { recursive: true })

    const folder = await commitReplacement(nodeReplacementFileSystem, layout, await stage(layout), NOW)

    expect(folder).toBeNull()
    expect(await sortedEntries(layout.dataDirectory)).toEqual(['attachments', 'document.json'])
  })

  it('keeps images that no document file references in the Replaced Notes folder', async () => {
    const layout = await userData()

    await writeFile(join(layout.dataDirectory, 'attachments', 'orphan.png'), 'orphan')

    const folder = await commitReplacement(nodeReplacementFileSystem, layout, await stage(layout), NOW)

    expect(await readFile(join(folder!, 'attachments', 'orphan.png'), 'utf8')).toBe('orphan')
  })

  // @requirement PRODUCT.md §25.4
  it.each(['document.json', 'attachments'])('refuses staging without %s and changes nothing', async (missing) => {
    const layout = await userData()
    await seedOldNotes(layout)
    const partial = join(layout.importDirectory, 'partial')
    await mkdir(partial, { recursive: true })
    if (missing === 'document.json') await mkdir(join(partial, 'attachments'))
    else await writeFile(join(partial, 'document.json'), 'new document')

    const replacement = commitReplacement(nodeReplacementFileSystem, layout, 'partial', NOW)

    await expect(replacement).rejects.toThrow('The prepared notes are incomplete.')
    expect(await readFile(join(layout.dataDirectory, 'document.json'), 'utf8')).toBe('old document.json')
    expect(await readFile(join(layout.dataDirectory, 'attachments', 'old.png'), 'utf8')).toBe('old image')
    expect(await sortedEntries(layout.importDirectory)).toEqual(['partial'])
  })

  it('leaves the notes and staging unchanged when the journal cannot be written', async () => {
    const layout = await userData()
    await seedOldNotes(layout)
    const staged = await stage(layout)
    const failing: ReplacementFileSystem = {
      ...nodeReplacementFileSystem,
      async rename(from, to) {
        if (from.endsWith('commit.json.tmp')) throw new Error('disk full')
        await nodeReplacementFileSystem.rename(from, to)
      },
    }

    const failure = await commitReplacement(failing, layout, staged, NOW).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(Error)
    expect(failure).not.toBeInstanceOf(ReplacementIncompleteError)
    expect(await sortedEntries(layout.importDirectory)).toEqual(['staged'])
    expect(await readFile(join(layout.dataDirectory, 'document.json'), 'utf8')).toBe('old document.json')
  })

  it('reports a failure after the journal as incomplete and completes it on recovery', async () => {
    const layout = await userData()
    await seedOldNotes(layout)
    const staged = await stage(layout)
    const interruption = new Error('interrupted')
    const failing: ReplacementFileSystem = {
      ...nodeReplacementFileSystem,
      async rename(from, to) {
        if (from.endsWith(join('staged', 'document.json'))) throw interruption
        await nodeReplacementFileSystem.rename(from, to)
      },
    }

    await expect(commitReplacement(failing, layout, staged, NOW, 'Tree Notes 2026-10-20.zip')).rejects.toBeInstanceOf(
      ReplacementIncompleteError,
    )

    const failedRecovery = recoverReplacement(failing, layout, new Set())

    await expect(failedRecovery).rejects.toBeInstanceOf(ReplacementIncompleteError)
    await expect(failedRecovery).rejects.toHaveProperty('cause', interruption)
    expect(await sortedEntries(layout.importDirectory)).toEqual(['commit.json', staged])
    expect(await readFile(join(layout.importDirectory, staged, 'document.json'), 'utf8')).toBe('new document')

    const recovery = await recoverReplacement(nodeReplacementFileSystem, layout, new Set())

    // The journal keeps the archive name, so the completed import can still report it.
    expect(recovery).toStrictEqual({
      completed: true,
      replacedFolder: join(layout.replacedNotesDirectory, FOLDER),
      archive: 'Tree Notes 2026-10-20.zip',
    })
    expect(await readFile(join(layout.dataDirectory, 'document.json'), 'utf8')).toBe('new document')
    expect(await readdir(layout.importDirectory)).toEqual([])
  })

  it('keeps imported images when recovery resumes a new profile after their move', async () => {
    const layout = await userData()
    const staged = await stage(layout)
    const interrupted: ReplacementFileSystem = {
      ...nodeReplacementFileSystem,
      async rename(from, to) {
        if (from === join(layout.importDirectory, staged, 'document.json')) throw new Error('interrupted')
        await nodeReplacementFileSystem.rename(from, to)
      },
    }

    await expect(commitReplacement(interrupted, layout, staged, NOW)).rejects.toBeInstanceOf(ReplacementIncompleteError)

    const recovery = await recoverReplacement(nodeReplacementFileSystem, layout, new Set())

    expect(recovery).toEqual({ completed: true, replacedFolder: null })
    expect(await readFile(join(layout.dataDirectory, 'document.json'), 'utf8')).toBe('new document')
    expect(await readFile(join(layout.dataDirectory, 'attachments', 'new.png'), 'utf8')).toBe('new image')
    expect(await readdir(layout.importDirectory)).toEqual([])
  })

  it('removes staging and snapshots that no running operation owns', async () => {
    const layout = await userData()

    await stage(layout, 'abandoned')
    await stage(layout, 'running')
    await writeFile(join(layout.importDirectory, 'commit.json.tmp'), '{')
    await mkdir(join(layout.exportDirectory, 'old-snapshot'), { recursive: true })
    await mkdir(join(layout.exportDirectory, 'current-snapshot'))

    const recovery = await recoverReplacement(
      nodeReplacementFileSystem,
      layout,
      new Set(['running', 'current-snapshot']),
    )

    expect(recovery).toEqual({ completed: false, replacedFolder: null })
    expect(await readdir(layout.importDirectory)).toEqual(['running'])
    expect(await readdir(layout.exportDirectory)).toEqual(['current-snapshot'])
  })

  it('refuses a damaged journal without changing the notes', async () => {
    const layout = await userData()
    await seedOldNotes(layout)

    await stage(layout)
    for (const journal of [
      '{',
      'null',
      '[]',
      'true',
      '7',
      '{}',
      '{"replaced":"x"}',
      '{"staging":7,"replaced":"x"}',
      '{"staging":"staged","replaced":7}',
      '{"staging":".","replaced":"x"}',
      '{"staging":"..","replaced":"x"}',
      '{"staging":"staged","replaced":".."}',
      '{"staging":"staged","replaced":"../escape"}',
      '{"staging":"../data","replaced":"x"}',
      '{"staging":"staged"}',
      '{"staging":"staged","replaced":"x","archive":7}',
    ]) {
      await writeFile(join(layout.importDirectory, 'commit.json'), journal)

      await expect(recoverReplacement(nodeReplacementFileSystem, layout, new Set())).rejects.toThrow(
        'The import journal is damaged.',
      )
      expect(await readFile(join(layout.importDirectory, 'commit.json'), 'utf8')).toBe(journal)
    }

    expect(await readFile(join(layout.dataDirectory, 'document.json'), 'utf8')).toBe('old document.json')
  })
})
