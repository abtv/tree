// @editing-modes: both
import { dayNumberOf } from '../../src/domain/calendar-date'
import { agendaDayId } from '../../src/domain/document-agenda'
import {
  test,
  expect,
  launchTree,
  seedDocument,
  setCursor,
  setAgendaToday,
  clickApplicationMenuItem,
  clickApplicationMenuQuit,
  describeForEachEditingMode,
  readPersisted,
  setMainWindowContentSize,
} from './fixtures'
import { controlPostedTasksWithClock } from '../search-clock'

// editor-search.test.ts and editor-search-folds.property.test.ts own match navigation, Agenda scope and the folds search
// opens and closes; App.agenda-search.test.tsx and App.local-search.test.tsx check Find through the real App and store.
// This spec keeps the native Find menu, window size, real focus and pointer interruptions, and quitting with Find open.
describeForEachEditingMode('Local search', ({ mode }) => {
  // @requirement PRODUCT.md §20.2.26
  test(
    'reveals the active Find match within the same oversized Tree row',
    { tag: '@render' },
    async ({ userDataDir }) => {
      const section = 'Wrapped text that extends beyond the viewport. '.repeat(3_700)
      const text = `First needle ${section}middle needle ${section}last needle.`
      seedDocument(userDataDir, {
        document: { roots: [{ id: 'long', text, children: [] }] },
        location: { currentParentId: null, selectedNodeId: 'long' },
      })
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
      await setMainWindowContentSize(app, { width: 680, height: 500 })
      const editor = window.getByRole('textbox', { name: 'Node 1', exact: true })
      const prompt = window.getByRole('textbox', { name: 'Search', exact: true })
      const matches = editor.locator('.search-match')
      const visibleMatch = async (ordinal: number) => {
        await expect(window.locator('.search-count')).toHaveText(`${ordinal} / 3`)
        const match = matches.nth(ordinal - 1)
        await expect(match).toHaveClass(/search-match-current/)
        await expect
          .poll(() =>
            match.evaluate((element) => {
              const viewport = document.querySelector('.scroll-viewport')!.getBoundingClientRect()
              const bounds = element.getBoundingClientRect()
              const panel = document.querySelector('.local-search-panel')?.getBoundingClientRect()
              const overlapsPanel =
                panel !== undefined &&
                panel.top < bounds.bottom &&
                panel.bottom > bounds.top &&
                panel.left < bounds.right &&
                panel.right > bounds.left
              return (
                bounds.top >= viewport.top && bounds.bottom <= viewport.bottom && bounds.height > 0 && !overlapsPanel
              )
            }),
          )
          .toBe(true)
        await expect(mode === 'vim' ? editor : prompt).toBeFocused()
      }

      await window.keyboard.press('Meta+f')
      await prompt.fill('needle')
      await expect(matches).toHaveCount(3)

      await prompt.press('Enter')
      await visibleMatch(1)
      await window.keyboard.press('Meta+g')
      await visibleMatch(2)
      await window.keyboard.press('Meta+g')
      await visibleMatch(3)
      await window.keyboard.press('Meta+Shift+g')
      await visibleMatch(2)
      await window.keyboard.press('Shift')
      await setMainWindowContentSize(app, { width: 760, height: 480 })
      await visibleMatch(2)

      const offset = text.indexOf('middle needle') + 'middle '.length
      const readCaret = () =>
        editor.evaluate((input) => {
          const selection = getSelection()
          if (!selection?.anchorNode || !input.contains(selection.anchorNode)) return null
          const before = document.createRange()
          before.selectNodeContents(input)
          before.setEnd(selection.anchorNode, selection.anchorOffset)
          return [before.toString().length, selection.toString()]
        })
      if (mode === 'vim') await expect.poll(readCaret).toEqual([offset, 'n'])
      await window.keyboard.press('Escape')
      await expect(editor).toBeFocused()
      if (mode === 'vim') {
        await expect.poll(readCaret).toEqual([offset, 'n'])
        await window.keyboard.press('i')
      }
      await expect.poll(readCaret).toEqual([offset, ''])
      await window.keyboard.insertText('Z')
      await expect.poll(() => editor.evaluate((input) => input.textContent!.includes('middle Zneedle'))).toBe(true)
    },
  )

  // @requirement PRODUCT.md §20.2.26
  test('keeps the caret and active match correct through dense Find transitions', async ({ userDataDir }) => {
    const source = `lead ${'match <& review '.repeat(600)}end`
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'dense', text: source, children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'dense' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const editor = window.getByRole('textbox', { name: 'Node 1', exact: true })
    const prompt = window.getByRole('textbox', { name: 'Search', exact: true })
    const marks = editor.locator('.search-match')
    await setCursor(editor, 2)
    await window.keyboard.press('Meta+f')
    await prompt.fill('match')
    await expect(marks).toHaveCount(600)

    await prompt.press('Escape')
    await expect(editor).toBeFocused()
    await expect(marks).toHaveCount(0)
    if (mode === 'vim') await window.keyboard.press('i')
    await window.keyboard.insertText('Z')
    await expect(editor).toHaveText(`leZ${source.slice(2)}`)
    if (mode === 'vim') await window.keyboard.press('Escape')

    await window.keyboard.press('Meta+f')
    await prompt.fill('match')
    await expect(marks).toHaveCount(600)
    const firstText = await marks.first().evaluateHandle((span) => span.firstChild)
    await prompt.press('Enter')
    await expect(marks.first()).toHaveClass('search-match search-match-current')
    await window.keyboard.press('Meta+g')

    await expect(marks.nth(1)).toHaveClass('search-match search-match-current')
    await expect(marks.first()).toHaveClass('search-match')
    expect(await marks.first().evaluate((span, original) => span.firstChild === original, firstText)).toBe(true)
    await firstText.dispose()
  })

  test('keeps Find geometry and focus stable while typing and counting', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'one', text: 'apple apple', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    const { window } = await launchTree(userDataDir)
    await window.keyboard.press('Meta+f')
    const prompt = window.getByRole('textbox', { name: 'Search', exact: true })
    await window.evaluate(() => {
      const panel = document.querySelector('.local-search-panel, .vim-search-line')!
      const input = panel.querySelector('input')!
      const probe = {
        widths: [input.getBoundingClientRect().width],
        lostFocus: false,
        replaced: false,
        blankCount: false,
      }
      const observer = new MutationObserver(() => {
        probe.widths.push(input.getBoundingClientRect().width)
        probe.lostFocus ||= document.activeElement !== input
        probe.replaced ||= !input.isConnected || !panel.isConnected
        probe.blankCount ||= panel.querySelector('.search-count')?.textContent === ''
      })
      observer.observe(panel, { childList: true, subtree: true, characterData: true })
      Object.assign(window, { findGeometry: { probe, observer } })
    })

    await prompt.pressSequentially('apple', { delay: 30 })
    await expect(window.locator('.search-count')).toHaveText('2')
    if (mode === 'standard') {
      await prompt.press('Enter')
      await expect(window.locator('.search-count')).toHaveText('2 / 2')
    }
    await prompt.press('End')
    await prompt.pressSequentially('xyz', { delay: 30 })
    await expect(window.locator('.search-count')).toHaveText('0')
    const probe = await window.evaluate(() => {
      const { probe, observer } = (
        window as unknown as {
          findGeometry: {
            probe: { widths: number[]; lostFocus: boolean; replaced: boolean; blankCount: boolean }
            observer: MutationObserver
          }
        }
      ).findGeometry
      observer.disconnect()
      return probe
    })

    expect(probe.lostFocus).toBe(false)
    expect(probe.replaced).toBe(false)
    expect(probe.blankCount).toBe(false)
    expect(Math.max(...probe.widths) - Math.min(...probe.widths)).toBeLessThan(1)
  })

  test('closes Find on a text click and retains the query for recall and repeat', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'one', text: 'apple apple', children: [] },
          { id: 'two', text: 'notes', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    const { window } = await launchTree(userDataDir)
    await window.keyboard.press('Meta+f')
    const prompt = window.getByRole('textbox', { name: 'Search', exact: true })
    await prompt.fill('apple')
    await window.keyboard.press('Enter')
    await expect(window.locator('.search-count')).toHaveText('2 / 2')

    const editor = window.getByRole('textbox', { name: 'Node 2', exact: true })
    await editor.click()

    await expect(window.locator('.local-search-panel')).toHaveCount(0)
    await expect(window.locator('.search-match')).toHaveCount(0)
    await expect(editor).toBeFocused()
    await window.keyboard.press('Home')
    await window.keyboard.type('Z')
    await expect(editor).toHaveText('Znotes')
    await window.keyboard.press('Meta+f')
    await expect(prompt).toHaveValue('apple')
    await prompt.fill('discarded')
    await editor.click()
    await expect(window.locator('.local-search-panel')).toHaveCount(0)
    await window.keyboard.press('Meta+g')
    await expect(window.locator('.search-count')).toHaveText('1 / 2')
  })

  // @requirement PRODUCT.md §20.2.31
  test('keeps a double-clicked row under the pointer when the first click closes Find', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'start', text: 'start', children: [] },
          { id: 'x', text: 'first branch', children: [{ id: 'x1', text: 'needle one', children: [] }] },
          { id: 'y', text: 'second branch', children: [{ id: 'y1', text: 'needle two', children: [] }] },
          { id: 'after', text: 'after row', children: [] },
          { id: 'tail', text: 'tail row', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'start' },
    })
    const { window } = await launchTree(userDataDir)
    await window.keyboard.press('Meta+f')
    await window.getByRole('textbox', { name: 'Search', exact: true }).fill('needle')
    await window.keyboard.press('Enter')
    await window.keyboard.press('Meta+g')
    await expect(window.locator('[data-node-id="y1"] .search-match-current')).toBeVisible()
    const row = window.locator('.node-row[data-node-id="after"]')
    const before = (await row.boundingBox())!

    await row.locator('.node-input').dblclick()

    await expect(window.locator('.search-count')).toHaveCount(0)
    await expect(window.locator('[data-node-id="x1"]')).toBeVisible()
    expect((await row.boundingBox())!.y).toBeCloseTo(before.y, 0)
    await expect(row.locator('.node-input')).toBeFocused()
  })

  test('preserves the native editing selection when a local search is canceled', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'one', text: 'apple apple', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'insert' })
    const editor = window.getByRole('textbox', { name: 'Node 1', exact: true })
    await expect(editor).toBeFocused()
    for (let index = 0; index < 3; index++) await window.keyboard.press('Shift+ArrowRight')

    await window.keyboard.press('Meta+f')
    await window.getByRole('textbox', { name: 'Search', exact: true }).fill('apple')
    await expect(window.locator('.search-match')).toHaveCount(2)
    await window.keyboard.press('Escape')

    await expect(editor).toBeFocused()
    await window.keyboard.type('Z')
    await expect(editor).toHaveText('Zle apple')
  })

  // @requirement PRODUCT.md §20.2.26
  test(
    'finds individual matches and keeps global node search separate',
    { tag: '@boundary' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'one', text: 'apple apple', children: [] },
            { id: 'two', text: 'apple', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'one' },
      })
      const { window, app } = await launchTree(userDataDir)

      await window.keyboard.press('Meta+f')
      const prompt = window.getByRole('textbox', { name: 'Search', exact: true })
      await expect(prompt).toBeFocused()
      await expect(prompt).toHaveAttribute('placeholder', 'Find')
      if (mode === 'vim') {
        await expect(window.locator('.local-search-panel')).toHaveCount(0)
        await expect(window.locator('.status-bar').getByRole('textbox', { name: 'Search' })).toBeFocused()
        await prompt.fill('apple')
        await window.keyboard.press('Enter')
        await expect(window.locator('.node-input:focus')).toHaveCount(1)
        await window.keyboard.press('Meta+g')
        await expect(window.locator('.search-count')).toHaveText('3 / 3')
        await window.keyboard.press('Meta+Shift+g')
        await expect(window.locator('.search-count')).toHaveText('2 / 3')
        // The first Escape leaves Insert; Escape in Normal then hides the search feedback.
        await window.keyboard.press('Escape')
        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
        await window.keyboard.press('Escape')
        await expect(window.locator('.search-count')).toHaveCount(0)
        await window.keyboard.press('Meta+;')
        await expect(window.getByRole('dialog', { name: 'Search', exact: true })).toBeVisible()
        await expect(window.getByRole('searchbox')).toBeFocused()
        return
      }
      const panel = window.locator('.local-search-panel')
      for (const name of ['Previous match', 'Next match', 'Close search']) {
        const button = window.getByRole('button', { name, exact: true })
        await button.hover()
        await expect(button.locator('.search-tooltip')).toBeVisible()
        await expect(button.locator('.search-tooltip')).toHaveText(name)
      }
      await prompt.hover()
      await expect(window.locator('.search-tooltip:visible')).toHaveCount(0)
      await prompt.press('Tab')
      await expect(
        window.getByRole('button', { name: 'Previous match', exact: true }).locator('.search-tooltip'),
      ).toBeVisible()
      await window.keyboard.press('Shift+Tab')
      const panelBounds = await panel.boundingBox()
      const footerBounds = await window.locator('.status-bar').boundingBox()
      expect(panelBounds!.y + panelBounds!.height).toBeLessThan(footerBounds!.y)
      await prompt.fill('apple')

      await expect(window.locator('.search-count')).toHaveText('3')
      await window.keyboard.press('Enter')

      await expect(window.locator('.search-count')).toHaveText('2 / 3')
      await expect(prompt).toHaveValue('apple')
      await window.getByRole('button', { name: 'Next match', exact: true }).focus()
      await window.keyboard.press('Space')
      await expect(window.locator('.search-count')).toHaveText('3 / 3')
      await window.keyboard.press('Meta+Shift+g')
      await expect(window.locator('.search-count')).toHaveText('2 / 3')
      await window.keyboard.press('Meta+g')
      await expect(window.locator('.search-count')).toHaveText('3 / 3')
      await window.keyboard.press('Meta+Shift+g')
      await expect(window.locator('.search-count')).toHaveText('2 / 3')
      await window.getByRole('button', { name: 'Next match', exact: true }).click()
      await expect(window.locator('.search-count')).toHaveText('3 / 3')
      await window.getByRole('button', { name: 'Close search', exact: true }).click()
      await expect(window.locator('.search-count')).toHaveCount(0)

      await window.keyboard.press('Meta+;')
      await expect(window.getByRole('dialog', { name: 'Search', exact: true })).toBeVisible()
      await expect(window.getByRole('searchbox')).toBeFocused()
      await window.evaluate(() => {
        const remove = (
          window as unknown as { treeApi: import('../../src/shared/ipc').TreeApi }
        ).treeApi.onFindMenuCommand?.(() => {
          document.body.setAttribute('data-find-menu-received', 'true')
          remove?.()
        })
      })
      await clickApplicationMenuItem(app, 'Edit', 'Find Next')
      await expect(window.locator('body')).toHaveAttribute('data-find-menu-received', 'true')
      await expect(window.getByRole('searchbox')).toBeFocused()
      await expect(window.locator('.search-count')).toHaveCount(0)
      await window.keyboard.press('Escape')

      await clickApplicationMenuItem(app, 'Edit', 'Find…')
      await expect(prompt).toBeFocused()
      await window.keyboard.press('Shift+Enter')
      await expect(window.locator('.search-count')).toHaveText('2 / 3')
      await expect(prompt).toBeFocused()
      await clickApplicationMenuItem(app, 'Edit', 'Find Next')
      await expect(window.locator('.search-count')).toHaveText('3 / 3')

      // A query typed past every match and back continues from the current match, and repeated Enter keeps Find
      // focused while it wraps.
      await window.keyboard.press('Meta+f')
      await prompt.press('End')
      await prompt.pressSequentially('xyz')
      await expect(prompt).toHaveValue('applexyz')
      await expect(window.locator('.search-count')).toHaveText('0')
      for (let index = 0; index < 3; index++) await prompt.press('Backspace')
      for (const position of ['1 / 3', '2 / 3']) {
        await window.keyboard.press('Enter')
        await expect(window.locator('.search-count')).toHaveText(position)
        await expect(prompt).toBeFocused()
      }

      // Escape hides Find and returns to the editor at the last match, where typing continues.
      await window.keyboard.press('Escape')

      const editor = window.getByRole('textbox', { name: 'Node 1', exact: true })
      await expect(panel).toHaveCount(0)
      await expect(editor).toBeFocused()
      await window.keyboard.type('Z')
      await expect(editor).toHaveText('apple Zapple')

      await window.keyboard.press('Meta+f')
      await prompt.click()
      await prompt.fill('absent')
      await expect(window.locator('.search-count')).toHaveText('0')
      await window.keyboard.press('Escape')
      await expect(panel).toHaveCount(0)
    },
  )
})

