import { expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { editorAt, renderApp } from './test/browser-harness'
import './test/desktop-layout'

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §20.2.26
it.each([false, true])('focuses a highlighted Archive heading as Find loses focus (Vim %s)', async (vimEnabled) => {
  await page.viewport(1080, 720)
  const child = { id: 'child', text: 'Quartz, sample', children: [] }
  const { store, container } = await renderApp({
    vimEnabled,
    document: {
      roots: [{ id: 'live', text: 'Live', children: [] }],
      trash: [{ id: 'parent', text: 'Header', children: [child] }],
    },
  })
  await editorAt(container, 1)
  store.openWorkspaceTab(0, 'trash')
  const archive = page.getByRole('region', { name: 'Archive' })
  await archive.getByRole('button', { name: 'Enter node 1' }).click()
  const row = archive.element().querySelector<HTMLElement>('[data-read-only-node="child"]')!
  const title = archive.element().querySelector<HTMLElement>('.current-parent-input')!
  expect(row).toHaveFocus()
  await userEvent.keyboard('{Meta>}f{/Meta}')
  await page.getByRole('textbox', { name: 'Search' }).fill('Header')
  await expect.poll(() => title.querySelector('.search-match')).toBeVisible()

  await userEvent.click(title, { position: { x: 12, y: 8 } })

  expect(title).toHaveFocus()
  expect(title.querySelector('.search-match')).toBeNull()
  expect(document.querySelector('.local-search-panel, .vim-search-line')).toBeNull()

  await userEvent.dblClick(row, { position: { x: 12, y: 8 } })

  expect(row.querySelector('.row-selection')?.textContent).toBe('Quartz')
})
