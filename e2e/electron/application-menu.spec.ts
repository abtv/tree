// @editing-modes: both
import {
  describeForEachEditingMode,
  expect,
  launchTree,
  seedDocument,
  setAgendaToday,
  setCursor,
  showView,
  test,
} from './fixtures'

function seed(userDataDir: string): void {
  seedDocument(userDataDir, {
    document: { roots: [{ id: 'note', text: 'alpha 2026-10-14', children: [] }] },
    location: { currentParentId: null, selectedNodeId: 'note' },
  })
}

// The native View menu has no view items; the command panel switches views. Both modes restore the origin caret,
// and Vim also finishes a Replace session.
describeForEachEditingMode('View commands', ({ mode }) => {
  // @requirement PRODUCT.md §20.2.28
  // @requirement PRODUCT.md §23.1
  test(
    'switches views idempotently, retains the origin caret and keeps working after reload',
    { tag: '@boundary' },
    async ({ userDataDir }) => {
      seed(userDataDir)
      const { app, window } = await launchTree(userDataDir)

      await setAgendaToday(window)
      const editor = window.locator('.node-input').first()
      await editor.focus()

      await setCursor(editor, 3)
      await showView(app, 'tree')

      await expect(editor).toBeFocused()

      await showView(app, 'agenda')

      await expect(window.locator('.agenda-notebook')).toBeVisible()

      await showView(app, 'agenda')

      await expect(window.locator('.agenda-notebook')).toBeVisible()

      await showView(app, 'tree')

      await expect(editor).toBeFocused()
      if (mode === 'vim') await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      expect(
        await editor.evaluate((element) => {
          if (element instanceof HTMLTextAreaElement) return element.selectionStart
          const selection = element.ownerDocument.getSelection()!.getRangeAt(0)
          const range = element.ownerDocument.createRange()
          range.selectNodeContents(element)
          range.setEnd(selection.startContainer, selection.startOffset)
          return range.toString().length
        }),
      ).toBe(3)

      if (mode === 'vim') {
        await window.keyboard.press('Escape')
        await window.keyboard.press('0')
        await window.keyboard.press('R')
        await window.keyboard.type('X')

        await showView(app, 'agenda')

        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

        await showView(app, 'tree')

        await expect(editor).toHaveText('Xlpha 2026-10-14')
        await expect(editor).toBeFocused()
      }

      await window.reload()

      await expect(editor).toBeVisible()

      await showView(app, 'agenda')

      await expect(window.locator('.agenda-notebook')).toBeVisible()

      await showView(app, 'tree')

      await expect(editor).toBeFocused()
    },
  )
})
