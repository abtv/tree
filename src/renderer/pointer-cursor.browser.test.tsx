import { expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { editorAt, renderApp } from './test/browser-harness'

// @requirement PRODUCT.md §20
it.each([false, true])('uses the text pointer only for focused text entry (Vim %s)', async (vimEnabled) => {
  const { container } = await renderApp({
    vimEnabled,
    document: {
      roots: [
        { id: 'first', text: 'First node', children: [] },
        { id: 'second', text: 'Second node', children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'first' },
  })
  const editor = await editorAt(container, 1)
  const other = await editorAt(container, 2)
  const modes = vimEnabled
    ? [
        { label: 'NORMAL', keys: '', cursor: 'default' },
        { label: 'INSERT', keys: 'i', cursor: 'text' },
        { label: 'REPLACE', keys: '{Escape}R', cursor: 'text' },
        { label: 'VISUAL', keys: '{Escape}vl', cursor: 'default' },
        { label: 'VISUAL NODE', keys: '{Escape}V', cursor: 'default' },
      ]
    : [{ label: null, keys: '', cursor: 'text' }]

  for (const { label, keys, cursor } of modes) {
    if (keys) await userEvent.keyboard(keys)
    if (label) await expect.poll(() => container.querySelector('[aria-label="Vim mode"]')?.textContent).toBe(label)
    await expect.poll(() => document.activeElement).toBe(editor)

    await userEvent.hover(editor)
    expect(getComputedStyle(editor).cursor, label ?? 'standard editing').toBe(cursor)
    await userEvent.hover(other)
    expect(getComputedStyle(other).cursor).toBe('default')
    expect(document.activeElement).toBe(editor)
  }
})

// @requirement PRODUCT.md §20
it.each([false, true])('keeps the text pointer off non-editable text (Vim %s)', async (vimEnabled) => {
  const { container } = await renderApp({
    vimEnabled,
    document: {
      roots: [
        {
          id: 'ancestor',
          text: 'Ancestor',
          children: [{ id: 'parent', text: 'Parent', children: [{ id: 'child', text: 'Child', children: [] }] }],
        },
      ],
    },
    location: { currentParentId: 'parent', selectedNodeId: 'child' },
  })
  await editorAt(container, 1)
  if (vimEnabled) {
    await userEvent.keyboard('i')
    await expect.poll(() => container.querySelector('[aria-label="Vim mode"]')?.textContent).toBe('INSERT')
  }

  expect(container.querySelector('.location-current')?.textContent).toBe('Parent')
  expect(container.querySelector('.location-link')?.textContent).toBe('Ancestor')
  expect(container.querySelectorAll('[aria-label="Vim mode"]')).toHaveLength(vimEnabled ? 1 : 0)

  // An automatic cursor over a text run also displays the I-beam.
  const offenders: string[] = []
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
    const content = text.textContent?.trim()
    const element = text.parentElement
    if (!content || !element || element.closest('textarea, [contenteditable="true"]')) continue
    const cursor = getComputedStyle(element).cursor
    if (cursor === 'text' || cursor === 'auto') offenders.push(`${element.tagName} "${content}": ${cursor}`)
  }

  expect(offenders).toEqual([])
})
