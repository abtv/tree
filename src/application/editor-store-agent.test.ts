import { afterEach, describe, expect, it, vi } from 'vitest'
import { EditorStore, type EditorServices } from './editor-store'
import { isNodeExpanded } from './expansion-state'
import type { AgentAnswer } from '../shared/ipc'
import type { Location } from '../domain/document'

afterEach(() => vi.useRealTimers())

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(error: unknown): void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

/** Five lists: the top level and one child list under each of four roots. */
const roots = [
  { id: 'alpha', text: '  Alpha question  ', children: [{ id: 'alpha-child', text: 'Alpha child', children: [] }] },
  { id: 'beta', text: 'Beta', children: [{ id: 'beta-child', text: 'Beta child', children: [] }] },
  { id: 'gamma', text: 'Gamma', children: [{ id: 'gamma-child', text: 'Gamma child', children: [] }] },
  { id: 'delta', text: 'Delta', children: [{ id: 'delta-child', text: 'Delta child', children: [] }] },
  { id: 'blank', text: '   ', children: [] },
]

async function setup({
  enabled = true,
  withAgent = true,
  location = { currentParentId: null, selectedNodeId: 'alpha' },
  only,
}: {
  enabled?: boolean
  withAgent?: boolean
  location?: Location
  /** Keeps just these agent services, as a platform that offers only some of them does. */
  only?: readonly ('askAgent' | 'isAgentEnabled')[]
} = {}) {
  vi.useFakeTimers()
  let id = 0
  let progress: ((conversation: string, activity: string) => void) | undefined
  const pending = new Map<string, Deferred<AgentAnswer>>()
  const askAgent = vi.fn((_prompt: string, conversation: string) => {
    const answer = deferred<AgentAnswer>()
    pending.set(conversation, answer)
    return answer.promise
  })
  const cancelAgent = vi.fn(async (conversation: string) => {
    pending.get(conversation)?.reject(new Error('The request was canceled.'))
  })
  const partial: Partial<EditorServices> = {
    ...(only?.includes('askAgent') === true && { askAgent }),
    ...(only?.includes('isAgentEnabled') === true && { isAgentEnabled: () => true }),
  }
  const agent: Partial<EditorServices> =
    only !== undefined
      ? partial
      : withAgent
        ? {
            askAgent,
            cancelAgent,
            isAgentEnabled: () => enabled,
            now: () => 5000,
            onAgentProgress: (listener) => {
              progress = listener
              return () => (progress = undefined)
            },
          }
        : {}
  const store = new EditorStore(
    {
      ...agent,
      load: async () => ({
        version: 7,
        view: { expandedIds: [] },
        document: { roots, keywords: ['Gamma'] },
        location,
      }),
      save: async () => undefined,
      readClipboard: async () => ({ kind: 'text', text: '' }),
      writeAttachment: async () => undefined,
      cleanupAttachments: async () => undefined,
    },
    () => `new-${id++}`,
  )
  await store.initialize()
  const answer = (conversation: string) => pending.get(conversation)!
  const report = (conversation: string, activity: string) => progress?.(conversation, activity)
  return { store, askAgent, cancelAgent, answer, report }
}

function ready(store: EditorStore) {
  const state = store.getSnapshot()
  if (state.status !== 'ready') throw new Error('Expected ready')
  return state
}

function tabId(store: EditorStore, index = 0): number {
  return store.getWorkspaceTabs().tabs[index]!.id
}

function rootTexts(store: EditorStore): string[] {
  return ready(store).document.roots.map((node) => node.text)
}