test.describe('Manual selection during a Find repeat', () => {
  test.use({ editingMode: 'standard' })
  for (const input of ['selection', 'composition'] as const) {
    test(`retains a newer native ${input} in its original editor`, async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'one', text: 'aにb', children: [] },
            { id: 'two', text: 'needle', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'one' },
      })
      const { window } = await launchTree(userDataDir)
      await window.keyboard.press('Meta+f')
      await window.getByRole('textbox', { name: 'Search', exact: true }).fill('needle')
      await window.keyboard.press('Enter')
      await expect(window.locator('.search-count')).toHaveText('1 / 1')
      await window.keyboard.press('Escape')
      const origin = window.getByRole('textbox', { name: 'Node 1', exact: true })
      await origin.click()
      await setCursor(origin, 1)
      if (input === 'composition') await window.keyboard.press('Shift+ArrowRight')
      await window.clock.install()
      await window.clock.pauseAt(new Date(Date.now() + 1000))
      await controlPostedTasksWithClock(window)

      await window.keyboard.press('Meta+g')
      if (input === 'selection') {
        await window.keyboard.press('Shift+ArrowRight')
        await window.clock.runFor(1000)
        await expect(origin).toHaveJSProperty('selectionStart', 1)
        await expect(origin).toHaveJSProperty('selectionEnd', 2)
      } else {
        const session = await window.context().newCDPSession(window)
        await session.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 })
        await window.clock.runFor(1000)
        await session.send('Input.insertText', { text: '日本' })
        await session.detach()
        await expect(origin).toHaveValue('a日本b')
      }
      await expect(origin).toBeFocused()
    })
  }
})

