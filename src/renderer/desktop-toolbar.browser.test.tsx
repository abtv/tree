import { expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { editorAt, renderApp } from './test/browser-harness'
import './test/desktop-layout'

const heading = 'An editable heading with enough words to wrap onto several lines in a narrow window'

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
  const height = title.getBoundingClientRect().bottom - viewport.getBoundingClientRect().top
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

// @requirement PRODUCT.md §2.2
// @requirement PRODUCT.md §20.2.5
it('finishes a buffered replacement before the house button leaves the current place', async () => {
  const { editor, node } = await mount(true)
  await userEvent.keyboard('Rxy')
  expect(editor).toHaveValue('xyte 0')

  await page.getByRole('button', { name: 'Top level', exact: true }).click()

  expect(document.activeElement?.closest('.node-row')).toHaveAttribute('data-node-id', 'group')
  expect(node('n0').text).toBe('xyte 0')

  await userEvent.keyboard('{Escape}u')

  expect(node('n0').text).toBe('Note 0')
})
