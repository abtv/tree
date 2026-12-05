import { expect, it } from 'vitest'
import { EditorStore } from './editor-store'
import type { AgentAnswer } from '../shared/ipc'
import type { TreeNode } from '../domain/document'

// @requirement PRODUCT.md §28.2
// @requirement PRODUCT.md §22.1
it('inserts a long Claude answer into a 100,000-note document within the interactive work budget', async () => {
  const roots: TreeNode[] = Array.from({ length: 1000 }, (_, root) => ({
    id: `root-${root}`,
    text: `Root ${root}`,
    children: Array.from({ length: 99 }, (_, child) => ({ id: `note-${root}-${child}`, text: 'Note', children: [] })),
  }))
  let answer: ((value: AgentAnswer) => void) | undefined
  let id = 0
  const store = new EditorStore(
    {
      askAgent: () => new Promise<AgentAnswer>((resolve) => (answer = resolve)),
      cancelAgent: async () => undefined,
      isAgentEnabled: () => true,
      load: async () => ({
        version: 8,
        view: { expandedIds: [] },
        document: { roots },
        location: { currentParentId: null, selectedNodeId: 'root-0' },
      }),
      save: async () => undefined,
      readClipboard: async () => ({ kind: 'text', text: '' }),
      writeAttachment: async () => undefined,
      cleanupAttachments: async () => undefined,
    },
    () => `answer-${id++}`,
  )
  await store.initialize()
  const lines = 300
  const asking = store.evaluateWithAgent('root-0')

  const start = performance.now()
  answer!({ text: Array.from({ length: lines }, (_, line) => `Paragraph ${line}`).join('\n') })
  await asking
  const elapsed = performance.now() - start
  console.info('PERF claude-answer-insertion', { notes: 100_000, answerLines: lines, elapsedMs: elapsed })

  const state = store.getSnapshot()
  if (state.status !== 'ready') throw new Error('Expected ready')
  expect(state.document.roots).toHaveLength(1000 + lines)
  expect(state.document.roots.slice(1, 3).map((node) => node.text)).toEqual(['Paragraph 0', 'Paragraph 1'])
  // Measured: about 10 ms; one insertion per answer line took 2.7 s.
  expect(elapsed).toBeLessThan(100)
})