test.describe('Local search standard editing', () => {
  test.use({ editingMode: 'standard' })

  // The save leaves search-opened folds out by the store rule in editor-search.test.ts; the editing mode only
  // decides whether Find or the editor holds focus while it stays open, so the real menu quit, file and restart
  // run once.
  // @requirement PRODUCT.md §20.2.31
  test(
    'does not save search-opened branches outside the selected path when quitting with Find open',
    { tag: '@boundary' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'start', text: 'start', children: [] },
            { id: 'x', text: 'first branch', children: [{ id: 'x1', text: 'needle one', children: [] }] },
            { id: 'y', text: 'second branch', children: [{ id: 'y1', text: 'needle two', children: [] }] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'start' },
      })
      const { app, window } = await launchTree(userDataDir)
      await window.keyboard.press('Meta+f')
      await window.getByRole('textbox', { name: 'Search', exact: true }).fill('needle')
      await window.keyboard.press('Enter')
      await expect(window.locator('[data-node-id="x1"] .search-match-current')).toBeVisible()
      await window.keyboard.press('Meta+g')

      await expect(window.locator('[data-node-id="y1"] .search-match-current')).toBeVisible()
      await expect(window.locator('[data-node-id="x1"]')).toBeVisible()

      const closed = new Promise<void>((resolve) => app.once('close', resolve))
      await clickApplicationMenuQuit(app)
      await closed

      // Saved as if Find had closed: only the folds showing the selected match remain.
      expect(readPersisted(userDataDir).view?.expandedIds).toEqual(['y'])

      const reopened = await launchTree(userDataDir)

      await expect(reopened.window.locator('[data-node-id="y1"]')).toBeVisible()
      await expect(reopened.window.locator('[data-node-id="x1"]')).toHaveCount(0)
    },
  )

  // @requirement PRODUCT.md §20.2.26
  test('returns focus to the last match when the command panel closes over focused Find', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'start', text: 'start', children: [] },
          { id: 'one', text: 'apple one', children: [] },
          { id: 'two', text: 'apple two', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'start' },
    })
    const { window } = await launchTree(userDataDir)
    await window.keyboard.press('Meta+f')
    const prompt = window.getByRole('textbox', { name: 'Search', exact: true })
    await prompt.fill('apple')
    await window.keyboard.press('Enter')
    await expect(window.locator('.search-count')).toHaveText('1 / 2')
    await expect(prompt).toBeFocused()
    await window.keyboard.press('Meta+Shift+p')
    const command = window.getByRole('combobox', { name: 'Command' })
    await expect(command).toBeFocused()

    await window.keyboard.press('Escape')

    await expect(command).toHaveCount(0)
    await expect(window.locator('.local-search-panel')).toHaveCount(1)
    const one = window.getByRole('textbox', { name: 'Node 2', exact: true })
    await expect(one).toBeFocused()

    await window.keyboard.type('X')

    await expect(one).toContainText('X')
  })

  // @requirement PRODUCT.md §20.2.31
  test(
    'keeps search-opened branches after a text click while Vim is enabled and disabled',
    {
      tag: '@boundary',
    },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'start', text: 'start', children: [] },
            { id: 'x', text: 'first branch', children: [{ id: 'x1', text: 'needle one', children: [] }] },
            { id: 'y', text: 'second branch', children: [{ id: 'y1', text: 'needle two', children: [] }] },
            { id: 'after', text: 'after row', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'start' },
      })
      const { app, window } = await launchTree(userDataDir)
      await window.keyboard.press('Meta+f')
      await window.getByRole('textbox', { name: 'Search', exact: true }).fill('needle')
      await window.keyboard.press('Enter')
      await expect(window.locator('.search-count')).toHaveText('1 / 2')
      await window.keyboard.press('Meta+g')
      await expect(window.locator('.search-count')).toHaveText('2 / 2')
      const after = window.locator('.node-row[data-node-id="after"] .node-input')
      await after.click()
      await expect(window.locator('.local-search-panel')).toHaveCount(0)

      await clickApplicationMenuItem(app, 'Edit', 'Vim Editing')
      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      await clickApplicationMenuItem(app, 'Edit', 'Vim Editing')

      await expect(window.getByLabel('Vim mode')).toHaveCount(0)
      await expect(window.locator('[data-node-id="x1"]')).toBeVisible()
      await expect(window.locator('[data-node-id="y1"]')).toBeVisible()
      await expect(after).toBeFocused()
    },
  )
})

