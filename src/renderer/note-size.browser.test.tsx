import { afterEach, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { installAboutDialog } from './about-dialog'
import { applyNoteSize } from './note-size'
import { editorAt, renderApp } from './test/browser-harness'
import './test/desktop-layout'

afterEach(() => {
  for (const name of ['--note-size', '--note-row-height', '--workspace-row-gap']) {
    document.documentElement.style.removeProperty(name)
  }
})

const enlarge = () => userEvent.keyboard('{Meta>}={/Meta}')
const shrink = () => userEvent.keyboard('{Meta>}-{/Meta}')
const actions = () => userEvent.keyboard('{Meta>}{Shift>}p{/Shift}{/Meta}')

async function expectSelectionInList(list: Element) {
  await expect
    .poll(() => {
      const bounds = list.getBoundingClientRect()
      const row = list.querySelector('[aria-selected="true"]')!.getBoundingClientRect()
      return row.height > 0 && row.top >= bounds.top - 1 && row.bottom <= bounds.bottom + 1
    })
    .toBe(true)
}

// @requirement PRODUCT.md §20.3
it('keeps the size message clear of the Vim badge in a narrow window', async () => {
  await page.viewport(320, 520)
  applyNoteSize(23)
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'note', text: 'Weekend', children: [] }] },
  })
  await editorAt(container, 1)

  await enlarge()

  const message = container.querySelector('.note-size-status')!.getBoundingClientRect()
  const badge = container.querySelector('.vim-mode')!.getBoundingClientRect()
  expect(message.right <= badge.left || message.bottom <= badge.top).toBe(true)
})

// @requirement PRODUCT.md §9.4
// @requirement PRODUCT.md §20.3
it.each([
  { size: 15, font: '13px', title: '17px', width: '300px' },
  { size: 24, font: '21px', title: '27px', width: '480px' },
])('scales About Tree with the text size ($size px)', async ({ size, font, title, width }) => {
  await page.viewport(800, 700)
  applyNoteSize(size)
  const about = installAboutDialog('Version 1.0.0')
  try {
    about.show()
    const dialog = document.querySelector<HTMLElement>('.about-window')!
    await expect.element(dialog).toBeVisible()

    expect(getComputedStyle(dialog).fontSize).toBe(font)
    expect(getComputedStyle(dialog.querySelector('h1')!).fontSize).toBe(title)
    expect(getComputedStyle(dialog).width).toBe(width)
  } finally {
    about.dispose()
  }
})

async function enlargeToMaximum() {
  await userEvent.keyboard('{Meta>}' + '='.repeat(14) + '{/Meta}')
  // Layout can dispatch pointerleave after the last key has been handled.
  await new Promise(requestAnimationFrame)
  await new Promise(requestAnimationFrame)
}

// @requirement PRODUCT.md §2.1
// @requirement PRODUCT.md §20.3
it('runs the hovered branch action after the row moves away from the pointer', async () => {
  await page.viewport(800, 800)
  const { container } = await renderApp({
    vimEnabled: false,
    document: { roots: [{ id: 'work', text: 'Work', children: [] }] },
  })
  const editor = await editorAt(container, 1)
  const open = page.getByRole('button', { name: 'Actions for Work' })
  await open.click()
  const star = page.getByRole('menuitem', { name: 'Star', exact: true })
  await userEvent.hover(star)
  await expect.element(star).toHaveAttribute('data-highlight')

  await enlargeToMaximum()

  await expect.element(star).toHaveAttribute('data-highlight')
  await userEvent.keyboard('{Enter}')
  await expect.element(page.getByRole('menu')).not.toBeInTheDocument()
  expect(editor).toHaveFocus()
  await open.click()
  await expect.element(page.getByRole('menuitem', { name: 'Remove star' })).toBeVisible()
})

