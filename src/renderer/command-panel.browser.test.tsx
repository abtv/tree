import { expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { setCaret } from './editor-dom'
import { editorAt, renderApp } from './test/browser-harness'

const linked = '2026-10-17 https://example.com'
const shortcut = '{Meta>}{Shift>}p{/Shift}{/Meta}'

async function renderEditor(rich = false) {
  const content = rich
    ? { text: linked, links: [{ start: 11, end: 30, url: 'https://example.com' }] }
    : { text: 'alpha beta' }
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'one', ...content, children: [] }] },
  })
  const editor = await editorAt(container, 1)
  const mode = () => container.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()
  editor.focus()
  await expect.poll(mode).toBe('NORMAL')
  const cancel = async (keys = shortcut) => {
    await userEvent.keyboard(keys)
    await expect.poll(() => document.activeElement?.getAttribute('role')).toBe('combobox')
    if (keys === ':') expect(mode()).toBe('NORMAL')
    const panel = container.querySelector('#command-panel')!
    expect(panel.querySelector('[role="option"]')).not.toBeNull()
    expect(panel.querySelector(':scope > :not([role="option"])')).toBeNull()
    await userEvent.keyboard('{Escape}')
    await expect.poll(() => document.activeElement).toBe(editor)
  }
  return { editor, container, mode, cancel }
}

// A surface such as Search borrows focus this way and keeps Replace pending (`docs/PRODUCT.md` §20.14.7).
// @requirement PRODUCT.md §20.14.7
it('a host surface can borrow focus without finishing a Replace session', async () => {
  const { editor, container, mode } = await renderEditor()
  const button = document.createElement('button')
  button.setAttribute('data-editor-focus-borrow', '')
  button.textContent = 'Synthetic host surface'
  button.style.cssText = 'position:fixed;right:16px;top:70px;z-index:100'
  container.append(button)
  setCaret(editor, 2)
  await userEvent.keyboard('RX')

  await userEvent.click(button)

  expect(mode()).toBe('REPLACE')

  editor.focus()
  await userEvent.keyboard('Y{Escape}')

  await expect.poll(() => (editor as HTMLTextAreaElement).value).toBe('alXYa beta')
})

// @requirement PRODUCT.md §20.2.28
it('opens on a rich editor and restores its selection', async () => {
  const { cancel } = await renderEditor(true)
  await userEvent.keyboard('l')
  const before = document.getSelection()?.toString()
  expect(before).toBe('0')

  await cancel(':')

  expect(document.getSelection()?.toString()).toBe(before)
})

for (const [name, keys] of [
  ['REPLACE', 'RX'],
  ['VISUAL', 'vl'],
] as const) {
  it(`resumes ${name} and its selection after shortcut cancellation`, async () => {
    const { editor, cancel, mode } = await renderEditor()
    const input = editor as HTMLTextAreaElement
    setCaret(input, 2)
    await userEvent.keyboard(keys)
    const selection = () => [input.selectionStart, input.selectionEnd]
    const before = selection()

    await cancel()

    expect(mode()).toBe(name)
    expect(selection()).toEqual(before)

    if (name === 'REPLACE') {
      await userEvent.keyboard('Z{Escape}')

      await expect.poll(() => input.value).toBe('alXZa beta')
    } else {
      await userEvent.keyboard('l')

      expect(input.selectionEnd - input.selectionStart).toBe(before[1]! - before[0]! + 1)
    }
  })
}

it('preserves a rich Visual selection and a rich Replace buffer while open', async () => {
  const { editor, cancel, mode } = await renderEditor(true)
  setCaret(editor, 5)
  await userEvent.keyboard('vh')
  const selection = () => {
    const range = document.getSelection()!
    return [range.anchorOffset, range.focusOffset, range.toString()]
  }
  const backward = selection()

  await cancel()

  expect(selection()).toEqual(backward)

  await userEvent.keyboard('{Escape}')
  setCaret(editor, 11)
  await userEvent.keyboard('RX')
  await cancel()

  expect(mode()).toBe('REPLACE')

  await userEvent.keyboard('{Escape}')

  await expect.poll(() => editor.textContent).toBe('2026-10-17 Xttps://example.com')

  await userEvent.keyboard('u')

  await expect.poll(() => editor.textContent).toBe(linked)
})

// @requirement PRODUCT.md §2.6
it('finishes replacement before the separate star history entry', async () => {
  const { container, node } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'alpha', text: 'Alpha', children: [] }] },
  })
  const editor = (await editorAt(container, 1)) as HTMLTextAreaElement
  editor.focus()
  await userEvent.keyboard('RZ' + shortcut)
  await userEvent.fill(container.querySelector<HTMLInputElement>('[role="combobox"]')!, 'toggle-star-node')

  await userEvent.keyboard('{Enter}')

  await expect.poll(() => node().starred).toBe(true)
  expect(container.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()).toBe('NORMAL')

  await userEvent.keyboard('u')

  expect(node().starred).not.toBe(true)
  expect(editor.value).toBe('Zlpha')

  await userEvent.keyboard('u')

  expect(editor.value).toBe('Alpha')
})

// @requirement PRODUCT.md §20.2.28
it.each([false, true])('restores a selection after cancellation and toggles Vim (Vim %s)', async (vimEnabled) => {
  const { container } = await renderApp({
    vimEnabled,
    document: { roots: [{ id: 'one', text: 'alpha beta', children: [] }] },
  })
  const editor = (await editorAt(container, 1)) as HTMLTextAreaElement
  editor.focus()
  editor.setSelectionRange(2, 7, 'backward')
  async function chooseToggle() {
    await userEvent.keyboard(shortcut)
    const command = container.querySelector<HTMLInputElement>('[role="combobox"]')!
    expect(document.activeElement).toBe(command)
    await userEvent.fill(command, 'toggle-vim-editing')
  }

  await chooseToggle()
  await userEvent.keyboard('{Escape}')

  expect(document.activeElement).toBe(editor)
  expect([editor.selectionStart, editor.selectionEnd, editor.selectionDirection]).toEqual([2, 7, 'backward'])

  await chooseToggle()
  await userEvent.keyboard('{Enter}')

  await expect
    .poll(() => container.querySelector('[aria-label="Vim mode"]')?.textContent?.trim())
    .toBe(vimEnabled ? undefined : 'NORMAL')
  expect(editor.value).toBe('alpha beta')
})

it('returns from Insert to a working Normal caret', async () => {
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'one', text: 'alpha', children: [] }] },
  })
  const editor = await editorAt(container, 1)
  const mode = () => container.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()
  await userEvent.keyboard('AXY')

  await userEvent.keyboard(shortcut)

  expect(document.activeElement).toBe(container.querySelector('[role="combobox"]'))
  expect(mode()).toBe('NORMAL')

  await userEvent.keyboard('{Escape}')

  expect(document.activeElement).toBe(editor)
  expect(mode()).toBe('NORMAL')

  await userEvent.keyboard('hx')

  expect(editor).toHaveValue('alphaY')

  await userEvent.keyboard('u')

  expect(editor).toHaveValue('alphaXY')
})
