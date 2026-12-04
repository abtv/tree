import fc from 'fast-check'
import { expect, it } from 'vitest'
import { propertyRuns } from '../test/property-runs'
import { calendarDateOf, formatCanonicalDate } from '../domain/calendar-date'
import { agendaDayId, agendaDayOfNode, agendaParentId } from '../domain/document-agenda'
import { isValidLocation, locateNode, type TreeNode } from '../domain/document'
import { EditorStore } from './editor-store'
import type { ReadySnapshot } from './editor-runtime-state'
import { isNodeExpanded } from './expansion-state'

const today = 20000
const date = (day: number) => formatCanonicalDate(calendarDateOf(day))
const note = (id: string, text: string, children: TreeNode[] = []): TreeNode => ({ id, text, children })

async function open() {
  let id = 0
  const store = new EditorStore(
    {
      today: () => today,
      load: async () => ({
        version: 8,
        document: {
          roots: [note('tree', 'Tree', [note('tree-child', 'Tree child')]), note('tree-2', 'Tree two')],
          agendaDays: [
            note(agendaDayId(today), date(today), [note('a', 'A', [note('a1', 'A1')]), note('b', 'B')]),
            note(agendaDayId(today + 2), date(today + 2), [note('c', 'C')]),
            note(agendaDayId(today - 6), date(today - 6), [note('d', 'D')]),
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'tree' },
        view: { expandedIds: [] },
      }),
      save: async () => undefined,
      readClipboard: async () => ({ kind: 'text', text: '' }),
      writeAttachment: async () => undefined,
      cleanupAttachments: async () => undefined,
    },
    () => `n${++id}`,
  )
  await store.initialize()
  return { store, state: () => store.getSnapshot() as ReadySnapshot }
}

const plainCommand = fc.constantFrom(
  'open',
  'close',
  'up',
  'down',
  'skipDown',
  'skipUp',
  'openDay',
  'fold',
  'create',
  'headingChild',
  'repeatChildOpen',
  'openBelow',
  'put',
  'join',
  'dragIntoPrevious',
  'delete',
  'deleteRange',
  'undo',
  'redo',
  'enter',
  'leave',
  'indent',
  'outdent',
  'foldNode',
  'closeAll',
  'reorderUp',
  'hideSearch',
)

const command = fc.oneof(
  { arbitrary: plainCommand, weight: 10 },
  { arbitrary: fc.record({ kind: fc.constant('selectDay'), offset: fc.integer({ min: 0, max: 6 }) }), weight: 1 },
  { arbitrary: fc.record({ kind: fc.constant('search'), pick: fc.nat(40) }), weight: 1 },
  { arbitrary: fc.record({ kind: fc.constant('selectRow'), pick: fc.nat(40) }), weight: 2 },
)

type Command = typeof command extends fc.Arbitrary<infer T> ? T : never

function allIds(nodes: readonly TreeNode[], out: string[] = []): string[] {
  for (const node of nodes) {
    out.push(node.id)
    allIds(node.children, out)
  }
  return out
}

/** Runs one command through the store API in a form the renderer can issue for the current selection. */
function run(store: EditorStore, current: ReadySnapshot, entry: Command, step: number): void {
  const kind = typeof entry === 'string' ? entry : entry.kind
  const notebook = current.agendaNotebook
  const heading = notebook?.headingSelected ?? false
  const selected = current.location.selectedNodeId
  const onRow = !heading && selected !== current.location.currentParentId
  if (kind === 'open') store.openAgenda()
  else if (kind === 'close') store.closeAgenda()
  else if (kind === 'up' || kind === 'down') store.moveSelection(kind, 0)
  else if (kind === 'skipDown' || kind === 'skipUp') {
    const direction = kind === 'skipUp' ? 'up' : 'down'
    if (store.skipNotebookHeadings(direction, 9, 0) === 0) store.moveSelection(direction, 0)
  } else if (kind === 'openDay') {
    if (notebook !== undefined) store.selectNotebookDay(notebook.day, 'day')
  } else if (kind === 'fold') {
    if (notebook !== undefined) store.toggleNotebookDay(notebook.day)
  } else if (kind === 'create') store.createSiblingOrFirstChild(0)
  else if (kind === 'headingChild') {
    // Vim `o` on a current-parent or date heading.
    if (notebook === undefined ? selected === current.location.currentParentId : heading) store.createChild()
  } else if (kind === 'repeatChildOpen') {
    // Vim `.` after `o` on a heading repeats the child creation on the selected row.
    if (onRow) store.createChildWithText('r')
  } else if (kind === 'openBelow') {
    if (onRow) store.createSiblingWithText('after', 'r')
  } else if (kind === 'put') {
    if (onRow)
      store.pasteNodeForest(selected, 'after', {
        nodes: [note(`p${step}`, 'Put', [note(`pc${step}`, 'Put child')])],
        sourceIds: [],
      })
  } else if (kind === 'join') {
    if (onRow) store.joinNodes({ count: 2 })
  } else if (kind === 'dragIntoPrevious') {
    const located = locateNode(current.document, selected)
    const previous = located?.siblings[located.index - 1]
    if (onRow && previous !== undefined) store.moveNodeToParent(selected, previous.id, 0)
  } else if (kind === 'delete') store.deleteSelected()
  else if (kind === 'deleteRange') store.deleteSiblingRange(2)
  else if (kind === 'undo') store.undo()
  else if (kind === 'redo') store.redo()
  else if (kind === 'enter') store.enter()
  else if (kind === 'leave') store.leave()
  else if (kind === 'hideSearch') store.hideSearch()
  else if (heading) return
  else if (kind === 'indent' || kind === 'outdent')
    store.shiftNodeVisual(kind === 'indent' ? 'in' : 'out', selected, selected)
  else if (kind === 'foldNode') store.toggleExpansion(selected)
  else if (kind === 'closeAll') store.applyFold('close-all')
  else if (kind === 'reorderUp')
    store.moveSelectedTo(Math.max(0, (locateNode(current.document, selected)?.index ?? 0) - 1))
  else if (typeof entry === 'string') return
  else if (entry.kind === 'selectDay') {
    // A displayed date heading, selected by pointer.
    const sections = store.getNotebookSections()
    if (notebook !== undefined) store.selectNotebookDay(sections[entry.offset % sections.length]!.day)
  } else if (entry.kind === 'search') {
    const ids = [...allIds(current.document.roots), ...allIds(current.document.agendaDays ?? [])]
    store.openSearchResult(ids[entry.pick % ids.length]!)
  } else {
    // Only displayed rows can be selected by pointer or viewport motion.
    const rows =
      notebook === undefined ||
      (notebook.mode === 'day' && current.location.currentParentId !== agendaParentId(current.document, notebook.day))
        ? store.getVisibleRows()
        : store.getNotebookSections().flatMap((section) => section.rows)
    const row = rows[entry.pick % Math.max(1, rows.length)]
    if (row !== undefined) store.selectNode(row.node.id, 0)
  }
}

function expectCoherentAgenda(store: EditorStore, state: ReadySnapshot): void {
  const { document, location } = state
  const notebook = state.agendaNotebook
  expect(isValidLocation(document, location)).toBe(true)
  if (notebook === undefined) {
    expect(agendaDayOfNode(document, location.selectedNodeId)).toBeUndefined()
    return
  }
  expect(store.getNotebookSections().map(({ day }) => day)).toContain(notebook.day)
  if (notebook.returnToWeek !== undefined) expect(notebook.mode).toBe('day')
  const rootId = agendaParentId(document, notebook.day)
  const root = locateNode(document, rootId)
  if (notebook.headingSelected) {
    if (root?.siblings === document.agendaDays)
      expect(location).toEqual({ currentParentId: rootId, selectedNodeId: rootId })
    else expect(agendaDayOfNode(document, location.selectedNodeId)).toBeUndefined()
    return
  }
  expect(agendaDayOfNode(document, location.selectedNodeId)).toBe(notebook.day)
  expect(location.selectedNodeId).not.toBe(rootId)
  if (notebook.mode === 'week') {
    // The week shows each date's notes directly below it, with the selected note unfolded.
    expect(location.currentParentId).toBe(rootId)
    expect(notebook.collapsedDays.has(notebook.day)).toBe(false)
    const ancestors = locateNode(document, location.selectedNodeId)!.ancestors.slice(1)
    for (const ancestor of ancestors) expect(isNodeExpanded(state.expansion, ancestor.id)).toBe(true)
  } else if (location.currentParentId === rootId) expect(notebook.focusedCollapsed === true).toBe(false)
  else expect(agendaDayOfNode(document, location.currentParentId!)).toBe(notebook.day)
}

// @requirement PRODUCT.md §23.3
// @requirement PRODUCT.md §23.4
// @requirement PRODUCT.md §23.13
// @requirement PRODUCT.md §23.15
it('keeps the Agenda presentation coherent with the selected location across command sequences', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(command, { minLength: 10, maxLength: 40, size: 'max' }), async (commands) => {
      const { store, state } = await open()
      for (const [step, entry] of commands.entries()) {
        run(store, state(), entry, step)
        expectCoherentAgenda(store, state())
      }
      await store.flushPersistence()
    }),
    { numRuns: propertyRuns(500) },
  )
}, 60000)
