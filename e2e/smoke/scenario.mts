export const parentText = 'Smoke parent'
const today = new Date()
const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
// Exceed the production word threshold after indenting, so persistence needs no idle wait or fake clock.
const savedChildText = `${date} 🐱 Smoke child one two three four five six seven eight nine ten.`
export const childText = `${savedChildText.slice(0, -1)}!`
// The application completes `today` from the page clock, which can pass midnight after this module loads.
const pageToday = `(() => { const now = new Date(); return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-') })()`

export interface SmokeDriver {
  click: (selector: string) => Promise<void>
  waitFor: (script: string) => Promise<void>
  countRows: () => Promise<number>
  fill: (selector: string, text: string) => Promise<void>
  press: (
    selector: string,
    key:
      | 'Enter'
      | 'Space'
      | 'Tab'
      | 'Shift+Tab'
      | 'Shift+ArrowRight'
      | 'Backspace'
      | 'ArrowUp'
      | 'ArrowDown'
      | 'Primary+z'
      | 'Primary+Shift+z'
      | 'Primary+;'
      | 'Primary+q'
      | 'Control+o'
      | 'Control+r'
      | 'g'
      | 'd'
      | '0'
      | '$'
      | 'R'
      | 'i'
      | 'o'
      | 'z'
      | 'a'
      | 'k'
      | 'j'
      | 'm'
      | 's'
      | 't'
      | 'u'
      | 'w'
      | 'Escape'
      | ':'
      | '/',
  ) => Promise<void>
  type: (selector: string, text: string) => Promise<void>
  enableVim: () => Promise<void>
  showView: (view: 'tree' | 'agenda') => Promise<void>
  quitAndReopen: () => Promise<SmokeDriver>
}

// Browser-only coverage: Electron has a different editing policy and no Tree menu.
export async function browserEditing(driver: SmokeDriver) {
  const editor = '.node-input:focus'
  const url = 'https://example.com'
  const text = `Link ${url}`
  await driver.press(editor, '0')
  await driver.press(editor, 'i')
  await driver.fill(editor, '')
  await driver.type(editor, text)
  await driver.waitFor(`return document.activeElement?.isContentEditable === true &&
    document.activeElement.textContent === ${JSON.stringify(text)} &&
    document.activeElement.querySelector('a')?.getAttribute('href') === ${JSON.stringify(url)}`)

  await driver.press(editor, 'Escape')
  await driver.waitFor(`return document.querySelector('.vim-mode')?.textContent === 'NORMAL' &&
    document.activeElement?.matches('.node-input') && document.activeElement.isContentEditable === false &&
    document.activeElement.textContent === ${JSON.stringify(text)}`)
  await driver.press(editor, '0')
  await driver.press(editor, 'i')
  await driver.type(editor, 'X')
  await driver.waitFor(`return document.querySelector('.vim-mode')?.textContent === 'INSERT' &&
    document.activeElement?.isContentEditable === true && document.activeElement.textContent === ${JSON.stringify('X' + text)} &&
    getSelection()?.isCollapsed && getSelection()?.anchorOffset === 1 &&
    document.activeElement.querySelector('a')?.getAttribute('href') === ${JSON.stringify(url)}`)

  // Select the next character through native keyboard input, then borrow focus for the menu.
  await driver.press(editor, 'Shift+ArrowRight')
  await driver.waitFor(`return getSelection()?.toString() === 'L'`)
  await driver.click('#tree-menu-button')
  await driver.waitFor(`return document.querySelector('#tree-menu')?.matches(':popover-open') === true &&
    document.querySelector('#tree-menu')?.contains(document.activeElement)`)
  await driver.press(':focus', 'Escape')
  await driver.waitFor(`return document.querySelector('#tree-menu')?.matches(':popover-open') === false &&
    document.activeElement?.matches('.node-input') && getSelection()?.toString() === 'L' &&
    document.querySelector('.vim-mode')?.textContent === 'INSERT'`)
  await driver.type(editor, 'Y')
  await driver.waitFor(`return document.activeElement?.textContent === ${JSON.stringify('XYink ' + url)} &&
    document.activeElement.querySelector('a')?.getAttribute('href') === ${JSON.stringify(url)} &&
    getSelection()?.isCollapsed && getSelection()?.anchorOffset === 2`)
}

