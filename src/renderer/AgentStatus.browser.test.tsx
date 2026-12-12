import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AgentStatus } from './AgentStatus'
import type { AgentRequestView } from '../application/editor-store-types'

// Constructed style sheets need a real browser; jsdom has no `adoptedStyleSheets`.

let root: Root | undefined

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

function show(requests: readonly AgentRequestView[], tabId: number): HTMLElement {
  const container = document.createElement('div')
  document.body.append(container)
  root ??= createRoot(container)
  act(() => root!.render(<AgentStatus requests={requests} tabId={tabId} />))
  return document.body
}

function request(nodeId: string, tabId: number, startedAt: number, activity?: string): AgentRequestView {
  return { conversation: `list-${nodeId}`, nodeId, tabId, startedAt, ...(activity === undefined ? {} : { activity }) }
}

function adoptedRules(): string {
  return document.adoptedStyleSheets.flatMap((sheet) => Array.from(sheet.cssRules, (rule) => rule.cssText)).join('\n')
}

// @requirement PRODUCT.md §28.5
it('shows the newest request of its own tab with the count, elapsed time and activity', () => {
  const now = Date.now()
  const requests = [
    request('a', 1, now - 90_000, 'thinking'),
    request('b', 2, now - 5000, 'WebSearch: example'),
    request('c', 1, now - 42_000),
  ]

  const page = show(requests, 1)

  expect(page.querySelector('[role="status"]')?.textContent).toMatch(/^Claude \(2\) · 0:4[23] · starting · ⌥⌘P stops$/)
})

// @requirement PRODUCT.md §28.5
it('shows no line in a tab without requests but marks every waiting question until none waits', () => {
  const requests = [request('a', 1, 0, 'thinking'), request('b"x', 2, 0)]

  const page = show(requests, 3)

  expect(page.querySelector('[role="status"]')).toBeNull()
  const rules = adoptedRules()
  expect(rules).toContain('.node-row[data-node-id="a"] .node-enter-control::before')
  expect(rules).toContain('.node-row[data-node-id="b\\"x"] .node-enter-control::before')
  expect(rules).toContain('.node-row[data-node-id="a"] .node-focus-marker')

  show([], 3)

  expect(adoptedRules()).toBe('')
})
