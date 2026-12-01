import { expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { setCaret } from './editor-dom'
import { caretOffset, renderApp } from './test/browser-harness'

// e2e/electron/navigation.spec.ts keeps the application shortcuts and the shared-reset regression.
// Trusted keys reach real editors here, so an arrow key that lost its preventDefault would also move the caret.
const url = 'https://example.com'

function fixture(container: HTMLElement) {
  const row = (index: number): HTMLElement => {
    const element = container.querySelector<HTMLElement>(`[aria-label="Node ${index}"]`)
    if (element === null) throw new Error(`Node ${index} is not rendered`)
    return element
  }
  const heading = (): HTMLElement => {
    const element = container.querySelector<HTMLElement>('[aria-label="Current parent"] .node-input')
    if (element === null) throw new Error('The current parent is not rendered')
    return element
  }
  const focusedOn = (element: () => HTMLElement) => expect.poll(() => document.activeElement === element()).toBe(true)
  const at = async (element: () => HTMLElement, caret: number) => {
    await focusedOn(element)
    await expect.poll(() => caretOffset(element())).toBe(caret)
  }
  /** Focuses the selected editor once it is rendered and places its caret. */
  const start = async (element: () => HTMLElement, caret: number) => {
    await vi.waitFor(element)
    element().focus()
    await focusedOn(element)
    setCaret(element(), caret)
  }
  return { row, heading, focusedOn, at, start }
}

/** Whether the collapsed caret sits directly in the editor after its only child, a link. */
function caretAfterLink(editor: HTMLElement): boolean {
  const selection = document.getSelection()
  return selection?.isCollapsed === true && selection.anchorNode === editor && selection.anchorOffset === 1
}

// @requirement PRODUCT.md §4.1
// @requirement PRODUCT.md §4.2
it('moves between siblings and between the first child and the current parent with ArrowUp and ArrowDown', async () => {
  const { container } = await renderApp({
    vimEnabled: false,
    document: {
      roots: [
        {
          id: 'projects',
          text: 'Projects',
          children: [
            { id: 'work', text: 'Work', children: [] },
            { id: 'personal', text: 'Personal', children: [] },
          ],
        },
      ],
    },
    location: { currentParentId: 'projects', selectedNodeId: 'work' },
  })
  const { row, heading, at, start } = fixture(container)
  await start(() => row(1), 4)

  await userEvent.keyboard('{ArrowUp}')

  await at(heading, 4)

  await userEvent.keyboard('{ArrowDown}')

  await at(() => row(1), 4)

  await userEvent.keyboard('{ArrowDown}')

  await at(() => row(2), 4)

  await userEvent.keyboard('{ArrowUp}')

  await at(() => row(1), 4)
})

it('moves the last linked root caret after its link on ArrowDown', async () => {
  const { container } = await renderApp({
    vimEnabled: false,
    document: { roots: [{ id: 'linked', text: url, links: [{ start: 0, end: url.length, url }], children: [] }] },
    location: { currentParentId: null, selectedNodeId: 'linked' },
  })
  const { row, focusedOn, start } = fixture(container)
  await start(() => row(1), 0)

  expect(row(1)).not.toBeInstanceOf(HTMLTextAreaElement)

  await userEvent.keyboard('{ArrowDown}')

  await focusedOn(() => row(1))
  await expect.poll(() => caretAfterLink(row(1))).toBe(true)
})

it('moves a childless linked current-parent caret after its link on ArrowDown', async () => {
  const { container } = await renderApp({
    vimEnabled: false,
    document: { roots: [{ id: 'linked', text: url, links: [{ start: 0, end: url.length, url }], children: [] }] },
    location: { currentParentId: 'linked', selectedNodeId: 'linked' },
  })
  const { heading, focusedOn, start } = fixture(container)
  await start(heading, 0)

  expect(container.querySelector('[aria-label="Node 1"]')).toBeNull()

  await userEvent.keyboard('{ArrowDown}')

  await focusedOn(heading)
  await expect.poll(() => caretAfterLink(heading())).toBe(true)
})

it('focuses a linked first child with a visible caret after moving down from the parent', async () => {
  const link = 'https://example.com/long-link'
  const { container } = await renderApp({
    vimEnabled: false,
    document: {
      roots: [
        {
          id: 'parent',
          text: 'Another parent',
          children: [{ id: 'child', text: link, links: [{ start: 0, end: link.length, url: link }], children: [] }],
        },
      ],
    },
    location: { currentParentId: 'parent', selectedNodeId: 'child' },
  })
  const { row, heading, at, focusedOn, start } = fixture(container)
  await start(() => row(1), link.length)

  await userEvent.keyboard('{ArrowUp}')

  await at(heading, 'Another parent'.length)

  await userEvent.keyboard('{ArrowDown}')

  await focusedOn(() => row(1))
  // The caret lands inside the link text at the parent's column, where the user can see it.
  await expect
    .poll(() => {
      const selection = document.getSelection()
      return {
        inLinkText: selection?.anchorNode === row(1).querySelector('a')?.firstChild,
        offset: selection?.anchorOffset,
        collapsed: selection?.isCollapsed,
      }
    })
    .toEqual({ inLinkText: true, offset: 'Another parent'.length, collapsed: true })
})

// @requirement PRODUCT.md §4.3
it('moves left and right across sibling and parent boundaries', async () => {
  const { container } = await renderApp({
    vimEnabled: false,
    document: {
      roots: [
        {
          id: 'projects',
          text: 'Projects',
          children: [
            { id: 'work', text: 'Work', children: [] },
            { id: 'personal', text: 'Personal', children: [] },
          ],
        },
      ],
    },
    location: { currentParentId: 'projects', selectedNodeId: 'personal' },
  })
  const { row, heading, at, start } = fixture(container)
  await start(() => row(2), 3)

  await userEvent.keyboard('{Home}{ArrowLeft}')

  await at(() => row(1), 4)

  await userEvent.keyboard('{End}{ArrowRight}')

  await at(() => row(2), 0)

  // The last row has nowhere to go, so the caret stays at its end.
  await userEvent.keyboard('{End}{ArrowRight}')

  await at(() => row(2), 8)

  await userEvent.keyboard('{ArrowUp}{Home}{ArrowUp}')

  await at(heading, 0)

  await userEvent.keyboard('{End}{ArrowUp}')

  await at(heading, 0)

  await userEvent.keyboard('{End}{ArrowRight}')

  await at(() => row(1), 0)
})

// @requirement PRODUCT.md §2.1
it('enters a parent and a leaf by clicking their bullets', async () => {
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'root', text: 'Parent', children: [{ id: 'child', text: 'Child', children: [] }] }] },
    location: { currentParentId: null, selectedNodeId: 'root' },
  })
  const { row, heading, focusedOn } = fixture(container)
  const bullet = page.getByRole('button', { name: 'Enter node 1', exact: true })
  const expectBulletSize = () => {
    const dot = getComputedStyle(bullet.element(), '::before')
    expect(dot.width).toBe('7px')
    expect(dot.height).toBe('7px')
  }
  await focusedOn(() => row(1))
  await userEvent.keyboard('i')
  await expect.poll(() => container.querySelector('[aria-label="Vim mode"]')?.textContent).toBe('INSERT')

  expectBulletSize()
  expect(getComputedStyle(bullet.element()).backgroundColor).not.toBe('rgba(0, 0, 0, 0)')
  await bullet.click()

  await focusedOn(() => row(1))
  expect((heading() as HTMLTextAreaElement).value).toBe('Parent')
  expect((row(1) as HTMLTextAreaElement).value).toBe('Child')
  expectBulletSize()
  expect(getComputedStyle(bullet.element()).backgroundColor).toBe('rgba(0, 0, 0, 0)')

  await bullet.click()

  await focusedOn(heading)
  expect((heading() as HTMLTextAreaElement).value).toBe('Child')
  expect(container.querySelectorAll('[aria-label^="Node "]')).toHaveLength(0)
})

