import { afterEach, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { installAboutDialog } from './about-dialog'
import { installAgentToolsDialog } from './agent-tools-dialog'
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
it('keeps the size message clear of the Vim badge beside the sidebar', async () => {
  await page.viewport(320, 520)
  applyNoteSize(31)
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'note', text: 'Weekend', marked: true, children: [] }] },
  })
  await editorAt(container, 1)
  await expect.element(container.querySelector<HTMLElement>('.marks-pane')).toBeVisible()

  await enlarge()

  const message = container.querySelector('.note-size-status')!.getBoundingClientRect()
  const badge = container.querySelector('.vim-mode')!.getBoundingClientRect()
  expect(message.right <= badge.left || message.bottom <= badge.top).toBe(true)
})

// @requirement PRODUCT.md §20.3
// @requirement PRODUCT.md §27.4
it('scales marks pane titles and items with the text size', async () => {
  await page.viewport(640, 480)
  const { container } = await renderApp({
    vimEnabled: false,
    document: { roots: [{ id: 'note', text: 'Weekend', marked: true, children: [] }] },
  })
  await editorAt(container, 1)
  const item = container.querySelector<HTMLElement>('.marks-pane-item')!
  await expect.element(item).toBeVisible()
  const geometry = () => [getComputedStyle(item).fontSize, item.getBoundingClientRect().height]
  expect(geometry()).toEqual(['13px', 30])

  await enlarge()

  expect(geometry()).toEqual(['14px', 32])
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
// @requirement PRODUCT.md §28.4
it('keeps the Claude tool list and Close reachable at maximum size in the lowest window', async () => {
  await page.viewport(800, 320)
  applyNoteSize(32)
  const dialog = installAgentToolsDialog()
  try {
    dialog.show({ allowed: ['mcp__tree__read', 'mcp__tree__search', 'mcp__tree__write'], notOffered: [] })
    const surface = document.querySelector<HTMLElement>('.agent-tools-window')!
    await expect.element(surface).toBeVisible()
    const close = surface.querySelector<HTMLElement>('#agent-tools-close')!

    close.scrollIntoView()

    expect(surface.querySelector('.agent-tools-lists')!.clientHeight).toBeGreaterThanOrEqual(96)
    expect(close.getBoundingClientRect().bottom).toBeLessThanOrEqual(surface.getBoundingClientRect().bottom)
  } finally {
    dialog.dispose()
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