const first = '.node-row .node-input'
const focused = '.node-input:focus'
const searchInput = 'input[aria-label="Search"]'
const editorText = '(element => element?.value ?? element?.textContent)'
const textAt = (selector: string) => `${editorText}(document.querySelector(${JSON.stringify(selector)}))`
const selectedText = (text: string) => `return ${textAt(focused)} === ${JSON.stringify(text)}`
const rendered = `return Array.from(document.querySelectorAll('.node-row')).some(row =>
  row.getAttribute('data-depth') === '0' && ${editorText}(row.querySelector('.node-input')) === ${JSON.stringify(parentText)}) &&
  Array.from(document.querySelectorAll('.node-row')).some(row =>
  row.getAttribute('data-depth') === '1' && ${editorText}(row.querySelector('.node-input')) === ${JSON.stringify(childText)})`

async function search(driver: SmokeDriver, query: string) {
  await driver.press(':focus', '/')
  await driver.waitFor(`return document.activeElement?.matches(${JSON.stringify(searchInput)})`)
  await driver.fill(searchInput, query)
  await driver.waitFor(`return document.querySelector('.search-count')?.textContent === '1'`)
  await driver.press(searchInput, 'Enter')
  await driver.waitFor(`return !document.querySelector(${JSON.stringify(searchInput)}) &&
    document.activeElement?.matches('.node-input') &&
    document.querySelector('.search-count')?.textContent === '1 / 1' &&
    document.querySelector('.search-match-current')?.textContent === ${JSON.stringify(query)}`)
  await driver.press(':focus', 'Escape')
  await driver.waitFor(`return !document.querySelector('.search-count') &&
    !document.querySelector('.search-match-current') &&
    document.activeElement?.matches('.node-input')`)
}

