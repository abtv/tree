// @editing-modes: both
import {
  agendaDay,
  clickApplicationMenuItem,
  describeForEachEditingMode,
  expect,
  fireIdleSave,
  launchTree,
  readPersisted,
  seedDocument,
  setAgendaToday,
  setCursor,
  test,
  unlockSystemClipboard,
  writeClipboardText,
} from './fixtures'

function seed(userDataDir: string): void {
  seedDocument(userDataDir, {
    version: 8,
    view: { expandedIds: ['sunday-parent'] },
    document: {
      roots: [{ id: 'tree', text: 'Tree origin', children: [] }],
      agendaDays: [
        agendaDay('2026-10-04', [
          {
            id: 'sunday-parent',
            text: 'Sunday parent',
            children: [{ id: 'sunday-last', text: 'Sunday note 0123456789', children: [] }],
          },
        ]),
        agendaDay('2026-10-05', [{ id: 'monday-first', text: 'Monday note 0123456789', children: [] }]),
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'tree' },
  })
}

describeForEachEditingMode('Agenda date text', ({ mode }) => {
  // @requirement PRODUCT.md §23.4
  // @requirement PRODUCT.md §20.2.9
  test(
    'keeps the horizontal column through a short date at a week edge',
    { tag: '@input' },
    async ({ userDataDir }) => {
      seed(userDataDir)
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
      await setAgendaToday(window)
      await clickApplicationMenuItem(app, 'View', 'Agenda')
      const monday = window.getByRole('textbox', { name: 'Mon Oct 5', exact: true })
      const sundayLast = window.locator('[data-node-id="sunday-last"] .node-input')
      const mondayFirst = window.locator('[data-node-id="monday-first"] .node-input')
      const up = mode === 'vim' ? 'k' : 'ArrowUp'
      const down = mode === 'vim' ? 'j' : 'ArrowDown'

      await monday.focus()
      await window.keyboard.press(up)

      await expect(sundayLast).toBeFocused()
      await expect(monday).toHaveCount(0)
      if (mode === 'vim') {
        await window.keyboard.press('0')
        await window.keyboard.type('16l')
      } else await setCursor(sundayLast, 16)
      await expect(sundayLast).toHaveJSProperty('selectionStart', 16)

      await window.keyboard.press(down)

      await expect(monday).toBeFocused()
      await expect(monday).toHaveJSProperty('selectionStart', mode === 'vim' ? 8 : 9)

      await window.keyboard.press(down)

      await expect(mondayFirst).toBeFocused()
      await expect(mondayFirst).toHaveJSProperty('selectionStart', 16)

      await window.keyboard.press(up)
      await expect(monday).toBeFocused()
      await window.keyboard.press(up)

      await expect(sundayLast).toBeFocused()
      await expect(sundayLast).toHaveJSProperty('selectionStart', 16)

      if (mode === 'vim') {
        await window.keyboard.type('2j')
        await expect(mondayFirst).toBeFocused()
        await window.keyboard.type('3k')
        await expect(window.locator('[data-node-id="sunday-parent"] .node-input')).toBeFocused()
      }
    },
  )

  // @requirement PRODUCT.md §23.9
  // @requirement PRODUCT.md §23.13
  // @requirement PRODUCT.md §20.2.26
  test(
    'copies selected date text without letting editing change the date',
    { tag: '@boundary' },
    async ({ userDataDir }) => {
      seed(userDataDir)
      const original = readPersisted(userDataDir).document
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
      await window.clock.install()
      await setAgendaToday(window)
      await clickApplicationMenuItem(app, 'View', 'Agenda')
      const date = window.getByRole('textbox', { name: 'Thu Oct 8', exact: true })
      const readClipboard = () => app.evaluate(({ clipboard }) => clipboard.readText())

      await expect(date).toBeFocused()
      await expect(date).toHaveAttribute('readonly', '')
      await writeClipboardText(app, 'Clipboard sentinel')
      await window.keyboard.press('ArrowRight')
      await window.keyboard.press('Shift+ArrowRight')
      await window.keyboard.press('Shift+ArrowRight')

      await expect(date).toHaveJSProperty('selectionStart', 1)
      await expect(date).toHaveJSProperty('selectionEnd', 3)
      await window.keyboard.press('Meta+c')

      await expect.poll(readClipboard).toBe('hu')

      if (mode === 'vim') {
        await window.keyboard.press('0')
        await window.keyboard.type('v2ly')
        await expect.poll(readClipboard).toBe('Thu')
        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
        await window.keyboard.type('yy')
        await expect.poll(readClipboard).toBe('Thu Oct 8')
        await window.keyboard.press('$')
        await window.keyboard.type('hvy')
        await expect.poll(readClipboard).toBe(' ')

        await window.keyboard.type('03lv2h')
        await window.keyboard.press('Meta+f')
        const find = window.getByRole('textbox', { name: 'Search', exact: true })
        await expect(find).toBeFocused()
        await find.fill('no calendar match')
        await window.keyboard.press('Escape')

        await expect(date).toBeFocused()
        await expect(date).toHaveJSProperty('selectionStart', 1)
        await expect(date).toHaveJSProperty('selectionEnd', 4)
        await expect(date).toHaveJSProperty('selectionDirection', 'backward')
        await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')

        await window.keyboard.press('Meta+f')
        await expect(find).toBeFocused()
        const nextDate = window.getByRole('textbox', { name: 'Fri Oct 9', exact: true })
        await nextDate.click()
        await expect(nextDate).toBeFocused()
        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
        await date.focus()
      } else {
        const bounds = (await date.boundingBox())!
        const cell = (bounds.width - 12) / 'Thu Oct 8'.length
        const x = (column: number) => bounds.x + 6 + cell * column
        const y = bounds.y + bounds.height / 2

        await window.mouse.click(x(5), y)
        await expect(date).toHaveJSProperty('selectionStart', 5)
        await expect(date).toHaveJSProperty('selectionEnd', 5)
        await window.mouse.dblclick(x(5.25), y)
        await expect(date).toHaveJSProperty('selectionStart', 4)
        await expect(date).toHaveJSProperty('selectionEnd', 7)
        await window.mouse.move(x(0), y)
        await window.mouse.down()
        await window.mouse.move(x(3), y, { steps: 3 })
        await window.mouse.up()
        await expect(date).toHaveJSProperty('selectionStart', 0)
        await expect(date).toHaveJSProperty('selectionEnd', 3)
      }

      await writeClipboardText(app, 'Do not paste into a date')
      await window.keyboard.press('Meta+a')
      await window.keyboard.press('Backspace')
      await window.keyboard.press('Delete')
      await window.keyboard.press('Meta+x')
      await window.keyboard.press('Meta+v')
      await window.keyboard.type('xxddp')

      await expect(date).toHaveValue('Thu Oct 8')
      await expect(date).toBeFocused()
      await fireIdleSave(window)
      await window.evaluate(() => globalThis.window.treeApi.load())
      expect(readPersisted(userDataDir).document).toEqual(original)
      unlockSystemClipboard()
    },
  )
})
