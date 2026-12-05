// @editing-modes: both
import { dayNumberOf } from '../../src/domain/calendar-date'
import { agendaDayId } from '../../src/domain/document-agenda'
import type { TreeNode } from '../../src/domain/document'
import {
  describeForEachEditingMode,
  expect,
  launchTree,
  seedDocument,
  setAgendaToday,
  setCursor,
  screenshotContentSize,
  setMainWindowContentSize,
  test,
  unlockSystemClipboard,
  writeClipboardText,
  firePaste,
  clickApplicationMenuItem,
} from './fixtures'

function seedForView(userDataDir: string, view: 'Tree' | 'Agenda', notes: readonly TreeNode[]): void {
  if (view === 'Tree') {
    seedDocument(userDataDir, {
      document: { roots: notes },
      location: { currentParentId: null, selectedNodeId: notes[0]!.id },
    })
    return
  }
  const id = agendaDayId(dayNumberOf({ year: 2026, month: 10, day: 8 }))
  seedDocument(userDataDir, {
    version: 8,
    view: { expandedIds: [] },
    document: {
      roots: [{ id: 'origin', text: 'Tree origin', children: [] }],
      agendaDays: [{ id, text: '2026-10-08', children: notes }],
    },
    location: { currentParentId: null, selectedNodeId: 'origin' },
  })
}

