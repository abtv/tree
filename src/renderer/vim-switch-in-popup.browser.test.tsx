import { expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { getSelectionRange, nodeText } from './editor-dom'
import { editorAt, renderApp } from './test/browser-harness'

const TEXT = 'alpha beta'
const FIELDS = {
  plain: { id: 'root', text: TEXT, children: [] },
  rich: { id: 'root', text: TEXT, links: [{ start: 6, end: 10, url: 'https://example.com' }], children: [] },
  image: { id: 'root', text: 'abcd', attachment: { id: 'image', mimeType: 'image/png' as const }, children: [] },
}

const POPUPS = {
  'the editor': undefined,
  Search: { open: '{Meta>}f{/Meta}', selector: '.global-search-popup', focus: '.global-search-popup' },
  'the command panel': {
    open: '{Meta>}{Shift>}p{/Shift}{/Meta}',
    selector: '.command-panel',
    focus: '.action-palette, .command-panel, .command-input-line',
  },
}
type Place = keyof typeof POPUPS

const vimMode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()
const frames = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

const TO_START = '{Meta>}{ArrowLeft}{/Meta}'
// Playwright sends the line-end editing command for Meta+Right only on macOS.
const TO_END = '{ArrowRight}'.repeat(TEXT.length)
const SWITCHES = [
  { name: 'a character Visual selection', vim: true, keys: '0llvll', selection: [2, 2], typed: 'alZpha beta' },
  { name: 'a Normal block caret', vim: true, keys: '0lll', selection: [3, 3], typed: 'alpZha beta' },
  { name: 'a standard caret', vim: false, keys: `${TO_START}{ArrowRight}`, selection: [1, 2], typed: 'aZlpha beta' },
  {
    name: 'a standard caret at the text end',
    vim: false,
    keys: TO_END,
    selection: [9, 10],
    typed: 'alpha betZa',
  },
  {
    name: 'a standard selection',
    vim: false,
    keys: `${TO_START}{Shift>}{ArrowRight}{ArrowRight}{ArrowRight}{/Shift}`,
    selection: [0, 3],
  },
]
const CASES = SWITCHES.flatMap((entry) =>
  (['plain', 'rich'] as const).flatMap((field) =>
    (Object.keys(POPUPS) as Place[]).map((place) => ({ ...entry, field, place })),
  ),
)

async function mount(vimEnabled: boolean, field: keyof typeof FIELDS, keys: string) {
  let listener: (enabled: boolean) => void = () => undefined
  window.treeApi.onVimEnabledChanged = (next) => {
    listener = next
    return () => undefined
  }
  const { container } = await renderApp({
    vimEnabled,
    document: { roots: [FIELDS[field]] },
    location: { currentParentId: null, selectedNodeId: 'root' },
  })
  const editor = await editorAt(container, 1)
  editor.focus()
  await userEvent.keyboard(keys)
  if (keys === TO_END) expect(getSelectionRange(editor)).toEqual({ start: TEXT.length, end: TEXT.length })

  /** Runs the switches of the application menu while the popup covers the editor, then closes it. */
  const switchIn = async (place: Place, ...choices: boolean[]) => {
    const popup = POPUPS[place]
    if (popup !== undefined) {
      await userEvent.keyboard(popup.open)
      await expect.poll(() => document.activeElement?.tagName).toBe('INPUT')
      expect(document.querySelector(popup.selector)).not.toBeNull()
    }
    for (const choice of choices) {
      listener(choice)
      await frames()
      // The popup keeps the keyboard, so the next key does not reach the covered note.
      if (popup !== undefined) expect(document.activeElement?.closest(popup.focus)).not.toBeNull()
    }
    if (popup !== undefined) {
      await userEvent.keyboard('{Escape}')
      await expect.poll(() => document.querySelector(popup.selector)).toBeNull()
    }
    await frames()
  }
  const selection = async () => {
    const current = await editorAt(container, 1)
    expect(document.activeElement).toBe(current)
    const { start, end } = getSelectionRange(current)
    return [start, end]
  }
  return { switchIn, selection, text: async () => nodeText(await editorAt(container, 1)) }
}

// The cases in the editor are the reference: a popup only covers it while the menu switches the mode.
// @requirement PRODUCT.md §20.2.3
it.each(CASES)('switches Vim editing on $name in $place ($field)', async (entry) => {
  const { switchIn, selection, text } = await mount(entry.vim, entry.field, entry.keys)

  await switchIn(entry.place, !entry.vim)

  expect(vimMode()).toBe(entry.vim ? undefined : 'NORMAL')
  expect(await selection()).toEqual(entry.selection)

  // The next edit starts at the caret that the user sees.
  if (entry.typed === undefined) return
  await userEvent.keyboard(entry.vim ? 'Z' : 'iZ')

  expect(await text()).toBe(entry.typed)
})

// @requirement PRODUCT.md §20.2.3
it.each(['the editor', 'Search'] as const)(
  'keeps an Insert selection when Vim editing is switched off in %s',
  async (place) => {
    const { switchIn, selection } = await mount(true, 'plain', '0i{Shift>}{ArrowRight}{ArrowRight}{/Shift}')

    await switchIn(place, false)

    expect(await selection()).toEqual([0, 2])
  },
)

// @requirement PRODUCT.md §20.2.3
it.each(['the editor', 'Search', 'the command panel'] as const)(
  'draws the block at the start of a Visual selection after switching off and on in %s',
  async (place) => {
    const { switchIn, selection } = await mount(true, 'plain', '0llvll')

    await switchIn(place, false, true)

    expect(vimMode()).toBe('NORMAL')
    expect(await selection()).toEqual([2, 3])
  },
)

// @requirement PRODUCT.md §20.2.3
it.each(['the editor', 'Search', 'the command panel'] as const)(
  'leaves the caret where the Normal block was after switching on and off in %s',
  async (place) => {
    const { switchIn, selection } = await mount(false, 'plain', TO_END)

    await switchIn(place, true, false)

    expect(vimMode()).toBeUndefined()
    expect(await selection()).toEqual([9, 9])
  },
)

// The range left the image, so the caret goes to the start of the range and not to the image.
// @requirement PRODUCT.md §20.2.3
it.each(['the editor', 'Search', 'the command panel'] as const)(
  'collapses a Visual selection that began on the image in %s',
  async (place) => {
    const { switchIn, selection } = await mount(true, 'image', '$lvhh')

    await switchIn(place, false)

    expect(vimMode()).toBeUndefined()
    expect(await selection()).toEqual([2, 2])
  },
)

// The help belongs to standard editing, so switching Vim editing on also closes it.
// @requirement PRODUCT.md §20.2.3
it('draws the Normal block when Vim editing is switched on over the shortcut help', async () => {
  const { switchIn, selection } = await mount(false, 'plain', `${TO_START}{ArrowRight}`)
  await userEvent.click(document.querySelector('[aria-label="Tree shortcuts"]')!)
  await expect.poll(() => document.activeElement?.matches('.node-input')).toBe(false)

  await switchIn('the editor', true)

  expect(vimMode()).toBe('NORMAL')
  expect(await selection()).toEqual([1, 2])
})

// @requirement PRODUCT.md §20.2.3
it('keeps a Visual selection when Search closes without a switch', async () => {
  const { switchIn, selection } = await mount(true, 'plain', '0llvll')

  await switchIn('Search')

  expect(vimMode()).toBe('VISUAL')
  expect(await selection()).toEqual([2, 5])
})
