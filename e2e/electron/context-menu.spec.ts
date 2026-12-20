// @editing-modes: both
import {
  describeForEachEditingMode,
  expect,
  launchTree,
  lockSystemClipboard,
  node,
  seedDocument,
  setCursor,
  test,
  typeInto,
  writeClipboardText,
} from './fixtures'
import type { ElectronApplication } from '@playwright/test'

async function chooseEditorMenuItem(app: ElectronApplication, label: string | null): Promise<void> {
  await app.evaluate(({ Menu }, requestedLabel) => {
    const menuPrototype = Menu.prototype as typeof Menu.prototype & {
      popup: (options: { callback?: () => void }) => void
    }
    menuPrototype.popup = function (options) {
      ;(globalThis as typeof globalThis & { __lastEditorMenuLabels?: (string | undefined)[] }).__lastEditorMenuLabels =
        this.items.map((entry) => entry.label)
      if (requestedLabel !== null) {
        const item = this.items.find((entry) => entry.label === requestedLabel)
        if (item === undefined) throw new Error(`Menu item "${requestedLabel}" was not created.`)
        item.click()
      }
      options?.callback?.()
    }
  }, label)
}

async function lastEditorMenuLabels(app: ElectronApplication): Promise<(string | undefined)[]> {
  return app.evaluate(
    () =>
      (globalThis as typeof globalThis & { __lastEditorMenuLabels?: (string | undefined)[] }).__lastEditorMenuLabels ??
      [],
  )
}

// The context-menu Paste differs between the editing modes, so this case runs in both.
// @requirement PRODUCT.md §13.2
describeForEachEditingMode('editable node context menu', () => {
  test(
    'routes Copy and Paste through the editor store path',
    { tag: ['@boundary', '@native-clipboard'] },
    async ({ userDataDir }) => {
      const { app, window } = await launchTree(userDataDir)

      await lockSystemClipboard()
      const editor = node(window, 1)

      await typeInto(editor, 'Context menu text')
      await window.keyboard.press('Meta+a')
      await chooseEditorMenuItem(app, 'Copy')
      await editor.click({ button: 'right' })

      await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('Context menu text')

      await writeClipboardText(app, 'pasted')
      await editor.press('End')
      await chooseEditorMenuItem(app, 'Paste')
      await editor.click({ button: 'right' })

      await expect(editor).toHaveValue('Context menu textpasted')

      await app.close()
    },
  )
})

// The native menu borrows focus after the browser resolves a point inside a rich editor.
// @requirement PRODUCT.md §13.2
test(
  'dismisses the standard menu with the insertion point in the clicked link',
  { tag: '@boundary' },
  async ({ userDataDir }) => {
    const url = 'https://example.test'
    const text = `See ${url}`
    const links = [{ start: 4, end: text.length, url }]
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'a', text, links, children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'a' },
    })
    const { app, window } = await launchTree(userDataDir, { vimPreference: false })
    const editor = node(window, 1)
    await setCursor(editor, 0)
    await window.keyboard.press('Shift+ArrowRight')
    await expect.poll(() => window.evaluate(() => getSelection()?.toString())).toBe('S')
    await chooseEditorMenuItem(app, null)

    await editor.getByRole('link', { name: url }).click({ button: 'right' })
    await expect.poll(() => lastEditorMenuLabels(app)).toContain('Paste')
    await window.keyboard.type('z')

    const changed = (await editor.textContent())!
    expect(changed.replace('z', '')).toBe(text)
    expect(changed.indexOf('z')).toBeGreaterThan(4)
    expect(changed.indexOf('z')).toBeLessThan(text.length)
    await app.close()
  },
)

// Secondary presses that must not change the document selection are owned by focused tests that assert the prevented
// default and the cleared selection: NodeList.test.tsx (rows and the enter control), node-input-pointer-handlers.test.ts
// and, for editors, use-node-input-bindings.editing-sessions.test.tsx and
// use-node-input-bindings.pointer-selection.test.tsx. The former Electron right-click cases did not detect those fixes
// reverted, in hidden or visible windows.