export async function happyPath(driver: SmokeDriver, { desktop = false } = {}) {
  await driver.waitFor(`return !!document.querySelector(${JSON.stringify(first)})`)
  await driver.fill(first, parentText)
  await driver.waitFor(selectedText(parentText))
  const initialRows = await driver.countRows()
  const emptySibling = `return document.querySelectorAll('.node-row').length === ${initialRows + 1} &&
    ${textAt(focused)} === '' &&
    document.activeElement?.closest('.node-row')?.getAttribute('data-depth') === '0'`
  await driver.press(focused, 'Enter')
  await driver.waitFor(emptySibling)
  await driver.press(focused, 'ArrowUp')
  await driver.waitFor(selectedText(parentText))
  await driver.press(focused, 'ArrowDown')
  await driver.waitFor(emptySibling)
  // Structural undo/redo cannot be satisfied by the browser's native text history.
  await driver.press(focused, 'Backspace')
  await driver.waitFor(`return document.querySelectorAll('.node-row').length === ${initialRows} &&
    ${textAt(focused)} === ${JSON.stringify(parentText)}`)
  await driver.press(focused, 'Primary+z')
  await driver.waitFor(emptySibling)
  await driver.press(focused, 'Primary+Shift+z')
  await driver.waitFor(`return document.querySelectorAll('.node-row').length === ${initialRows}`)
  await driver.press(focused, 'Primary+z')
  await driver.waitFor(emptySibling)
  await driver.press(focused, 'Tab')
  await driver.waitFor(`return document.activeElement?.closest('.node-row')?.getAttribute('data-depth') === '1'`)
  await driver.press(focused, 'Shift+Tab')
  await driver.waitFor(emptySibling)
  await driver.press(focused, 'Tab')
  // Accept real completion input before adding the volume-save fixture text.
  const datePopup = '[role="listbox"][aria-label="Date suggestions"]'
  const emojiPopup = '[role="listbox"][aria-label="Emoji suggestions"]'
  await driver.type(focused, 'today')
  await driver.waitFor(`return ${textAt(focused)} === 'today' &&
    document.querySelector('${datePopup} [aria-selected="true"]')?.textContent.includes(${pageToday})`)
  await driver.press(focused, 'Enter')
  await driver.waitFor(`return !document.querySelector('${datePopup}') &&
    ${textAt(focused)} === ${pageToday} &&
    document.querySelectorAll('.node-row').length === ${initialRows + 1} &&
    document.activeElement?.closest('.node-row')?.getAttribute('data-depth') === '1'`)
  await driver.type(focused, ' :cat')
  await driver.waitFor(`return ${textAt(focused)} === ${pageToday} + ' :cat' &&
    document.querySelector('${emojiPopup} [aria-selected="true"]')?.textContent.includes(':cat:')`)
  await driver.press(focused, 'Tab')
  await driver.waitFor(`return !document.querySelector('${emojiPopup}') &&
    ${textAt(focused)} === ${pageToday} + ' 🐱' &&
    document.querySelectorAll('.node-row').length === ${initialRows + 1} &&
    document.activeElement?.closest('.node-row')?.getAttribute('data-depth') === '1'`)
  await driver.fill(focused, savedChildText)
  // Read through the real platform adapter. No seeded document, mocked save or store mutation.
  await driver.waitFor(`return window.treeApi.load().then(state => state.document.roots.some(root =>
    root.text === ${JSON.stringify(parentText)} && root.children.some(child => child.text === ${JSON.stringify(savedChildText)})))`)

  // Replace keeps the edit in its renderer buffer, outside both platforms' idle autosaves.
  await driver.enableVim()
  await driver.waitFor(`return document.querySelector('.vim-mode')?.textContent === 'NORMAL'`)
  await driver.press(focused, '$')
  await driver.press(focused, 'R')
  await driver.type(focused, '!')
  await driver.waitFor(rendered)
  await driver.waitFor(`return document.querySelector('.vim-mode')?.textContent === 'REPLACE'`)
  await driver.waitFor(`return window.treeApi.load().then(state => state.document.roots.some(root =>
    root.text === ${JSON.stringify(parentText)} && root.children.some(child => child.text === ${JSON.stringify(savedChildText)})))`)
  const restored = await driver.quitAndReopen()
  await restored.waitFor(rendered)
  await restored.waitFor(`return document.querySelector('.vim-mode')?.textContent === 'NORMAL'`)
  await restored.waitFor(selectedText(childText))
  await restored.press(focused, '0')
  await restored.press(focused, 'i')
  await restored.waitFor(`return document.querySelector('.vim-mode')?.textContent === 'INSERT'`)
  await restored.type(focused, 'Vim ')
  await restored.press(focused, 'Escape')
  await restored.waitFor(`return document.querySelector('.vim-mode')?.textContent === 'NORMAL' &&
    ${textAt(focused)} === ${JSON.stringify('Vim ' + childText)}`)

  await restored.press(focused, 'k')
  await restored.waitFor(selectedText(parentText))
  await restored.press(focused, 'z')
  await restored.press(focused, 'a')
  await restored.waitFor(`return document.querySelectorAll('.node-row').length === ${initialRows} &&
    ${textAt(focused)} === ${JSON.stringify(parentText)}`)
  await restored.press(focused, 'z')
  await restored.press(focused, 'a')
  await restored.waitFor(`return document.querySelectorAll('.node-row').length === ${initialRows + 1}`)
  await restored.press(focused, 'g')
  await restored.press(focused, 'd')
  await restored.waitFor(`return ${textAt('.current-parent .node-input')} === ${JSON.stringify(parentText)} &&
    document.querySelectorAll('.node-row').length === 1 &&
    ${textAt(focused)} === ${JSON.stringify('Vim ' + childText)}`)
  // Safari reserves Cmd+, for its settings; exercise the equivalent Vim navigation.
  await restored.press(focused, 'Control+o')
  await restored.waitFor(`return !document.querySelector('.current-parent') &&
    document.querySelectorAll('.node-row').length === ${initialRows + 1} &&
    ${textAt(focused)} === ${JSON.stringify(parentText)}`)
  await restored.press(focused, 'j')
  await restored.waitFor(selectedText('Vim ' + childText))

  // Start on the child and require search to move focus to another node in Tree.
  await search(restored, parentText)
  await restored.waitFor(selectedText(parentText))

  const commandInput = 'input[aria-label="Command"]'
  await restored.press(':focus', ':')
  await restored.waitFor(`return document.activeElement?.matches(${JSON.stringify(commandInput)}) &&
    !!document.querySelector('.command-panel')`)
  await restored.type(commandInput, 'agenda')
  await restored.waitFor(`return document.querySelectorAll('.command-panel [role="option"]').length === 1 &&
    document.querySelector('.command-panel [aria-selected="true"] .command-name')?.textContent === 'show-agenda'`)
  await restored.press(commandInput, 'Enter')
  await restored.waitFor(`return !document.querySelector('.command-panel') &&
    !document.querySelector(${JSON.stringify(commandInput)})`)
  // The dated Tree note does not populate Agenda. Create a separate note from Today's heading.
  await restored.waitFor(`return !!document.querySelector('.agenda-notebook') &&
    document.activeElement?.matches('.agenda-notebook-heading[aria-current="date"]') &&
    !document.querySelector('.agenda-notebook .node-input')`)
  const agendaNote = 'Calendar smoke note'
  const agendaText = 'Edited ' + agendaNote
  const treeChild = 'Vim ' + childText
  await restored.press(':focus', 'o')
  await restored.waitFor(`return document.activeElement?.matches('.agenda-notebook .node-input') &&
    document.querySelector('.vim-mode')?.textContent === 'INSERT'`)
  await restored.type(focused, agendaNote)
  await restored.press(focused, 'Escape')
  await restored.press(focused, 'k')
  await restored.waitFor(`return document.activeElement?.matches('.agenda-notebook-heading[aria-current="date"]')`)
  await search(restored, agendaNote)
  await restored.waitFor(selectedText(agendaNote))
  await restored.press(focused, '0')
  await restored.press(focused, 'i')
  await restored.type(focused, 'Edited ')
  await restored.press(focused, 'Escape')

  await restored.waitFor(selectedText(agendaText))
  await restored.press(focused, 'u')
  await restored.waitFor(selectedText(agendaNote))
  await restored.press(focused, 'Control+r')
  await restored.waitFor(`return ${textAt(focused)} === ${JSON.stringify(agendaText)} &&
    document.querySelector('.vim-mode')?.textContent === 'NORMAL'`)

  await restored.showView('tree')
  await restored.waitFor(`return !document.querySelector('.agenda-notebook') &&
    ${textAt(focused)} === ${JSON.stringify(parentText)} &&
    Array.from(document.querySelectorAll('.node-row .node-input')).some(input =>
      ${editorText}(input) === ${JSON.stringify(treeChild)})`)
  // The child also matches: "Smoke" is in its text,
  // while "parent" is supplied by its ancestor under the required-term search rules.
  const popup = '.global-search-popup'
  const query = 'input[aria-label="Search query"]'
  const selectedResult = (text: string) =>
    `return document.querySelector('${popup} [aria-selected="true"] .recent-node-text')?.textContent === ${JSON.stringify(text)}`
  await restored.press(focused, 'Primary+;')
  await restored.fill(query, agendaText)
  await restored.waitFor(selectedResult(agendaText))
  await restored.press(query, 'Enter')
  await restored.waitFor(`return !!document.querySelector('.agenda-location-bar .location-current') &&
    ${textAt(focused)} === ${JSON.stringify(agendaText)}`)
  await restored.showView('tree')
  await restored.waitFor(selectedText(parentText))

  await restored.press(focused, 'Primary+;')
  await restored.fill(query, parentText)
  await restored.waitFor(`return JSON.stringify(Array.from(document.querySelectorAll('${popup} [role="option"] .recent-node-text'),
    node => node.textContent)) === ${JSON.stringify(JSON.stringify([parentText, treeChild]))}`)
  await restored.waitFor(selectedResult(parentText))
  // ArrowUp wraps from the first result to the child; ArrowDown wraps back. Moving down from the
  // parent would first select the child's path heading.
  await restored.press(':focus', 'ArrowUp')
  await restored.waitFor(selectedResult(treeChild))
  await restored.press(':focus', 'ArrowDown')
  await restored.waitFor(selectedResult(parentText))
  await restored.press(':focus', 'Escape')
  await restored.waitFor(
    `return !document.querySelector('${popup}') && ${textAt(focused)} === ${JSON.stringify(parentText)}`,
  )
  await restored.press(focused, 'Primary+;')
  await restored.fill(query, parentText)
  await restored.waitFor(selectedResult(parentText))
  await restored.press(':focus', 'ArrowUp')
  await restored.waitFor(selectedResult(treeChild))
  await restored.press(':focus', 'Enter')
  await restored.waitFor(`return !document.querySelector('${popup}') &&
    ${textAt('.current-parent .node-input')} === ${JSON.stringify(parentText)} &&
    ${textAt(focused)} === ${JSON.stringify(treeChild)}`)

  // Start at the root so a no-op cannot pass as entry into the matching parent.
  await restored.click('button[aria-label="Top level"]')
  await restored.waitFor(
    `return !document.querySelector('.current-parent') && ${textAt(focused)} === ${JSON.stringify(parentText)}`,
  )

  await restored.press(focused, 'Primary+;')
  await restored.fill(query, parentText)
  await restored.waitFor(selectedResult(parentText))
  await restored.press(query, 'Enter')

  if (desktop) {
    // The active root tab already shows the target. Keep the tab and select its row.
    await restored.waitFor(`return !document.querySelector('${popup}, .current-parent') &&
      ${textAt(focused)} === ${JSON.stringify(parentText)}`)
    await restored.click('.node-row:has(.node-input:focus) .node-enter-control')
    await restored.click('.current-parent .node-input')
  }

  // In the browser Search enters the matching parent and selects its heading.
  await restored.waitFor(`return !document.querySelector('${popup}') &&
    !!document.querySelector('.current-parent .node-input:focus') &&
    ${textAt(focused)} === ${JSON.stringify(parentText)} &&
    Array.from(document.querySelectorAll('.node-row .node-input')).some(input =>
      ${editorText}(input) === ${JSON.stringify(treeChild)})`)

  // The empty query lists saved categories, not the matches from a text search.
  const runToggle = async (key: 'm' | 's' | 'k') => {
    await restored.press(focused, 'Space')
    await restored.press(focused, 't')
    await restored.press(focused, key)
  }
  const keyword = 'Vim'
  await runToggle('m')
  await restored.press(focused, 'j')
  await restored.waitFor(selectedText(treeChild))
  await runToggle('s')
  await restored.press(focused, '0')
  await runToggle('k')
  await restored.click('.current-parent .node-input')
  await restored.waitFor(selectedText(parentText))

  await restored.press(focused, 'Primary+;')
  const expectedEntries = [
    ...(desktop
      ? [
          [null, 'Top level'],
          [null, 'Agenda'],
        ]
      : []),
    ['Marked', parentText],
    ['Starred', treeChild],
    ['Keyword', keyword],
  ]
  await restored.waitFor(`return document.querySelector('${query}')?.value === '' &&
    JSON.stringify(Array.from(document.querySelectorAll('${popup} .recent-node-row'), row => [
      row.querySelector('[role="img"]')?.getAttribute('aria-label') ?? null,
      row.querySelector('.recent-node-text')?.textContent,
    ])) === ${JSON.stringify(JSON.stringify(expectedEntries))}`)
  await restored.press(query, 'ArrowUp')
  await restored.waitFor(selectedResult(keyword))
  await restored.press(query, 'Enter')
  await restored.waitFor(`return !document.querySelector('${popup}') &&
    document.querySelector('.keyword-location-bar .location-current')?.textContent === ${JSON.stringify(keyword)} &&
    ${textAt('.node-row .node-input:focus')} === ${JSON.stringify(treeChild)}`)
  await restored.press(focused, 'Control+o')
  await restored.waitFor(`return !document.querySelector('.keyword-location-bar') &&
    ${textAt('.current-parent .node-input:focus')} === ${JSON.stringify(parentText)}`)

  await restored.waitFor(`return !document.querySelector('.save-error, .error-boundary')`)
  return restored
}
