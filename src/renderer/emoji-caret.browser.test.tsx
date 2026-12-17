import { expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { getSelectionRange, nodeText, setCaret } from './editor-dom'
import { renderApp } from './test/browser-harness'

// Vim movement over whole emoji (PRODUCT §4.3) through trusted keys in the real App and store: Insert arrows, Normal
// h and l with counts, character Visual with gv, a, and d with u on a joined emoji. The renderer draws the Normal
// block as a native selection in the textarea and the rich editor, so a block, motion or Visual end that splits an
// emoji fails the exact ranges below. vim-emoji-integrity.test.ts checks command boundaries through the handler for
// every start. e2e/electron/emoji-caret.spec.ts keeps the return from a real attached image.
const EMOJIS = ['🚀', '👩‍💻', '👍🏽', '🇬🇧'] as const

const vimMode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()

function editorLabelled(container: HTMLElement, label: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(`[aria-label="${label}"]`)
  if (element === null) throw new Error(`${label} is not rendered`)
  return element
}

async function crossEmoji(input: () => HTMLElement, prefix: string) {
  const selection = () => getSelectionRange(input())
  let start = prefix.length
  for (const emoji of EMOJIS) {
    setCaret(input(), start)

    await userEvent.keyboard('{ArrowRight}')

    await expect.poll(selection).toEqual({ start: start + emoji.length, end: start + emoji.length })

    await userEvent.keyboard('{ArrowLeft}')

    await expect.poll(selection).toEqual({ start, end: start })

    await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}')

    await expect.poll(selection).toEqual({ start, end: start + emoji.length })

    start += emoji.length + 1
  }
  expect(document.activeElement).toBe(input())
}

// @requirement PRODUCT.md §4.3
// @requirement PRODUCT.md §20.12
it('crosses each whole emoji with one horizontal step in plain and rich editors', async () => {
  const plainPrefix = 'A'
  const richPrefix = 'https://ab A'
  const { container } = await renderApp({
    vimEnabled: false,
    document: {
      roots: [
        { id: 'plain', text: plainPrefix + EMOJIS.join('B') + 'Z', children: [] },
        {
          id: 'rich',
          links: [{ start: 0, end: 10, url: 'https://ab' }],
          text: richPrefix + EMOJIS.join('B') + 'Z',
          children: [],
        },
      ],
    },
  })
  const plain = () => editorLabelled(container, 'Node 1')
  const rich = () => editorLabelled(container, 'Node 2')
  await vi.waitFor(rich)
  expect(plain()).toBeInstanceOf(HTMLTextAreaElement)
  expect(rich().isContentEditable).toBe(true)
  plain().focus()

  await crossEmoji(plain, plainPrefix)
  await userEvent.click(rich())

  await expect.poll(() => document.activeElement).toBe(rich())
  await crossEmoji(rich, richPrefix)
})

it.each([
  { kind: 'plain', prefix: 'A' },
  { kind: 'rich', prefix: 'https://ab A' },
])('crosses each whole emoji with one horizontal step in the $kind editor in Vim editing', async ({ kind, prefix }) => {
  const text = `${prefix}${EMOJIS.join('B')}Z`
  const { container } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        {
          id: 'n',
          text,
          ...(kind === 'rich' ? { links: [{ start: 0, end: 10, url: 'https://ab' }] } : {}),
          children: [],
        },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'n' },
  })
  const input = () => editorLabelled(container, 'Node 1')
  const selection = () => getSelectionRange(input())
  await vi.waitFor(input)
  expect(input() instanceof HTMLTextAreaElement).toBe(kind === 'plain')
  input().focus()
  await expect.poll(vimMode).toBe('NORMAL')
  await userEvent.keyboard('i')
  await expect.poll(vimMode).toBe('INSERT')

  await crossEmoji(input, prefix)

  setCaret(input(), 0)
  await userEvent.keyboard(`{Escape}0${prefix.length}l`)

  await expect.poll(vimMode).toBe('NORMAL')
  await expect.poll(selection).toEqual({ start: prefix.length, end: prefix.length + EMOJIS[0].length })

  let start = prefix.length
  for (const emoji of EMOJIS) {
    await userEvent.keyboard('l')

    await expect.poll(selection).toEqual({ start: start + emoji.length, end: start + emoji.length + 1 })

    await userEvent.keyboard('h')

    await expect.poll(selection).toEqual({ start, end: start + emoji.length })

    if (emoji !== EMOJIS.at(-1)) await userEvent.keyboard('2l')
    start += emoji.length + 1
  }

  const first = { start: prefix.length, end: prefix.length + EMOJIS[0].length }

  await userEvent.keyboard(`0${prefix.length}lv`)

  await expect.poll(vimMode).toBe('VISUAL')
  await expect.poll(selection).toEqual(first)

  await userEvent.keyboard('l')

  await expect.poll(selection).toEqual({ start: first.start, end: first.end + 1 })

  await userEvent.keyboard('h')

  await expect.poll(selection).toEqual(first)

  await userEvent.keyboard('{Escape}')

  await expect.poll(vimMode).toBe('NORMAL')
  expect(selection()).toEqual(first)

  await userEvent.keyboard('gv')

  await expect.poll(vimMode).toBe('VISUAL')
  expect(selection()).toEqual(first)

  await userEvent.keyboard('{Escape}a')

  await expect.poll(vimMode).toBe('INSERT')
  await expect.poll(selection).toEqual({ start: first.end, end: first.end })

  await userEvent.keyboard('{ArrowLeft}')

  await expect.poll(selection).toEqual({ start: first.start, end: first.start })

  await userEvent.keyboard('{ArrowRight}')

  await expect.poll(selection).toEqual({ start: first.end, end: first.end })

  const joined = first.end + 1

  await userEvent.keyboard('{Escape}2lv{Escape}gv')

  await expect.poll(vimMode).toBe('VISUAL')
  await expect.poll(selection).toEqual({ start: joined, end: joined + EMOJIS[1].length })

  await userEvent.keyboard('d')

  await expect.poll(() => nodeText(input())).toBe(text.slice(0, joined) + text.slice(joined + EMOJIS[1].length))

  await userEvent.keyboard('u')

  await expect.poll(() => nodeText(input())).toBe(text)
  expect(document.activeElement).toBe(input())
})
