import { expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { getSelectionRange, nodeText } from './editor-dom'
import { editorAt, renderApp } from './test/browser-harness'

const TEXT = 'alpha beta'
// An address as the last word makes the node a rich editor (PRODUCT §13).
const RICH_TEXT = TEXT + ' https://ab'
const PLAIN = { id: 'root', text: TEXT, children: [] }
const RICH = { id: 'root', text: RICH_TEXT, links: [{ start: 11, end: 21, url: 'https://ab' }], children: [] }
const IMAGE = { id: 'image', mimeType: 'image/png' as const }
const ARCHIVED = { id: 'archived', text: 'Archived note', children: [] }
const FIELDS = {
  plain: PLAIN,
  rich: RICH,
  image: { id: 'root', text: 'abcd', attachment: IMAGE, children: [] },
  'plain with an image': { ...PLAIN, attachment: IMAGE },
  'rich with an image': { ...RICH, attachment: IMAGE },
}

const POPUPS = {
  'the editor': undefined,
  Search: {
    open: '{Meta>}f{/Meta}',
    selector: '.global-search-popup',
    focus: '.global-search-popup',
    holder: 'INPUT',
  },
  'the command panel': {
    open: '{Meta>}{Shift>}p{/Shift}{/Meta}',
    selector: '.command-panel',
    focus: '.action-palette, .command-panel, .command-input-line',
    holder: 'INPUT',
  },
}
type Place = keyof typeof POPUPS
// The image preview takes the keyboard like a popup, but it returns the focus without repeating a switch.
const SURFACES = {
  ...POPUPS,
  'the image preview': {
    open: '{Meta>}y{/Meta}',
    selector: '.image-preview',
    focus: '.image-preview',
    holder: 'BUTTON',
  },
}

const vimMode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()
const frames = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

const TO_START = '{Meta>}{ArrowLeft}{/Meta}'
// Playwright sends the line-end editing command for Meta+Right only on macOS.
const toEnd = (text: string) => '{ArrowRight}'.repeat(text.length)
const switches = (text: string) => [
  { name: 'a character Visual selection', vim: true, keys: '0llvll', selection: [2, 2], typed: `alZ${text.slice(2)}` },
  { name: 'a Normal block caret', vim: true, keys: '0lll', selection: [3, 3], typed: `alpZ${text.slice(3)}` },
  {
    name: 'a standard caret',
    vim: false,
    keys: `${TO_START}{ArrowRight}`,
    selection: [1, 2],
    typed: `aZ${text.slice(1)}`,
  },
  {
    name: 'a standard caret at the text end',
    vim: false,
    keys: toEnd(text),
    selection: [text.length - 1, text.length],
    typed: `${text.slice(0, -1)}Z${text.slice(-1)}`,
  },
  {
    name: 'a standard selection',
    vim: false,
    keys: `${TO_START}{Shift>}{ArrowRight}{ArrowRight}{ArrowRight}{/Shift}`,
    selection: [0, 3],
  },
]
const CASES = (['plain', 'rich'] as const).flatMap((field) =>
  switches(FIELDS[field].text).flatMap((entry) =>
    (Object.keys(POPUPS) as Place[]).map((place) => ({ ...entry, field, place })),
  ),
)
// An image adds a caret position after the text, so the cases at the text end stay with the popups.
const UNDER_PREVIEW = ['a character Visual selection', 'a Normal block caret', 'a standard caret']
const PREVIEW_CASES = (['plain with an image', 'rich with an image'] as const).flatMap((field) =>
  switches(FIELDS[field].text)
    .filter(({ name }) => UNDER_PREVIEW.includes(name))
    .map((entry) => ({ ...entry, field, place: 'the image preview' as const })),
)
// A text area keeps a selection of its own and a rich editor shares the document's, so both run.
const EDITORS = ['plain', 'rich'] as const
const PLACES = EDITORS.flatMap((field) => (Object.keys(POPUPS) as Place[]).map((place) => ({ field, place })))

async function mount(vimEnabled: boolean, field: keyof typeof FIELDS, keys: string) {
  let listener: (enabled: boolean) => void = () => undefined
  window.treeApi.onVimEnabledChanged = (next) => {
    listener = next
    return () => undefined
  }
  const { container } = await renderApp({
    vimEnabled,
    document: { roots: [FIELDS[field]], trash: [ARCHIVED] },
    location: { currentParentId: null, selectedNodeId: 'root' },
  })
  const editor = await editorAt(container, 1)
  expect(editor instanceof HTMLTextAreaElement).toBe(!('links' in FIELDS[field]))
  editor.focus()
  await userEvent.keyboard(keys)
  const { length } = FIELDS[field].text
  if (keys === toEnd(FIELDS[field].text)) expect(getSelectionRange(editor)).toEqual({ start: length, end: length })

  const open = async (place: keyof typeof SURFACES) => {
    const popup = SURFACES[place]
    if (popup === undefined) return
    await userEvent.keyboard(popup.open)
    await expect.poll(() => document.activeElement?.tagName).toBe(popup.holder)
    expect(document.querySelector(popup.selector)).not.toBeNull()
  }
  /** One switch of the application menu. */
  const choose = async (place: keyof typeof SURFACES, choice: boolean) => {
    const popup = SURFACES[place]
    listener(choice)
    await frames()
    // The popup keeps the keyboard, so the next key does not reach the covered note.
    if (popup !== undefined) expect(document.activeElement?.closest(popup.focus)).not.toBeNull()
  }
  const close = async (place: keyof typeof SURFACES) => {
    const popup = SURFACES[place]
    if (popup !== undefined) {
      await userEvent.keyboard('{Escape}')
      await expect.poll(() => document.querySelector(popup.selector)).toBeNull()
    }
    await frames()
  }
  /** Runs the switches of the application menu while the popup covers the editor, then closes it. */
  const switchIn = async (place: keyof typeof SURFACES, ...choices: boolean[]) => {
    await open(place)
    for (const choice of choices) await choose(place, choice)
    await close(place)
  }
  const selection = async () => {
    const current = await editorAt(container, 1)
    expect(document.activeElement).toBe(current)
    const { start, end } = getSelectionRange(current)
    return [start, end]
  }
  return { open, choose, close, switchIn, selection, text: async () => nodeText(await editorAt(container, 1)) }
}

// The cases in the editor are the reference: a popup only covers it while the menu switches the mode.
// @requirement PRODUCT.md §20.2.3
it.each([...CASES, ...PREVIEW_CASES])('switches Vim editing on $name in $place ($field)', async (entry) => {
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
it.each(PLACES.filter(({ place }) => place !== 'the command panel'))(
  'keeps an Insert selection when Vim editing is switched off in $place ($field)',
  async ({ field, place }) => {
    const { switchIn, selection } = await mount(true, field, '0i{Shift>}{ArrowRight}{ArrowRight}{/Shift}')

    await switchIn(place, false)

    expect(await selection()).toEqual([0, 2])
  },
)

// @requirement PRODUCT.md §20.2.3
it.each(PLACES)(
  'draws the block at the start of a Visual selection after switching off and on in $place ($field)',
  async ({ field, place }) => {
    const { switchIn, selection } = await mount(true, field, '0llvll')

    await switchIn(place, false, true)

    expect(vimMode()).toBe('NORMAL')
    expect(await selection()).toEqual([2, 3])
  },
)

// @requirement PRODUCT.md §20.2.3
it.each(PLACES)(
  'leaves the caret where the Normal block was after switching on and off in $place ($field)',
  async ({ field, place }) => {
    const { text } = FIELDS[field]
    const { switchIn, selection } = await mount(false, field, toEnd(text))

    await switchIn(place, true, false)

    expect(vimMode()).toBeUndefined()
    expect(await selection()).toEqual([text.length - 1, text.length - 1])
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
it.each(EDITORS)(
  'draws the Normal block when Vim editing is switched on over the shortcut help (%s)',
  async (field) => {
    const { switchIn, selection } = await mount(false, field, `${TO_START}{ArrowRight}`)
    await userEvent.click(document.querySelector('[aria-label="Tree shortcuts"]')!)
    await expect.poll(() => document.activeElement?.matches('.node-input')).toBe(false)

    await switchIn('the editor', true)

    expect(vimMode()).toBe('NORMAL')
    expect(await selection()).toEqual([1, 2])
  },
)

// While Archive is shown the notes stay in the page and take no keyboard, and a popup returns to the Archive
// row. A selection written into the selected note's rich editor would leave the popup without one, and the
// typed text would go nowhere. The note gets its caret when the user returns to it.
const OVER_ARCHIVE = ['a Normal block caret', 'a standard caret']
const ARCHIVE_CASES = EDITORS.flatMap((field) =>
  switches(FIELDS[field].text)
    .filter(({ name }) => OVER_ARCHIVE.includes(name))
    .flatMap((entry) => (Object.keys(POPUPS) as Place[]).map((place) => ({ ...entry, field, place }))),
)
const archiveRow = () => document.activeElement?.getAttribute('data-read-only-node')

// @requirement PRODUCT.md §20.2.3
it.each(ARCHIVE_CASES)('switches Vim editing on $name over Archive in $place ($field)', async (entry) => {
  const { open, choose, close, selection } = await mount(entry.vim, entry.field, entry.keys)
  await userEvent.keyboard(`${POPUPS['the command panel'].open}Show Archive{Enter}`)
  await expect.poll(archiveRow).toBe(ARCHIVED.id)
  await open(entry.place)

  await choose(entry.place, !entry.vim)

  const holder = document.activeElement
  if (holder instanceof HTMLInputElement) {
    await userEvent.keyboard('x')
    expect(holder.value).toBe('x')
    await userEvent.keyboard('{Backspace}')
  }
  await close(entry.place)
  expect(archiveRow()).toBe(ARCHIVED.id)

  await userEvent.keyboard('{Meta>},{/Meta}')

  await expect.poll(() => document.activeElement?.matches('.node-input')).toBe(true)
  expect(vimMode()).toBe(entry.vim ? undefined : 'NORMAL')
  expect(await selection()).toEqual(entry.selection)
})

// @requirement PRODUCT.md §20.2.3
it('keeps a Visual selection when Search closes without a switch', async () => {
  const { switchIn, selection } = await mount(true, 'plain', '0llvll')

  await switchIn('Search')

  expect(vimMode()).toBe('VISUAL')
  expect(await selection()).toEqual([2, 5])
})
