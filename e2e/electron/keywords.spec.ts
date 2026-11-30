// @editing-modes: both
import type { Locator } from '@playwright/test'
import {
  test,
  expect,
  launchTree,
  seedDocument,
  closeApp,
  describeForEachEditingMode,
  readPersisted,
  setMainWindowBounds,
  setCursor,
} from './fixtures'

const roots = [
  { id: 'meet', text: 'Meet Alex   and Top  Bob today', children: [] },
  { id: 'tree', text: 'Tree project', children: [{ id: 'vim', text: 'alex needs Vim', children: [] }] },
  {
    id: 'telegram',
    text: 'Telegram',
    children: [{ id: 'team', text: 'team', children: [{ id: 'reviews', text: 'ALEX reviews code', children: [] }] }],
  },
]

const caretOffset = (editor: Locator): Promise<number> =>
  editor.evaluate((element) => {
    if (element instanceof HTMLTextAreaElement) return element.selectionStart ?? -1
    const selection = element.ownerDocument.getSelection()
    if (selection === null || selection.rangeCount === 0) return -1
    const range = selection.getRangeAt(0)
    if (!element.contains(range.startContainer)) return -1
    const before = element.ownerDocument.createRange()
    before.selectNodeContents(element)
    before.setEnd(range.startContainer, range.startOffset)
    return before.toString().length
  })

test.describe('Vim editing only: keywords', () => {
  test.use({ editingMode: 'vim' })

  // @requirement PRODUCT.md §20.16
  // @requirement PRODUCT.md §20.16.1
  // @requirement PRODUCT.md §20.16.2
  // @requirement PRODUCT.md §20.16.3
  // @requirement PRODUCT.md §20.16.4
  // @requirement PRODUCT.md §20.2.32
  test('marks, lists and opens keywords, creates in the view and keeps keywords after a restart', async ({
    userDataDir,
  }, testInfo) => {
    seedDocument(userDataDir, { document: { roots }, location: { currentParentId: null, selectedNodeId: 'meet' } })
    const first = await launchTree(userDataDir, { initialMode: 'normal' })
    const { window } = first
    await setMainWindowBounds(first.app, { width: 700, height: 500 })
    const meet = window.locator('.node-row[data-node-id="meet"] .node-input')

    await setCursor(meet, 6)
    for (const key of ['Space', 't', 'k']) await window.keyboard.press(key)
    await expect(meet.locator('.keyword-text')).toHaveText(['Alex'])

    // Character Visual over `Top  B` marks the whole words `Top  Bob`, stored with one space.
    await setCursor(meet, 16)
    await window.keyboard.press('v')
    for (let step = 0; step < 5; step += 1) await window.keyboard.press('l')
    for (const key of ['Space', 't', 'k']) await window.keyboard.press(key)
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
    await expect(meet.locator('.keyword-text')).toHaveText(['Alex', 'Top  Bob'])
    await expect(meet).toHaveText('Meet Alex   and Top  Bob today')
    const weights = await meet
      .locator('.keyword-text')
      .evaluateAll((spans) => spans.map((span) => getComputedStyle(span).fontWeight))
    expect(weights).toEqual(['700', '700'])
    await expect(window).toHaveScreenshot('keywords-tree.png')

    await setCursor(meet, 6)
    await window.keyboard.press('Enter')
    await expect(meet).toBeFocused()
    await expect(window.getByRole('heading', { name: 'Alex' })).toHaveCount(0)
    await expect.poll(() => caretOffset(meet)).toBe(6)

    for (const key of ['Space', 's']) await window.keyboard.press(key)
    const list = window.getByRole('dialog', { name: 'Search' })
    await expect(list.getByRole('option')).toHaveText(['Alex', 'Top Bob'])
    await expect(list).toHaveScreenshot('keywords-list.png')

    // The filter ignores case, and so does the highlight of its matches.
    await list.getByRole('searchbox', { name: 'Search query' }).fill('aL')
    await expect(list.getByRole('option').first()).toHaveText('Alex')
    await expect(list.getByRole('option').first().locator('.node-search-match')).toHaveText('Al')
    await list.screenshot({ path: testInfo.outputPath('keywords-list-filtered.png') })
    await window.keyboard.press('Enter')

    const location = window.locator('.location-bar')
    await expect(location).toHaveText(/^Keyword\s*›\s*Alex$/)
    await expect(location.locator('.location-root')).toHaveCount(0)
    await expect(window.getByRole('heading', { name: 'Alex' })).toBeVisible()
    await expect(window.locator('.keyword-path-label')).toHaveText(['Tree project', 'Telegram › team'])
    const rows = window.locator('.node-list .node-row')
    await expect(rows).toHaveCount(3)
    expect(
      await rows.evaluateAll((elements) => elements.map((element) => element.getAttribute('data-node-id'))),
    ).toEqual(['meet', 'vim', 'reviews'])
    const path = await window.locator('.keyword-path-label').first().boundingBox()
    const text = await window.locator('.node-row[data-node-id="vim"] .node-input').boundingBox()
    expect(Math.abs(path!.x - text!.x)).toBeLessThanOrEqual(1)
    expect(path!.y + path!.height).toBeLessThanOrEqual(text!.y + 1)
    await expect(window).toHaveScreenshot('keywords-view.png')

    // `o` on a row creates a sibling in its real parent, shown in the same path group.
    await window.locator('.node-row[data-node-id="vim"] .node-input').click()
    await window.keyboard.press('Escape')
    await window.keyboard.press('o')
    await window.keyboard.type('follow up')
    await window.keyboard.press('Escape')
    await expect(rows).toHaveCount(4)
    await expect(rows.nth(2).locator('.node-input')).toHaveText('follow up')

    // `k` from the first row selects the heading; `o` there creates a node that mentions the keyword.
    await window.locator('.node-row[data-node-id="meet"] .node-input').click()
    await window.keyboard.press('Escape')
    await window.keyboard.press('g')
    await window.keyboard.press('g')
    await expect(window.getByRole('heading', { name: 'Alex' })).toBeFocused()
    await expect(window.locator('.node-focus-marker')).toHaveCount(0)
    expect(await window.evaluate(() => globalThis.getSelection()?.rangeCount ?? 0)).toBe(0)
    await expect(window).toHaveScreenshot('keywords-heading-normal.png')
    await window.keyboard.press('o')
    await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')
    await window.keyboard.type('called')
    await window.keyboard.press('Escape')
    await expect(rows.last().locator('.node-input')).toHaveText('Alex called')

    await window.keyboard.press('Control+o')
    await expect(window.getByRole('heading', { name: 'Alex' })).toHaveCount(0)
    await expect(location).not.toContainText('Keyword')
    await expect(window.locator('.node-row[data-node-id="meet"] .node-input')).toBeFocused()

    // Quitting saves pending changes, including the keywords and the nodes created in the view.
    await closeApp(first.app)

    const saved = readPersisted(userDataDir) as { version: number; document: { keywords?: string[] } }
    expect(saved.version).toBe(7)
    expect(saved.document.keywords).toEqual(['Alex', 'Top Bob'])
    expect(readPersisted(userDataDir).document.roots.at(-1)?.text).toBe('Alex called')
    expect(readPersisted(userDataDir).document.roots[1]!.children.map(({ text }) => text)).toEqual([
      'alex needs Vim',
      'follow up',
    ])

    const second = await launchTree(userDataDir, { initialMode: 'normal' })
    await expect(second.window.locator('.node-row[data-node-id="meet"] .keyword-text')).toHaveText(['Alex', 'Top  Bob'])
  })
})

