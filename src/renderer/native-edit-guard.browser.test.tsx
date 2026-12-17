import { expect, it } from 'vitest'
import { cdp, userEvent } from 'vitest/browser'
import { nodeText } from './editor-dom'
import { editorAt, renderApp } from './test/browser-harness'

// The browser's own editing commands reach a node editor through keys the Vim handler leaves to the
// browser: Option and Cmd combinations without an application command. Real Chromium runs them here.
// Each key carries the editing command macOS binds to it, so the cases mean the same on every platform.

const FIELDS = {
  rich: { id: 'rich', row: 1, text: 'https://ab Review alpha beta' },
  plain: { id: 'plain', row: 2, text: 'Review alpha beta' },
} as const
type FieldKind = keyof typeof FIELDS

const vimMode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()
const frames = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

/** Markup that native formatting commands add inside a field. */
function formatting(editor: HTMLElement): string[] {
  return [...editor.querySelectorAll<HTMLElement>('*')]
    .filter(
      (element) =>
        ['B', 'STRONG', 'I', 'EM', 'U'].includes(element.tagName) ||
        /font-weight|font-style/.test(element.getAttribute('style') ?? ''),
    )
    .map((element) => element.outerHTML)
}

async function mount(kind: FieldKind) {
  const field = FIELDS[kind]
  const app = await renderApp({
    vimEnabled: true,
    desktopWorkspace: false,
    document: {
      roots: [
        { id: FIELDS.rich.id, text: FIELDS.rich.text, links: [{ start: 0, end: 10, url: 'https://ab' }], children: [] },
        { id: FIELDS.plain.id, text: FIELDS.plain.text, children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: field.id },
  })
  const editor = await editorAt(app.container, field.row)
  editor.focus()
  await expect.poll(vimMode).toBe('NORMAL')
  expect(editor instanceof HTMLTextAreaElement).toBe(kind === 'plain')
  return { ...app, editor, field }
}

const ALT = 1
const META = 4

/** A key press whose default action is the given native editing command, unless the page prevents the key. */
function commandKey(modifiers: number, key: string, code: string, keyCode: number, command: string) {
  return async () => {
    const session = cdp()
    const event = { modifiers, key, code, windowsVirtualKeyCode: keyCode }
    await session.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...event, commands: [command] })
    await session.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
  }
}

/** Option+A as macOS delivers it on a US layout: the key carries the character it types. */
async function optionA() {
  const session = cdp()
  const key = { modifiers: ALT, key: 'å', code: 'KeyA', windowsVirtualKeyCode: 65 }
  await session.send('Input.dispatchKeyEvent', { type: 'keyDown', ...key, text: 'å', unmodifiedText: 'a' })
  await session.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
}

const KEYS = {
  'Cmd+B': commandKey(META, 'b', 'KeyB', 66, 'toggleBold'),
  'Cmd+I': commandKey(META, 'i', 'KeyI', 73, 'toggleItalic'),
  'Option+Backspace': commandKey(ALT, 'Backspace', 'Backspace', 8, 'deleteWordBackward'),
  'Option+Delete': commandKey(ALT, 'Delete', 'Delete', 46, 'deleteWordForward'),
  'Option+A': optionA,
} as const
type Key = keyof typeof KEYS

// Formatting needs a rich field and a selected range. Whole-node Visual mode keeps a collapsed caret.
const DELETING: readonly Key[] = ['Option+Backspace', 'Option+Delete', 'Option+A']
const FORMATTING: readonly Key[] = ['Cmd+B', 'Cmd+I']
const MODES = [
  { label: 'NORMAL', keys: '0ll', formats: true },
  { label: 'VISUAL', keys: '0llvll', formats: true },
  { label: 'VISUAL NODE', keys: '0llV', formats: false },
] as const
const CASES = (['rich', 'plain'] as const).flatMap((kind) =>
  MODES.flatMap(({ label, keys, formats }) =>
    [...DELETING, ...(kind === 'rich' && formats ? FORMATTING : [])].map((key) => [kind, key, label, keys] as const),
  ),
)

// @requirement PRODUCT.md §20.2.27
it.each(CASES)('keeps a %s field unchanged by %s in %s mode', async (kind, key, label, keys) => {
  const { editor, field, node } = await mount(kind)
  await userEvent.keyboard(keys)
  await expect.poll(vimMode).toBe(label)

  await KEYS[key]()
  await frames()

  expect(nodeText(editor)).toBe(field.text)
  expect(node(field.id).text).toBe(field.text)
  expect(formatting(editor)).toEqual([])
  expect(editor).toHaveFocus()
  expect(vimMode()).toBe(label)
})

// @requirement PRODUCT.md §20.2.27
it.each(['rich', 'plain'] as const)('keeps native word deletion and typing in a %s Insert field', async (kind) => {
  const { editor, field, node } = await mount(kind)
  await userEvent.keyboard('A')
  await expect.poll(vimMode).toBe('INSERT')

  await KEYS['Option+Backspace']()

  const shortened = field.text.slice(0, -'beta'.length)
  await expect.poll(() => nodeText(editor)).toBe(shortened)

  await optionA()

  await expect.poll(() => nodeText(editor)).toBe(shortened + 'å')
  await expect.poll(() => node(field.id).text).toBe(shortened + 'å')
})

// @requirement PRODUCT.md §20.2.27
it('adds no native formatting to a rich Insert selection', async () => {
  const { editor, field } = await mount('rich')
  await userEvent.keyboard('0i{Shift>}{ArrowRight}{ArrowRight}{/Shift}')
  await expect.poll(vimMode).toBe('INSERT')
  await expect.poll(() => document.getSelection()?.toString()).toBe(field.text.slice(0, 2))

  await KEYS['Cmd+B']()
  await KEYS['Cmd+I']()
  await frames()

  expect(formatting(editor)).toEqual([])
  expect(nodeText(editor)).toBe(field.text)
})
