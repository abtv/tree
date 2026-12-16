import { expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import type { AgentAnswer } from '../shared/ipc'
import { renderApp } from './test/browser-harness'

// The Claude status through the real App, store and stylesheet; constructed style sheets need a real
// browser. editor-store-agent.test.ts owns the request rules and e2e/electron/claude-answers.spec.ts
// the process, IPC and key paths.

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

function bulletShadow(container: HTMLElement, nodeId: string): string {
  const bullet = container.querySelector(`.node-row[data-node-id="${nodeId}"] .node-enter-control`)!
  return getComputedStyle(bullet, '::before').boxShadow
}

// @requirement PRODUCT.md §28.5
it('shows the status and the answer notice, also while Archive is shown', async () => {
  const answer = deferred<AgentAnswer>()
  const { store, container } = await renderApp({
    vimEnabled: false,
    document: {
      roots: [
        { id: 'question', text: 'Question', children: [] },
        { id: 'other', text: 'Other', children: [] },
      ],
    },
    services: {
      askAgent: () => answer.promise,
      isAgentEnabled: () => true,
      now: () => Date.now(),
    },
  })
  const status = () => container.querySelector('.agent-pending')?.textContent
  const notice = () => container.querySelector('.agent-notice')?.textContent

  const asking = store.evaluateWithAgent('question')

  await vi.waitFor(() => expect(status()).toBe('Claude · 0:00 · starting · ⌥⌘P stops'))
  expect(bulletShadow(container, 'question')).toContain('inset')
  expect(bulletShadow(container, 'other')).toBe('none')

  store.openArchive(0)

  await expect.element(page.getByRole('region', { name: 'Archive' })).toBeVisible()
  expect(status()).toBe('Claude · 0:00 · starting · ⌥⌘P stops')

  store.closeArchive()
  answer.resolve({ text: 'Answer', usage: { inputTokens: 10, outputTokens: 2, deniedTools: 0 } })
  await asking

  await vi.waitFor(() => expect(container.textContent).toContain('Answer'))
  await vi.waitFor(() => expect(notice()).toBe('10 in / 2 out'))
  expect(status()).toBeUndefined()
  expect(bulletShadow(container, 'question')).toBe('none')
})

// @requirement PRODUCT.md §28.1
it('claims Cmd+P outside a node editor so the browser does not open Print', async () => {
  const { container } = await renderApp({ vimEnabled: false })
  const statusBar = await vi.waitFor(() => {
    const element = container.querySelector<HTMLElement>('.status-notifications')
    if (element === null) throw new Error('The status bar is not rendered yet')
    return element
  })
  const press = (init: KeyboardEventInit) => {
    const event = new KeyboardEvent('keydown', { key: 'p', bubbles: true, cancelable: true, ...init })
    statusBar.dispatchEvent(event)
    return event.defaultPrevented
  }

  expect(press({ metaKey: true })).toBe(true)
  expect(press({})).toBe(false)
})