// @requirement PRODUCT.md §2.1
// @requirement PRODUCT.md §20.3
it('does not run a branch action scrolled out of sight after resizing', async () => {
  await page.viewport(320, 320)
  const { container } = await renderApp({
    vimEnabled: false,
    document: {
      roots: [
        { id: 'a', text: 'Plans', children: [] },
        { id: 'b', text: 'Notes', children: [] },
      ],
    },
  })
  const editor = await editorAt(container, 1)
  await page.getByRole('button', { name: 'Actions for Plans' }).click()
  await enlargeToMaximum()
  const menu = page.getByRole('menu').element()
  const remove = page.getByRole('menuitem', { name: 'Delete branch' })
  await userEvent.hover(remove)
  expect(remove.element()).toHaveAttribute('data-highlight')

  menu.scrollTop = 0
  await new Promise(requestAnimationFrame)
  expect(remove.element().getBoundingClientRect().top).toBeGreaterThan(menu.getBoundingClientRect().bottom)
  await userEvent.keyboard('{Enter}')

  expect(menu).toBeInTheDocument()
  expect(menu.querySelector('[data-highlight]')).toBeNull()
  expect(editor).toHaveValue('Plans')
})

// @requirement PRODUCT.md §2.1
// @requirement PRODUCT.md §20.3
it('keeps the menu in the window as the triggering row leaves the rendered range', async () => {
  await page.viewport(900, 900)
  applyNoteSize(10)
  const roots = Array.from({ length: 120 }, (_, i) => ({ id: String(i), text: 'Item ' + i, children: [] }))
  const { container } = await renderApp({ vimEnabled: false, document: { roots } })
  await editorAt(container, 1)
  const trigger = page.getByRole('button', { name: 'Actions for Item 44', exact: true })
  await trigger.click()
  await userEvent.keyboard('{ArrowUp}')

  await enlargeToMaximum()

  await expect.element(trigger).not.toBeInTheDocument()
  const menu = page.getByRole('menu').element()
  const bar = container.querySelector('.status-bar')!
  const box = menu.getBoundingClientRect()
  expect(box.right).toBeLessThanOrEqual(innerWidth)
  expect(box.bottom).toBeLessThanOrEqual(bar.getBoundingClientRect().top)
  expect(menu.querySelector('[data-highlight]')).toHaveTextContent('Delete branch')
})

