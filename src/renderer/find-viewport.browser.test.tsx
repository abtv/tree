import { expect, it } from 'vitest'
import { cdp, page, userEvent } from 'vitest/browser'
import { caretOffset, editorAt, renderApp } from './test/browser-harness'
import './test/desktop-layout'

// The desktop strip takes 46px above the list. Electron keeps the native Find menu,
// paused task and composition races, and the quit path with a temporary expansion.
async function findNeedle() {
  await userEvent.keyboard('{Meta>}f{/Meta}')
  const prompt = page.getByRole('textbox', { name: 'Search', exact: true })
  await expect.element(prompt).toHaveFocus()
  await prompt.fill('needle')
  return prompt
}

for (const vimEnabled of [false, true]) {
  const preference = vimEnabled ? 'Vim' : 'standard'

  // @requirement PRODUCT.md §20.2.26
  it(`reveals the active Find match within the same oversized Tree row (${preference})`, async () => {
    await page.viewport(680, 546)
    const section = 'Wrapped text that extends beyond the viewport. '.repeat(3_700)
    const text = `First needle ${section}middle needle ${section}last needle.`
    const { container } = await renderApp({ vimEnabled, document: { roots: [{ id: 'long', text, children: [] }] } })
    await expect.element(await editorAt(container, 1)).toHaveFocus()
    const editor = page.getByRole('textbox', { name: 'Node 1', exact: true })
    const matches = () => editor.element().querySelectorAll<HTMLElement>('.search-match')
    const prompt = await findNeedle()
    await expect.poll(matches).toHaveLength(3)

    async function visibleMatch(ordinal: number) {
      await expect.poll(() => container.querySelector('.search-count')?.textContent).toBe(ordinal + ' / 3')
      await expect
        .poll(() => {
          const match = matches()[ordinal - 1]
          if (!match?.classList.contains('search-match-current')) return false
          const viewport = container.querySelector('.scroll-viewport')!.getBoundingClientRect()
          const bounds = match.getBoundingClientRect()
          const panel = container.querySelector('.local-search-panel')?.getBoundingClientRect()
          const overlapsPanel =
            panel !== undefined &&
            panel.top < bounds.bottom &&
            panel.bottom > bounds.top &&
            panel.left < bounds.right &&
            panel.right > bounds.left
          return bounds.top >= viewport.top && bounds.bottom <= viewport.bottom && bounds.height > 0 && !overlapsPanel
        })
        .toBe(true)
      await expect.element(vimEnabled ? editor : prompt).toHaveFocus()
    }

    await userEvent.keyboard('{Enter}')
    await visibleMatch(1)
    await userEvent.keyboard('{Meta>}g{/Meta}')
    await visibleMatch(2)
    await userEvent.keyboard('{Meta>}g{/Meta}')
    await visibleMatch(3)
    await userEvent.keyboard('{Meta>}{Shift>}g{/Shift}{/Meta}')
    await visibleMatch(2)
    await userEvent.keyboard('{Shift}')
    await page.viewport(760, 526)
    await visibleMatch(2)

    const offset = text.indexOf('middle needle') + 'middle '.length
    const caret = () => {
      const selection = document.getSelection()
      const input = editor.element() as HTMLElement
      return selection?.anchorNode && input.contains(selection.anchorNode)
        ? [caretOffset(input), selection.toString()]
        : null
    }
    if (vimEnabled) await expect.poll(caret).toEqual([offset, 'n'])

    await userEvent.keyboard('{Escape}')

    await expect.element(editor).toHaveFocus()
    if (vimEnabled) {
      await expect.poll(caret).toEqual([offset, 'n'])
      await userEvent.keyboard('i')
    }
    await expect.poll(caret).toEqual([offset, ''])

    // Insert through Chromium's input pipeline without a preceding keydown.
    await cdp().send('Input.insertText', { text: 'Z' })

    await expect.poll(() => editor.element().textContent?.includes('middle Zneedle')).toBe(true)
  })

  // @requirement PRODUCT.md §20.2.31
  it(`keeps a double-clicked row under the pointer when the first click closes Find (${preference})`, async () => {
    await page.viewport(1000, 700)
    const { container } = await renderApp({
      vimEnabled,
      document: {
        roots: [
          { id: 'start', text: 'start', children: [] },
          { id: 'x', text: 'first branch', children: [{ id: 'x1', text: 'needle one', children: [] }] },
          { id: 'y', text: 'second branch', children: [{ id: 'y1', text: 'needle two', children: [] }] },
          { id: 'after', text: 'after row', children: [] },
          { id: 'tail', text: 'tail row', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'start' },
    })
    await expect.element(await editorAt(container, 1)).toHaveFocus()
    if (vimEnabled) await userEvent.keyboard('i')
    await findNeedle()
    await userEvent.keyboard('{Enter}')
    await expect.poll(() => container.querySelector('.search-count')?.textContent).toBe('1 / 2')
    await userEvent.keyboard('{Meta>}g{/Meta}')
    await expect.poll(() => container.querySelector('[data-node-id="y1"] .search-match-current')).toBeVisible()
    const row = container.querySelector<HTMLElement>('.node-row[data-node-id="after"]')!
    const before = row.getBoundingClientRect().top
    const editor = row.querySelector<HTMLElement>('.node-input')!

    await userEvent.dblClick(editor)

    await expect.poll(() => container.querySelector('.search-count')).toBeNull()
    expect(container.querySelector('[data-node-id="x1"]')).toBeVisible()
    expect(row.getBoundingClientRect().top).toBeCloseTo(before, 0)
    expect(editor).toHaveFocus()
  })
}
