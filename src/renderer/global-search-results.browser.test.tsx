import { expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { caretLineRect } from './editor-dom'
import { SCROLL_VIEWPORT_CLASS } from './scroll-viewport'
import { caretOffset, editorAt, renderApp } from './test/browser-harness'
import './test/desktop-layout'

const popup = () => page.getByRole('dialog', { name: 'Search' })
const parent = () => page.getByRole('textbox', { name: 'Current parent', exact: true })
const titles = () => [...popup().element().querySelectorAll('.recent-node-text')].map((title) => title.textContent)
const results = () => popup().getByRole('listbox', { name: 'Search results' }).element()
const position = () => popup().element().querySelector('[aria-label="Result position"]')?.textContent

async function startEditing(vimEnabled = true) {
  // A nested tree also has an editable heading. Start on the selected child, as Electron does.
  const first = page.getByRole('textbox', { name: 'Node 1', exact: true })
  await expect.element(first).toHaveFocus()
  if (vimEnabled) await userEvent.keyboard('i')
  return first.element() as HTMLElement
}

async function openSearch() {
  await userEvent.keyboard('{Meta>}f{/Meta}')
  const input = popup().getByRole('searchbox')
  await expect.element(input).toHaveFocus()
  return input
}

// @requirement PRODUCT.md §20
// @requirement PRODUCT.md §20.14
it.each(['left', 'right'] as const)('keeps typing in the query after a %s press beside the results', async (button) => {
  await renderApp({ vimEnabled: false, document: { roots: [{ id: 'one', text: 'Alpha', children: [] }] } })
  await startEditing(false)
  const input = await openSearch()
  const press = async (selector: string) => {
    await userEvent.click(popup().element().querySelector(selector)!, { button })
    await userEvent.keyboard('p')
  }

  await input.fill('al')
  await expect.poll(titles).toEqual(['Alpha'])
  await press('.node-search-position')

  await expect.element(input).toHaveValue('alp')

  await press('.node-search-footer')

  await expect.element(input).toHaveValue('alpp')

  await expect.poll(() => popup().element().querySelector('.recent-node-empty')?.textContent).toBe('No results')
  await press('.recent-node-empty')

  await expect.element(input).toHaveValue('alppp')
  await expect.element(input).toHaveFocus()
})

// @requirement PRODUCT.md §20.14.7
it.each([false, true])(
  'puts the caret on the first match and shows its line in a node taller than the window (Vim %s)',
  async (vimEnabled) => {
    await page.viewport(1080, 720)
    const lines = Array.from({ length: 120 }, (_, index) => `Filler line ${index + 1}`)
    const text = [...lines, 'the quartz sample is here', ...lines].join('\n')
    const { container } = await renderApp({
      vimEnabled,
      document: {
        roots: [
          { id: 'first', text: 'Start', children: [] },
          { id: 'tall', text, children: [] },
        ],
      },
    })
    await expect.element(page.getByRole('textbox', { name: 'Node 1', exact: true })).toHaveFocus()
    const scroller = container.querySelector<HTMLElement>(`.${SCROLL_VIEWPORT_CLASS}`)!
    expect(scroller.scrollTop).toBe(0)

    const input = await openSearch()
    await input.fill('sample quartz')
    await expect.poll(titles).toHaveLength(1)
    await userEvent.keyboard('{Enter}')

    const editor = await editorAt(container, 2)
    await expect.element(editor).toHaveFocus()
    // `quartz` is the earliest match in the node, although the query names `sample` first.
    expect(caretOffset(editor)).toBe(text.indexOf('quartz'))
    await expect
      .poll(() => {
        const line = caretLineRect(editor, text.indexOf('quartz'))
        const view = scroller.getBoundingClientRect()
        return line.top >= view.top && line.bottom <= view.bottom
      })
      .toBe(true)
    expect(scroller.scrollTop).toBeGreaterThan(0)
  },
)

// @requirement PRODUCT.md §20.14
it.each([false, true])(
  'cancels an empty Search back to typing and opens a starred parent (Vim %s)',
  async (vimEnabled) => {
    const { container } = await renderApp({
      vimEnabled,
      document: {
        roots: [
          { id: 'a', text: 'Alpha', starred: true, children: [{ id: 'child', text: 'Nested', children: [] }] },
          { id: 'b', text: 'Beta', starred: true, children: [] },
          { id: 'c', text: '', children: [] },
        ],
      },
    })
    await startEditing(vimEnabled)
    const editor = await editorAt(container, 3)
    editor.focus()
    await userEvent.keyboard('Edited')
    expect(editor).toHaveValue('Edited')

    await openSearch()

    const dialog = popup().element()
    expect(dialog.querySelector('.node-search-results-heading > span')).toHaveTextContent('Destinations')
    expect(popup().getByText('Starred', { exact: true }).element()).toBeVisible()
    expect(position()).toBe('1 / 4')
    expect(titles()).toEqual(['Top level', 'Archive', 'Alpha', 'Beta'])
    expect(popup().getByRole('img', { name: 'Top level' }).elements()).toHaveLength(2)
    expect(dialog.querySelector('.recent-node-text')).toHaveStyle({
      fontSize: getComputedStyle(await editorAt(container, 2)).fontSize,
    })

    await userEvent.keyboard('{ArrowUp}')

    expect(popup().getByRole('option').elements().at(-1)).toHaveAttribute('aria-selected', 'true')

    await userEvent.keyboard('{Escape}')

    expect(popup().query()).toBeNull()
    await expect.element(editor).toHaveFocus()
    if (vimEnabled) expect(container.querySelector('[aria-label="Vim mode"]')).toHaveTextContent('INSERT')

    await openSearch()
    await userEvent.keyboard('{ArrowDown}')

    expect(popup().element().querySelector('[aria-selected="true"]')).toHaveTextContent('Archive')

    await userEvent.keyboard('{ArrowDown}{Enter}')

    await expect.element(parent()).toHaveFocus()
    expect(parent().element()).toHaveValue('Alpha')
    expect(container.querySelector('[data-node-id="child"] .node-input')).toHaveValue('Nested')
  },
)

// @requirement PRODUCT.md §20.14.3
it.each([false, true])(
  'filters the Top level destination and leaves the current parent (Vim %s)',
  async (vimEnabled) => {
    const { container } = await renderApp({
      vimEnabled,
      document: {
        roots: [{ id: 'a', text: 'Top planning', children: [{ id: 'child', text: 'Nested', children: [] }] }],
      },
      location: { currentParentId: 'a', selectedNodeId: 'child' },
    })
    await startEditing(vimEnabled)
    expect(parent().element()).toHaveValue('Top planning')
    const input = await openSearch()
    const heading = () => popup().element().querySelector('.node-search-results-heading > span')

    await input.fill('top')

    await expect.poll(titles).toEqual(['Top level', 'Top planning'])
    expect(heading()).toHaveTextContent('Destinations')
    expect(
      popup().element().querySelector('.node-search-section-title:not(.node-search-results-heading)'),
    ).toHaveTextContent('Results')
    expect(position()).toBe('1 / 2')

    await input.fill('top lev')

    await expect.poll(titles).toEqual(['Top level'])
    expect(heading()).toHaveTextContent('Destinations')

    await input.fill('planning')

    await expect.poll(titles).toEqual(['Top planning'])
    expect(heading()).toHaveTextContent('Results')

    await input.fill('zzz')

    await expect.element(popup().getByText('No results')).toBeVisible()

    await input.fill('top lev')
    await expect.poll(() => popup().element().querySelector('[aria-selected="true"]')?.textContent).toBe('Top level')
    await userEvent.keyboard('{Enter}')

    await expect.poll(() => popup().query()).toBeNull()
    expect(parent().query()).toBeNull()
    expect(container.querySelector('[data-node-id="a"] .node-input')).toHaveValue('Top planning')
  },
)

// @requirement PRODUCT.md §20.14
// @requirement PRODUCT.md §20.14.2
it('uses the available height for many matches and shrinks to one match', async () => {
  await page.viewport(1156, 1000)
  const roots = Array.from({ length: 80 }, (_, i) => ({
    id: `n${i}`,
    text: `Archive entry ${i}`,
    children: [],
    ...(i < 8 ? { starred: true as const } : {}),
  }))
  const { container } = await renderApp({ vimEnabled: true, document: { roots } })
  await startEditing()
  const input = await openSearch()
  const options = () => popup().getByRole('option').elements()

  expect(options()).toHaveLength(10)
  expect(options()[0]!.getBoundingClientRect().height).toBe(28)

  await input.fill('Archive')

  await expect.poll(position).toBe('1 / 81')
  expect(options()[0]).toHaveTextContent('Archive')
  expect(options()[0]!.getBoundingClientRect().height).toBe(28)
  const bounds = popup().element().getBoundingClientRect()
  expect(bounds.width).toBeCloseTo(690, 0)
  expect(bounds.height).toBeGreaterThan(560)
  expect(bounds.bottom).toBeLessThanOrEqual(container.querySelector('.status-bar')!.getBoundingClientRect().top)

  await input.fill('Archive entry 79')

  await expect.poll(options).toHaveLength(1)
  expect(popup().element().getBoundingClientRect().height).toBeLessThan(bounds.height)
})

// @requirement PRODUCT.md §20.14
it('fades only overflowing Search edges and keeps the selected result clear of them', async () => {
  await page.viewport(1000, 700)
  const roots = Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, text: `Result archive ${i}`, children: [] }))
  await renderApp({ vimEnabled: true, document: { roots } })
  await startEditing()
  const input = await openSearch()
  await input.fill('archive')
  const list = results()

  await expect.element(popup().getByRole('option').first()).toBeVisible()
  await expect.element(list).toHaveAttribute('data-scroll-after', '')
  expect(list).not.toHaveAttribute('data-scroll-before')

  list.scrollTop = 17

  await expect.element(list).toHaveAttribute('data-scroll-before', '')
  expect(list).toHaveAttribute('data-scroll-after', '')
  expect(getComputedStyle(list).maskImage).not.toBe('none')
  const heading = list.querySelector('.node-search-results-heading')!.getBoundingClientRect()
  const bounds = list.getBoundingClientRect()
  expect(heading.top).toBeLessThan(bounds.top)
  expect(heading.bottom).toBeGreaterThan(bounds.top)

  await userEvent.keyboard('{ArrowDown}'.repeat(12))

  const selected = list.querySelector('[aria-selected="true"]')!.getBoundingClientRect()
  expect(selected.top - bounds.top).toBeGreaterThanOrEqual(12)
  expect(bounds.bottom - selected.bottom).toBeGreaterThanOrEqual(12)

  list.scrollTop = list.scrollHeight

  await expect.element(list).not.toHaveAttribute('data-scroll-after')
  expect(list).toHaveAttribute('data-scroll-before', '')

  await input.fill('archive 29')

  await expect.poll(titles).toHaveLength(1)
  expect(list.querySelectorAll('[role="option"]')).toHaveLength(1)
  expect(getComputedStyle(list).maskImage).toBe('none')
})

