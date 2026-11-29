import fc from 'fast-check'
import { expect, it } from 'vitest'
import { propertyRuns } from '../test/property-runs'
import { EditorStore } from './editor-store'
import { allIds, allNodes, createServices, freshIds, isDisplayed } from './test/editor-store-arbitraries'
import { assertDocument, isValidLocation, locateNode, type Document, type TreeNode } from '../domain/document'

// Texts that repeat two keywords and two dates, so keyword views and Agenda days share nodes.
const vocabulary = ['alex', 'bob', 'alex bob', 'x', '2026-10-08 alex', '2026-10-09 bob', '', 'Alex and more']

const kinds = [
  'openAlex',
  'openBob',
  'leave',
  'openAgenda',
  'closeAgenda',
  'undo',
  'redo',
  'edit',
  'delete',
  'sibling',
  'split',
  'toggleFold',
  'closeAll',
  'openAll',
  'selectHeading',
  'createFromHeading',
  'removeKeyword',
  'toggleKeywordAt',
  'enter',
  'up',
  'down',
  'openSearchResult',
  'mark',
  'strike',
  'selectRow',
] as const

const action = fc.record({ kind: fc.constantFrom(...kinds), a: fc.nat({ max: 50 }), b: fc.nat({ max: 50 }) })

function seededDocument(texts: readonly string[]): Document {
  let id = 0
  const leaf = (text: string): TreeNode => ({ id: `n${id++}`, text, children: [] })

  return {
    roots: [
      {
        ...leaf(texts[0]!),
        children: [leaf(texts[1]!), { ...leaf(texts[2]!), children: texts.slice(3, 5).map(leaf) }],
      },
      ...texts.slice(5).map(leaf),
      leaf('tail'),
    ],
    keywords: ['Alex', 'bob'],
  }
}

function apply(store: EditorStore, step: { kind: (typeof kinds)[number]; a: number; b: number }): void {
  const state = store.getSnapshot()
  if (state.status !== 'ready') return
  const nodes = allNodes(state.document)
  const node = nodes[step.a % nodes.length]!

  switch (step.kind) {
    case 'openAlex':
      store.openKeyword('alex', step.b % 5)
      break
    case 'openBob':
      store.openKeyword('bob')
      break
    case 'leave':
      store.leave()
      break
    case 'openAgenda':
      store.openAgenda()
      break
    case 'closeAgenda':
      store.closeAgenda()
      break
    case 'undo':
      store.undo()
      break
    case 'redo':
      store.redo()
      break
    case 'edit':
      store.editText(node.id, vocabulary[step.b % vocabulary.length]!)
      break
    case 'delete':
      store.deleteSelected()
      break
    case 'sibling':
      // The renderer opens no sibling of the current-parent heading, of the keyword heading, or in Agenda.
      if (
        state.location.selectedNodeId !== state.location.currentParentId &&
        state.keywordView?.headingSelected !== true &&
        state.agenda === undefined
      )
        store.createSibling(step.b % 2 === 0 ? 'after' : 'before')
      break
    case 'split':
      store.createSiblingOrFirstChild(step.b % 6)
      break
    case 'toggleFold': {
      const rows = store.getVisibleRows().filter((row) => row.node.children.length > 0)
      if (rows.length > 0) store.toggleExpansion(rows[step.a % rows.length]!.node.id)
      break
    }
    case 'closeAll':
      store.applyFold('close-all')
      break
    case 'openAll':
      store.applyFold('open-all')
      break
    case 'selectHeading':
      store.selectKeywordHeading()
      break
    case 'createFromHeading':
      store.createFromKeywordHeading()
      break
    case 'removeKeyword':
      if (state.keywordView !== undefined) store.toggleKeywordPhrase(state.keywordView.label)
      break
    case 'toggleKeywordAt': {
      const caret = step.b % (node.text.length + 1)
      store.toggleKeyword(node.id, caret, caret)
      break
    }
    case 'enter':
      store.enter()
      break
    case 'up':
      store.moveSelection('up', 0)
      break
    case 'down':
      store.moveSelection('down', 0)
      break
    case 'openSearchResult':
      store.openSearchResult(node.id)
      break
    case 'mark':
      store.toggleMarkNode()
      break
    case 'strike':
      store.toggleStrikethrough(state.location.selectedNodeId, state.location.selectedNodeId)
      break
    case 'selectRow': {
      const rows = store.getVisibleRows()
      if (rows.length > 0 && state.agenda === undefined) store.selectNode(rows[step.a % rows.length]!.node.id, 0)
      break
    }
  }
}

// @requirement PRODUCT.md §20.16.4
// @requirement PRODUCT.md §23.1
it('keeps a keyword view, Agenda and history consistent under any command sequence', async () => {
  const exercised = { view: 0, heading: 0, agendaFromView: 0, historyInView: 0 }

  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.constantFrom(...vocabulary), { minLength: 3, maxLength: 7 }),
      fc.array(action, { minLength: 1, maxLength: 40 }),
      async (texts, actions) => {
        const document = seededDocument(texts)
        const store = new EditorStore(
          createServices(
            {
              version: 7,
              document,
              location: { currentParentId: null, selectedNodeId: document.roots[0]!.id },
              view: { expandedIds: [] },
            },
            () => ({ kind: 'text', text: '' }),
          ),
          freshIds(),
        )
        await store.initialize()

        for (const step of actions) {
          const before = store.getSnapshot()
          if (before.status !== 'ready') throw new Error('The store left the ready state.')

          apply(store, step)

          const after = store.getSnapshot()
          if (after.status !== 'ready') throw new Error('The store left the ready state.')
          const ids = allIds(after.document)
          expect(new Set(ids).size).toBe(ids.length)
          expect(() => assertDocument(after.document)).not.toThrow()
          expect(isValidLocation(after.document, after.location)).toBe(true)
          expect(locateNode(after.document, after.focus.nodeId)).toBeDefined()
          expect(after.operationError).toBeUndefined()
          // Agenda leaves the keyword view; outside Agenda the selection is the heading or a displayed row.
          if (after.agenda !== undefined) expect(after.keywordView).toBeUndefined()
          else expect(isDisplayed(store)).toBe(true)
          if (after.keywordView !== undefined) {
            const rows = store.getVisibleRows().map((row) => row.node.id)
            expect(after.location.currentParentId).toBeNull()
            expect(new Set(rows).size).toBe(rows.length)
          }
          // Leaving the view closes it and returns to the origin while that is still a valid location.
          if (step.kind === 'leave' && before.keywordView !== undefined) {
            const origin = before.keywordView.origin.location
            expect(after.keywordView).toBeUndefined()
            if (isValidLocation(after.document, origin))
              expect(after.location.currentParentId).toBe(origin.currentParentId)
          }

          if (after.keywordView !== undefined) exercised.view++
          if (after.keywordView?.headingSelected === true) exercised.heading++
          if (before.keywordView !== undefined && after.agenda !== undefined) exercised.agendaFromView++
          if (before.keywordView !== undefined && (step.kind === 'undo' || step.kind === 'redo'))
            exercised.historyInView++
        }
      },
    ),
    { numRuns: propertyRuns(500) },
  )

  // The generated sequences must reach the states this property is about.
  expect(exercised.view).toBeGreaterThan(0)
  expect(exercised.heading).toBeGreaterThan(0)
  expect(exercised.agendaFromView).toBeGreaterThan(0)
  expect(exercised.historyInView).toBeGreaterThan(0)
})
