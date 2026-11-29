// @editing-modes: both
import type { Locator } from '@playwright/test'
import {
  describeForEachEditingMode,
  expect,
  launchTree,
  seedDocument,
  setAgendaToday,
  setCursor,
  test,
} from './fixtures'

const textOf = (input: Locator) =>
  input.evaluate((element) => (element instanceof HTMLTextAreaElement ? element.value : (element.textContent ?? '')))

// `#`, `@` and `&` are ordinary text: no recognition, highlighting, completion catalog or case change.
describeForEachEditingMode('Marker-like text', ({ mode, screenshotName }) => {
  for (const view of ['Tree', 'Agenda'] as const) {
    // @requirement PRODUCT.md §20.2.4
    test(`keeps the typed case after #, @ and & through composition and Replace in ${view}`, async ({
      userDataDir,
    }, testInfo) => {
      const prefix = view === 'Tree' ? '' : '2026-10-08 '
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'n', text: prefix, children: [] },
            { id: 'old', text: '#OldName @OldPerson &OldMeeting', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'n' },
      })
      const { window } = await launchTree(userDataDir)
      await setAgendaToday(window)
      if (view === 'Agenda') {
        await window.keyboard.press('Meta+p')
        await window.locator('.agenda-row[data-node-id="n"]').click()
      }
      const input = window.getByRole('textbox', { name: view === 'Tree' ? 'Node 1' : 'Agenda node n', exact: true })
      const text = () => textOf(input)
      const popup = window.locator('.date-popup')
      if (mode === 'vim') {
        await window.keyboard.press('Escape')
        await window.keyboard.press('i')
      }
      await setCursor(input, prefix.length)

      await window.keyboard.type('#Work @')
      const composition = await window.context().newCDPSession(window)
      await composition.send('Input.imeSetComposition', { text: 'A', selectionStart: 1, selectionEnd: 1 })
      await expect.poll(text).toBe(`${prefix}#Work @A`)
      await composition.send('Input.insertText', { text: 'A' })
      await window.keyboard.type('nna &Meeting #ÄÖ')

      await expect.poll(text).toBe(`${prefix}#Work @Anna &Meeting #ÄÖ`)
      await expect(input).toBeFocused()
      await expect(popup).toHaveCount(0)
      // Marker-like text adds no decoration, so an otherwise plain Tree row keeps its plain editor.
      if (view === 'Tree') expect(await input.evaluate((element) => element instanceof HTMLTextAreaElement)).toBe(true)
      if (mode === 'vim') await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')

      // Composition that ends inside marker-like text keeps its case and the caret after it.
      await setCursor(input, prefix.length + 3)
      await composition.send('Input.imeSetComposition', { text: 'Ü', selectionStart: 1, selectionEnd: 1 })
      await composition.send('Input.insertText', { text: 'Ü' })
      await composition.detach()
      await window.keyboard.type('Q')

      await expect.poll(text).toBe(`${prefix}#WoÜQrk @Anna &Meeting #ÄÖ`)
      await expect(popup).toHaveCount(0)
      await window.screenshot({ path: testInfo.outputPath(screenshotName(`marker-case-${view}.png`)) })

      if (view === 'Tree') {
        await expect
          .poll(() => textOf(window.getByRole('textbox', { name: 'Node 2', exact: true })))
          .toBe('#OldName @OldPerson &OldMeeting')
      }

      if (mode === 'vim') {
        await window.keyboard.press('Escape')
        await setCursor(input, prefix.length + 1)
        await window.keyboard.press('R')
        await window.keyboard.type('Z')
        await window.keyboard.press('Backspace')
        await window.keyboard.type('XY')
        await window.keyboard.press('Escape')

        await expect.poll(text).toBe(`${prefix}#XYÜQrk @Anna &Meeting #ÄÖ`)

        await window.keyboard.press('u')

        await expect.poll(text).toBe(`${prefix}#WoÜQrk @Anna &Meeting #ÄÖ`)
      }
    })
  }

  // @requirement PRODUCT.md §20.9
  // @requirement PRODUCT.md §20.16.5
  test('offers date and keyword completion directly after # @ and &', async ({ userDataDir }, testInfo) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'n', text: 'Plan ', children: [] }], keywords: ['Tomorrow plan', 'Alex'] },
      location: { currentParentId: null, selectedNodeId: 'n' },
    })
    const { window } = await launchTree(userDataDir)
    await setAgendaToday(window)
    const input = window.getByRole('textbox', { name: 'Node 1', exact: true })
    const text = () => textOf(input)
    if (mode === 'vim') {
      await window.keyboard.press('Escape')
      await window.keyboard.press('i')
    }
    await setCursor(input, 5)

    await window.keyboard.type('#tomo')
    const combined = window.getByRole('listbox', { name: 'Date and keyword suggestions' })
    await expect(combined).toBeVisible()
    await expect(combined.getByRole('option').first()).toContainText('2026-10-09')
    await expect(combined.getByRole('option').last()).toContainText('Tomorrow plan')
    await window.screenshot({ path: testInfo.outputPath(screenshotName('marker-date-keyword.png')) })
    await combined.getByRole('option').first().click()

    await expect.poll(text).toBe('Plan #2026-10-09')
    await expect(input).toBeFocused()
    await expect(input.locator('.date-future')).toHaveText('2026-10-09')
    await expect(combined).toHaveCount(0)

    await window.keyboard.type(' @al')
    const keywords = window.getByRole('listbox', { name: 'Keyword suggestions' })
    await expect(keywords.getByRole('option')).toHaveCount(1)
    await expect(keywords.getByRole('option')).toContainText('Alex')
    await window.keyboard.press('Tab')

    await expect.poll(text).toBe('Plan #2026-10-09 @Alex')
    await expect(input).toBeFocused()
    if (mode === 'vim') await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')

    await window.keyboard.type(' &Alex')

    await expect.poll(text).toBe('Plan #2026-10-09 @Alex &Alex')
    await expect(window.locator('.date-popup')).toHaveCount(0)
    await expect(input.locator('.keyword-text')).toHaveText(['Alex', 'Alex'])
  })

  // @requirement PRODUCT.md §20.14
  // @requirement PRODUCT.md §20.14.2
  // @requirement PRODUCT.md §20.14.3
  test('searches # @ and & terms literally with ancestors, smart case, stable selection and inert Tab', async ({
    userDataDir,
  }, testInfo) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'start', text: 'Start', children: [] },
          {
            id: 'team',
            text: 'Team Anna',
            children: [
              { id: 'plan', text: 'Plan #Launch &Review', children: [] },
              { id: 'notes', text: 'Notes @anna', children: [] },
            ],
          },
          { id: 'other', text: 'Other #launch', children: [] },
          { id: 'unrelated', text: 'Unrelated &review', children: [] },
          { id: 'trip', text: 'Trip #東京', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'start' },
    })
    const { window } = await launchTree(userDataDir)
    await expect(window.locator('[data-node-id="start"] .node-input')).toBeFocused()
    await window.keyboard.press('Meta+;')
    const popup = window.getByRole('dialog', { name: 'Search' })
    const input = popup.getByRole('searchbox', { name: 'Search query' })
    const results = popup.getByRole('listbox', { name: 'Search results' })
    const texts = results.locator('.recent-node-text')
    const position = popup.getByLabel('Result position')

    await expect(input).toBeFocused()
    await expect(input).toHaveAttribute('placeholder', 'Search text')
    await expect(popup.getByText('↑↓ Select ↵ Open Esc Close')).toBeVisible()

    await input.fill('#launch')
    await expect(texts).toHaveText(['Plan #Launch &Review', 'Other #launch'])
    await expect(results.locator('.node-search-match')).toHaveText(['#Launch', '#launch'])
    await expect(popup.getByRole('listbox')).toHaveCount(1)

    await input.fill('#Launch')
    await expect(texts).toHaveText(['Plan #Launch &Review'])

    await input.fill('anna &review')
    await expect(texts).toHaveText(['Plan #Launch &Review'])
    await expect(results.locator('.node-search-match')).toHaveCount(2)
    await expect(results.locator('.recent-node-text .node-search-match')).toHaveText(['&Review'])

    await input.fill('@Anna')
    await expect(popup.getByText('No results', { exact: true })).toBeVisible()
    await input.fill('@anna')
    await expect(texts).toHaveText(['Notes @anna'])
    await input.fill('&')
    await expect(texts).toHaveText(['Plan #Launch &Review', 'Unrelated &review'])
    await expect(popup.getByText('↑↓ Select ↵ Open Esc Close')).toBeVisible()

    await input.fill('#launch')
    await expect(texts).toHaveText(['Plan #Launch &Review', 'Other #launch'])
    await input.press('ArrowDown')
    await expect(position).toHaveText('2 / 2')
    await input.press('End')
    await input.press('Space')
    await input.press('Space')
    await expect(input).toHaveValue('#launch  ')
    await expect(position).toHaveText('2 / 2')
    await input.fill('#launch  #launch')
    await expect(results).toHaveAttribute('aria-busy', 'false')
    await expect(position).toHaveText('2 / 2')

    await input.press('Tab')
    await input.press('Shift+Tab')
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('#launch  #launch')
    await expect(position).toHaveText('2 / 2')
    await window.screenshot({ path: testInfo.outputPath(screenshotName('marker-literal-search.png')) })

    await input.press('Enter')
    await expect(popup).toHaveCount(0)
    const other = window.locator('[data-node-id="other"] .node-input')
    await expect(other).toBeFocused()

    await window.keyboard.press('Meta+;')
    await input.fill('#la')
    await expect(texts).toHaveText(['Plan #Launch &Review', 'Other #launch'])
    await input.press('Escape')
    await expect(popup).toHaveCount(0)
    await expect(other).toBeFocused()

    await window.keyboard.press('Meta+;')
    await input.fill('#')
    const ime = await window.context().newCDPSession(window)
    await ime.send('Input.imeSetComposition', { text: '東京', selectionStart: 2, selectionEnd: 2 })
    await expect(input).toHaveValue('#東京')
    await window.keyboard.press('Escape')
    await window.keyboard.press('Tab')
    await expect(popup).toBeVisible()
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('#東京')
    await ime.send('Input.insertText', { text: '東京' })
    await expect(input).toHaveValue('#東京')
    await expect(texts).toHaveText(['Trip #東京'])
    await ime.detach()
    await window.keyboard.press('Escape')
    await expect(popup).toHaveCount(0)
  })
})