test.describe('Vim editing only: keyword heading history', () => {
  test.use({ editingMode: 'vim' })

  // @requirement PRODUCT.md §20.16.4
  test('undoes a deletion of the last row with u while the heading holds the selection', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'bob', text: 'Call Bob now', children: [] },
          { id: 'other', text: 'Other', children: [] },
        ],
        keywords: ['Bob'],
      },
      location: { currentParentId: null, selectedNodeId: 'bob' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const rows = window.locator('.node-list .node-row')
    const heading = window.getByRole('heading', { name: 'Bob', exact: true })

    for (const key of ['Space', 's']) await window.keyboard.press(key)
    await window.keyboard.press('Enter')
    await expect(rows).toHaveCount(1)
    await window.keyboard.press('d')
    await window.keyboard.press('d')
    await expect(rows).toHaveCount(0)
    await expect(heading).toBeFocused()

    await window.keyboard.press('u')

    await expect(rows).toHaveCount(1)
    await expect(rows.locator('.node-input')).toHaveText('Call Bob now')
    await expect(window.locator('.location-bar')).toHaveText(/^Keyword\s*›\s*Bob$/)
  })

  // @requirement PRODUCT.md §20.16.4
  test('returns from the selected heading with Ctrl+O and creates nothing', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'bob', text: 'Call Bob now', children: [] }], keywords: ['Bob'] },
      location: { currentParentId: null, selectedNodeId: 'bob' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const heading = window.getByRole('heading', { name: 'Bob', exact: true })

    for (const key of ['Space', 's']) await window.keyboard.press(key)
    await window.keyboard.press('Enter')
    await window.keyboard.press('k')
    await expect(heading).toBeFocused()

    await window.keyboard.press('Control+o')

    await expect(heading).toHaveCount(0)
    await expect(window.locator('.node-list .node-row')).toHaveCount(1)
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
  })

  // @requirement PRODUCT.md §20.16.4
  test('gives the selection back to the row the heading left when that row is clicked', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'bob', text: 'Call Bob now', children: [] }], keywords: ['Bob'] },
      location: { currentParentId: null, selectedNodeId: 'bob' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const heading = window.getByRole('heading', { name: 'Bob', exact: true })
    const row = window.locator('.node-row[data-node-id="bob"] .node-input')

    for (const key of ['Space', 's']) await window.keyboard.press(key)
    await window.keyboard.press('Enter')
    await window.keyboard.press('k')
    await expect(heading).toBeFocused()

    await row.click({ position: { x: 4, y: 8 } })
    await expect(row).toBeFocused()
    for (const key of ['Space', 't', 'k']) await window.keyboard.press(key)

    await expect(row.locator('.keyword-text')).toHaveText(['Call', 'Bob'])
    await expect(heading).toBeVisible()
  })

  // @requirement PRODUCT.md §20.2.31
  // @requirement PRODUCT.md §20.16.4
  test('closes the branches Find opened when a keyword view opens at the root level', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'first', text: 'First group', children: [{ id: 'one', text: 'needle one', children: [] }] },
          { id: 'second', text: 'Second group', children: [{ id: 'two', text: 'needle two', children: [] }] },
          { id: 'call', text: 'Call Alex', children: [] },
        ],
        keywords: ['Alex'],
      },
      location: { currentParentId: null, selectedNodeId: 'call' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const row = (id: string) => window.locator(`.node-row[data-node-id="${id}"]`)

    // Find opens both branches on its way to the second match.
    await window.keyboard.press('/')
    await window.keyboard.type('needle')
    await window.keyboard.press('Enter')
    await expect(row('one').locator('.node-input')).toBeFocused()
    await window.keyboard.press('n')
    await expect(row('two').locator('.node-input')).toBeFocused()
    await expect(row('one')).toHaveCount(1)

    for (const key of ['Space', 's']) await window.keyboard.press(key)
    await window.keyboard.press('Enter')
    await expect(window.locator('.location-bar')).toHaveText(/^Keyword\s*›\s*Alex$/)
    await window.keyboard.press('Control+o')

    // As Escape would, leaving Tree's rows keeps only the path to the selection being left.
    await expect(window.locator('.location-bar')).not.toContainText('Keyword')
    await expect(row('two').locator('.node-input')).toBeFocused()
    await expect(row('one')).toHaveCount(0)
  })

  // @requirement PRODUCT.md §20.16.4
  test('keeps the heading selected after Find opened from it is cancelled', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'bob', text: 'Call Bob now', children: [] }], keywords: ['Bob'] },
      location: { currentParentId: null, selectedNodeId: 'bob' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const heading = window.getByRole('heading', { name: 'Bob', exact: true })

    for (const key of ['Space', 's']) await window.keyboard.press(key)
    await window.keyboard.press('Enter')
    await window.keyboard.press('k')
    await expect(heading).toBeFocused()

    await window.keyboard.press('Meta+f')
    await expect(window.locator('[aria-label="Find in current view"] :focus')).toHaveCount(1)
    await window.keyboard.press('Escape')

    await expect(heading).toBeFocused()
    for (const key of ['Space', 't', 'k']) await window.keyboard.press(key)
    await expect(window.locator('.node-row[data-node-id="bob"] .keyword-text')).toHaveCount(0)
  })

  // @requirement PRODUCT.md §20.2.9
  // @requirement PRODUCT.md §20.2.26
  // @requirement PRODUCT.md §20.16.4
  test('moves to the last row with G and finds from before the first row on the heading', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'first', text: 'target Alex first', children: [] },
          { id: 'middle', text: 'Alex middle', children: [] },
          { id: 'last', text: 'Alex target last', children: [] },
        ],
        keywords: ['Alex'],
      },
      location: { currentParentId: null, selectedNodeId: 'first' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const heading = window.getByRole('heading', { name: 'Alex', exact: true })
    const row = (id: string) => window.locator(`.node-row[data-node-id="${id}"] .node-input`)
    for (const key of ['Space', 's']) await window.keyboard.press(key)
    await window.keyboard.press('Enter')
    await window.keyboard.press('k')
    await expect(heading).toBeFocused()

    await window.keyboard.press('G')

    await expect(row('last')).toBeFocused()

    // A count selects the counted row from the heading, as it does from a row.
    for (const key of ['g', 'g']) await window.keyboard.press(key)
    await expect(heading).toBeFocused()
    for (const key of ['2', 'G']) await window.keyboard.press(key)
    await expect(row('middle')).toBeFocused()
    for (const key of ['g', 'g']) await window.keyboard.press(key)
    await expect(heading).toBeFocused()
    for (const key of ['3', 'g', 'g']) await window.keyboard.press(key)
    await expect(row('last')).toBeFocused()

    // Find opened from the heading starts before the first row, so its match at the start of that row comes first.
    for (const key of ['g', 'g']) await window.keyboard.press(key)
    await expect(heading).toBeFocused()
    await window.keyboard.press('/')
    await window.keyboard.type('target')
    await window.keyboard.press('Enter')
    await expect(row('first')).toBeFocused()
    for (const key of ['g', 'g']) await window.keyboard.press(key)
    await expect(heading).toBeFocused()

    await window.keyboard.press('n')

    await expect(row('first')).toBeFocused()

    for (const key of ['g', 'g']) await window.keyboard.press(key)
    await window.keyboard.press('N')

    await expect(row('last')).toBeFocused()

    // A count moves by that many matches from the heading, as it does from a row.
    for (const key of ['g', 'g']) await window.keyboard.press(key)
    for (const key of ['2', 'n']) await window.keyboard.press(key)
    await expect(row('last')).toBeFocused()
    for (const key of ['g', 'g']) await window.keyboard.press(key)
    for (const key of ['2', 'N']) await window.keyboard.press(key)
    await expect(row('first')).toBeFocused()
  })

  // @requirement PRODUCT.md §20.16.4
  test('returns to the notes caret when the keyword was opened from Global Search in Help', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'entry', text: 'Ask Alex about the meeting', children: [] }], keywords: ['Alex'] },
      location: { currentParentId: null, selectedNodeId: 'entry' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const editor = window.locator('.node-row[data-node-id="entry"] .node-input')
    for (const key of ['1', '7', 'l']) await window.keyboard.press(key)
    await expect.poll(() => caretOffset(editor)).toBe(17)
    for (const key of ['Space', 'h', 'h']) await window.keyboard.press(key)
    await expect(window.getByRole('region', { name: 'Vim shortcuts (read only)' })).toBeVisible()
    for (const key of ['Space', 's']) await window.keyboard.press(key)
    await expect(window.getByRole('dialog', { name: 'Search' })).toBeVisible()
    await window.keyboard.press('Enter')
    await expect(window.locator('.location-bar')).toHaveText(/^Keyword\s*›\s*Alex$/)

    await window.keyboard.press('Control+o')

    await expect(window.locator('.location-bar')).not.toContainText('Keyword')
    await expect(editor).toBeFocused()
    await expect.poll(() => caretOffset(editor)).toBe(17)
  })
})

