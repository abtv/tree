import ts from 'typescript'
import { expect, expectTypeOf, it } from 'vitest'
import { EditorStore } from './editor-store'
import storeSource from './editor-store.ts?raw'
import generatorSource from './test/editor-store-arbitraries.ts?raw'

it('keeps context and ownership mutations outside the consumer interfaces', () => {
  expectTypeOf<keyof EditorStore['search']['session']>().toEqualTypeOf<'getSnapshot'>()
  expectTypeOf<keyof EditorStore['search']>().toEqualTypeOf<
    | 'subscribe'
    | 'onJump'
    | 'getResult'
    | 'begin'
    | 'edit'
    | 'cancelDraft'
    | 'confirm'
    | 'interruptNavigation'
    | 'navigate'
    | 'session'
  >()
})

// These omissions describe the current generator's scope, not claimed property coverage.
const exclusions: Record<string, string> = {
  insertInTextSession:
    'A text insertion through the same editContent path as typing; editor-store.test.ts covers its shared undo step.',
  initialSearchResults: 'Read-only marked, starred and keyword projection has focused ordering and exclusion tests.',
  starTarget: 'Read-only active node guard covered by star command tests.',
  reindexAllImages: 'Hidden recognition has focused deduplication, scale, failure and history coverage.',
  recordAttachmentDimensions:
    'Derived image sizes change no text or structure; focused tests cover batching, history and saving.',
  imageToTextAvailable: 'Read-only platform capability covered by OCR store and preload tests.',
  evaluateWithAgent:
    'An asynchronous external answer inserted as one structural step; editor-store-agent.test.ts covers its limits and insertion.',
  cancelAgentRequest:
    'Stops a pending external request without a document change; editor-store-agent.test.ts covers it.',
  canAskAgent: 'Read-only platform and setting check covered by editor-store-agent.test.ts.',
  disposeSearch: 'Renderer unmount retires search without document changes; editor-search.test.ts covers retirement.',
  openSearchResult: 'Search-result navigation is covered by focused store tests and real popup navigation tests.',
  openKeywordSearchResult: 'Keyword tab routing and lifecycle are covered by workspace-tab store and popup tests.',
  hideSearch:
    'Search-owned folds require an active asynchronous search; editor-search-folds.property.test.ts generates it.',
  hideSearchAtPointer:
    'Closing search on a text click needs an active search; editor-search-folds.property.test.ts generates it.',
  openAgenda: 'Agenda lifecycle is generated in editor-store-agenda.property.test.ts.',
  closeAgenda: 'Agenda lifecycle is generated in editor-store-agenda.property.test.ts.',
  showAgendaTab: 'The Agenda tab lifecycle is generated in editor-store-agenda.property.test.ts.',
  showTreeTab: 'The Agenda tab lifecycle is generated in editor-store-agenda.property.test.ts.',
  selectNotebookDay: 'The Agenda notebook store and renderer suites cover day selection and entering and leaving it.',
  skipNotebookHeadings:
    'Counted navigation batches empty dates; App.agenda-week tests the published focus and stopping at notes.',
  getNotebookSections: 'Read-only calendar projection exercised by the Agenda notebook store and renderer suites.',
  createNotebookChild: 'The Agenda notebook store and Electron suites cover creation from the calendar heading.',
  toggleNotebookDay: 'The weekly and focused fold behavior is covered by the notebook store and both platforms.',
  getVisibleRows: 'Read-only projection used by the generator to choose displayed targets.',
  getRestoredSelectedRowTop: 'Read-only startup viewport metadata.',
  registerSelectedRowTopReader: 'Renderer measurement registration requires a viewport harness.',
  noteViewportChange: 'Scroll persistence accounting is covered by save-scheduler tests.',
  registerPendingEditFinisher: 'Renderer edit lifecycle registration requires an input harness.',
  queueCommandHistoryWrite: 'Panel tests cover ordered preference writes, errors and quit without a document change.',
  interruptPendingClipboardEdits:
    'Starting a renderer draft during cut or paste is exercised in the Electron clipboard suite.',
  flushPersistence: 'Shutdown persistence lifecycle is covered by dedicated persistence tests.',
  reportError: 'Failure injection is covered by error and persistence-lock tests.',
  requestQuitWithoutSavingPrompt: 'Quit prompt lifecycle is covered by dedicated shutdown tests.',
  dismissQuitWithoutSavingPrompt: 'Quit prompt lifecycle is covered by dedicated shutdown tests.',
  initialize: 'Startup is performed by the property harness before command generation.',
  editContent: 'Rich-link edits need link-aware generated inputs; the generator currently edits plain text.',
  replaceTextRange: 'Range editing is covered by text and Vim properties; not generated here.',
  replaceTextRanges: 'Multi-range link-preserving edits need range-aware generated inputs.',
  isPersistenceLocked: 'Read-only write gate covered by persistence tests and blocked Vim command tests.',
  deleteLink: 'Link deletion needs link-aware generated documents.',
  copy: 'Clipboard output needs writable clipboard services; this harness only supplies input.',
  copyVimContent:
    'Vim clipboard output is covered by focused application, renderer, and IPC tests; this harness only supplies input.',
  copyVimForest: 'Vim forest export has focused projection and renderer coverage and does not mutate the document.',
  cut: 'Clipboard output needs writable clipboard services; this harness only supplies input.',
  endTextSession: 'History properties call this between commands to separate history entries.',
  markNextTextEditStandalone: 'Text-session grouping is covered by dedicated session tests.',
  setTextSessionHeld: 'Holding the session only removes a pause boundary; dedicated session tests cover it.',
  moveSelectionBoundary: 'Boundary navigation is covered by navigation and Vim properties; not generated here.',
  createSibling: 'Explicit structural opening is covered by Vim properties; this generator uses split.',
  createChild: 'Explicit structural opening is covered by Vim properties; this generator uses split.',
  createSiblingWithText: 'Structural repeat with supplied text is covered by Vim tests; not generated here.',
  createChildWithText: 'Structural repeat with supplied text is covered by Vim tests; not generated here.',
  deleteSiblingRange: 'Counted subtree deletion needs generated sibling spans; covered by dedicated store tests.',
  pasteSubtree: 'Node-register paste needs generated subtree/register state; clipboard paste is generated instead.',
  pasteNodeForest: 'Forest-register paste needs generated forest/register state.',
  applyNodeVisual: 'Whole-node Visual commands need generated selection spans and register state.',
  canShiftNodeVisualOutWithinCurrentParent:
    'Read-only Tab shortcut boundary check is covered by focused store, property, and renderer tests.',
  moveSelectedTo: 'Convenience wrapper around moveNodeTo, which the generator drives directly.',
  searchResultCapacity: 'Read-only node count is covered by node-count tests and the Search counter E2E.',
  navigateToRoot:
    'Leader E2E covers the view transitions; editor-store-keywords tests cover the root caret and deleted origin.',
  searchAll: 'Cancellable read-only search is covered by node-search, store nonmutation and popup lifecycle tests.',
  searchOrigin: 'Read-only origin projection is covered by editor-search tests; it does not change state.',
  keywordMatcher: 'Read-only recognizer of the document keyword list; keywords.test.ts covers recognition.',
  keywordRanges: 'Read-only occurrence lookup for Search titles; keyword store tests cover link and label cases.',
  pathKeywordRanges: 'Read-only occurrence lookup for Search paths; keyword store tests cover link and label cases.',
  keywordOccurrence: 'Read-only occurrence lookup at a caret; keyword store tests cover it.',
  getKeywordViewNodes: 'Read-only projection of the keyword view rows, which getVisibleRows already exposes.',
  foldHidesRow: 'Read-only fold query; keyword store tests cover view folds and App collapse tests cover Tree folds.',
}