describe('Claude answers in the editor store', () => {
  // @requirement PRODUCT.md §28.2
  it('inserts the answer after the question as one undo step and keeps the selection', async () => {
    const f = await setup()
    const before = ready(f.store)

    const asking = f.store.evaluateWithAgent('alpha')
    f.answer('top-level').resolve({ text: 'Summary\n- Point\n  - Detail\nClosing' })
    await asking

    const state = ready(f.store)
    expect(f.askAgent).toHaveBeenCalledWith('Alpha question', 'top-level')
    expect(rootTexts(f.store)).toEqual(['  Alpha question  ', 'Summary', 'Closing', 'Beta', 'Gamma', 'Delta', '   '])
    const summary = state.document.roots[1]!
    expect(summary.children.map((node) => node.text)).toEqual(['Point'])
    expect(summary.children[0]!.children.map((node) => node.text)).toEqual(['Detail'])
    expect(isNodeExpanded(state.expansion, summary.id)).toBe(true)
    expect(isNodeExpanded(state.expansion, summary.children[0]!.id)).toBe(true)
    // Only the answer's own lists open: not its leaves, nor the lists after the answer.
    expect(state.expansion.expandedIds.has(summary.children[0]!.children[0]!.id)).toBe(false)
    expect(state.expansion.expandedIds.has(state.document.roots[2]!.id)).toBe(false)
    expect(isNodeExpanded(state.expansion, 'beta')).toBe(false)
    expect(state.agentNotices).toBeUndefined()
    expect(state.location).toEqual(before.location)
    expect({ nodeId: state.focus.nodeId, cursor: state.focus.cursor }).toEqual({
      nodeId: before.focus.nodeId,
      cursor: before.focus.cursor,
    })
    expect(state.agentRequests).toBeUndefined()

    f.store.undo()

    expect(rootTexts(f.store)).toEqual(['  Alpha question  ', 'Beta', 'Gamma', 'Delta', '   '])
  })

  // @requirement PRODUCT.md §28.3
  it('records the pending request with its tab and start time and follows the reported activity', async () => {
    const f = await setup()
    const published = vi.fn(() => ready(f.store).agentRequests)
    f.store.subscribe(published)

    void f.store.evaluateWithAgent('alpha-child')
    f.report('alpha', 'WebSearch: weather')
    f.report('other-list', 'thinking')

    expect(published).toHaveLastReturnedWith([expect.objectContaining({ activity: 'WebSearch: weather' })])
    expect(ready(f.store).agentRequests).toEqual([
      {
        conversation: 'alpha',
        nodeId: 'alpha-child',
        tabId: tabId(f.store),
        startedAt: 5000,
        activity: 'WebSearch: weather',
      },
    ])
  })

  // @requirement PRODUCT.md §28.1
  it('does not start a question while editing is locked', async () => {
    const f = await setup()
    vi.spyOn(f.store, 'isPersistenceLocked').mockReturnValue(true)

    await f.store.evaluateWithAgent('alpha')

    expect(f.store.canAskAgent()).toBe(false)
    expect(f.askAgent).not.toHaveBeenCalled()
    expect(ready(f.store).agentRequests).toBeUndefined()
  })

  // @requirement PRODUCT.md §28.2
  it('discards an answer arriving after the editor has sealed writes for quit', async () => {
    const f = await setup()
    const before = ready(f.store).document
    const asking = f.store.evaluateWithAgent('alpha')
    const quit = new AbortController()
    await f.store.flushPersistence({ sealEditsUntil: quit.signal })

    f.answer('top-level').resolve({ text: 'Late', usage: { inputTokens: 10, outputTokens: 2, deniedTools: 0 } })
    await asking

    expect(ready(f.store).document).toBe(before)
    expect(ready(f.store).agentRequests).toBeUndefined()
    expect(ready(f.store).agentNotices).toBeUndefined()
    quit.abort()
  })

  // @requirement PRODUCT.md §28.5
  it('shows the usage of an answer for fifteen seconds', async () => {
    const f = await setup()

    const asking = f.store.evaluateWithAgent('beta-child')
    f.answer('beta').resolve({ text: 'Done', usage: { inputTokens: 10, outputTokens: 2, deniedTools: 0 } })
    await asking

    expect(ready(f.store).agentNotices).toEqual({ [tabId(f.store)]: '10 in / 2 out' })

    await vi.advanceTimersByTimeAsync(14_999)
    expect(ready(f.store).agentNotices).toEqual({ [tabId(f.store)]: '10 in / 2 out' })

    await vi.advanceTimersByTimeAsync(1)
    expect(ready(f.store).agentNotices).toBeUndefined()
  })

  // @requirement PRODUCT.md §28
  it.each([
    ['the setting is off', { enabled: false }, 'alpha'],
    ['the platform has no agent', { withAgent: false }, 'alpha'],
    ['the node has only whitespace', {}, 'blank'],
  ])('sends nothing when %s', async (_name, options, nodeId) => {
    const f = await setup(options)
    const before = ready(f.store)

    await f.store.evaluateWithAgent(nodeId)

    expect(f.askAgent).not.toHaveBeenCalled()
    expect(f.store.canAskAgent()).toBe(nodeId === 'blank')
    expect(ready(f.store).document).toBe(before.document)
    expect(ready(f.store).agentRequests).toBeUndefined()
    expect(ready(f.store).agentNotices).toBeUndefined()
  })

  // @requirement PRODUCT.md §28.1
  it('sends nothing from the current-parent heading, whose own list is not displayed', async () => {
    const f = await setup({ location: { currentParentId: 'alpha', selectedNodeId: 'alpha-child' } })
    const before = ready(f.store)

    await f.store.evaluateWithAgent('alpha')

    expect(f.askAgent).not.toHaveBeenCalled()
    expect(ready(f.store).document).toBe(before.document)
    expect(ready(f.store).agentRequests).toBeUndefined()
  })

  // @requirement PRODUCT.md §28.3
  it('answers one question at a time in a list and says so for fifteen seconds', async () => {
    const f = await setup()
    void f.store.evaluateWithAgent('alpha')
    const published = vi.fn(() => ready(f.store).agentNotices)
    f.store.subscribe(published)

    await f.store.evaluateWithAgent('beta')

    expect(f.askAgent).toHaveBeenCalledOnce()
    expect(published).toHaveLastReturnedWith({ [tabId(f.store)]: 'Claude is still answering in this list.' })
    expect(ready(f.store).agentNotices).toEqual({ [tabId(f.store)]: 'Claude is still answering in this list.' })

    await vi.advanceTimersByTimeAsync(15_000)
    expect(ready(f.store).agentNotices).toBeUndefined()
  })

  // @requirement PRODUCT.md §28.3
  it('runs at most four requests in the application', async () => {
    const f = await setup()
    for (const nodeId of ['alpha', 'alpha-child', 'beta-child', 'gamma-child']) void f.store.evaluateWithAgent(nodeId)

    await f.store.evaluateWithAgent('delta-child')

    expect(f.askAgent).toHaveBeenCalledTimes(4)
    expect(ready(f.store).agentRequests).toHaveLength(4)
    expect(ready(f.store).agentNotices).toEqual({ [tabId(f.store)]: 'At most 4 agent requests can run at once.' })

    const finishing = f.store.evaluateWithAgent('alpha')
    f.answer('top-level').resolve({ text: 'Answer' })
    await vi.advanceTimersByTimeAsync(0)
    await finishing
    void f.store.evaluateWithAgent('delta-child')

    expect(f.askAgent).toHaveBeenCalledTimes(5)
    expect(f.askAgent).toHaveBeenLastCalledWith('Delta child', 'delta')
  })

  // @requirement PRODUCT.md §28.3
  it('stops a list request from any node of that list without inserting an answer', async () => {
    const f = await setup()
    const asking = f.store.evaluateWithAgent('alpha')

    f.store.cancelAgentRequest('beta')

    expect(f.cancelAgent).toHaveBeenCalledWith('top-level')
    expect(ready(f.store).agentRequests?.[0]?.activity).toBe('canceling')

    await asking

    expect(rootTexts(f.store)).toEqual(['  Alpha question  ', 'Beta', 'Gamma', 'Delta', '   '])
    expect(ready(f.store).agentRequests).toBeUndefined()
    expect(ready(f.store).agentNotices).toEqual({ [tabId(f.store)]: 'Claude request canceled.' })

    await vi.advanceTimersByTimeAsync(15_000)
    expect(ready(f.store).agentNotices).toBeUndefined()
  })

  // @requirement PRODUCT.md §28.5
  it('keeps showing canceling when an activity that main sent before the cancel arrives after it', async () => {
    const f = await setup()
    f.cancelAgent.mockImplementation(async () => undefined)
    void f.store.evaluateWithAgent('alpha')
    f.store.cancelAgentRequest('alpha')

    f.report('top-level', 'reading tool results')

    expect(ready(f.store).agentRequests?.[0]?.activity).toBe('canceling')
  })

  // @requirement PRODUCT.md §28.3
  it('inserts no answer that main sent before the cancel reached it', async () => {
    const f = await setup()
    f.cancelAgent.mockImplementation(async () => undefined)
    const asking = f.store.evaluateWithAgent('alpha')
    f.store.cancelAgentRequest('alpha')

    f.answer('top-level').resolve({ text: 'Late answer', usage: { inputTokens: 1, outputTokens: 1, deniedTools: 0 } })
    await asking

    expect(rootTexts(f.store)).toEqual(['  Alpha question  ', 'Beta', 'Gamma', 'Delta', '   '])
    expect(ready(f.store).agentRequests).toBeUndefined()
    expect(ready(f.store).agentNotices).toEqual({ [tabId(f.store)]: 'Claude request canceled.' })
  })

  // @requirement PRODUCT.md §28.3
  it('stops the request of a waiting question that moved to another list from the question itself', async () => {
    const f = await setup()
    const asking = f.store.evaluateWithAgent('beta')
    f.store.shiftNodeVisual('in', 'beta', 'beta')

    f.store.cancelAgentRequest('beta')

    expect(f.cancelAgent).toHaveBeenCalledExactlyOnceWith('top-level')
    await asking
    expect(ready(f.store).agentNotices).toEqual({ [tabId(f.store)]: 'Claude request canceled.' })
  })

  it('does nothing when the list has no pending request', async () => {
    const f = await setup()
    void f.store.evaluateWithAgent('alpha-child')

    f.store.cancelAgentRequest('beta')

    expect(f.cancelAgent).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §28
  it.each([['askAgent'], ['isAgentEnabled']] as const)('cannot ask Claude with only %s available', async (service) => {
    const f = await setup({ only: [service] })

    expect(f.store.canAskAgent()).toBe(false)
    await f.store.evaluateWithAgent('alpha')

    expect(f.askAgent).not.toHaveBeenCalled()
  })

  it('asks without progress, clock or cancel services, and then cancels nothing', async () => {
    const f = await setup({ only: ['askAgent', 'isAgentEnabled'] })

    void f.store.evaluateWithAgent('alpha')
    f.store.cancelAgentRequest('alpha')

    expect(ready(f.store).agentRequests).toEqual([
      { conversation: 'top-level', nodeId: 'alpha', tabId: tabId(f.store), startedAt: 0 },
    ])
  })

  it('cancels nothing for a node that the notes do not contain', async () => {
    const f = await setup()
    void f.store.evaluateWithAgent('alpha')

    f.store.cancelAgentRequest('missing')

    expect(f.cancelAgent).not.toHaveBeenCalled()
    expect(ready(f.store).agentRequests).toEqual([
      { conversation: 'top-level', nodeId: 'alpha', tabId: 0, startedAt: 5000 },
    ])
  })

  // @requirement PRODUCT.md §28.3
  it('shows a repeated notice for fifteen seconds from its last appearance', async () => {
    const f = await setup()
    void f.store.evaluateWithAgent('alpha')
    await f.store.evaluateWithAgent('beta')
    await vi.advanceTimersByTimeAsync(13_000)

    await f.store.evaluateWithAgent('beta')
    await vi.advanceTimersByTimeAsync(3000)

    expect(ready(f.store).agentNotices).toEqual({ [tabId(f.store)]: 'Claude is still answering in this list.' })

    await vi.advanceTimersByTimeAsync(12_000)

    expect(ready(f.store).agentNotices).toBeUndefined()
  })

  // @requirement PRODUCT.md §28.5
  it('shows a failure in the tab that asked, not in the active tab', async () => {
    const f = await setup()
    const asking = f.store.evaluateWithAgent('alpha')
    f.store.openWorkspaceTab(0)

    f.answer('top-level').reject(new Error('Claude Code was not found.'))
    await asking

    expect(f.store.getWorkspaceTabs().active).toBe(1)
    expect(ready(f.store).agentNotices).toEqual({ [tabId(f.store, 0)]: 'Claude: Claude Code was not found.' })

    await vi.advanceTimersByTimeAsync(14_999)
    expect(ready(f.store).agentNotices).toBeDefined()

    await vi.advanceTimersByTimeAsync(1)
    expect(ready(f.store).agentNotices).toBeUndefined()
  })

  // @requirement PRODUCT.md §28.2
  it('inserts nothing when the question was deleted before the answer arrived', async () => {
    const f = await setup()
    const asking = f.store.evaluateWithAgent('alpha')
    f.store.deleteSelected()
    const afterDelete = rootTexts(f.store)

    f.answer('top-level').resolve({ text: 'Late answer' })
    await asking

    expect(afterDelete).not.toContain('  Alpha question  ')
    expect(rootTexts(f.store)).toEqual(afterDelete)
    expect(ready(f.store).agentRequests).toBeUndefined()
    expect(ready(f.store).agentNotices).toBeUndefined()
  })

  // @requirement PRODUCT.md §28.2
  it('inserts nothing for an answer without text', async () => {
    const f = await setup()
    const before = ready(f.store)

    const asking = f.store.evaluateWithAgent('alpha')
    f.answer('top-level').resolve({ text: ' \n  ' })
    await asking

    expect(ready(f.store).document).toBe(before.document)
    expect(ready(f.store).agentRequests).toBeUndefined()
  })

  // @requirement PRODUCT.md §28.2
  it('keeps typing after an answer in an undo step of its own', async () => {
    const f = await setup()
    f.store.editText('alpha', 'Question')
    const asking = f.store.evaluateWithAgent('alpha')
    f.answer('top-level').resolve({ text: 'Answer' })
    await asking

    f.store.editText('alpha', 'Question again')
    f.store.undo()

    expect(rootTexts(f.store)).toEqual(['Question', 'Answer', 'Beta', 'Gamma', 'Delta', '   '])

    f.store.undo()

    expect(rootTexts(f.store)).toEqual(['Question', 'Beta', 'Gamma', 'Delta', '   '])
  })

  // @requirement PRODUCT.md §28.3
  it('answers the next question in a list whose earlier request was canceled', async () => {
    const f = await setup()
    const canceled = f.store.evaluateWithAgent('alpha')
    f.store.cancelAgentRequest('alpha')
    await canceled

    const asking = f.store.evaluateWithAgent('beta')
    f.report('top-level', 'thinking')

    expect(ready(f.store).agentRequests?.[0]).toMatchObject({ nodeId: 'beta', activity: 'thinking' })

    f.answer('top-level').resolve({ text: 'Answer' })
    await asking

    expect(rootTexts(f.store)).toEqual(['  Alpha question  ', 'Beta', 'Answer', 'Gamma', 'Delta', '   '])
  })

  // @requirement PRODUCT.md §28.5
  it('reports a cancel that fails and keeps the notice of each tab until its own time ends', async () => {
    const f = await setup()
    f.cancelAgent.mockImplementation(async () => {
      throw new Error('The cancel failed.')
    })
    const first = f.store.evaluateWithAgent('alpha')
    f.store.cancelAgentRequest('alpha')
    await vi.advanceTimersByTimeAsync(0)

    expect(ready(f.store).operationError).toBe('The cancel failed.')

    f.answer('top-level').reject(new Error('Stopped.'))
    await first
    await vi.advanceTimersByTimeAsync(3000)
    f.store.openWorkspaceTab(0)
    void f.store.evaluateWithAgent('beta')
    await f.store.evaluateWithAgent('gamma')
    let published = 0
    f.store.subscribe(() => published++)

    expect(ready(f.store).agentNotices).toEqual({
      [tabId(f.store, 0)]: 'Claude request canceled.',
      [tabId(f.store, 1)]: 'Claude is still answering in this list.',
    })

    await vi.advanceTimersByTimeAsync(12_000)

    expect(ready(f.store).agentNotices).toEqual({ [tabId(f.store, 1)]: 'Claude is still answering in this list.' })
    expect(published).toBe(1)

    await vi.advanceTimersByTimeAsync(3000)

    expect(ready(f.store).agentNotices).toBeUndefined()
    expect(published).toBe(2)
  })
})
