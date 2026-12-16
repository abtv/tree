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

function show(requests: readonly AgentRequestView[]): HTMLElement {
  const container = document.createElement('div')
  document.body.append(container)
  root ??= createRoot(container)
  act(() => root!.render(<AgentStatus requests={requests} />))
  return document.body
}

function request(nodeId: string, startedAt: number, activity?: string): AgentRequestView {
  return { conversation: `list-${nodeId}`, nodeId, startedAt, ...(activity === undefined ? {} : { activity }) }
}

function adoptedRules(): string {
  return document.adoptedStyleSheets.flatMap((sheet) => Array.from(sheet.cssRules, (rule) => rule.cssText)).join('\n')
}

// @requirement PRODUCT.md §28.5
it('shows the newest request with the count, elapsed time and activity', () => {
  const now = Date.now()
  const requests = [
    request('a', now - 90_000, 'thinking'),
    request('b', now - 5000, 'WebSearch: example'),
    request('c', now - 42_000),
  ]

  const page = show(requests)

  expect(page.querySelector('[role="status"]')?.textContent).toMatch(/^Claude \(3\) · 0:4[23] · starting · ⌥⌘P stops$/)
})

// @requirement PRODUCT.md §28.5
it('marks every waiting question until none waits, and then shows no line', () => {
  const requests = [request('a', 0, 'thinking'), request('b"x', 0)]

  show(requests)

  const rules = adoptedRules()
  expect(rules).toContain('.node-row[data-node-id="a"] .node-enter-control::before')
  expect(rules).toContain('.node-row[data-node-id="b\\"x"] .node-enter-control::before')
  expect(rules).toContain('.node-row[data-node-id="a"] .node-focus-marker')

  const page = show([])

  expect(page.querySelector('[role="status"]')).toBeNull()
  expect(adoptedRules()).toBe('')
})