// The menu label does not pass through an editing-mode divergence, so these tests run once. Each requests the native
// menu from the main process.
// @requirement PRODUCT.md §13.2
test.describe('editable node context menu (mode-independent)', { tag: '@boundary' }, () => {
  test('ends Replace when the native menu selects all text', { tag: '@linux' }, async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'a', text: 'alpha', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'a' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const editor = node(window, 1)
    await window.keyboard.type('0lRZ')
    await chooseEditorMenuItem(app, null)

    await editor.click({ button: 'right' })

    await expect.poll(() => lastEditorMenuLabels(app)).toContain('Select All')
    await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')

    await window.keyboard.type('Q')

    await expect(editor).toHaveValue('aZQha')

    await chooseEditorMenuItem(app, 'Select All')

    await editor.click({ button: 'right' })

    // Replace ends with its edit committed, and Select All selects the whole text in Visual mode.
    await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
    await expect(editor).toBeFocused()
    await expect(editor).toHaveValue('aZQha')
    await expect(editor).toHaveJSProperty('selectionStart', 0)
    await expect(editor).toHaveJSProperty('selectionEnd', 5)
    await window.keyboard.press('Escape')

    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

    // The row cancels secondary pointerdown, so Chromium skips mousedown. Both keys share one draft.
    await window.keyboard.press('Meta+z')
    await expect(editor).toHaveValue('alpha')
  })

  // The three menu commands share one launch: each interrupts Insert on its own row, after an x on that row.
  // @requirement PRODUCT.md §20.2.19
  test(
    'keeps the prior dot change after menu Select All, Cut and Paste interrupt Insert',
    { tag: ['@boundary', '@native-clipboard'] },
    async ({ userDataDir }) => {
      await lockSystemClipboard()
      const commands = ['Select All', 'Cut', 'Paste'] as const
      seedDocument(userDataDir, {
        document: { roots: commands.map((_, index) => ({ id: `row-${index}`, text: 'ABC', children: [] })) },
        location: { currentParentId: null, selectedNodeId: 'row-0' },
      })
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })

      for (const [index, command] of commands.entries()) {
        const editor = node(window, index + 1)
        if (index === 0) await editor.focus()
        else {
          await window.keyboard.press('j')
          await window.keyboard.press('0')
        }

        await expect(editor).toBeFocused()

        await window.keyboard.press('x')
        await window.keyboard.press('i')
        await window.keyboard.type('Z')

        await expect(editor).toHaveValue('ZBC')

        await editor.evaluate((element) => (element as HTMLTextAreaElement).setSelectionRange(0, 1))
        await writeClipboardText(app, 'P')
        await chooseEditorMenuItem(app, command)
        await editor.click({ button: 'right' })

        await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')
        await expect(editor).toHaveValue(command === 'Cut' ? 'BC' : command === 'Paste' ? 'PZBC' : 'ZBC')

        await window.keyboard.press('Escape')
        await setCursor(editor, 0)
        await window.keyboard.press('.')

        await expect(editor).toHaveValue(command === 'Cut' ? 'C' : command === 'Paste' ? 'ZBC' : 'BC')
      }
    },
  )

  test('offers only editing commands for a long selection and keeps it on dismissal', async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir)
    const selection = 'long selection '.repeat(25)
    const editor = node(window, 1)
    await typeInto(editor, selection)
    await window.keyboard.press('Meta+a')
    await app.evaluate(() => {
      globalThis.__treeIpc.wrap('tree:show-editor-context-menu', (original, event, request) => {
        const probe = globalThis as typeof globalThis & { menuFields?: string[] }
        probe.menuFields = Object.keys(request as object).sort()
        return original(event, request)
      })
    })
    await chooseEditorMenuItem(app, null)

    await editor.click({ button: 'right', position: { x: 12, y: 8 } })

    await expect.poll(() => lastEditorMenuLabels(app)).toEqual(['Cut', 'Copy', 'Paste', 'Select All'])
    const fields = await app.evaluate(() => (globalThis as typeof globalThis & { menuFields?: string[] }).menuFields)
    expect(fields).toEqual(['canCopy', 'canCut', 'canPaste', 'canSelectAll', 'x', 'y'])
    expect(await editor.evaluate((input: HTMLTextAreaElement) => input.selectionEnd - input.selectionStart)).toBe(
      selection.length,
    )

    await app.close()
  })
})
