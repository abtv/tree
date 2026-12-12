import { expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from './test/browser-harness'

// Search keeps its mounted rows within the row limit in a tall page (fix bfe0a0f8). These cases moved from the
// Electron E2E suite: they set the page viewport, not the Electron window, and need real row layout and wheel input.
// GlobalSearchPopup.test.tsx owns the windowing rule with a mocked list height.
for (const grouped of [false, true]) {
  // @requirement PRODUCT.md §20.14
  it(`bounds mounted rows in a tall viewport with ${grouped ? 'grouped' : 'root'} results`, async () => {
    await page.viewport(1000, 700)
    const matches = Array.from({ length: 100 }, (_, index) => ({
      id: `match${index}`,
      text: `Needle ${index}`,
      children: [],
    }))
    const { container } = await renderApp({
      vimEnabled: true,
      workspaceTabsAvailable: false,
      document: {
        roots: grouped
          ? matches.map((match, index) => ({ id: `parent${index}`, text: `Parent ${index}`, children: [match] }))
          : matches,
      },
      location: { currentParentId: null, selectedNodeId: grouped ? 'parent0' : 'match0' },
    })
    const editor = await vi.waitFor(() => {
      const element = container.querySelector<HTMLElement>('[aria-label="Node 1"]')
      if (element === null) throw new Error('Row 1 is not rendered')
      return element
    })
    editor.focus()

    await userEvent.keyboard('{Meta>};{/Meta}')

    const input = await vi.waitFor(() => {
      const element = document.querySelector<HTMLInputElement>('[aria-label="Search query"]')
      if (element === null) throw new Error('Search is not open')
      return element
    })
    const results = document.querySelector<HTMLElement>('[role="listbox"][aria-label="Search results"]')!
    const position = () => document.querySelector('[aria-label="Result position"]')?.textContent

    await userEvent.fill(input, 'Needle')

    await expect.poll(position).toBe('1 / 100')

    // The popup keeps the top it opened with in the shorter page; the taller page then leaves room for the row limit.
    await page.viewport(1000, 1600)

    await expect.poll(() => results.clientHeight).toBe(875)

    await userEvent.wheel(results, { delta: { y: 326 } })

    await expect.poll(() => results.scrollTop).toBe(326)

    const { top, bottom } = results.getBoundingClientRect()
    const options = [...results.querySelectorAll('[role="option"]')]
    const visible = options.filter((option) => {
      const rect = option.getBoundingClientRect()
      return rect.bottom > top && rect.top < bottom
    })
    const selected = results.querySelector('[aria-selected="true"]')

    expect(options.length).toBeLessThanOrEqual(40)
    expect({
      visible: visible.length,
      selected: selected?.textContent,
      selectedInView: selected !== null && visible.includes(selected),
      coversStart: (visible[0]?.getBoundingClientRect().top ?? Infinity) <= top,
      coversEnd: (visible.at(-1)?.getBoundingClientRect().bottom ?? -Infinity) >= bottom,
    }).toEqual({ visible: 36, selected: 'Needle 0', selectedInView: false, coversStart: true, coversEnd: true })
    expect(position()).toBe('1 / 100')
    expect(document.activeElement).toBe(input)

    await userEvent.keyboard('{ArrowUp}')

    if (grouped) {
      await expect.poll(() => results.querySelector('[aria-selected="true"]')?.textContent).toBe('Parent 0')
      await userEvent.keyboard('{ArrowUp}')
    }

    await expect.poll(position).toBe('100 / 100')
    expect(results.querySelector('[aria-selected="true"]')?.textContent).toBe('Needle 99')
  })
}

// @requirement PRODUCT.md §20.14
it('preserves Replace on cancel and finishes it before a nested jump', async () => {
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'a', text: 'Alpha', children: [{ id: 'child', text: 'Nested', children: [] }] },
        { id: 'b', text: 'Beta', children: [] },
      ],
    },
  })
  const beta = () => container.querySelector<HTMLTextAreaElement>('[data-node-id="b"] .node-input')!
  const mode = () => container.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()
  await expect.poll(mode).toBe('NORMAL')
  await userEvent.keyboard('{Meta>}..,,{/Meta}')
  await userEvent.click(beta())
  await userEvent.keyboard('0RX{Meta>};{/Meta}')
  await expect.poll(() => document.activeElement?.getAttribute('type')).toBe('search')

  await userEvent.keyboard('{Escape}')

  expect(mode()).toBe('REPLACE')

  await userEvent.keyboard('Y{Meta>};{/Meta}')
  await userEvent.fill(container.querySelector<HTMLInputElement>('[aria-label="Search query"]')!, 'Nested')
  const match = await vi.waitFor(() => {
    const item = container.querySelector<HTMLElement>('[data-result-id="child"]')
    if (!item) throw new Error('Missing nested result')
    return item
  })
  await userEvent.click(match)

  await expect.poll(() => document.activeElement?.closest('[data-node-id]')?.getAttribute('data-node-id')).toBe('child')
  expect(document.activeElement?.classList.contains('node-input')).toBe(true)
  expect(container.querySelector('.global-search-popup')).toBeNull()
  expect(mode()).toBe('NORMAL')

  await userEvent.keyboard('{Meta>},{/Meta}')

  await expect.poll(() => beta()?.value).toBe('XYta')
})
