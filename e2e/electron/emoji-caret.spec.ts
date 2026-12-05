// @editing-modes: both
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Locator } from '@playwright/test'
import {
  agendaDay,
  attachmentPath,
  clickApplicationMenuItem,
  describeForEachEditingMode,
  expect,
  launchTree,
  seedDocument,
  setAgendaToday,
  setCursor,
  test,
} from './fixtures'

describeForEachEditingMode('Emoji caret movement', ({ mode }) => {
  if (mode === 'vim') {
    // The image caret renders a real attachment file through the Electron attachment boundary.
    // @requirement PRODUCT.md §4.3
    test(
      'returns from an attached image to a whole final emoji and applies the remaining count',
      { tag: '@boundary' },
      async ({ userDataDir }) => {
        const text = 'A🚀👩‍💻'
        seedDocument(userDataDir, {
          document: { roots: [{ id: 'n', text, attachment: { id: 'image', mimeType: 'image/png' }, children: [] }] },
          location: { currentParentId: null, selectedNodeId: 'n' },
        })
        const path = attachmentPath(userDataDir, 'image')

        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(
          path,
          Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
            'base64',
          ),
        )
        const { window } = await launchTree(userDataDir)
        const input = window.getByRole('textbox', { name: 'Node 1', exact: true })
        const selection = async () =>
          input.evaluate((element) => {
            const input = element as HTMLTextAreaElement
            return { start: input.selectionStart, end: input.selectionEnd }
          })

        await window.keyboard.press('Escape')
        await window.keyboard.press('0')
        await window.keyboard.type('99')
        await window.keyboard.press('l')

        await expect(input).toHaveClass(/node-input-image-caret/)

        await window.keyboard.press('h')

        await expect(input).not.toHaveClass(/node-input-image-caret/)
        await expect.poll(selection).toEqual({ start: 3, end: 8 })

        await window.keyboard.press('l')

        await expect(input).toHaveClass(/node-input-image-caret/)

        await window.keyboard.press('2')
        await window.keyboard.press('h')

        await expect.poll(selection).toEqual({ start: 1, end: 3 })

        await window.keyboard.press('i')
        await window.keyboard.type('!')

        await expect(input).toHaveValue('A!🚀👩‍💻')
      },
    )
  }

  if (mode === 'standard') {
    // Native arrows cross whole emoji in each editor. Vim Insert uses the same native arrows; emoji-caret.browser.test.tsx
    // owns the Vim Normal and Visual steps in the plain and rich editors, whose bindings Agenda editors share.
    // @requirement PRODUCT.md §4.3
    // @requirement PRODUCT.md §20.12
    test('crosses each whole emoji with one horizontal step in plain, rich and Agenda editors', async ({
      userDataDir,
    }) => {
      const emojis = ['🚀', '👩‍💻', '👍🏽', '🇬🇧']
      const plainPrefix = 'A'
      const richPrefix = '2026-10-08 A'
      seedDocument(userDataDir, {
        version: 8,
        document: {
          roots: [
            { id: 'plain', text: `${plainPrefix}${emojis.join('B')}Z`, children: [] },
            { id: 'rich', text: `${richPrefix}${emojis.join('B')}Z`, children: [] },
          ],
          agendaDays: [
            agendaDay('2026-10-08', [{ id: 'agenda-rich', text: `${richPrefix}${emojis.join('B')}Z`, children: [] }]),
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'plain' },
      })
      const { app, window } = await launchTree(userDataDir)
      const cross = async (input: Locator, prefix: string): Promise<void> => {
        const selection = async (): Promise<{ start: number; end: number }> =>
          input.evaluate((element) => {
            if (element instanceof HTMLTextAreaElement)
              return { start: element.selectionStart, end: element.selectionEnd }
            const range = getSelection()!.getRangeAt(0)
            const before = document.createRange()
            before.selectNodeContents(element)
            before.setEnd(range.startContainer, range.startOffset)
            const start = before.toString().length
            return { start, end: start + range.toString().length }
          })
        let start = prefix.length
        for (const emoji of emojis) {
          await setCursor(input, start)
          await window.keyboard.press('ArrowRight')

          await expect.poll(selection).toEqual({ start: start + emoji.length, end: start + emoji.length })

          await window.keyboard.press('ArrowLeft')

          await expect.poll(selection).toEqual({ start, end: start })

          await window.keyboard.press('Shift+ArrowRight')

          await expect.poll(selection).toEqual({ start, end: start + emoji.length })

          start += emoji.length + 1
        }

        await expect(input).toBeFocused()
      }

      await setAgendaToday(window)
      const plain = window.getByRole('textbox', { name: 'Node 1', exact: true })
      const rich = window.getByRole('textbox', { name: 'Node 2', exact: true })

      expect(await plain.evaluate((element) => element instanceof HTMLTextAreaElement)).toBe(true)
      expect(await rich.evaluate((element) => (element as HTMLElement).isContentEditable)).toBe(true)

      await cross(plain, plainPrefix)
      // Select the rich node first, as the Agenda row below is selected, so its focus projection finishes before the
      // caret is placed.
      await rich.click()

      await expect(rich).toBeFocused()

      await cross(rich, richPrefix)

      await clickApplicationMenuItem(app, 'View', 'Agenda')
      const agenda = window.locator('[data-node-id="agenda-rich"] .node-input')
      await agenda.click()

      await cross(agenda, richPrefix)
    })
  }
})
