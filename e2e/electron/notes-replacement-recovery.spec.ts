// @editing-modes: independent
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { onePixelPng } from '../../src/electron/main/png-test-utils'
import { closeApp, documentPath, expect, launchTree, node, seedDocument, test } from './fixtures'

// A replacement interrupted after its journal (ADR 0024) must open the imported notes on the next start
// and keep every previous file in the Replaced Notes folder. `notes-replacement.property.test.ts` stops
// recovery at every file operation, and `file-services.test.ts` covers the completed replacement report and
// a damaged imported document; this start runs every recovery move in the real application.

const FOLDER = '2026-10-23 14-05-09'
const OLD_DOCUMENT_FILES = ['document.json', 'document.3.json', 'document.json.bak'] as const

function seedOldNotes(userDataDir: string): void {
  seedDocument(userDataDir, {
    document: { roots: [{ id: 'root', text: 'Previous notes', children: [] }] },
    location: { currentParentId: null, selectedNodeId: 'root' },
  })
  const data = join(userDataDir, 'data')
  const previous = readFileSync(documentPath(userDataDir))
  writeFileSync(join(data, 'document.3.json'), previous)
  writeFileSync(join(data, 'document.json.bak'), previous)
  mkdirSync(join(data, 'attachments'), { recursive: true })
  writeFileSync(join(data, 'attachments', 'old.png'), 'old image')
}

function stageImport(userDataDir: string, document: string): string {
  const staging = join(userDataDir, '.notes-import', 'staged')
  mkdirSync(join(staging, 'attachments'), { recursive: true })
  writeFileSync(join(staging, 'document.json'), document)
  writeFileSync(join(staging, 'attachments', 'new.png'), onePixelPng)
  writeFileSync(
    join(userDataDir, '.notes-import', 'commit.json'),
    JSON.stringify({ staging: 'staged', replaced: FOLDER }),
  )
  return staging
}

const importedDocument = JSON.stringify({
  version: 1,
  document: {
    roots: [
      {
        id: 'imported',
        text: 'Imported notes',
        attachment: { id: 'new', mimeType: 'image/png' },
        children: [],
      },
    ],
  },
  location: { currentParentId: null, selectedNodeId: 'imported' },
})

// @requirement PRODUCT.md §25.4
test.describe('interrupted notes replacement', { tag: '@boundary' }, () => {
  test('completes a replacement interrupted after the journal', async ({ userDataDir }) => {
    seedOldNotes(userDataDir)
    const previous = readFileSync(documentPath(userDataDir), 'utf8')

    stageImport(userDataDir, importedDocument)

    // Recovery focuses the import result panel, so no editing session is needed.
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })

    await expect(node(window, 1)).toHaveValue('Imported notes')

    const result = window.getByRole('complementary', { name: 'Notes activity' })

    await expect(result.getByRole('button', { name: 'OK', exact: true })).toBeFocused()

    await closeApp(app)
    const folder = join(userDataDir, 'Replaced Notes', FOLDER)

    expect(readdirSync(folder).sort()).toEqual(['attachments', ...OLD_DOCUMENT_FILES].sort())
    expect(readFileSync(join(folder, 'document.json'), 'utf8')).toBe(previous)
    expect(readdirSync(join(folder, 'attachments'))).toEqual(['old.png'])

    const data = readdirSync(join(userDataDir, 'data'))

    expect(data.filter((name) => /^document\.(\d+\.json|json\.bak)$/.test(name))).toEqual([])
    expect(readdirSync(join(userDataDir, 'data', 'attachments'))).toEqual(['new.png'])
    expect(readdirSync(join(userDataDir, '.notes-import'))).toEqual([])
  })
})