// @requirement PRODUCT.md §20.14.2
it('keeps each starred path, remeasures a wrapped result on resize and restores the chosen editor', async () => {
  await page.viewport(700, 740)
  const starred = new Set(['p0-0', 'p0-1', 'p1-0', 'p0-2', 'p0-3'])
  const roots = ['Project A', 'Project B'].map((text, group) => ({
    id: `p${group}`,
    text,
    children: Array.from({ length: 45 }, (_, index) => ({
      id: `p${group}-${index}`,
      text: `Needle ${group}-${index}\n${'Full result text '.repeat(index % 3 === 0 ? 12 : 1)}`,
      children: [],
      ...(starred.has(`p${group}-${index}`) ? { starred: true as const } : {}),
    })),
  }))
  const { container } = await renderApp({ vimEnabled: true, document: { roots } })
  await startEditing()

  await openSearch()

  const paths = [...results().querySelectorAll('.recent-node-path')]
  expect(paths.map((path) => path.textContent)).toEqual([
    'Project A',
    'Project A',
    'Project A',
    'Project A',
    'Project B',
  ])
  expect(results().querySelectorAll('[role="option"]')).toHaveLength(7)
  const entries = [...results().querySelectorAll('.recent-node-entry')].map((entry) => entry.getBoundingClientRect())
  for (let i = 1; i < entries.length; i++) expect(entries[i]!.top).toBe(entries[i - 1]!.bottom)

  await userEvent.click(paths[0]!)

  // A starred leaf opens under its parent (§20.14.7).
  const leaf = () => container.querySelector('[data-node-id="p0-0"] .node-input')
  await expect.poll(leaf).toHaveFocus()
  await expect.element(parent()).toHaveValue('Project A')

  const input = await openSearch()
  await userEvent.keyboard('Needle')

  expect(input.element()).toHaveValue('Needle')
  await expect.poll(position).toBe('1 / 90')
  await expect.element(results()).toHaveAttribute('aria-busy', 'false')

  await userEvent.keyboard('{ArrowUp}')

  await expect.poll(position).toBe('90 / 90')

  await page.viewport(520, 520)

  await expect
    .poll(() => {
      const list = results()
      const view = list.getBoundingClientRect()
      const row = list.querySelector('[aria-selected="true"]')!.getBoundingClientRect()
      return row.top >= view.top && row.bottom <= view.bottom
    })
    .toBe(true)
  expect(results().querySelectorAll('[role="option"]').length).toBeLessThanOrEqual(40)
  expect(input.element()).toHaveFocus()

  await userEvent.keyboard('{Enter}')

  // Within the equally ranked run of Project B the long texts follow the short ones, so the last result is the last
  // long one (§20.14.3).
  const chosen = () => container.querySelector('[data-node-id="p1-42"] .node-input')
  await expect.poll(chosen).toHaveFocus()

  await openSearch()

  expect(results().querySelector('[aria-selected="true"]')).toHaveTextContent('Top level')

  await userEvent.keyboard('{Escape}')

  await expect.poll(chosen).toHaveFocus()
})

