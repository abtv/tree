// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installAboutDialog } from './about-dialog'
import { installAgentToolsDialog } from './agent-tools-dialog'

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
    this.querySelector<HTMLButtonElement>('button')!.focus()
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
})
afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

function sections(): [string, string[]][] {
  return [...document.querySelectorAll('.agent-tools-lists h2')].map((heading) => [
    heading.textContent!,
    [...heading.nextElementSibling!.querySelectorAll('li')].map((item) => item.textContent!),
  ])
}

// @requirement PRODUCT.md §28.4
it('lists the allowed and not offered tools as text and leaves out an empty list', () => {
  const tools = installAgentToolsDialog()

  tools.show({ allowed: ['ToolSearch', 'mcp__example__<b>read</b>'], notOffered: ['mcp__example__search'] })

  expect(sections()).toEqual([
    ['Claude may use', ['ToolSearch', 'mcp__example__<b>read</b>']],
    ['Not offered by a connected service now', ['mcp__example__search']],
  ])
  expect(document.querySelector('.agent-tools-lists b')).toBeNull()
  expect(document.querySelector('.agent-tools-note')!.textContent).toBe(
    'Every other tool is denied, including web search, commands and local files.',
  )
  tools.close()

  tools.show({ allowed: ['ToolSearch'], notOffered: [] })

  expect(sections()).toEqual([['Claude may use', ['ToolSearch']]])
})

// @requirement PRODUCT.md §28.4
it('shows the reason instead of the lists when Tree cannot read the tools', () => {
  const tools = installAgentToolsDialog()
  tools.show({ allowed: ['ToolSearch'], notOffered: [] })
  tools.close()

  tools.show({ error: 'Claude Code was not found.' })

  const lists = document.querySelector<HTMLElement>('.agent-tools-lists')!
  expect(lists.hidden).toBe(true)
  expect(lists.childElementCount).toBe(0)
  expect(document.querySelector('.agent-tools-note')!.textContent).toBe('Claude Code was not found.')
})

// @requirement PRODUCT.md §28.4
it('opens at the start of the lists, updates an open dialog and restores focus when closed', () => {
  const input = document.createElement('textarea')
  document.body.append(input)
  input.focus()
  const changed = vi.fn()
  const tools = installAgentToolsDialog(changed)
  const lists = document.querySelector<HTMLElement>('.agent-tools-lists')!

  tools.show({ allowed: ['ToolSearch'], notOffered: [] })
  lists.scrollTop = 40
  tools.show({ allowed: ['ToolSearch', 'mcp__example__read'], notOffered: [] })

  expect(lists.scrollTop).toBe(0)
  expect(sections()).toEqual([['Claude may use', ['ToolSearch', 'mcp__example__read']]])
  expect(document.activeElement).toBe(document.querySelector('#agent-tools-close'))
  document.querySelector<HTMLButtonElement>('#agent-tools-close')!.click()
  expect(document.activeElement).toBe(input)
  expect(changed.mock.calls).toEqual([[true], [false]])
})

// @requirement PRODUCT.md §28.4
it('opens above About Tree and returns focus to it when closed', () => {
  const about = installAboutDialog('Version 1.0.0')
  const tools = installAgentToolsDialog()
  about.show()

  tools.show({ allowed: ['ToolSearch'], notOffered: [] })

  expect(document.querySelector<HTMLDialogElement>('#agent-tools-dialog')!.open).toBe(true)
  tools.close()
  expect(document.querySelector<HTMLDialogElement>('#app-about-dialog')!.open).toBe(true)
  expect(document.activeElement).toBe(document.querySelector('#about-close'))
})

// @requirement PRODUCT.md §28.4
it('stays closed while another modal blocks the editor', () => {
  const blocker = document.createElement('dialog')
  blocker.setAttribute('role', 'alertdialog')
  blocker.open = true
  document.body.append(blocker)
  const changed = vi.fn()
  const tools = installAgentToolsDialog(changed)

  tools.show({ allowed: ['ToolSearch'], notOffered: [] })

  expect(document.querySelector<HTMLDialogElement>('#agent-tools-dialog')!.open).toBe(false)
  expect(changed).not.toHaveBeenCalled()
})
