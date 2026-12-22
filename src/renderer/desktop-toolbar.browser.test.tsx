import { expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { caretOffset, editorAt, renderApp } from './test/browser-harness'
import { center, hold } from './test/drag-pointer'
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

// @requirement PRODUCT.md §20.5
it.each([
  ['Group', false],
  ['Top level', false],
  ['Group', true],
  ['Top level', true],
])('drags the window by %s without navigating or leaving the editor (vim=%s)', async (name, vimEnabled) => {
  const { editor } = await mount(vimEnabled)
  const drag = vi.spyOn(window.treeApi, 'dragWindow')
  editor.focus()
  await userEvent.keyboard(vimEnabled ? '0lll' : '{Home}{ArrowRight}{ArrowRight}{ArrowRight}')
  expect(caretOffset(editor)).toBe(3)
  const control = page.getByRole('button', { name, exact: true })
  const from = center(control.element(), 8)

  await userEvent.pointer({ coords: from, keys: '[MouseLeft>]' })
  await userEvent.pointer({ coords: { x: from.x + 3, y: from.y } })
  expect(drag).not.toHaveBeenCalled()

  await userEvent.pointer({ coords: { x: from.x + 6, y: from.y } })
  await userEvent.pointer({ coords: { x: from.x + 40, y: from.y + 30 } })
  await userEvent.pointer('[/MouseLeft]')

  await expect.poll(() => drag.mock.lastCall).toEqual(['move'])
  expect(drag.mock.calls[0]).toEqual(['start'])
  expect(drag.mock.calls.filter(([phase]) => phase === 'start')).toHaveLength(1)
  await expect.element(page.getByRole('textbox', { name: 'Current parent' })).toHaveValue(heading)
  expect(document.activeElement).toBe(editor)
  expect(caretOffset(editor)).toBe(3)

  // The finished drag must not swallow the next click.
  await control.click()

  await expect.poll(() => document.querySelector('.location-bar')!.textContent).not.toContain(heading)
})

// @requirement PRODUCT.md §20.5
// @requirement PRODUCT.md §20.2.5
it('continues one pending replacement after a window drag by the path', async () => {
  const { editor, node } = await mount(true)
  const drag = vi.spyOn(window.treeApi, 'dragWindow')
  await userEvent.keyboard('Rx')
  const from = center(page.getByRole('button', { name: 'Group', exact: true }).element(), 8)

  await userEvent.pointer({ coords: from, keys: '[MouseLeft>]' })
  await userEvent.pointer({ coords: { x: from.x + 20, y: from.y } })
  await userEvent.pointer('[/MouseLeft]')
  await expect.poll(() => drag.mock.lastCall).toEqual(['move'])
  await userEvent.keyboard('y')

  expect(document.activeElement).toBe(editor)
  expect(editor).toHaveValue('xyte 0')

  await userEvent.keyboard('{Escape}u')

  expect(node('n0').text).toBe('Note 0')
})

// @requirement PRODUCT.md §20.5
it('navigates from the keyboard after the system cancels a window drag', async () => {
  const { container } = await mount()
  const drag = vi.spyOn(window.treeApi, 'dragWindow')
  const control = page.getByRole('button', { name: 'Group', exact: true }).element() as HTMLElement
  const from = center(control, 8)
  await userEvent.pointer({ coords: from, keys: '[MouseLeft>]' })
  await userEvent.pointer({ coords: { x: from.x + 20, y: from.y } })
  await expect.poll(() => drag.mock.calls.length).toBeGreaterThan(0)

  container.querySelector('.location-bar')!.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true }))
  control.focus()
  await userEvent.keyboard('{Enter}')

  await expect.element(page.getByRole('textbox', { name: 'Current parent' })).toHaveValue('Group')

  await userEvent.pointer('[/MouseLeft]')
})

// @requirement PRODUCT.md §20.5
it('treats a press that barely moves as a click on the path', async () => {
  const { container } = await mount()
  const drag = vi.spyOn(window.treeApi, 'dragWindow')
  const from = center(page.getByRole('button', { name: 'Group', exact: true }).element(), 8)

  await userEvent.pointer({ coords: from, keys: '[MouseLeft>]' })
  await userEvent.pointer({ coords: { x: from.x + 3, y: from.y } })
  await userEvent.pointer('[/MouseLeft]')

  await expect.element(page.getByRole('textbox', { name: 'Current parent' })).toHaveValue('Group')
  expect(drag).not.toHaveBeenCalled()
  expect(container.querySelector('.location-bar')).not.toBeNull()
})