it('navigates to ancestors and the root through the location path', async () => {
  const { container, snapshot } = await renderApp({
    vimEnabled: false,
    document: {
      roots: [
        {
          id: 'projects',
          text: 'Projects',
          children: [{ id: 'work', text: 'Work', children: [{ id: 'task', text: 'Task', children: [] }] }],
        },
      ],
    },
    location: { currentParentId: 'work', selectedNodeId: 'task' },
  })
  const { row, heading, focusedOn, start } = fixture(container)
  const crumb = (label: string): HTMLElement => {
    const button = [...container.querySelectorAll<HTMLElement>('.location-bar button')].find(
      (element) => element.textContent === label || element.getAttribute('aria-label') === label,
    )
    if (button === undefined) throw new Error(`No ${label} breadcrumb`)
    return button
  }
  await start(() => row(1), 2)

  expect(container.querySelector('.location-bar')?.textContent).toContain('Projects')
  expect(container.querySelector('.location-bar')?.textContent).toContain('Work')

  // A trusted press focuses the breadcrumb and blurs the editor before the click changes the level.
  await userEvent.click(crumb('Projects'))

  await expect.poll(() => (heading() as HTMLTextAreaElement).value).toBe('Projects')
  expect((row(1) as HTMLTextAreaElement).value).toBe('Work')
  await focusedOn(() => row(1))

  await userEvent.click(crumb('Top level'))

  await expect.poll(() => container.querySelector('[aria-label="Current parent"]')).toBeNull()
  expect(container.querySelectorAll('[aria-label^="Node "]')).toHaveLength(1)
  expect((row(1) as HTMLTextAreaElement).value).toBe('Projects')
  await focusedOn(() => row(1))
  expect(snapshot().location).toEqual({ currentParentId: null, selectedNodeId: 'projects' })
})