test.describe('Keyword view in the dark appearance', () => {
  test.use({ editingMode: 'vim' })

  // @requirement PRODUCT.md §20.16.4
  test('keeps the heading, path headings, bold occurrences and completion legible', async ({
    userDataDir,
  }, testInfo) => {
    seedDocument(userDataDir, {
      document: { roots, keywords: ['Alex'] },
      location: { currentParentId: null, selectedNodeId: 'meet' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await setMainWindowBounds(app, { width: 700, height: 400 })
    await window.evaluate(() => globalThis.window.treeApi.setAppearance('dark'))
    await window.emulateMedia({ colorScheme: 'dark' })
    await expect(window.locator('html')).toHaveAttribute('data-appearance', 'dark')
    await window.reload()
    await expect(window.getByRole('textbox', { name: 'Node 1', exact: true })).toBeVisible()

    for (const key of ['Space', 's']) await window.keyboard.press(key)
    await window.keyboard.press('Enter')
    await expect(window.locator('.keyword-path-label')).toHaveText(['Tree project', 'Telegram › team'])

    await expect(window).toHaveScreenshot('keywords-view-dark.png')

    await window.keyboard.press('A')
    await window.keyboard.type(' Al')
    const completion = window.getByRole('listbox', { name: 'Keyword suggestions' })
    const label = completion.locator('.completion-keyword-label')
    await expect(label).toHaveText('Alex')
    await expect(label).toHaveCSS('font-weight', '700')
    await expect(label).toHaveCSS('color', 'rgb(185, 240, 239)')
    await completion.screenshot({ path: testInfo.outputPath('keyword-completion-dark.png') })
  })
})

test.describe('Keywords in Search paths', () => {
  test.use({ editingMode: 'vim' })

  // @requirement PRODUCT.md §20.16.2
  test('shows path keywords as the parent shows them, outside its link text', async ({ userDataDir }, testInfo) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          {
            id: 'linked',
            text: 'See https://example.com/Launch',
            links: [{ start: 4, end: 30, url: 'https://example.com/Launch' }],
            children: [{ id: 'draft', text: 'Review draft', children: [] }],
          },
          {
            id: 'plain',
            text: 'Launch  plan',
            children: [{ id: 'list', text: 'Review list', children: [] }],
          },
        ],
        keywords: ['Launch'],
      },
      location: { currentParentId: null, selectedNodeId: 'linked' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const row = (id: string) => window.locator(`.node-row[data-node-id="${id}"]`)
    await expect(row('plain').locator('.keyword-text')).toHaveText(['Launch'])
    await expect(row('linked').locator('.keyword-text')).toHaveCount(0)

    await window.keyboard.press('Meta+;')
    await window.getByRole('searchbox', { name: 'Search query' }).fill('Review')

    const paths = window
      .getByRole('dialog', { name: 'Search' })
      .getByRole('listbox', { name: 'Search results' })
      .locator('.recent-node-path')
    await expect(paths).toHaveText(['See https://example.com/Launch', 'Launch plan'])
    await expect(paths.nth(0).locator('.keyword-text')).toHaveCount(0)
    await expect(paths.nth(1).locator('.keyword-text')).toHaveText(['Launch'])
    await window.screenshot({ path: testInfo.outputPath('keyword-search-paths.png') })
  })
})

test.describe('Keyword underline presentation', () => {
  test.use({ editingMode: 'standard' })

  // @requirement PRODUCT.md §20.16.2
  test('shows gaps between distinct keyword underlines in Tree, Agenda and Search', async ({
    userDataDir,
  }, testInfo) => {
    const wrapped = `${'read the note '.repeat(7)}City Hall Alex`
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'dated', text: 'Team Alex 2000-01-01', marked: true, children: [] },
          { id: 'phrase', text: 'City Hall', children: [] },
          { id: 'punctuation', text: 'Team, Alex', children: [] },
          { id: 'repeat', text: 'Alex alex', children: [] },
          { id: 'wrapped', text: wrapped, children: [] },
          {
            id: 'parent',
            text: 'City Hall Alex',
            struckThrough: true,
            children: [{ id: 'review', text: 'Review Team Alex', children: [] }],
          },
        ],
        keywords: ['Team', 'Alex', 'City Hall'],
      },
      location: { currentParentId: null, selectedNodeId: 'wrapped' },
    })
    const { app, window } = await launchTree(userDataDir)
    await setMainWindowBounds(app, { width: 700, height: 500 })
    const row = (id: string) => window.locator(`.node-row[data-node-id="${id}"] .node-input`)
    const underlined = '.keyword-text.keyword-adjacent'
    const pair = row('dated').locator(underlined)
    await expect(pair).toHaveText(['Team', 'Alex'])
    await expect(pair.first()).toHaveCSS('text-decoration-line', 'underline')
    const first = (await pair.first().boundingBox())!
    const second = (await pair.last().boundingBox())!
    expect(second.x).toBeGreaterThan(first.x + first.width)
    await expect(row('phrase').locator('.keyword-text')).toHaveCSS('text-decoration-line', 'none')
    await expect(row('punctuation').locator(underlined)).toHaveCount(0)
    await expect(row('repeat').locator(underlined)).toHaveCount(0)
    await expect(row('wrapped').locator(underlined)).toHaveText(['City Hall', 'Alex'])
    expect((await row('wrapped').boundingBox())!.height).toBeGreaterThan((await row('dated').boundingBox())!.height)
    await setCursor(row('wrapped'), wrapped.indexOf('Alex'))
    await expect.poll(() => caretOffset(row('wrapped'))).toBe(wrapped.indexOf('Alex'))
    await expect(window).toHaveScreenshot('keyword-adjacent-tree.png')

    await window.keyboard.press('Meta+p')
    const agendaRow = window.locator('.agenda-row[data-node-id="dated"]').first()
    const agendaKeywords = agendaRow.locator(`.agenda-text ${underlined}`)
    await expect(agendaKeywords).toHaveText(['Team', 'Alex'])
    await expect(agendaKeywords.first()).toHaveCSS('text-decoration-line', 'underline')
    await window.screenshot({ path: testInfo.outputPath('keyword-adjacent-agenda.png') })

    await window.keyboard.press('Meta+;')
    await window.getByRole('searchbox', { name: 'Search query' }).fill('Review')
    const results = window.getByRole('listbox', { name: 'Search results' })
    const pathKeywords = results.locator(`.recent-node-path ${underlined}`)
    await expect(pathKeywords).toHaveText(['City Hall', 'Alex'])
    await expect(pathKeywords.first()).toHaveCSS('text-decoration-line', 'underline line-through')
    const titleKeywords = results.locator(`.recent-node-text ${underlined}`)
    await expect(titleKeywords).toHaveText(['Team', 'Alex'])
    await expect(titleKeywords.first()).toHaveCSS('text-decoration-line', 'underline')
    await results.screenshot({ path: testInfo.outputPath('keyword-adjacent-search.png') })
  })
})