// Chromium sends a disabled button no mousedown, so the toolbar must hold focus without it.
// @requirement PRODUCT.md §2.2
// @requirement PRODUCT.md §20
it.each(['left', 'right'] as const)('keeps the caret through a %s press on an unavailable tool', async (button) => {
  const { editor } = await mount()
  const undo = page.getByRole('button', { name: 'Undo (⌘Z)' })
  await expect.element(undo).toBeDisabled()
  editor.focus()
  await userEvent.keyboard('{Home}{ArrowRight}{ArrowRight}')

  await undo.click({ button, force: true })
  await userEvent.keyboard('Z')

  expect(document.activeElement).toBe(editor)
  expect(editor).toHaveValue('NoZte 0')
})

// @requirement PRODUCT.md §2.2
// @requirement PRODUCT.md §20.5
it.each([true, false])('gives the pin space to the toolbar of a compact window (vim=%s)', async (vimEnabled) => {
  let setCompact: (compact: boolean) => void = () => undefined
  window.treeApi.onCompactWindowChanged = (listener) => {
    setCompact = listener
    return () => undefined
  }
  const { container } = await mount(vimEnabled)
  await page.viewport(320, 480)
  const box = (selector: string) => container.querySelector(selector)!.getBoundingClientRect()
  const inset = () => Number.parseFloat(getComputedStyle(container.querySelector('.location-bar')!).paddingRight)
  await expect.poll(inset).toBe(vimEnabled ? 60 : 120)

  setCompact(true)

  await expect.poll(() => container.querySelector('.window-pin')).toBeNull()
  expect(inset()).toBe(vimEnabled ? 16 : 88)
  expect(box('.location-root').left).toBe(8)
  if (!vimEnabled) {
    expect(innerWidth - box('.outline-tools').right).toBe(8)
    expect(box('.outline-tools').left).toBeGreaterThanOrEqual(innerWidth - inset())
  }

  setCompact(false)

  await expect.poll(inset).toBe(vimEnabled ? 60 : 120)
  expect(container.querySelector('.window-pin')).not.toBeNull()
})

// @requirement PRODUCT.md §11
// @requirement PRODUCT.md §2.1.1
it.each([
  [400, 14],
  [401, 20],
])('uses the displayed indent as the drag step at %i px', async (width, step) => {
  await page.viewport(width, 500)
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: ['First', 'Second', 'Third'].map((text) => ({ id: text, text, children: [] })) },
    location: { currentParentId: null, selectedNodeId: 'Third' },
  })
  const source = await editorAt(container, 3)
  const target = container.querySelector('[data-node-id="Second"]')!
  const y = target.getBoundingClientRect().top + 3
  const from = await hold(source, 10)
  const move = (dx: number) => userEvent.pointer({ coords: { x: from.x + dx, y } })
  const level = () =>
    container
      .querySelector<HTMLElement>('.node-row-drop-before, .node-row-drop-after')
      ?.style.getPropertyValue('--drop-level')

  await move(step - 1)

  await expect.poll(level).toBe('0')

  await move(step)

  await expect.poll(level).toBe('1')

  await userEvent.pointer('[/MouseLeft]')

  await expect.poll(() => container.querySelector('[data-node-id="Third"]')?.getAttribute('data-depth')).toBe('1')
})

// @requirement PRODUCT.md §27
it('gives the outline the full window width without a sidebar or its button', async () => {
  await page.viewport(700, 500)
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'item', text: 'Ideas', children: [] }] },
  })
  await editorAt(container, 1)

  expect(container.querySelector('.scroll-viewport')!.getBoundingClientRect()).toMatchObject({ left: 0, width: 700 })
  expect(container.querySelector('.marks-pane, .sidebar-toggle, .sidebar-resizer')).toBeNull()
  expect(page.getByRole('button', { name: /sidebar/i }).elements()).toEqual([])
})