test.describe('Local search Vim modes', () => {
  test.use({ editingMode: 'vim' })

  test('keeps newer Replace input when a confirmed Find is still pending', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'one', text: 'alpha needle', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await window.keyboard.type('lRZ')
    await window.keyboard.press('Meta+f')
    await window.getByRole('textbox', { name: 'Search', exact: true }).fill('needle')
    await expect(window.locator('.search-count')).toHaveText('1')
    await window.clock.install()
    await window.clock.pauseAt(new Date(Date.now() + 1000))
    await controlPostedTasksWithClock(window)

    await window.keyboard.press('Enter')
    await window.keyboard.type('Q')
    await window.clock.runFor(1000)

    await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')
    await window.keyboard.press('Escape')
    await expect(window.getByRole('textbox', { name: 'Node 1', exact: true })).toHaveText('aZQha needle')
  })

  test('returns a no-match menu repeat to the Replace caret', { tag: '@boundary' }, async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'one', text: 'alpha apple', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const editor = window.getByRole('textbox', { name: 'Node 1', exact: true })
    await window.keyboard.type('lRZ')
    await window.keyboard.press('Meta+f')
    await window.getByRole('textbox', { name: 'Search', exact: true }).fill('missing')
    await expect(window.locator('.search-count')).toHaveText('0')

    await clickApplicationMenuItem(app, 'Edit', 'Find Next')
    await expect(editor).toBeFocused()
    await window.keyboard.press('Meta+Shift+g')
    await window.keyboard.type('Q')
    await window.keyboard.press('Escape')

    await expect(editor).toHaveValue('aZQha apple')
    await window.keyboard.press('Meta+z')
    await expect(editor).toHaveValue('aZpha apple')
  })

  // @requirement PRODUCT.md §20.2.26
  test(
    'returns focus to the editor when disabling Vim closes Find entry',
    { tag: '@boundary' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'start', text: 'start', children: [] },
            { id: 'one', text: 'apple one', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'start' },
      })
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
      await window.keyboard.press('/')
      const prompt = window.getByRole('textbox', { name: 'Search', exact: true })
      await prompt.fill('apple')
      await expect(window.locator('.search-count')).toHaveText('1')
      await expect(prompt).toBeFocused()

      await clickApplicationMenuItem(app, 'Edit', 'Vim Editing')

      await expect(window.getByLabel('Vim mode')).toHaveCount(0)
      await expect(prompt).toHaveCount(0)
      const start = window.getByRole('textbox', { name: 'Node 1', exact: true })
      await expect(start).toBeFocused()

      await window.keyboard.type('Q')

      await expect(start).toContainText('Q')
    },
  )

  test('ends Replace when Find moves to a different Agenda day', { tag: '@input' }, async ({ userDataDir }) => {
    const day = (day: number) => agendaDayId(dayNumberOf({ year: 2026, month: 10, day }))
    seedDocument(userDataDir, {
      version: 8,
      view: { expandedIds: [] },
      document: {
        roots: [{ id: 'origin', text: 'Tree origin', children: [] }],
        agendaDays: [
          { id: day(9), text: '2026-10-09', children: [{ id: 'one', text: 'alpha ', children: [] }] },
          { id: day(10), text: '2026-10-10', children: [{ id: 'two', text: 'needle', children: [] }] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'origin' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await setAgendaToday(window)
    await clickApplicationMenuItem(app, 'View', 'Agenda')
    const first = window.locator('[data-node-id="one"] .node-input')
    const next = window.locator('[data-node-id="two"] .node-input')
    await first.click()
    await window.keyboard.type('0lRZ')
    await window.keyboard.press('Meta+f')
    await window.getByRole('textbox', { name: 'Search', exact: true }).fill('needle')
    await expect(window.locator('.search-count')).toHaveText('1')

    await window.keyboard.press('Enter')
    await expect(next).toBeFocused()
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
    await window.keyboard.type('Q')

    await expect(first).toHaveValue('aZpha ')
    await clickApplicationMenuItem(app, 'View', 'Tree')

    await expect(window.getByRole('textbox', { name: 'Node 1', exact: true })).toHaveValue('Tree origin')
  })

  // @requirement PRODUCT.md §20.2.26
  // @requirement PRODUCT.md §20.14
  test('keeps Visual motions after switching searches', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'one', text: 'alpha apple\nbeta apple', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await window.keyboard.press('l')
    await window.keyboard.press('v')
    await window.keyboard.press('l')

    await window.keyboard.press('Meta+f')
    await window.getByRole('textbox', { name: 'Search', exact: true }).fill('apple')
    await expect(window.locator('.search-match')).toHaveCount(2)
    await window.keyboard.press('Meta+;')
    await expect(window.getByRole('searchbox')).toBeFocused()
    await window.keyboard.press('Escape')

    await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
    expect(await window.evaluate(() => getSelection()?.toString())).toBe('lp')
    await window.keyboard.press('l')
    await window.keyboard.press('d')

    await expect(window.getByRole('textbox', { name: 'Node 1', exact: true })).toHaveText('aa apple\nbeta apple')
  })

  // @requirement PRODUCT.md §20.2.26
  test('resumes Replace after canceling Find and preserves Undo', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'one', text: 'alpha apple', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await window.keyboard.press('l')
    await window.keyboard.press('R')
    await window.keyboard.type('Z')

    await window.keyboard.press('Meta+f')
    await window.getByRole('textbox', { name: 'Search', exact: true }).fill('apple')
    await window.keyboard.press('Escape')
    await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')
    await window.keyboard.type('Q')
    await window.keyboard.press('Escape')

    const editor = window.getByRole('textbox', { name: 'Node 1', exact: true })
    await expect(editor).toHaveText('aZQha apple')
    await window.keyboard.press('u')
    await expect(editor).toHaveText('aZpha apple')
    await window.keyboard.press('u')
    await expect(editor).toHaveText('alpha apple')
  })

  test('commits pending Replace when reopening Find after a text click', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'one', text: 'apple apple', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await window.keyboard.press('Meta+f')
    const prompt = window.getByRole('textbox', { name: 'Search', exact: true })
    await prompt.fill('apple')
    await window.keyboard.press('Enter')
    await expect(window.locator('.search-count')).toHaveText('2 / 2')
    await window.getByRole('textbox', { name: 'Node 1', exact: true }).click()
    await window.keyboard.press('0')
    await window.keyboard.press('w')
    await window.keyboard.press('R')
    await window.keyboard.type('berry')

    await window.keyboard.press('Meta+f')
    await prompt.fill('berry')

    await expect(window.locator('.search-count')).toHaveText('1')
    await expect(window.getByLabel('Vim mode')).toHaveText('REPLACE')
  })

  test('retains Visual for empty and absent results and finishes it only on a match', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'one', text: 'apple apple', children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'one' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await window.keyboard.press('v')
    await window.keyboard.press('l')
    await window.keyboard.press('Meta+f')
    await window.keyboard.press('Enter')

    await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')

    await window.keyboard.press('Meta+f')
    await window.getByRole('textbox', { name: 'Search', exact: true }).fill('absent')
    await window.keyboard.press('Enter')
    await expect(window.locator('.search-count')).toHaveText('0')
    await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')

    await window.keyboard.press('Meta+f')
    await window.getByRole('textbox', { name: 'Search', exact: true }).fill('apple')
    await window.keyboard.press('Enter')
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
    await expect(window.locator('.search-count')).toHaveText('2 / 2')
  })
})