test.describe('Keywords in standard editing', () => {
  test.use({ editingMode: 'standard' })

  // @requirement PRODUCT.md §20.16.1
  // @requirement PRODUCT.md §20.16.2
  // @requirement PRODUCT.md §20.16.4
  // @requirement PRODUCT.md §20.16.5
  test('marks with the command panel, opens with Cmd+click, creates from the heading and completes', async ({
    userDataDir,
  }) => {
    seedDocument(userDataDir, { document: { roots }, location: { currentParentId: null, selectedNodeId: 'meet' } })
    const { window } = await launchTree(userDataDir)
    const meet = window.locator('.node-row[data-node-id="meet"] .node-input')

    await setCursor(meet, 6)
    await window.keyboard.press('Meta+Shift+p')
    await window.getByRole('combobox', { name: 'Command' }).fill('toggle-keyword')
    await window.keyboard.press('Enter')
    await expect(meet.locator('.keyword-text')).toHaveText(['Alex'])

    await meet.locator('.keyword-text').click({ modifiers: ['Meta'] })
    const heading = window.getByRole('heading', { name: 'Alex' })
    await expect(heading).toBeVisible()
    await heading.click()
    await expect(heading).toBeFocused()
    await expect(window).toHaveScreenshot('keywords-heading-standard.png')
    await window.keyboard.press('Enter')
    await window.keyboard.type('joined')
    await expect(window.locator('.node-list .node-row').last().locator('.node-input')).toHaveText('Alex joined')

    await window.keyboard.press('Meta+,')
    await expect(heading).toHaveCount(0)

    const plan = window.locator('.node-row[data-node-id="tree"] .node-input')
    await plan.click()
    await window.keyboard.press('End')
    await window.keyboard.type(' al')
    const popup = window.getByRole('listbox', { name: 'Keyword suggestions' })
    await expect(popup.getByRole('option')).toHaveCount(1)
    const label = popup.locator('.completion-keyword-label')
    await expect(label).toHaveText('Alex')
    await expect(label).toHaveCSS('font-weight', '700')
    await expect(label).toHaveCSS('color', 'rgb(7, 90, 105)')
    await popup.screenshot({ path: test.info().outputPath('keyword-completion.png') })
    await window.keyboard.press('Enter')
    await expect(plan).toHaveText('Tree project Alex')
    await expect(plan.locator('.keyword-text')).toHaveText(['Alex'])
  })
})

