import { expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { getSelectionEndpoints, nodeText, setCaret } from './editor-dom'
import { editorAt, renderApp } from './test/browser-harness'

// Electron retains application-menu dispatch, quit and paused renderer tasks.
const mode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()
const count = () => document.querySelector('.search-count')?.textContent
const marks = () => document.querySelectorAll('.search-match')
const prompt = () => document.querySelector<HTMLInputElement>('input[aria-label="Search"]')!
const find = async (text?: string) => {
  await userEvent.keyboard('{Meta>}f{/Meta}')
  await expect.poll(() => document.activeElement === prompt()).toBe(true)
  if (text !== undefined) await userEvent.fill(prompt(), text)
}

async function renderFind(vimEnabled: boolean, ...texts: string[]) {
  const { container } = await renderApp({
    vimEnabled,
    document: { roots: texts.map((text, i) => ({ id: String(i), text, children: [] })) },
  })
  const editor = (index = 1) => container.querySelector<HTMLElement>(`[aria-label="Node ${index}"]`)!
  ;(await editorAt(container, 1)).focus()
  if (vimEnabled) await expect.poll(mode).toBe('NORMAL')
  return editor
}

// @requirement PRODUCT.md §20.2.26
for (const vim of [false, true]) {
  const preference = vim ? 'Vim' : 'standard'
  it(`keeps the caret and active match correct through dense Find transitions in ${preference}`, async () => {
    const source = `lead ${'match <& review '.repeat(600)}end`
    const editor = await renderFind(vim, source)
    setCaret(editor(), 2)
    await find('match')
    await expect.poll(() => marks().length).toBe(600)

    await userEvent.keyboard('{Escape}')

    expect(document.activeElement).toBe(editor())
    expect(marks()).toHaveLength(0)

    await userEvent.keyboard(vim ? 'iZ' : 'Z')

    expect(nodeText(editor())).toBe(`leZ${source.slice(2)}`)
    if (vim) await userEvent.keyboard('{Escape}')

    await find('match')
    await expect.poll(() => marks().length).toBe(600)
    const first = marks()[0]!.firstChild
    await userEvent.keyboard('{Enter}')

    await expect.poll(() => marks()[0]?.className).toBe('search-match search-match-current')

    await userEvent.keyboard('{Meta>}g{/Meta}')

    await expect.poll(() => marks()[1]?.className).toBe('search-match search-match-current')
    expect(marks()[0]!.className).toBe('search-match')
    expect(marks()[0]!.firstChild).toBe(first)
  })

  it(`keeps Find geometry and focus stable while typing and counting in ${preference}`, async () => {
    await renderFind(vim, 'apple apple')
    if (vim) await userEvent.keyboard('i')
    await find()
    const input = prompt()
    const panel = input.closest('.local-search-panel, .vim-search-line')!
    const widths = [input.getBoundingClientRect().width]
    let lostFocus = false
    let replaced = false
    let blankCount = false
    const observer = new MutationObserver(() => {
      widths.push(input.getBoundingClientRect().width)
      lostFocus ||= document.activeElement !== input
      replaced ||= !input.isConnected || !panel.isConnected
      blankCount ||= count() === ''
    })
    observer.observe(panel, { childList: true, subtree: true, characterData: true })

    try {
      await userEvent.keyboard('apple')
      await expect.poll(count).toBe('2')
      if (!vim) {
        await userEvent.keyboard('{Enter}')
        await expect.poll(count).toBe('2 / 2')
      }
      await userEvent.keyboard('{End}xyz')
      await expect.poll(count).toBe('0')
    } finally {
      observer.disconnect()
    }

    expect(widths.length).toBeGreaterThan(1)
    expect({ lostFocus, replaced, blankCount }).toEqual({ lostFocus: false, replaced: false, blankCount: false })
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(1)
  })

  it(`closes Find on a text click and retains the query for recall and repeat in ${preference}`, async () => {
    const editor = await renderFind(vim, 'apple apple', 'notes')
    if (vim) await userEvent.keyboard('i')
    await find('apple')
    await userEvent.keyboard('{Enter}')
    await expect.poll(count).toBe('2 / 2')

    await userEvent.click(editor(2))

    expect(document.querySelector('.local-search-panel')).toBeNull()
    expect(marks()).toHaveLength(0)
    expect(document.activeElement).toBe(editor(2))

    await userEvent.keyboard('{Home}Z')

    expect(nodeText(editor(2))).toBe('Znotes')

    await find()
    expect(prompt().value).toBe('apple')
    await userEvent.fill(prompt(), 'discarded')
    await userEvent.click(editor(2))

    expect(document.querySelector('.local-search-panel')).toBeNull()

    await userEvent.keyboard('{Meta>}g{/Meta}')

    await expect.poll(count).toBe('1 / 2')
  })

  it(`preserves the native editing selection when a local search is canceled in ${preference}`, async () => {
    const editor = await renderFind(vim, 'apple apple')
    if (vim) await userEvent.keyboard('i')
    await userEvent.keyboard('{Shift>}{ArrowRight}{ArrowRight}{ArrowRight}{/Shift}')
    await find('apple')
    await expect.poll(() => marks().length).toBe(2)

    await userEvent.keyboard('{Escape}')

    expect(document.activeElement).toBe(editor())

    await userEvent.keyboard('Z')

    expect(nodeText(editor())).toBe('Zle apple')
  })
}

it('returns focus to the last match when the command panel closes over focused Find', async () => {
  const editor = await renderFind(false, 'start', 'apple one', 'apple two')
  await find('apple')
  await userEvent.keyboard('{Enter}')
  await expect.poll(count).toBe('1 / 2')
  expect(document.activeElement).toBe(prompt())
  await userEvent.keyboard('{Meta>}{Shift>}p{/Shift}{/Meta}')
  await expect.poll(() => document.activeElement?.getAttribute('role')).toBe('combobox')

  await userEvent.keyboard('{Escape}')

  expect(document.querySelector('[role=combobox]')).toBeNull()
  expect(document.querySelectorAll('.local-search-panel')).toHaveLength(1)
  await expect.poll(() => document.activeElement).toBe(editor(2))

  await userEvent.keyboard('X')

  expect(nodeText(editor(2))).toContain('X')
})

// @requirement PRODUCT.md §20.14
it('keeps Visual motions after switching searches', async () => {
  const editor = await renderFind(true, 'alpha apple\nbeta apple')
  await userEvent.keyboard('lvl')
  await find('apple')
  await expect.poll(() => marks().length).toBe(2)
  await userEvent.keyboard('{Meta>};{/Meta}')
  await expect.poll(() => document.activeElement?.getAttribute('type')).toBe('search')

  await userEvent.keyboard('{Escape}')

  expect(mode()).toBe('VISUAL')
  expect(document.getSelection()?.toString()).toBe('lp')

  await userEvent.keyboard('ld')

  expect(nodeText(editor())).toBe('aa apple\nbeta apple')
})

it('resumes Replace after canceling Find and preserves Undo', async () => {
  const editor = await renderFind(true, 'alpha apple')
  await userEvent.keyboard('lRZ')
  await find('apple')
  await expect.poll(count).toBe('1')

  await userEvent.keyboard('{Escape}')

  expect(mode()).toBe('REPLACE')

  await userEvent.keyboard('Q{Escape}')

  expect(nodeText(editor())).toBe('aZQha apple')

  await userEvent.keyboard('u')

  expect(nodeText(editor())).toBe('aZpha apple')

  await userEvent.keyboard('u')

  expect(nodeText(editor())).toBe('alpha apple')
})

it('commits pending Replace when reopening Find after a text click', async () => {
  const editor = await renderFind(true, 'apple apple')
  await find('apple')
  await userEvent.keyboard('{Enter}')
  await expect.poll(count).toBe('2 / 2')
  await userEvent.click(editor())
  await userEvent.keyboard('0wRberry')

  await find('berry')

  await expect.poll(count).toBe('1')
  expect(mode()).toBe('REPLACE')
})

// @requirement PRODUCT.md §20.2.26
it.each(['0vll', '0llvhh'])('keeps the visible Visual range on a failed Find Next after %s', async (keys) => {
  const editor = await renderFind(true, 'alpha beta')
  await userEvent.keyboard('/missing{Enter}')
  await expect.poll(count).toBe('0')
  await userEvent.keyboard(keys + '2')
  const before = getSelectionEndpoints(editor())
  expect([before.anchor, before.focus].sort((a, b) => a - b)).toEqual([0, 3])

  await userEvent.keyboard('{Meta>}g{/Meta}')

  expect(mode()).toBe('VISUAL')
  expect(getSelectionEndpoints(editor())).toEqual(before)

  const backward = keys === '0llvhh'
  if (backward) {
    await userEvent.keyboard('l')
    expect(getSelectionEndpoints(editor())).toEqual({ anchor: 1, focus: 3 })
  }
  await userEvent.keyboard('d')

  expect(nodeText(editor())).toBe(backward ? 'aha beta' : 'ha beta')
})

it('retains Visual for empty and absent results and finishes it only on a match', async () => {
  await renderFind(true, 'apple apple')
  await userEvent.keyboard('vl')
  await find()

  await userEvent.keyboard('{Enter}')

  expect(mode()).toBe('VISUAL')

  await find('absent')
  await userEvent.keyboard('{Enter}')

  await expect.poll(count).toBe('0')
  expect(mode()).toBe('VISUAL')

  await find('apple')
  await userEvent.keyboard('{Enter}')

  await expect.poll(count).toBe('2 / 2')
  expect(mode()).toBe('NORMAL')
})

it('ends Replace when Find moves to another node', async () => {
  const editor = await renderFind(true, 'alpha ', 'needle')
  await userEvent.keyboard('lRZ')
  await find('needle')
  await expect.poll(count).toBe('1')

  await userEvent.keyboard('{Enter}')

  await expect.poll(() => document.activeElement).toBe(editor(2))
  expect(mode()).toBe('NORMAL')

  await userEvent.keyboard('Q')

  expect(nodeText(editor())).toBe('aZpha ')
  expect(nodeText(editor(2))).toBe('needle')
})

it('keeps a long confirmed query inside the bottom status bar', async () => {
  await renderFind(true, 'apple')
  await userEvent.keyboard('/')
  await userEvent.fill(prompt(), 'x'.repeat(1000))

  await userEvent.keyboard('{Enter}')

  const line = document.querySelector('.vim-search-line')!
  const width = document.documentElement.clientWidth
  expect(line.getBoundingClientRect().right).toBeLessThanOrEqual(width)
  expect(line.querySelector('.search-count')!.getBoundingClientRect().right).toBeLessThanOrEqual(width)
})
