import { expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { editorAt, renderApp } from './test/browser-harness'

// @requirement PRODUCT.md §27.2
// Store initialization parses the serialized workspace. Electron retains restart,
// native window and tab-column interaction cases.
const titles = () => [...document.querySelectorAll('.workspace-tab-text')].map((tab) => tab.textContent)
const active = () => document.querySelector('.workspace-tab-active')?.getAttribute('title')
const input = (id: string) => document.querySelector<HTMLTextAreaElement>(`[data-node-id="${id}"] .node-input`)!
const tab = (name: string) => page.getByRole('tab', { name, exact: true })
const parent = () => page.getByRole('textbox', { name: 'Current parent', exact: true })
const undo = '{Meta>}z{/Meta}'
const redo = '{Meta>}{Shift>}z{/Shift}{/Meta}'
const second = '{Meta>}2{/Meta}'

it('undo and redo switch to the change and preserve the departing place', async () => {
  const roots = ['Projects', 'Ideas'].map((id) => ({
    id,
    text: id,
    children: [{ id: id + '1', text: 'Original', children: [] }],
  }))
  const { container } = await renderApp({
    vimEnabled: false,
    document: { roots },
    location: { currentParentId: 'Projects', selectedNodeId: 'Projects1' },
    workspaceTabs: { active: 0, list: [{}, { location: { currentParentId: 'Ideas', selectedNodeId: 'Ideas1' } }] },
  })
  await editorAt(container, 1)
  expect(document.activeElement).toBe(input('Projects1'))
  await userEvent.keyboard('{End}X')

  for (const [key, value] of [
    [undo, 'Original'],
    [redo, 'OriginalX'],
  ] as const) {
    await userEvent.keyboard(second + '{End}')
    expect(document.activeElement).toBe(input('Ideas1'))

    await userEvent.keyboard(key)

    expect(titles()).toEqual(['Projects', 'Ideas'])
    expect(input('Projects1')).toHaveValue(value)
    expect(active()).toBe('Projects')

    await userEvent.keyboard(second)

    expect(document.activeElement).toBe(input('Ideas1'))
    expect(input('Ideas1').selectionStart).toBe('Original'.length)
  }
})

it.each(['starred', 'marked'] as const)('preserves the %s source place on entry', async (flag) => {
  const children = [
    { id: 'other', text: 'Other note', children: [] },
    { id: 'child', text: 'Tree project', children: [{ id: 'task', text: 'Task', children: [] }] },
  ]
  const { container } = await renderApp({
    vimEnabled: false,
    document: { roots: [{ id: 'parent', text: 'Projects', [flag]: true, children }] },
    location: { currentParentId: 'parent', selectedNodeId: 'child' },
  })
  await editorAt(container, 1)
  const origin = tab('Projects, ' + flag)
  await expect.element(origin).toBeVisible()
  expect(document.activeElement).toBe(input('child'))
  await userEvent.keyboard('{End}')

  if (flag === 'marked') await page.getByRole('button', { name: 'Enter node 1', exact: true }).click()
  else await userEvent.keyboard('{Meta>}.{/Meta}')

  const destination = flag === 'marked' ? 'Other note' : 'Tree project'
  await expect.element(parent()).toHaveValue(destination)

  await userEvent.keyboard('{Meta>},{/Meta}')

  expect(document.activeElement).toBe(input('child'))
  expect(input('child').selectionStart).toBe('Tree project'.length)
  expect(titles()).toEqual(['Projects', destination])

  await page.getByRole('button', { name: 'Top level', exact: true }).click()

  await expect.element(tab('Top level')).toHaveAttribute('aria-selected', 'true')

  await origin.click()

  expect(document.activeElement).toBe(input('child'))
  expect(input('child').selectionStart).toBe('Tree project'.length)
})

it('drops places in a deleted branch and restores flagged nodes on undo', async () => {
  const children = [
    { id: 'task', text: 'Task', marked: true as const, children: [] },
    { id: 'ordinary', text: 'Ordinary', children: [] },
  ]
  const { container } = await renderApp({
    vimEnabled: false,
    document: {
      roots: [
        { id: 'branch', text: 'Branch', starred: true, children },
        { id: 'other', text: 'Other', marked: true, children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'branch' },
    workspaceTabs: { active: 0, list: [{}, { location: { currentParentId: 'ordinary', selectedNodeId: 'ordinary' } }] },
  })
  await editorAt(container, 1)
  expect(titles()).toHaveLength(5)

  await page.getByRole('button', { name: 'Actions for Branch', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Delete branch' }).click()

  expect(titles()).toEqual(['Other', 'Top level'])
  expect(active()).toBe('Top level')

  await userEvent.keyboard(undo)

  expect(titles()).toHaveLength(4)
  expect(tab('Task, marked').elements()).toHaveLength(1)

  await tab('Task, marked').click()
  await userEvent.keyboard(redo)

  expect(titles()).toEqual(['Other', 'Top level'])
})

it('search opens each flagged leaf in its own existing tab', async () => {
  const { container } = await renderApp({
    vimEnabled: false,
    document: {
      roots: [
        {
          id: 'p',
          text: 'Projects',
          children: [
            { id: 'a', text: 'Design note', starred: true, children: [] },
            { id: 'b', text: 'Budget note', marked: true, children: [] },
            { id: 'c', text: 'Draft note', children: [] },
          ],
        },
      ],
    },
    location: { currentParentId: 'p', selectedNodeId: 'c' },
  })
  await editorAt(container, 1)
  async function search(query: string, exact = true) {
    await userEvent.keyboard('{Meta>};{/Meta}')
    await page.getByRole('searchbox').fill(query)
    return page.getByRole('option', { name: query, exact })
  }

  for (const [query, title] of [
    ['Design note', 'Design note'],
    ['Budget note', 'Budget note'],
    ['Draft note', 'Projects'],
  ] as const) {
    // The accessible name includes the Starred or Marked prefix on a flagged result.
    const option = await search(query, false)
    await expect.element(option).toHaveAttribute('aria-selected', 'true')

    await userEvent.keyboard('{Enter}')

    await expect.poll(active).toBe(title)
    expect(titles()).toHaveLength(3)
    if (query === title) await expect.element(parent()).toHaveFocus()
  }

  await tab('Budget note, marked').click()
  await parent().click()
  await userEvent.keyboard('{Meta>}{Shift>}p{/Shift}{/Meta}')
  await page.getByRole('combobox', { name: 'Command' }).fill('toggle-mark-node')
  await userEvent.keyboard('{Enter}')
  await tab('Projects').click()
  await (await search('Budget note')).click()

  await expect.element(tab('Budget note')).toHaveAttribute('aria-selected', 'true')

  await userEvent.keyboard('{Meta>};{/Meta}')
  await page.getByRole('option', { name: 'Top level', exact: true }).click()

  expect(titles()).toEqual(['Design note', 'Top level', 'Projects'])

  await tab('Design note, starred').click()
  await (await search('Budget note')).click()

  await expect.element(tab('Projects')).toHaveAttribute('aria-selected', 'true')
  expect(document.activeElement).toBe(input('b'))
})