describeForEachEditingMode('Keyword links', ({ screenshotName }) => {
  // @requirement PRODUCT.md §20.16.2
  // @requirement PRODUCT.md §20.16.4
  test('opens a keyword with Cmd+click and returns to the clicked node with Cmd+,', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots, keywords: ['Alex'] },
      location: { currentParentId: null, selectedNodeId: 'meet' },
    })
    const { window } = await launchTree(userDataDir)
    const meet = window.locator('.node-row[data-node-id="meet"] .node-input')

    await meet.locator('.keyword-text').click({ modifiers: ['Meta'] })

    await expect(window.locator('.location-bar')).toHaveText(/^Keyword\s*›\s*Alex$/)
    await expect(window.locator('.node-list .node-row')).toHaveCount(3)

    // `Keyword` names the view and does nothing when clicked, so it does not look like a link.
    const kind = window.locator('.location-bar').getByText('Keyword', { exact: true })
    const color = await kind.evaluate((element) => getComputedStyle(element).color)
    const plainCursor = await window
      .locator('.location-bar .location-current')
      .evaluate((element) => getComputedStyle(element).cursor)
    await kind.hover()
    await expect(kind).toHaveCSS('cursor', plainCursor)
    expect(plainCursor).not.toBe('pointer')
    await expect(kind).toHaveCSS('color', color)

    await window.keyboard.press('Meta+,')

    await expect(window.getByRole('heading', { name: 'Alex' })).toHaveCount(0)
    await expect(meet).toBeFocused()
    await expect(meet).toHaveText('Meet Alex   and Top  Bob today')
  })

  // @requirement PRODUCT.md §20.16.4
  // @requirement PRODUCT.md §23.1
  test('returns from Agenda opened in a keyword view to the node the view was opened from', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots, keywords: ['Alex'] },
      location: { currentParentId: 'tree', selectedNodeId: 'vim' },
    })
    const { window } = await launchTree(userDataDir)
    const origin = window.locator('.node-row[data-node-id="vim"] .node-input')
    await expect(origin).toBeFocused()

    await origin.locator('.keyword-text').click({ modifiers: ['Meta'] })
    await expect(window.locator('.location-bar')).toHaveText(/^Keyword\s*›\s*Alex$/)
    await window.keyboard.press('Meta+p')
    await expect(window.locator('.agenda-list')).toBeVisible()
    await window.keyboard.press('Meta+p')

    await expect(window.locator('.agenda-list')).toHaveCount(0)
    await expect(window.getByRole('heading', { name: 'Alex' })).toHaveCount(0)
    await expect(window.getByRole('textbox', { name: 'Current parent' })).toHaveText('Tree project')
    await expect(origin).toBeFocused()
  })

  // @requirement PRODUCT.md §20.16.2
  test('opens a keyword with Cmd+click on an occurrence in the current-parent heading', async ({
    userDataDir,
  }, testInfo) => {
    seedDocument(userDataDir, {
      document: {
        roots: [{ id: 'plans', text: 'Alex plans', children: [{ id: 'task', text: 'first task', children: [] }] }],
        keywords: ['Alex'],
      },
      location: { currentParentId: 'plans', selectedNodeId: 'task' },
    })
    const { window } = await launchTree(userDataDir)
    const heading = window.getByRole('textbox', { name: 'Current parent' })
    const occurrence = heading.locator('.keyword-text')

    await expect(occurrence).toHaveText(['Alex'])
    // The heading is bold already, so an occurrence in it keeps the heading's weight.
    expect(await occurrence.evaluate((span) => getComputedStyle(span).fontWeight)).toBe(
      await heading.evaluate((element) => getComputedStyle(element).fontWeight),
    )
    await window.screenshot({ path: testInfo.outputPath(screenshotName('keywords-parent-heading.png')) })

    await occurrence.click({ modifiers: ['Meta'] })

    await expect(window.locator('.location-bar')).toHaveText(/^Keyword\s*›\s*Alex$/)
    await expect(window.locator('.node-list .node-row')).toHaveCount(1)
  })

  // @requirement PRODUCT.md §20.16.2
  test('opens the clicked keyword from the right edge of its occurrence', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'entry', text: 'ask Alex today', children: [] }], keywords: ['Alex'] },
      location: { currentParentId: null, selectedNodeId: 'entry' },
    })
    const { window } = await launchTree(userDataDir)
    const occurrence = window.locator('.node-input .keyword-text')
    const box = (await occurrence.boundingBox())!

    // The right half of the last letter places the native caret after the occurrence, outside its range.
    await occurrence.click({ modifiers: ['Meta'], position: { x: box.width * 0.95, y: box.height / 2 } })

    await expect(window.locator('.location-bar')).toHaveText(/^Keyword\s*›\s*Alex$/)
  })

  // @requirement PRODUCT.md §20.16.2
  // @requirement PRODUCT.md §20.16.4
  test('opens the clicked keyword from a read-only Agenda row with a hand pointer', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [{ id: 'entry', text: 'Team asks Alex 2000-01-01', marked: true, children: [] }],
        keywords: ['Alex', 'Team'],
      },
      location: { currentParentId: null, selectedNodeId: 'entry' },
    })
    const { window } = await launchTree(userDataDir)
    await window.keyboard.press('Meta+p')
    const row = window.locator('.agenda-row[data-node-id="entry"]').first()
    await expect(row.locator('.node-input')).toHaveCount(0)
    const occurrences = row.locator('.agenda-text .keyword-text')
    await expect(occurrences).toHaveText(['Team', 'Alex'])
    await window.keyboard.down('Meta')
    await expect(occurrences.last()).toHaveCSS('cursor', 'pointer')

    await occurrences.last().click({ modifiers: ['Meta'] })
    await window.keyboard.up('Meta')

    await expect(window.locator('.location-bar')).toHaveText(/^Keyword\s*›\s*Alex$/)
  })
})