// @requirement PRODUCT.md §2.1
// @requirement PRODUCT.md §2.2
// @requirement PRODUCT.md §9.4
// @requirement PRODUCT.md §20.3
it.each(['Move to', 'Tree shortcuts'])('reveals the focused button on returning from About to %s', async (name) => {
  await page.viewport(320, 320)
  const roots = Array.from({ length: 25 }, (_, i) => ({ id: String(i), text: 'Item ' + i, children: [] }))
  const { container } = await renderApp({ vimEnabled: false, document: { roots } })
  const editor = await editorAt(container, 1)
  if (name === 'Move to') {
    await page.getByRole('button', { name: 'Actions for Item 0', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Move to…' }).click()
    await userEvent.keyboard('{Tab}'.repeat(12))
  } else {
    await page.getByRole('button', { name }).click()
    await userEvent.keyboard('{Tab}')
  }
  const panel = container.querySelector('.outline-destinations, .outline-help')!
  const target = document.activeElement!
  expect(panel.contains(target)).toBe(true)
  expect(panel.scrollTop).toBeGreaterThan(0)
  const about = installAboutDialog('Version 1.0.0')
  try {
    about.show()
    await enlargeToMaximum()
    await userEvent.keyboard('{Enter}')

    expect(target).toHaveFocus()
    const box = panel.getBoundingClientRect()
    expect(target.getBoundingClientRect().bottom).toBeLessThanOrEqual(box.bottom + 1)
    expect(target.getBoundingClientRect().top).toBeGreaterThanOrEqual(box.top - 1)
    await userEvent.keyboard('{Escape}')
    expect(editor).toHaveFocus()
  } finally {
    about.dispose()
  }
})

// @requirement PRODUCT.md §9.4
// @requirement PRODUCT.md §16.2
// @requirement PRODUCT.md §20.3
it('reveals Close when a quit alert enlarged the About dialog underneath it', async () => {
  await page.viewport(320, 320)
  const { container, store } = await renderApp({
    vimEnabled: false,
    document: { roots: [{ id: 'work', text: 'Work', children: [] }] },
    services: { save: async () => Promise.reject(new Error('Synthetic save failure')) },
  })
  await editorAt(container, 1)
  for (const text of ['a', 'ab', 'abc']) {
    store.editText('work', text)
    await store.flushPersistence().catch(() => undefined)
  }
  const about = installAboutDialog('Version 1.0.0')
  try {
    about.show()
    store.requestQuitWithoutSavingPrompt()
    await expect.element(page.getByRole('alertdialog')).toBeVisible()

    await enlargeToMaximum()
    await userEvent.keyboard('{Escape}')

    const close = document.querySelector('#about-close')!
    expect(close).toHaveFocus()
    expect(close.getBoundingClientRect().bottom).toBeLessThanOrEqual(innerHeight)
  } finally {
    about.dispose()
  }
})

// @requirement PRODUCT.md §9.4
// @requirement PRODUCT.md §20.3
// @requirement PRODUCT.md §20.14
it('returns to the same Search selection after resizing and closing About', async () => {
  await page.viewport(480, 480)
  const roots = Array.from({ length: 7 }, (_, i) => ({ id: String(i), text: 'Item ' + i, children: [] }))
  const { container } = await renderApp({ vimEnabled: false, document: { roots } })
  await editorAt(container, 1)
  await userEvent.keyboard('{Meta>}f{/Meta}')
  const query = page.getByRole('searchbox')
  await userEvent.fill(query, 'Item')
  const position = page.getByLabelText('Result position')
  await expect.element(position).toHaveTextContent('1 / 7')
  await userEvent.keyboard('{ArrowDown}')
  const about = installAboutDialog('Version 1.0.0')
  try {
    for (const close of ['Escape', 'Enter', 'click']) {
      about.show()
      await enlarge()
      if (close === 'click') await page.getByRole('button', { name: 'Close', exact: true }).click()
      else await userEvent.keyboard('{' + close + '}')

      expect(document.querySelector('dialog[open]')).toBeNull()
      await expect.element(query).toHaveFocus()
      await expect.element(query).toHaveValue('Item')
      await expect.element(position).toHaveTextContent('2 / 7')
    }
  } finally {
    about.dispose()
  }
})

// @requirement PRODUCT.md §2.1
// @requirement PRODUCT.md §20.3
it('retains the highlighted branch action and Move to selection as the panel reflows', async () => {
  await page.viewport(320, 320)
  applyNoteSize(23)
  const roots = Array.from({ length: 120 }, (_, i) => ({ id: String(i), text: 'Item ' + i, children: [] }))
  const { container } = await renderApp({ vimEnabled: false, document: { roots } })
  const editor = await editorAt(container, 1)

  await page.getByRole('button', { name: 'Actions for Item 1', exact: true }).click()
  await userEvent.keyboard('{ArrowUp}')
  const menu = page.getByRole('menu').element()
  const selected = menu.querySelector('[data-highlight]')!
  const icon = selected.querySelector('svg')!
  const width = icon.getBoundingClientRect().width

  await enlarge()
  await enlarge()

  expect(selected).toHaveTextContent('Delete branch')
  expect(menu.querySelector('[data-highlight]')).toBe(selected)
  expect(icon.getBoundingClientRect().width).toBeGreaterThan(width)
  expect(menu.scrollWidth).toBe(menu.clientWidth)
  expect(getComputedStyle(selected).fontSize).toBe('21px')
  await expect.poll(() => selected.getBoundingClientRect().bottom <= menu.getBoundingClientRect().bottom).toBe(true)
  expect(document.activeElement).toBe(editor)

  await page.getByRole('menuitem', { name: 'Move to…' }).click()
  const move = page.getByRole('dialog', { name: 'Move to' }).element()
  const query = move.querySelector('input')!
  await userEvent.fill(query, 'Item')
  query.setSelectionRange(1, 3)

  await shrink()

  expect(query).toHaveFocus()
  expect(query).toHaveValue('Item')
  expect([query.selectionStart, query.selectionEnd]).toEqual([1, 3])
  expect(getComputedStyle(query).fontSize).toBe('20px')
  const destination = page.getByRole('button', { name: 'Item 9', exact: true })
  await expect.element(destination).toBeVisible()
  const list = move.querySelector('.outline-destinations')!
  const row = destination.element() as HTMLButtonElement
  row.focus()

  await enlarge()

  expect(row).toHaveFocus()
  // Native scrolling rounds the offset to a pixel. Both edges must paint within the list.
  await expect.poll(() => row.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom).toBeLessThan(1)
  expect(row.getBoundingClientRect().top).toBeGreaterThan(list.getBoundingClientRect().top - 1)
  expect(move.scrollHeight).toBe(move.clientHeight)
  await userEvent.keyboard('{Escape}')
  expect(editor).toHaveFocus()
})

// @requirement PRODUCT.md §2.2
// @requirement PRODUCT.md §20.3
it('keeps the focused shortcut button visible and returns to the original selection', async () => {
  await page.viewport(320, 320)
  const { container } = await renderApp({
    vimEnabled: false,
    document: { roots: [{ id: 'note', text: 'Trip notes', children: [] }] },
  })
  const editor = await editorAt(container, 1)
  await userEvent.keyboard('{Meta>}a{/Meta}')
  await page.getByRole('button', { name: 'Tree shortcuts' }).click()
  const help = page.getByRole('dialog', { name: 'Tree shortcuts' }).element()

  await shrink()

  expect(help).toHaveFocus()
  expect(getComputedStyle(help).fontSize).toBe('12px')
  await userEvent.keyboard('{Tab}')
  const done = help.querySelector('button')!
  expect(done).toHaveFocus()

  await userEvent.keyboard('{Meta>}' + '='.repeat(10) + '{/Meta}')

  expect(done).toHaveFocus()
  expect(getComputedStyle(done).fontSize).toBe('21px')
  expect(help.scrollWidth).toBe(help.clientWidth)
  await expect.poll(() => done.getBoundingClientRect().bottom <= help.getBoundingClientRect().bottom).toBe(true)
  await userEvent.keyboard('{Escape}w')
  expect(editor).toHaveFocus()
  expect(editor).toHaveValue('w')
})

// @requirement PRODUCT.md §20.3
it('keeps the controls of adjacent rows separate at minimum size', async () => {
  await page.viewport(640, 480)
  applyNoteSize(10)
  const { container } = await renderApp({
    vimEnabled: false,
    document: { roots: ['One', 'Two'].map((text) => ({ id: text, text, children: [] })) },
  })
  await editorAt(container, 2)

  for (const selector of ['.branch-grip', '.branch-more']) {
    const buttons = container.querySelectorAll(selector)
    expect(buttons[0]!.getBoundingClientRect().bottom).toBeLessThanOrEqual(buttons[1]!.getBoundingClientRect().top)
  }
})

// @requirement PRODUCT.md §20.2.28
// @requirement PRODUCT.md §20.3
it('keeps the last action above the footer when the size message opens the status bar', async () => {
  await page.viewport(320, 320)
  applyNoteSize(23)
  const { container } = await renderApp({ vimEnabled: false })
  await editorAt(container, 1)
  await actions()
  await userEvent.fill(container.querySelector<HTMLInputElement>('[role="combobox"]')!, 'toggle')
  await userEvent.keyboard('{ArrowUp}')
  const list = container.querySelector('#command-panel')!
  await expectSelectionInList(list)

  await enlarge()

  await expect.element(page.getByText('Font size 24 px')).toBeVisible()
  const app = container.querySelector<HTMLElement>('.tree-app')!
  await expect.poll(() => app.style.getPropertyValue('--status-bar-height')).toBe('27px')
  expect(list.lastElementChild).toHaveAttribute('aria-selected', 'true')
  await expectSelectionInList(list)
})

// @requirement PRODUCT.md §20.3
it('resizes actions even when the document could not be opened', async () => {
  await page.viewport(640, 480)
  const { container } = await renderApp({ vimEnabled: false, services: { load: async () => 'invalid' } })
  await userEvent.click(page.getByText('Tree could not open this document'))
  await actions()
  await expect.element(page.getByRole('combobox')).toHaveFocus()
  const description = container.querySelector('.command-description')!
  expect(getComputedStyle(description).fontSize).toBe('15px')

  await enlarge()

  expect(getComputedStyle(description).fontSize).toBe('16px')
  await expect.element(page.getByRole('combobox')).toHaveFocus()

  await userEvent.keyboard('{Escape}')
  await expect.element(page.getByRole('combobox')).not.toBeInTheDocument()
  expect(container.querySelector('.note-size-status')?.textContent).toBe('Font size 16 px')
})

// @requirement PRODUCT.md §2.6
// @requirement PRODUCT.md §20.3
// @requirement PRODUCT.md §20.14.2
it('scales Search icons with their titles and keeps paths aligned', async () => {
  await page.viewport(480, 720)
  const { container } = await renderApp({
    vimEnabled: false,
    document: {
      roots: [
        {
          id: 'projects',
          text: 'Projects',
          starred: true,
          children: [{ id: 'tree', text: 'Tree project', starred: true, children: [] }],
        },
      ],
    },
    location: { currentParentId: 'projects', selectedNodeId: 'tree' },
  })
  await editorAt(container, 1)
  await userEvent.keyboard('{Meta>}f{/Meta}')
  await expect.element(page.getByRole('searchbox')).toHaveFocus()
  const search = container.querySelector('.global-search-popup')!
  const icons = search.querySelectorAll('.recent-node-root svg, .node-star')
  expect(icons).toHaveLength(5)

  for (const size of [15, 24, 10]) {
    applyNoteSize(size)

    const lens = getComputedStyle(search.querySelector('.node-search-query-line')!, '::before')
    expect(Number.parseFloat(lens.width)).toBe(Math.round((16 * size) / 15))
    for (const icon of icons) {
      const bounds = icon.getBoundingClientRect()
      const title = icon.closest('.recent-node-title-line')!.querySelector('.recent-node-text')!.getBoundingClientRect()
      const base = icon.matches('svg') ? 14 : 13
      expect(bounds.width).toBe(Math.round((base * size) / 15))
      expect(bounds.height).toBe(bounds.width)
      expect(Math.abs(bounds.top + bounds.height / 2 - title.top - title.height / 2)).toBeLessThanOrEqual(1.1)
    }
    const path = search.querySelector('.recent-node-path')!.getBoundingClientRect()
    for (const title of search.querySelectorAll('.recent-node-text')) {
      expect(title.getBoundingClientRect().left).toBe(path.left)
    }
    const parent = container.querySelector('.current-parent')!
    const heading = getComputedStyle(parent, '::before')
    const line = getComputedStyle(parent.querySelector('.current-parent-input')!).lineHeight
    expect(Number.parseFloat(heading.width)).toBe(Math.round((20 * Math.min(size, 22)) / 15))
    expect(Number.parseFloat(heading.top) + Number.parseFloat(heading.height) / 2).toBe(Number.parseFloat(line) / 2)
  }
})

// @requirement PRODUCT.md §20.3
// @requirement PRODUCT.md §20.14.2
it('keeps the scaled recognition icon centered on the first line of an image match', async () => {
  await page.viewport(320, 560)
  const { container } = await renderApp({
    vimEnabled: false,
    document: {
      roots: [
        {
          id: 'plan',
          text: 'Plan',
          attachment: { id: 'picture', mimeType: 'image/png', searchText: 'Saturday walk along the coast' },
          children: [],
        },
      ],
    },
  })
  await editorAt(container, 1)
  await userEvent.keyboard('{Meta>}f{/Meta}')
  await page.getByRole('searchbox').fill('walk')
  const match = page.getByRole('img', { name: 'Text in image' })
  await expect.element(match).toBeVisible()
  const excerpt = match.element().parentElement!

  for (const size of [15, 24, 10]) {
    applyNoteSize(size)

    const icon = match.element().getBoundingClientRect()
    const line = Number.parseFloat(getComputedStyle(excerpt).lineHeight)
    expect(icon.width).toBe(Math.round((14 * size) / 15))
    expect(icon.top + icon.height / 2).toBeCloseTo(excerpt.getBoundingClientRect().top + line / 2)
  }
})

// @requirement PRODUCT.md §20.2.28
// @requirement PRODUCT.md §20.3
it('scales the action palette icons and fits the magnifier to a narrow input', async () => {
  await page.viewport(320, 720)
  const { container } = await renderApp({
    vimEnabled: false,
    document: { roots: [{ id: 'note', text: 'Weekend', starred: true, children: [] }] },
  })
  await editorAt(container, 1)
  await actions()
  await expect.element(page.getByRole('combobox')).toHaveFocus()
  const palette = container.querySelector('.action-palette')!
  const field = palette.querySelector('.command-input-line')!
  const toggle = palette.querySelector('#command-toggle-star-node')!
  const check = toggle.querySelector('.command-state')!
  expect(check).toHaveTextContent('✓')

  for (const size of [15, 24, 10]) {
    applyNoteSize(size)

    const lens = getComputedStyle(field, '::before')
    const input = Number.parseFloat(getComputedStyle(field).fontSize)
    const archive = palette.querySelector('#command-show-archive svg')!.getBoundingClientRect()
    const star = getComputedStyle(toggle.querySelector('.action-symbol')!)

    expect(archive.width).toBe(Math.round((16 * size) / 15))
    expect(archive.height).toBe(archive.width)
    expect(input).toBe(size)
    expect(Number.parseFloat(lens.width)).toBeCloseTo(Math.min(archive.width, 25.6), 1)
    expect(Number.parseFloat(star.fontSize)).toBeCloseTo((18 * size) / 15)
    expect(Number.parseFloat(getComputedStyle(check).fontSize)).toBe(Math.max(10, Math.round(size * 0.8)))
  }
})

// @requirement PRODUCT.md §20.2.28
// @requirement PRODUCT.md §20.14
it('gives Search and the action palette the same field, sized like the rows below it', async () => {
  await page.viewport(590, 500)
  const { container } = await renderApp({
    vimEnabled: false,
    document: { roots: [{ id: 'note', text: 'Weekend', children: [] }] },
  })
  await editorAt(container, 1)
  const measure = (panel: string, field: string) => {
    const surface = container.querySelector(panel)!.getBoundingClientRect()
    const element = container.querySelector(field)!
    const box = element.getBoundingClientRect()
    return { font: getComputedStyle(element).fontSize, height: box.height, top: box.top - surface.top }
  }

  await userEvent.keyboard('{Meta>}f{/Meta}')
  await expect.element(page.getByRole('searchbox')).toHaveFocus()
  const search = measure('.global-search-popup', '.node-search-input')
  await userEvent.keyboard('{Escape}')
  await actions()
  await expect.element(page.getByRole('combobox')).toHaveFocus()

  // The panel border adds 1px to its 16px top inset.
  expect(search).toEqual({ font: '15px', height: 32, top: 17 })
  expect(measure('.action-palette', '.command-input-line')).toEqual(search)
})

// @requirement PRODUCT.md §20.14
// @requirement PRODUCT.md §20.3
it('reveals the selected result after remeasuring a distant range', async () => {
  await page.viewport(320, 420)
  applyNoteSize(23)
  const roots = Array.from({ length: 120 }, (_, i) => ({ id: String(i), text: `Item ${i}`, children: [] }))
  const { container } = await renderApp({ vimEnabled: true, document: { roots } })
  await editorAt(container, 1)
  await userEvent.keyboard('{Meta>}f{/Meta}')
  await userEvent.fill(container.querySelector<HTMLInputElement>('[aria-label="Search query"]')!, 'Item')
  const position = page.getByLabelText('Result position')
  await expect.element(position).toHaveTextContent('1 / 120')
  await userEvent.keyboard('{ArrowUp}')
  await expect.element(position).toHaveTextContent('120 / 120')
  const list = container.querySelector('.node-search-results')!
  await expectSelectionInList(list)
  list.scrollTop = 0
  await expect.poll(() => list.querySelector('[data-result-index="0"]')).not.toBeNull()
  await new Promise(requestAnimationFrame)

  await enlarge()

  await expect.element(position).toHaveTextContent('120 / 120')
  await expectSelectionInList(list)
  list.scrollTop = 0
  await expect.poll(() => list.querySelector('[data-result-index="0"]')).not.toBeNull()
  expect(list.scrollTop).toBe(0)
})
