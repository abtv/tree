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
  applyNoteSize(31)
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
  { size: 30, font: '26px', title: '34px', width: '600px' },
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
  applyNoteSize(31)
  const { container } = await renderApp({ vimEnabled: false })
  await editorAt(container, 1)
  await actions()
  await userEvent.fill(container.querySelector<HTMLInputElement>('[role="combobox"]')!, 'toggle')
  await userEvent.keyboard('{ArrowUp}')
  const list = container.querySelector('#command-panel')!
  await expectSelectionInList(list)

  await enlarge()

  await expect.element(page.getByText('Font size 32 px')).toBeVisible()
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

  for (const size of [15, 32, 10]) {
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

  for (const size of [15, 32, 10]) {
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

  for (const size of [15, 32, 10]) {
    applyNoteSize(size)

    const lens = getComputedStyle(field, '::before')
    const inputSize = Number.parseFloat(getComputedStyle(field).fontSize)
    const archive = palette.querySelector('#command-show-archive svg')!.getBoundingClientRect()
    const star = getComputedStyle(toggle.querySelector('.action-symbol')!)

    expect(archive.width).toBe(Math.round((16 * size) / 15))
    expect(archive.height).toBe(archive.width)
    expect(Number.parseFloat(lens.width)).toBeCloseTo(Math.min(archive.width, inputSize), 1)
    expect(Number.parseFloat(star.fontSize)).toBeCloseTo((18 * size) / 15)
    expect(Number.parseFloat(getComputedStyle(check).fontSize)).toBe(Math.max(10, Math.round(size * 0.8)))
  }
})

// @requirement PRODUCT.md §20.14
// @requirement PRODUCT.md §20.3
it('reveals the selected result after remeasuring a distant range', async () => {
  await page.viewport(320, 420)
  applyNoteSize(31)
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
