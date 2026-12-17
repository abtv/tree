import type { BrowserWindow, MenuItemConstructorOptions } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import type { EditorContextMenuMenuHost } from './editor-context-menu'
import { showEditorContextMenu } from './editor-context-menu'

function createHarness() {
  let template: MenuItemConstructorOptions[] = []
  let popupCallback: (() => void) | undefined
  const popup = vi.fn(({ callback }: { callback: () => void }) => {
    popupCallback = callback
  })
  const menuHost: EditorContextMenuMenuHost = {
    buildFromTemplate: (value) => {
      template = value
      return {
        popup,
      }
    },
  }
  const window = {} as BrowserWindow
  const click = (label: string) => {
    const item = template.find((entry) => entry.label === label)
    if (item === undefined || typeof item.click !== 'function') throw new Error(`Missing menu item: ${label}`)
    if (item.enabled === false) throw new Error(`Disabled menu item: ${label}`)
    item.click({} as never, window, {} as never)
  }
  return {
    menuHost,
    window,
    popup,
    click,
    dismiss: () => popupCallback?.(),
    getTemplate: () => template,
    choose: (label: string) => {
      click(label)
      popupCallback?.()
    },
  }
}

// @requirement PRODUCT.md §13.2
describe('editor context menu', () => {
  it.each([
    ['Cut', 'cut'],
    ['Paste', 'paste'],
    ['Select All', 'selectAll'],
  ] as const)('returns %s only after the native menu closes', async (label, command) => {
    const harness = createHarness()
    const result = showEditorContextMenu(harness.menuHost, harness.window, {
      x: 17,
      y: 29,
      canCut: true,
      canCopy: false,
      canPaste: true,
      canSelectAll: true,
    })

    expect(harness.popup).toHaveBeenCalledWith({ window: harness.window, x: 17, y: 29, callback: expect.any(Function) })
    expect(harness.getTemplate().map((item) => item.enabled)).toEqual([true, false, true, true])
    const settled = vi.fn()
    void result.then(settled)

    harness.click(label)
    await Promise.resolve()

    expect(settled).not.toHaveBeenCalled()
    harness.dismiss()

    await expect(result).resolves.toBe(command)
  })

  it('dismisses without an editing command', async () => {
    const harness = createHarness()
    const result = showEditorContextMenu(harness.menuHost, harness.window, {
      x: 0,
      y: 0,
      canCut: true,
      canCopy: true,
      canPaste: true,
      canSelectAll: false,
    })

    harness.dismiss()

    expect(harness.getTemplate().map((item) => item.enabled)).toEqual([true, true, true, false])
    await expect(result).resolves.toBeNull()
  })

  it('offers only editing commands and resolves Copy', async () => {
    const harness = createHarness()
    const promise = showEditorContextMenu(harness.menuHost, harness.window, {
      x: 4,
      y: 8,
      canCut: true,
      canCopy: true,
      canPaste: false,
      canSelectAll: true,
    })

    expect(harness.getTemplate().map((item) => item.label)).toEqual(['Cut', 'Copy', 'Paste', 'Select All'])
    expect(harness.getTemplate().find((item) => item.label === 'Paste')?.enabled).toBe(false)

    harness.choose('Copy')

    await expect(promise).resolves.toBe('copy')
  })
})