// natural-date.test.ts owns the expression tables. App.completion.test.tsx owns relative-unit descriptions, coincident
// Monday and month choices, hyperlink exclusion and the refinement, replacement and Undo matrices through the real App
// and store. These cases keep real keyboard, pointer, clipboard, menu and window behavior.
describeForEachEditingMode('Date completion', ({ mode }) => {
  // @requirement PRODUCT.md §20.9
  test(
    'keeps plain-editor arrows in the popup until dismissal, then resumes node navigation',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'n', text: 'Plan ', children: [] },
            { id: 'other', text: 'Other', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'n' },
      })
      const { window } = await launchTree(userDataDir)
      const input = window.getByRole('textbox', { name: 'Node 1', exact: true })
      if (mode === 'vim') {
        await window.keyboard.press('Escape')
        await window.keyboard.press('i')
      }

      await setCursor(input, 5)
      await window.keyboard.type('next wee')
      const popup = window.getByRole('listbox', { name: 'Date suggestions' })

      await expect(popup.getByRole('option')).toHaveCount(7)

      await window.keyboard.down('Meta')

      await expect(popup).toBeVisible()

      await window.keyboard.up('Meta')
      await window.keyboard.press('ArrowDown')

      await expect(popup.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true')
      await expect(input).toBeFocused()
      await expect(input).toHaveValue('Plan next wee')
      await expect(input).toHaveJSProperty('selectionStart', 13)
      await expect(input).toHaveJSProperty('selectionEnd', 13)

      await window.keyboard.press('Escape')

      await expect(popup).toHaveCount(0)

      if (mode === 'vim') {
        await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')
        await expect(input).toHaveJSProperty('selectionStart', 13)
        await expect(input).toHaveJSProperty('selectionEnd', 13)

        await window.keyboard.press('Escape')

        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

        await window.keyboard.press('ArrowDown')

        await expect(window.getByRole('textbox', { name: 'Node 2', exact: true })).toBeFocused()

        await window.keyboard.press('ArrowUp')

        await expect(input).toBeFocused()

        await window.keyboard.press('i')
      }

      await window.keyboard.press('ArrowDown')

      await expect(window.getByRole('textbox', { name: 'Node 2', exact: true })).toBeFocused()
    },
  )

  // Tree keeps both modes: a press on another editor and Vim's pre-resolved Cmd+Z, Cmd+A and Cmd+V differ by mode.
  // Agenda editors share the Tree bindings (App.tsx nodeInputBindings), so Agenda runs once, in Standard, which keeps
  // the Standard Cmd+V and Cmd+Z in an Agenda editor; agenda-editing.spec.ts keeps Vim Cmd+V and Cmd+Z there.
  for (const view of mode === 'standard' ? (['Tree', 'Agenda'] as const) : (['Tree'] as const)) {
    // @requirement PRODUCT.md §20.9
    test(
      `preserves suffixes and ignores uncertain text and paste in ${view}`,
      { tag: '@boundary' },
      async ({ userDataDir }) => {
        seedForView(userDataDir, view, [
          { id: 'n', text: '2026-10-08 in one hundred days morning', children: [] },
          { id: 'other', text: '2026-10-08 Other', children: [] },
        ])
        const { window, app } = await launchTree(userDataDir)

        await setAgendaToday(window)
        if (view === 'Agenda') {
          await clickApplicationMenuItem(app, 'View', 'Agenda')
          await window.locator('[data-node-id="n"] .node-input').click()
        }
        const input =
          view === 'Agenda'
            ? window.locator('[data-node-id="n"] .node-input')
            : window.getByRole('textbox', { name: 'Node 1', exact: true })
        if (mode === 'vim') {
          await window.keyboard.press('Escape')
          await window.keyboard.press('i')
        }

        await setCursor(input, 30)
        const popup = window.getByRole('listbox', { name: 'Date suggestions' })

        await expect(popup).toHaveCount(0)

        await window.keyboard.press('Backspace')
        await window.keyboard.type('s')

        await expect(popup).toBeVisible()

        await window.keyboard.press('Enter')
        const text = async (): Promise<string> =>
          input.evaluate((element) =>
            element instanceof HTMLTextAreaElement ? element.value : (element.textContent ?? ''),
          )

        await expect.poll(text).toBe('2026-10-08 2027-01-16 morning')

        await window.evaluate(() =>
          document.addEventListener('keydown', (event) => {
            if (event.metaKey && event.key.toLowerCase() === 'z') event.preventDefault()
          }),
        )
        await window.keyboard.press('Meta+z')

        await expect.poll(text).toBe('2026-10-08 in one hundred days morning')
        await expect(popup).toHaveCount(0)

        await window.keyboard.press('Meta+a')
        await window.keyboard.type('2026-10-08 to')

        await expect(popup).toHaveCount(0)

        await writeClipboardText(app, 'next Friday')
        await setCursor(input, (await text()).length)
        await window.keyboard.press('Meta+v')

        await expect.poll(text).toContain('next Friday')
        await expect(popup).toHaveCount(0)

        await writeClipboardText(app, ' tomorrow')
        await firePaste(input)

        await expect.poll(text).toContain(' tomorrow')

        unlockSystemClipboard()

        await expect(popup).toHaveCount(0)

        await window.keyboard.press('Meta+a')
        await window.keyboard.type('2026-10-08 Friday')

        await expect(popup).toBeVisible()

        const other =
          view === 'Agenda'
            ? window.locator('[data-node-id="other"] .node-input')
            : window.getByRole('textbox', { name: 'Node 2', exact: true })

        await other.click()

        await expect(popup).toHaveCount(0)
      },
    )
  }

  // Tree and Agenda editors share the completion bindings (App.tsx nodeInputBindings), so each view runs in one mode
  // and each mode in one view: Tree in Standard with the shared popup baselines, Agenda in Vim. emoji-completion.spec.ts
  // runs the complementary pairs, and "preserves suffixes and ignores uncertain text and paste" runs both Tree modes.
  const acceptanceView = mode === 'standard' ? 'Tree' : 'Agenda'

  // @requirement PRODUCT.md §20.9
  test(
    `accepts, cycles, cancels and undoes completion in ${acceptanceView}`,
    { tag: ['@boundary', '@render'] },
    async ({ userDataDir }) => {
      const view = acceptanceView
      seedForView(userDataDir, view, [
        { id: 'n', text: '2026-10-08 Plan ', children: [] },
        { id: 'other', text: '2026-10-09 Other', children: [] },
      ])
      const { window, app } = await launchTree(userDataDir)

      await setAgendaToday(window)
      await setMainWindowContentSize(app, screenshotContentSize)
      if (view === 'Agenda') {
        await clickApplicationMenuItem(app, 'View', 'Agenda')
        await window.locator('[data-node-id="n"] .node-input').click()
      }
      const input =
        view === 'Agenda'
          ? window.locator('[data-node-id="n"] .node-input')
          : window.getByRole('textbox', { name: 'Node 1', exact: true })
      if (mode === 'vim') {
        await window.keyboard.press('Escape')
        await window.keyboard.press('i')
      }
      const assertText = async (text: string): Promise<void> => {
        // A Tree row that once held date-like text keeps its rich element, so read either kind.
        await expect
          .poll(() =>
            input.evaluate((element) =>
              element instanceof HTMLTextAreaElement ? element.value : (element.textContent ?? ''),
            ),
          )
          .toBe(text)
      }
      const popup = window.getByRole('listbox', { name: 'Date suggestions' })
      const selected = popup.getByRole('option', { selected: true })

      // Native Tab accepts the preferred date, which the popup shows in view, without moving focus or a node.
      await setCursor(input, 16)
      await window.keyboard.type('in September')

      await expect(selected).toContainText('2027-09-01')
      await expect
        .poll(() =>
          selected.evaluate((element) => {
            const row = element.getBoundingClientRect()
            const container = element.closest('.date-popup')!.getBoundingClientRect()
            return row.top >= container.top && row.bottom <= container.bottom
          }),
        )
        .toBe(true)

      await window.keyboard.press('Tab')

      await assertText('2026-10-08 Plan 2027-09-01')
      await expect(input).toBeFocused()
      await expect(popup).toHaveCount(0)
      // Each seeded node keeps its one editor: Tab created no node.
      await expect(window.locator('.node-input')).toHaveCount(2)
      await expect
        .poll(() =>
          input.evaluate((element) => {
            const selection = globalThis.getSelection()!
            const range = selection.getRangeAt(0).cloneRange()
            range.selectNodeContents(element)
            range.setEnd(selection.anchorNode!, selection.anchorOffset)
            return [range.toString().length, selection.isCollapsed]
          }),
        )
        .toEqual([26, true])
      if (mode === 'vim') await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')

      await window.keyboard.press('Meta+a')
      await window.keyboard.type('2026-10-08 Plan tomor')

      await expect(popup).toBeVisible()
      await expect(popup.getByRole('option')).toHaveCount(1)

      await window.keyboard.type('row')

      await expect(input).toBeFocused()

      await window.keyboard.press('Enter')

      await assertText('2026-10-08 Plan 2026-10-09')
      await expect(popup).toHaveCount(0)

      await window.keyboard.type('!')

      await assertText('2026-10-08 Plan 2026-10-09!')

      await window.keyboard.press('Meta+z')

      await assertText('2026-10-08 Plan 2026-10-09')

      await window.keyboard.press('Meta+z')

      await assertText('2026-10-08 Plan tomorrow')
      await expect(popup).toHaveCount(0)

      await window.keyboard.press('Meta+a')
      await window.keyboard.type('2026-10-08 Plan next wee')

      await expect(popup.getByRole('option')).toHaveCount(7)

      const selection = await input.evaluate(() => {
        const range = getSelection()?.getRangeAt(0)
        return { start: range?.startOffset, end: range?.endOffset }
      })

      // Remappers can send a Command keydown before a plain arrow.
      await window.keyboard.down('Meta')

      await expect(popup).toBeVisible()

      await window.keyboard.up('Meta')
      await window.keyboard.press('ArrowDown')

      await expect(popup.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true')

      await window.keyboard.press('ArrowUp')

      await expect(popup.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')

      await window.keyboard.press('ArrowUp')

      await expect(popup.getByRole('option').last()).toHaveAttribute('aria-selected', 'true')

      await window.keyboard.press('ArrowDown')

      await expect(popup.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
      await expect(input).toBeFocused()
      expect(
        await input.evaluate(() => {
          const range = getSelection()?.getRangeAt(0)
          return { start: range?.startOffset, end: range?.endOffset }
        }),
      ).toEqual(selection)

      await window.keyboard.press('Control+n')
      await window.keyboard.type('k')

      await expect(popup.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true')

      await window.keyboard.press('Enter')

      await assertText('2026-10-08 Plan 2026-10-13')
      await expect(input).toBeFocused()

      await window.keyboard.press('Meta+a')
      await window.keyboard.type('2026-10-08 Plan Friday')

      await expect(popup.getByRole('option')).toHaveCount(2)
      await expect(popup.getByRole('option').first()).toContainText('2026-10-09')

      await window.keyboard.press('Control+n')

      await expect(popup.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true')

      await window.keyboard.press('Control+p')

      await expect(popup.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')

      const geometry = await input.evaluate((element) => {
        const popup = document.querySelector('.date-popup')!.getBoundingClientRect()
        const row = (element.closest('.node-row, .agenda-row') ?? element).getBoundingClientRect()
        const style = getComputedStyle(element)
        const canvas = document.createElement('canvas')
        const context = canvas.getContext('2d')!
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
        const dateWidth = element.querySelector('.date-today')!.getBoundingClientRect().width
        const expectedLeft =
          element.getBoundingClientRect().left +
          parseFloat(style.paddingLeft) +
          dateWidth +
          context.measureText(' Plan ').width
        return { popupTop: popup.top, rowBottom: row.bottom, popupLeft: popup.left, expectedLeft }
      })

      expect(Math.abs(geometry.popupTop - geometry.rowBottom)).toBeLessThan(1)
      expect(Math.abs(geometry.popupLeft - geometry.expectedLeft)).toBeLessThan(2)

      if (view === 'Tree' && mode === 'standard') {
        for (const appearance of ['light', 'dark'] as const) {
          await window.emulateMedia({ colorScheme: appearance })
          await window.mouse.move(600, 20)

          // Placement and focus are checked in every editor path; appearance belongs to the shared popup.
          await expect(window.locator('.date-popup')).toHaveScreenshot(`date-popup-${appearance}.png`)
        }
      }

      await popup.getByRole('option').nth(1).click()

      await assertText('2026-10-08 Plan 2026-10-16')
      await expect(input).toBeFocused()

      await window.keyboard.type('!')

      await assertText('2026-10-08 Plan 2026-10-16!')

      await window.keyboard.press('Meta+a')
      await window.keyboard.type('2026-10-08 Plan tomorrow')

      await expect(popup).toBeVisible()

      await window.keyboard.press('Escape')

      await expect(popup).toHaveCount(0)
      await assertText('2026-10-08 Plan tomorrow')

      if (mode === 'vim') {
        await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')
        await expect(input).toBeFocused()

        await window.keyboard.press('Escape')

        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

        await window.keyboard.press('i')
      }

      await window.keyboard.press('Meta+a')
      await window.keyboard.type('2026-10-08 Plan tomorrow')

      await expect(popup).toBeVisible()

      await setCursor(input, 0)

      await expect(popup).toHaveCount(0)

      await setCursor(input, '2026-10-08 Plan tomorrow'.length)

      await expect(popup).toHaveCount(0)

      await window.keyboard.press('Backspace')

      await expect(popup).toBeVisible()

      await clickApplicationMenuItem(app, 'Edit', 'Vim Editing')

      await expect(popup).toHaveCount(0)
    },
  )
})

// The popup's placement is shared by both editing modes; the Vim key handler only prepares Insert typing here.
test.describe('Date completion popup edges', { tag: '@render' }, () => {
  test.use({ editingMode: 'standard' })

  // @requirement PRODUCT.md §20.9
  test('keeps the popup inside the window at the bottom and right edges', async ({ userDataDir }) => {
    const roots = Array.from({ length: 30 }, (_, index) => ({
      id: `r${index}`,
      text: index === 29 ? `${'a'.repeat(45)} ` : `Row ${index}`,
      children: [],
    }))
    seedDocument(userDataDir, {
      document: { roots },
      location: { currentParentId: null, selectedNodeId: 'r29' },
    })
    const { window, app } = await launchTree(userDataDir)

    await setAgendaToday(window)
    await setMainWindowContentSize(app, { width: 360, height: 240 })
    const input = window.getByRole('textbox', { name: 'Node 30', exact: true })

    await setCursor(input, 46)
    await window.keyboard.type('next week')
    const popup = window.locator('.date-popup')

    await expect(popup).toBeVisible()

    const geometry = await window.evaluate(() => {
      const box = document.querySelector('.date-popup')!.getBoundingClientRect()
      const row = Array.from(document.querySelectorAll('.node-row')).at(-1)!.getBoundingClientRect()
      return {
        box: { top: box.top, bottom: box.bottom, left: box.left, right: box.right },
        rowTop: row.top,
        width: document.documentElement.clientWidth,
        height: document.documentElement.clientHeight,
      }
    })

    expect(geometry.box.left).toBeGreaterThanOrEqual(0)
    expect(geometry.box.right).toBeLessThanOrEqual(geometry.width)
    expect(geometry.box.top).toBeGreaterThanOrEqual(0)
    expect(geometry.box.bottom).toBeLessThanOrEqual(geometry.height)
    expect(geometry.box.bottom).toBeLessThanOrEqual(geometry.rowTop)

    const rows = await popup.getByRole('option').evaluateAll((options) =>
      options.map((option) => {
        const spans = Array.from(option.querySelectorAll('span'))
        return spans.map((span) => {
          const range = document.createRange()
          range.selectNodeContents(span)
          return range.getClientRects().length
        })
      }),
    )

    expect(rows).toEqual(Array.from({ length: 7 }, () => [1, 1]))
  })
})
