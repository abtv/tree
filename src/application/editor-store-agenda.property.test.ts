import fc from 'fast-check'
import { expect, it, vi } from 'vitest'
import { propertyRuns } from '../test/property-runs'
import { calendarDateOf, formatCanonicalDate } from '../domain/calendar-date'
import { agendaDayId, agendaDayOfNode } from '../domain/document-agenda'
import type { TreeNode } from '../domain/document'
import { EditorStore, type EditorServices } from './editor-store'
import type { ReadySnapshot } from './editor-runtime-state'

const today = 100
const treeOrigin = { currentParentId: null, selectedNodeId: 'tree' }
const date = (day: number) => formatCanonicalDate(calendarDateOf(day))
const note = (id: string, text: string, children: TreeNode[] = []): TreeNode => ({ id, text, children })
const roots = [note('tree', '1970-04-11 Tree note')]

async function open(agendaDays: TreeNode[], workspaceTabs = false) {
  const save = vi.fn<EditorServices['save']>(async () => undefined)
  let ids = 0
  const store = new EditorStore(
    {
      workspaceTabs,
      today: () => today,
      load: async () => ({
        version: 8,
        document: { roots, agendaDays },
        location: treeOrigin,
        view: { expandedIds: [] },
      }),
      save,
      readClipboard: async () => ({ kind: 'text', text: '' }),
      writeAttachment: async () => undefined,
      cleanupAttachments: async () => undefined,
    },
    () => `created-${ids++}`,
  )
  await store.initialize()
  return { store, save, state: () => store.getSnapshot() as ReadySnapshot }
}

// @requirement PRODUCT.md §23.7
// @requirement PRODUCT.md §23.8
it('round-trips generated date text edits through history without moving a note or changing Tree', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.uniqueArray(fc.integer({ min: 90, max: 115 }), { maxLength: 5 }), { minLength: 1, maxLength: 15 }),
      fc.boolean(),
      async (edits, focused) => {
        const { store, state } = await open([note(agendaDayId(today), date(today), [note('a', 'Agenda note')])])

        store.openAgenda()
        if (focused) store.enter()
        store.selectNode('a', 0)
        const original = state()
        const assertSelection = () => {
          const current = state()
          expect(current.agendaNotebook).toMatchObject({
            origin: { location: treeOrigin },
            day: today,
            mode: focused ? 'day' : 'week',
            headingSelected: false,
          })
          expect(current.location).toEqual({ currentParentId: agendaDayId(today), selectedNodeId: 'a' })
          expect(agendaDayOfNode(current.document, 'a')).toBe(today)
          expect(current.document.roots).toBe(original.document.roots)
        }

        for (const dates of edits) {
          const before = state().document
          store.editText('a', dates.map(date).join(' ') + ' Agenda note')
          store.endTextSession()
          const after = state().document
          assertSelection()
          if (after === before) continue

          store.undo()
          expect(state().document).toBe(before)
          assertSelection()

          store.redo()
          expect(state().document).toBe(after)
          assertSelection()
        }

        await store.flushPersistence()
      },
    ),
    { numRuns: propertyRuns(100) },
  )
})