// @requirement PRODUCT.md §20.14
it('recenters Search, shows the last result in a short viewport and restores focus on outside click', async () => {
  await page.viewport(1000, 700)
  const roots = Array.from({ length: 8 }, (_, i) => ({
    id: `n${i}`,
    text: `Node ${i}`,
    starred: true as const,
    children: [],
  }))
  await renderApp({ vimEnabled: true, document: { roots } })
  const editor = await startEditing()
  const offset = () => {
    const box = popup().element().getBoundingClientRect()
    return Math.max(
      Math.abs(box.left + box.width / 2 - innerWidth / 2),
      Math.abs(box.top - Math.max(12, innerHeight * 0.08)),
    )
  }

  await openSearch()

  await expect.poll(offset).toBeLessThanOrEqual(1)

  await page.viewport(900, 1000)

  await expect.poll(offset).toBeLessThanOrEqual(1)

  await userEvent.keyboard('{Escape}')
  await page.viewport(700, 400)
  editor.focus()
  await openSearch()
  await userEvent.click(results().querySelector('.node-search-results-heading')!)

  expect(popup().element()).toBeVisible()
  await expect.poll(offset).toBeLessThanOrEqual(1)

  await userEvent.keyboard('{ArrowUp}')

  const last = popup().getByRole('option').elements().at(-1)!
  expect(last).toHaveAttribute('aria-selected', 'true')
  const row = last.getBoundingClientRect()
  const dialog = popup().element().getBoundingClientRect()
  expect(row.bottom).toBeLessThanOrEqual(dialog.bottom)
  expect(row.top).toBeGreaterThanOrEqual(dialog.top)

  const outside = document.elementFromPoint(10, 70)!
  const rect = outside.getBoundingClientRect()
  await userEvent.click(outside, { position: { x: 10 - rect.left, y: 70 - rect.top } })

  expect(popup().query()).toBeNull()
  await expect.element(editor).toHaveFocus()
})

// A status message left up while Search is open is cleared by the next key, and that render used to replace the
// Search key listener in the middle of the key's dispatch. Search then missed the key. Only `/` reached this by
// keyboard: it is one key, and Search consumes it before the status bar sees it.
// @requirement PRODUCT.md §20.14.7
it('drops a status message as / opens Search, so the first Escape closes it', async () => {
  await renderApp({ vimEnabled: true, document: { roots: [{ id: 'first', text: 'Start', children: [] }] } })
  const editor = page.getByRole('textbox', { name: 'Node 1', exact: true })
  await expect.element(editor).toHaveFocus()
  const message = () => document.querySelector('.command-error')?.textContent
  await userEvent.keyboard(':')
  await userEvent.keyboard('nope{Enter}')
  await expect.poll(message).toBe('Not a command: nope')
  await expect.element(editor).toHaveFocus()

  await userEvent.keyboard('/')

  await expect.element(popup().getByRole('searchbox')).toHaveFocus()
  expect(message()).toBeUndefined()

  await userEvent.keyboard('{Escape}')

  await expect.poll(() => popup().query()).toBeNull()
  await expect.element(editor).toHaveFocus()
})