it('accounts for every public EditorStore prototype method in the command generator or exclusions', () => {
  const source = ts.createSourceFile('editor-store.ts', storeSource, ts.ScriptTarget.Latest, true)
  const declaration = source.statements.find(
    (statement): statement is ts.ClassDeclaration =>
      ts.isClassDeclaration(statement) && statement.name?.text === 'EditorStore',
  )!
  // TypeScript private methods also exist on the runtime prototype. Exclude them using their declarations.
  const privateMethods = new Set(
    declaration.members
      .filter(
        (member) =>
          ts.isMethodDeclaration(member) &&
          ts.getModifiers(member)?.some((modifier) => modifier.kind === ts.SyntaxKind.PrivateKeyword),
      )
      .map((member) => member.name!.getText(source)),
  )
  const methods = Object.getOwnPropertyNames(EditorStore.prototype).filter(
    (name) => name !== 'constructor' && !privateMethods.has(name),
  )
  const generator = ts.createSourceFile('editor-store-arbitraries.ts', generatorSource, ts.ScriptTarget.Latest, true)
  const apply = generator.statements.find(
    (statement): statement is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(statement) && statement.name?.text === 'applyCommand',
  )!
  const driven = new Set<string>()
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.expression.getText(generator) === 'store'
    ) {
      driven.add(node.expression.name.text)
    }
    ts.forEachChild(node, visit)
  }

  visit(apply)
  // A read is not a generated command, even when applyCommand uses it to choose a target.
  driven.delete('getSnapshot')
  driven.delete('getVisibleRows')

  expect(
    methods.filter((name) => !driven.has(name) && !exclusions[name]),
    'Public methods missing from generator or exclusions',
  ).toEqual([])
  expect(
    Object.keys(exclusions).filter((name) => !methods.includes(name)),
    'Stale exclusions',
  ).toEqual([])
  expect(
    Object.keys(exclusions).filter((name) => driven.has(name)),
    'Generated commands must not remain excluded',
  ).toEqual([])
  expect(Object.values(exclusions).every((reason) => reason.trim().length > 0)).toBe(true)
})