// @requirement PRODUCT.md §23.3
// @requirement PRODUCT.md §23.5
it('keeps generated weekly folds and selection separate from notes and coalesces saves', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.uniqueArray(fc.integer({ min: 95, max: 105 }), { minLength: 1, maxLength: 11 }),
      fc.array(fc.record({ kind: fc.constantFrom('select', 'fold', 'close', 'open'), target: fc.nat(100) }), {
        maxLength: 50,
      }),
      async (dates, commands) => {
        const { store, save, state } = await open(
          dates.map((day) => note(agendaDayId(day), date(day), [note(`note-${day}`, 'Calendar note')])),
        )
        const original = state()
        const remembered = new Set<number>()
        let foldChanged = false

        store.openAgenda()
        for (const command of commands) {
          if (command.kind === 'open') store.openAgenda()
          else if (command.kind === 'close') store.closeAgenda()
          else {
            const sections = store.getNotebookSections()
            const section = sections[command.target % sections.length]
            if (section !== undefined && command.kind === 'select') store.selectNotebookDay(section.day)
            if (section?.populated && command.kind === 'fold') {
              foldChanged = true
              if (!remembered.delete(section.day)) remembered.add(section.day)
              store.toggleNotebookDay(section.day)
            }
          }

          expect(state().document).toBe(original.document)
          expect(state().expansion).toBe(original.expansion)
          const notebook = state().agendaNotebook
          if (notebook === undefined) continue
          expect(notebook.collapsedDays).toEqual(remembered)
          const sections = store.getNotebookSections()
          expect(sections.some(({ day }) => day === notebook.day)).toBe(true)
          for (const section of sections) {
            const ids = dates.includes(section.day) && !remembered.has(section.day) ? [`note-${section.day}`] : []
            expect(section.rows.map(({ node }) => node.id)).toEqual(ids)
          }
        }
        store.closeAgenda()
        await store.flushPersistence()

        expect(state().location).toEqual(treeOrigin)
        expect(save).toHaveBeenCalledTimes(foldChanged ? 1 : 0)
        if (foldChanged) {
          expect(save.mock.lastCall![0].document).toBe(original.document)
          expect(save.mock.lastCall![0].location).toEqual(treeOrigin)
          expect(new Set(save.mock.lastCall![0].view?.agendaFolds?.days)).toEqual(remembered)
        }
      },
    ),
    { numRuns: propertyRuns(100) },
  )
})

// @requirement PRODUCT.md §23.1
// @requirement PRODUCT.md §27.3
it('keeps at most one workspace tab in Agenda under generated tab, view, Search and history commands', async () => {
  const kinds = [
    'agenda',
    'tree',
    'newTab',
    'switch',
    'close',
    'searchNote',
    'searchTree',
    'create',
    'undo',
    'redo',
  ] as const
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.record({ kind: fc.constantFrom(...kinds), target: fc.nat(20) }), { minLength: 1, maxLength: 40 }),
      async (commands) => {
        const { store, state } = await open([note(agendaDayId(today), date(today), [note('a', 'Agenda note')])], true)
        const showsAgenda = (): boolean[] => {
          const { tabs, active } = store.getWorkspaceTabs()
          return tabs.map(({ place }, index) =>
            index === active ? state().agendaNotebook !== undefined : place?.agendaNotebook !== undefined,
          )
        }

        for (const { kind, target } of commands) {
          const count = store.getWorkspaceTabs().tabs.length
          if (kind === 'agenda') store.showAgendaTab(0)
          else if (kind === 'tree') store.showTreeTab(0)
          else if (kind === 'newTab') store.openWorkspaceTab(0)
          else if (kind === 'switch') store.switchWorkspaceTab(target % count, 0)
          else if (kind === 'close') store.closeWorkspaceTab(target % count)
          else if (kind === 'searchNote') store.openSearchResult('a', { cursor: 0 })
          else if (kind === 'searchTree') store.openSearchResult('tree', { cursor: 0 })
          else if (kind === 'create' && state().agendaNotebook !== undefined) {
            store.selectNotebookDay(today + (target % 7) - 3)
            store.createNotebookChild()
          } else if (kind === 'undo') store.undo()
          else if (kind === 'redo') store.redo()

          expect(showsAgenda().filter(Boolean).length).toBeLessThanOrEqual(1)
          if (kind === 'agenda' || kind === 'searchNote') expect(state().agendaNotebook).toBeDefined()
          if (kind === 'tree' || kind === 'newTab' || kind === 'searchTree')
            expect(state().agendaNotebook).toBeUndefined()
        }
      },
    ),
    { numRuns: propertyRuns(200) },
  )
})
