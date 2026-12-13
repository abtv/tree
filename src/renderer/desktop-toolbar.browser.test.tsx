import { expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { editorAt, renderApp } from './test/browser-harness'
import './test/desktop-layout'
import { center, hold, path } from './test/drag-pointer'

const heading = 'An editable heading with enough words to wrap onto several lines in a narrow window'
const column = () => document.querySelector('.workspace-tab-column')
const root = () => document.querySelector('.tab-column-root')!

// @requirement PRODUCT.md §27.4
// @requirement PRODUCT.md §27.6
it('aligns Deleted Nodes with other titles when the close button takes the place of the bin', async () => {
  await page.viewport(480, 480)
  const { store, container } = await renderApp({ vimEnabled: false })
  await editorAt(container, 1)
  store.openWorkspaceTab(0, 'trash')
  const tab = page.getByRole('tab', { name: 'Deleted Nodes' })
  await expect.element(tab).toBeVisible()
  const start = container.querySelector('.workspace-tab-root .workspace-tab-text')!.getBoundingClientRect().left
  const title = tab.element().querySelector('.workspace-tab-text')!
  const bin = tab.element().querySelector('.workspace-tab-icon')!
  const close = tab.getByRole('button', { name: 'Close tab' })

  expect(title.getBoundingClientRect().left).toBe(start)
  expect(bin.getBoundingClientRect().right).toBeLessThan(start)

  await tab.hover()

  await expect.element(close).toBeVisible()
  expect(bin).not.toBeVisible()
  expect(title.getBoundingClientRect().left).toBe(start)
  expect(close.element().getBoundingClientRect().right).toBeLessThan(start)

  await page.getByRole('tab', { name: 'Top level' }).click()

  expect(bin).toBeVisible()
  expect(title.getBoundingClientRect().left).toBe(start)
  await tab.hover()
  await close.click()
  await expect.element(tab).not.toBeInTheDocument()
})

async function mount(vimEnabled = false) {
  await page.viewport(660, 480)
  const app = await renderApp({
    vimEnabled,
    document: {
      roots: [
        { id: 'star', text: 'Starred', starred: true, children: [] },
        {
          id: 'group',
          text: 'Group',
          children: [
            {
              id: 'branch',
              text: heading,
              children: Array.from({ length: 40 }, (_, i) => ({ id: 'n' + i, text: 'Note ' + i, children: [] })),
            },
          ],
        },
      ],
    },
    location: { currentParentId: 'branch', selectedNodeId: 'n0' },
  })
  const editor = await editorAt(app.container, 2)
  return { ...app, editor }
}

// @requirement PRODUCT.md §2.2
it('adds the current name only after the last heading line scrolls out and removes it on a shorter view', async () => {
  const { container, editor } = await mount()
  const viewport = container.querySelector('.scroll-viewport')!
  const title = container.querySelector('.current-parent-input')!
  const current = container.querySelector('.location-current')!
  const fade = () => getComputedStyle(container.querySelector('.tree-app')!, '::before').opacity
  const height = title.getBoundingClientRect().height
  expect(height).toBeGreaterThan(30)
  expect(current).toHaveTextContent(heading)
  expect(current).not.toBeVisible()

  viewport.scrollTo(0, height - 10)

  await expect
    .poll(() => title.getBoundingClientRect().bottom)
    .toBeCloseTo(viewport.getBoundingClientRect().top + 10, 0)
  expect(current).not.toBeVisible()

  viewport.scrollTo(0, height + 10)

  await expect.poll(() => current).toBeVisible()
  await expect.poll(fade).toBe('1')
  expect(document.activeElement).toBe(editor)

  await page.viewport(660, 1400)
  expect(viewport.scrollTop).toBe(0)
  await expect.poll(() => current).not.toBeVisible()
  await expect.poll(fade).toBe('0')

  await page.viewport(660, 480)
  viewport.scrollTo(0, height + 10)
  await expect.poll(() => current).toBeVisible()

  await page.getByRole('button', { name: 'Group', exact: true }).click()

  await expect.element(page.getByRole('textbox', { name: 'Current parent' })).toHaveValue('Group')
  await expect.poll(() => container.querySelector('.location-current')).not.toBeVisible()
  await expect.poll(fade).toBe('0')
  await page.getByRole('button', { name: 'Top level', exact: true }).click()
  expect(container.querySelector('.location-root')).not.toBeVisible()
  expect(document.activeElement?.closest('.node-row')).toHaveAttribute('data-node-id', 'group')
})

// @requirement PRODUCT.md §27.4
it.each([false, true])('preserves editing and the Find draft across sidebar clicks (Vim %s)', async (vim) => {
  const { editor } = await mount(vim)
  const hide = page.getByRole('button', { name: 'Hide Sidebar' })
  const show = page.getByRole('button', { name: 'Show Sidebar' })
  await userEvent.keyboard(vim ? 'i!' : '!')

  await hide.click()

  expect(column()).toBeNull()
  expect(document.activeElement).toBe(editor)
  await userEvent.keyboard('?')
  await show.click()

  expect(column()).toBeVisible()
  expect(document.activeElement).toBe(editor)
  expect(editor).toHaveValue('!?Note 0')
  if (vim) await userEvent.keyboard('{Escape}')

  await userEvent.keyboard('{Meta>}f{/Meta}')
  const find = page.getByRole('textbox', { name: 'Search', exact: true })
  await find.fill('Note')
  await hide.click()
  await expect.element(find).toHaveFocus()
  await show.click()

  await expect.element(find).toHaveFocus()
  await expect.element(find).toHaveValue('Note')
})

// @requirement PRODUCT.md §27.4
it('keeps an older root tab fixed as soon as a press makes it the active root', async () => {
  const { container } = await renderApp({
    vimEnabled: false,
    document: {
      roots: [
        { id: 'a', text: 'First', children: [] },
        { id: 'b', text: 'Second', children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'a' },
    workspaceTabs: {
      active: 0,
      list: [
        {},
        { location: { currentParentId: null, selectedNodeId: 'b' } },
        { location: { currentParentId: 'a', selectedNodeId: 'a' } },
      ],
    },
  })
  const second = await editorAt(container, 2)
  const pinned = () => container.querySelector('.workspace-tab-root')!
  const top = pinned().getBoundingClientRect().top
  const older = container.querySelectorAll('.workspace-tab')[1]!
  const coords = center(older, 60)

  await userEvent.pointer({ coords, keys: '[MouseLeft>]' })
  await expect.poll(pinned).toBe(older)
  await userEvent.pointer(path(coords, { ...coords, y: coords.y + 40 }, 4))
  await userEvent.pointer('[/MouseLeft]')

  expect(document.activeElement).toBe(second)
  expect(pinned()).toHaveAttribute('aria-posinset', '2')
  expect(pinned().getBoundingClientRect().top).toBe(top)
})

// @requirement PRODUCT.md §27.4
it('ends a tab drag when navigation pins that same tab', async () => {
  const { container } = await renderApp({
    vimEnabled: false,
    document: {
      roots: [
        { id: 'a', text: 'First', children: [] },
        { id: 'b', text: 'Second', children: [] },
      ],
    },
    location: { currentParentId: 'a', selectedNodeId: 'a' },
    workspaceTabs: { active: 0, list: [{}, { location: { currentParentId: 'b', selectedNodeId: 'b' } }] },
  })
  const first = page.getByRole('tab', { name: 'First' })
  await expect.element(first).toBeVisible()
  const coords = center(first.element(), 60)
  const start = { ...coords, y: coords.y + 6 }
  await userEvent.pointer({ coords, keys: '[MouseLeft>]' })
  await userEvent.pointer({ coords: start })
  await expect.element(first).toHaveClass('workspace-tab-dragging')

  await userEvent.keyboard('{Meta>},{/Meta}')
  const pinned = page.getByRole('tab', { name: 'Top level' })
  await expect.element(pinned).toBeVisible()
  await userEvent.pointer({ coords: { ...start, y: start.y + 4 } })
  await userEvent.pointer('[/MouseLeft]')

  expect(pinned.element()).toHaveAttribute('aria-posinset', '1')
  expect(container.querySelector('.workspace-tab-dragging')).toBeNull()
})

// @requirement PRODUCT.md §27.4
// @requirement PRODUCT.md §20.2.5
it('finishes a buffered replacement before the sidebar shortcut leaves the current place', async () => {
  const { editor, node } = await mount(true)
  await userEvent.keyboard('Rxy')
  expect(editor).toHaveValue('xyte 0')

  await page.getByRole('button', { name: 'Open Top level' }).click()

  expect(document.activeElement?.closest('.node-row')).toHaveAttribute('data-node-id', 'group')
  expect(node('n0').text).toBe('xyte 0')
  await expect.element(page.getByLabelText('Vim mode')).toHaveTextContent('NORMAL')

  await userEvent.keyboard('u')

  expect(node('n0').text).toBe('Note 0')
})

// @requirement PRODUCT.md §2.2
// @requirement PRODUCT.md §27.4
it('rejects sidebar whitespace and accepts a node on Top level with undo and restored focus', async () => {
  const { editor, snapshot } = await mount()
  const from = await hold(editor)
  const blank = center(column()!, 60)
  await userEvent.pointer(path(from, blank, 5))

  expect(document.body).toHaveClass('node-drag-invalid')
  expect(document.querySelector('.location-drop-target')).toBeNull()

  await userEvent.pointer(path(blank, center(root(), 60), 5))

  expect(root()).toHaveClass('location-drop-target')
  await userEvent.pointer('[/MouseLeft]')

  expect(snapshot().document.roots.at(-1)?.id).toBe('n0')
  expect(document.activeElement?.closest('.node-row')).toHaveAttribute('data-node-id', 'n0')
  await userEvent.keyboard('{Meta>}z{/Meta}')

  expect(snapshot().location.currentParentId).toBe('branch')
  expect(document.activeElement?.closest('.node-row')).toHaveAttribute('data-node-id', 'n0')
})