test.describe('Marker-like text in scoped lists and keywords', () => {
  test.use({ editingMode: 'vim' })

  // @requirement PRODUCT.md §20.14.6
  // @requirement PRODUCT.md §20.16.2
  // @requirement PRODUCT.md §20.16.3
  test('filters marked and starred lists literally and recognizes keywords after #', async ({
    userDataDir,
  }, testInfo) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'plain', text: 'plain #launch @anna', children: [] },
          { id: 'ship', text: 'Ship #Launch', marked: true, children: [] },
          { id: 'call', text: 'Call @anna', marked: true, starred: true, children: [] },
          { id: 'read', text: 'Read #launchpad', starred: true, children: [] },
        ],
        keywords: ['launch'],
      },
      location: { currentParentId: null, selectedNodeId: 'plain' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const titles = (dialog: string) => window.getByRole('dialog', { name: dialog }).locator('.recent-node-text')
    const search = window.getByRole('searchbox', { name: 'Search query' })
    const row = (id: string) => window.locator(`.node-row[data-node-id="${id}"]`)

    await expect(row('plain').locator('.keyword-text')).toHaveText(['launch'])
    await expect(row('ship').locator('.keyword-text')).toHaveText(['Launch'])
    await expect(row('read').locator('.keyword-text')).toHaveCount(0)

    await window.keyboard.press('Space')
    await window.keyboard.press('m')
    await expect(search).toHaveAttribute('placeholder', 'Filter marked nodes')
    await expect(titles('Marked nodes')).toHaveText(['Call @anna', 'Ship #Launch'])
    await search.fill('#launch')
    await expect(titles('Marked nodes')).toHaveText(['Ship #Launch'])
    await search.fill('#LAUNCH')
    await expect(
      window.getByRole('dialog', { name: 'Marked nodes' }).getByText('No results', { exact: true }),
    ).toBeVisible()
    await search.fill('@anna')
    await expect(titles('Marked nodes')).toHaveText(['Call @anna'])
    await window.keyboard.press('Escape')

    await window.keyboard.press('Space')
    await window.keyboard.press('s')
    await expect(titles('Starred nodes')).toHaveText(['Call @anna', 'Read #launchpad'])
    await search.fill('#launch')
    await expect(titles('Starred nodes')).toHaveText(['Read #launchpad'])
    await window.keyboard.press('Escape')

    await window.keyboard.press('Meta+;')
    const results = window.getByRole('dialog', { name: 'Search' }).getByRole('listbox', { name: 'Search results' })
    await search.fill('#launch')
    await expect(results.locator('.recent-node-text')).toHaveText([
      'Ship #Launch',
      'Read #launchpad',
      'plain #launch @anna',
    ])
    await expect(results.locator('.keyword-text')).toHaveText(['Launch', 'launch'])
    await window.screenshot({ path: testInfo.outputPath('marker-keyword-search.png') })
    await window.keyboard.press('Escape')

    await window.keyboard.press('Space')
    await window.keyboard.press('k')
    await expect(titles('Keywords')).toHaveText(['launch'])
    await window.keyboard.press('Enter')
    await expect(window.getByRole('heading', { name: 'launch' })).toBeVisible()
    await expect(row('plain')).toHaveCount(1)
    await expect(row('ship')).toHaveCount(1)
    await expect(row('read')).toHaveCount(0)
    await expect(row('call')).toHaveCount(0)
  })
})