test.describe('Keyword view dragging', () => {
  test.use({ editingMode: 'standard' })

  // @requirement PRODUCT.md §20.16.4
  test('does not start a drag when a row is held', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'call', text: 'Call Alex now', children: [] }], keywords: ['Alex'] },
      location: { currentParentId: null, selectedNodeId: 'call' },
    })
    const { window } = await launchTree(userDataDir)
    const row = window.locator('.node-row[data-node-id="call"] .node-input')
    await row.locator('.keyword-text').click({ modifiers: ['Meta'] })
    await expect(window.locator('.location-bar')).toHaveText(/^Keyword\s*›\s*Alex$/)
    const box = (await row.boundingBox())!
    await window.mouse.move(box.x + 8, box.y + box.height / 2)

    await window.mouse.down()
    // Longer than the hold that starts a drag in Tree.
    await window.waitForTimeout(500)

    await expect(window.locator('.node-row-dragging')).toHaveCount(0)
    await expect(window.locator('body')).not.toHaveClass(/node-drag-active/)
    await window.mouse.up()
    await expect(row).toBeFocused()
  })
})

describeForEachEditingMode('Keyword view horizontal navigation', () => {
  // @requirement PRODUCT.md §4.3
  // @requirement PRODUCT.md §20.16.4
  test('keeps the first editor at its left boundary and crosses to a displayed neighbor', async ({
    userDataDir,
  }, testInfo) => {
    const firstText = 'Alex first'
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'parent', text: 'Hidden parent', children: [{ id: 'first', text: firstText, children: [] }] },
          { id: 'next', text: 'Alex next', children: [] },
        ],
        keywords: ['Alex'],
      },
      location: { currentParentId: 'parent', selectedNodeId: 'first' },
    })
    const { window } = await launchTree(userDataDir)
    const first = window.locator('.node-row[data-node-id="first"] .node-input')
    const next = window.locator('.node-row[data-node-id="next"] .node-input')
    await first.locator('.keyword-text').click({ modifiers: ['Meta'] })
    await expect(window.getByRole('heading', { name: 'Alex', exact: true })).toBeVisible()
    await setCursor(first, 0)

    await window.keyboard.press('ArrowLeft')
    await window.keyboard.press('ArrowLeft')

    await expect(first).toBeFocused()
    await expect.poll(() => caretOffset(first)).toBe(0)
    await expect(next).not.toBeFocused()
    await window.screenshot({ path: testInfo.outputPath('first-keyword-row.png') })

    await setCursor(first, firstText.length)
    await window.keyboard.press('ArrowRight')

    await expect(next).toBeFocused()
    await expect.poll(() => caretOffset(next)).toBe(0)
    await expect(first).not.toBeFocused()
    await window.screenshot({ path: testInfo.outputPath('next-keyword-row.png') })

    await window.keyboard.press('ArrowLeft')

    await expect(first).toBeFocused()
    await expect.poll(() => caretOffset(first)).toBe(firstText.length)
  })
})

describeForEachEditingMode('Keyword view folds', () => {
  // @requirement PRODUCT.md §20.16.4
  test('keeps focus and caret in a listed child when its parent row expands in the view', async ({ userDataDir }) => {
    // Tree has the parent expanded; the view starts with its own folds closed, so the child is its own row.
    const seed = {
      version: 7,
      document: {
        roots: [{ id: 'parent', text: 'Alex top', children: [{ id: 'child', text: 'Alex child', children: [] }] }],
        keywords: ['Alex'],
      },
      location: { currentParentId: null, selectedNodeId: 'parent' },
      view: { expandedIds: ['parent'] },
    }
    seedDocument(userDataDir, seed)
    const { window } = await launchTree(userDataDir)
    const parent = window.locator('.node-row[data-node-id="parent"]')
    await parent.locator('.keyword-text').click({ modifiers: ['Meta'] })
    await expect(window.locator('.keyword-path-label')).toHaveText('Alex top')
    const fold = parent.locator('.node-disclosure-triangle')
    await expect(fold).toHaveAttribute('aria-expanded', 'false')
    const child = window.locator('.node-row[data-node-id="child"] .node-input')
    await child.click()
    await setCursor(child, 8)
    await expect(child).toBeFocused()
    await expect.poll(() => caretOffset(child)).toBe(8)

    await fold.click()

    await expect(fold).toHaveAttribute('aria-expanded', 'true')
    await expect(window.locator('.keyword-path-label')).toHaveCount(0)
    await expect(child).toBeFocused()
    await expect.poll(() => caretOffset(child)).toBe(8)
  })
})
