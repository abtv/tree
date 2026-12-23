import { expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { caretOffset, renderApp } from './test/browser-harness'
import { center, hold } from './test/drag-pointer'
import { setCaret } from './editor-dom'
import { syntheticImage } from './test/synthetic-image'
import type { Document } from '../domain/document'

// @requirement PRODUCT.md §4.3
// @requirement PRODUCT.md §20.2.9
// Only the attachment read is substituted. Check the decoded image before moving
// the caret, and re-query editors by id across folds and breadcrumb navigation.
function picture(id: string, text: string, children: Document['roots'] = []) {
  return { id, text, children, attachment: { id: id + '-image', mimeType: 'image/png' as const } }
}

function plain(id: string, text: string) {
  return { id, text, children: [] }
}

function field(id: string) {
  const input = document.querySelector<HTMLElement>(`.node-row[data-node-id="${id}"] .node-input`)
  if (!input) throw new Error(`Missing editor for ${id}`)
  return input
}

function parentField() {
  return document.querySelector<HTMLElement>(
    '[aria-label="Current parent"] .node-input, .node-input[aria-label="Current parent"]',
  )!
}

async function mount(roots: Document['roots'], selectedNodeId = roots[0]!.id, currentParentId: string | null = null) {
  const image = await syntheticImage()
  vi.stubGlobal('treeApi', { ...window.treeApi, readAttachment: async () => image })
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots },
    location: { currentParentId, selectedNodeId },
  })
  await expect.poll(() => container.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()).toBe('NORMAL')
  const input = selectedNodeId === currentParentId ? parentField() : field(selectedNodeId)
  await expect.poll(() => document.activeElement).toBe(input)
  if (roots.some((node) => node.attachment)) {
    await expect.poll(() => container.querySelector<HTMLImageElement>('.attachment-button img')?.naturalWidth).toBe(200)
  }
  return input
}

function textCaret(editor: HTMLElement, start: number, end?: number) {
  expect(document.activeElement).toBe(editor)
  expect(editor).not.toHaveClass('node-input-image-caret')
  expect(caretOffset(editor)).toBe(start)
  if (end !== undefined) expect(editor).toHaveProperty('selectionEnd', end)
}

function textCaretRange(editor: HTMLElement, start: number, end: number) {
  expect(document.activeElement).toBe(editor)
  expect([(editor as HTMLTextAreaElement).selectionStart, (editor as HTMLTextAreaElement).selectionEnd]).toEqual([
    start,
    end,
  ])
}

function imageCaret(editor: HTMLElement) {
  expect(document.activeElement).toBe(editor)
  expect(editor).toHaveClass('node-input-image-caret')
}

const mode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()

it('crosses text, empty and image-only nodes with h and l', async () => {
  const first = await mount([picture('first', 'a👩🏽‍🚀'), plain('empty', ''), picture('image', ''), plain('last', 'cd')])

  await userEvent.keyboard('$l')

  imageCaret(first)

  await userEvent.keyboard('l')

  expect(document.activeElement).toBe(field('empty'))

  await userEvent.keyboard('l')

  imageCaret(field('image'))

  await userEvent.keyboard('l')

  textCaret(field('last'), 0)

  await userEvent.keyboard('hhh')

  imageCaret(first)

  await userEvent.keyboard('h')

  textCaret(first, 1)

  await userEvent.keyboard('lllll')

  textCaret(field('last'), 1)

  await userEvent.keyboard('l')

  textCaret(field('last'), 1)

  await userEvent.keyboard('hhhhhh')

  textCaret(first, 0)

  await userEvent.keyboard('h')

  textCaret(first, 0)
})

it('walks wrapped text before its image and returns from the next node through the final text line', async () => {
  await page.viewport(680, 800)
  const text = 'A synthetic wrapped note with an attached image. '.repeat(8)
  const first = await mount([picture('wrapped', text), plain('next', 'Next node')])
  setCaret(first, 0)

  await userEvent.keyboard('j')

  expect(document.activeElement).toBe(first)
  expect(first).not.toHaveClass('node-input-image-caret')
  expect(caretOffset(first)).toBeGreaterThan(0)

  await userEvent.keyboard('$j')

  imageCaret(first)

  await userEvent.keyboard('k')

  textCaret(first, text.length - 1)

  await userEvent.keyboard('jj')

  textCaret(field('next'), 0)

  await userEvent.keyboard('k')

  imageCaret(first)

  await userEvent.keyboard('k')

  expect(first).not.toHaveClass('node-input-image-caret')
  expect(caretOffset(first)).toBeGreaterThan(0)
})

it('preserves forward and reverse Visual Node ranges at their boundaries', async () => {
  const middle = await mount(
    [plain('first', 'First text'), plain('middle', 'Middle text'), plain('last', 'Last text')],
    'middle',
  )
  const selected = () =>
    [...document.querySelectorAll<HTMLElement>('.node-row-visual-selected')].map((row) => row.dataset['nodeId'])

  for (const boundary of ['first', 'last']) {
    middle.focus()
    await userEvent.keyboard(boundary === 'first' ? 'Vk' : 'Vj')
    const target = field(boundary)
    setCaret(target, 2)
    const ids = boundary === 'first' ? ['first', 'middle'] : ['middle', 'last']

    for (const keys of boundary === 'first' ? ['kk', 'gg'] : ['jj', 'G']) {
      await userEvent.keyboard(keys)

      textCaret(target, 2)
      expect(selected()).toEqual(ids)
    }
    await userEvent.keyboard('{Escape}')
  }
})

it('preserves the sole image through every clamped Visual Node motion', async () => {
  const only = await mount([picture('picture', '')])
  await userEvent.keyboard('V')

  for (const keys of ['j', 'k', 'jj', 'kk', 'gg', 'G']) {
    await userEvent.keyboard(keys)

    expect(document.activeElement).toBe(only)
    expect(mode()).toBe('VISUAL NODE')
    expect(caretOffset(only)).toBe(0)
    expect(document.querySelectorAll('.node-row-visual-selected')).toHaveLength(1)
  }

  await userEvent.keyboard('{Escape}k')

  imageCaret(only)
})

it('uses the image only for textless boundary and viewport destinations', async () => {
  const only = await mount([picture('picture', '')], 'picture', 'picture')

  for (const keys of ['gg', 'G', 'H', 'M', 'L', '{Control>}d{/Control}', '{Control>}u{/Control}']) {
    await userEvent.keyboard(keys)

    imageCaret(only)
    expect(caretOffset(only)).toBe(0)
  }
})

it('keeps image-character steps within an expanded row before visible-row motion', async () => {
  const branch = await mount([picture('branch', 'Branch', [plain('child', 'Child')]), plain('next', 'Next')])
  await page.getByRole('button', { name: 'Expand node 1' }).click()
  branch.focus()
  setCaret(branch, 1)

  await userEvent.keyboard('j')

  imageCaret(branch)

  await userEvent.keyboard('j')

  expect(document.activeElement).toBe(field('child'))

  await userEvent.keyboard('k')

  imageCaret(branch)

  await userEvent.keyboard('k')

  textCaret(branch, 0)

  setCaret(branch, 1)
  await userEvent.keyboard('jj')

  expect(document.activeElement).toBe(field('child'))
})

it('navigates between text and its image before moving between nodes', async () => {
  const editor = await mount([picture('first', 'Texted'), plain('next', 'Next'), picture('image', '')])
  setCaret(editor, 1)

  for (const back of ['h', 'k']) {
    await userEvent.keyboard('j')

    imageCaret(editor)
    expect(caretOffset(editor)).toBe(6)

    await userEvent.keyboard(back)

    textCaret(editor, 1)
  }

  setCaret(editor, 3)
  await userEvent.keyboard('lll')

  imageCaret(editor)
  expect(caretOffset(editor)).toBe(6)

  await userEvent.keyboard('h')

  textCaret(editor, 5)

  await userEvent.keyboard('j')

  expect(caretOffset(editor)).toBe(6)

  await userEvent.keyboard('j')

  expect(document.activeElement).toBe(field('next'))

  field('image').focus()
  await userEvent.keyboard('k')

  expect(document.activeElement).toBe(field('next'))
})

it('keeps the image-only caret when k is clamped at the first root', async () => {
  const first = await mount([picture('only', ''), plain('next', 'Next')])
  imageCaret(first)

  await userEvent.keyboard('k')

  imageCaret(first)
  expect(caretOffset(first)).toBe(0)
})

it('counts the image row when moving from text to the next sibling', async () => {
  const editor = await mount([picture('image', 'Abcd'), plain('next', 'Next')])
  setCaret(editor, 1)

  await userEvent.keyboard('jj')

  textCaret(field('next'), 0)

  await userEvent.keyboard('k')

  imageCaret(editor)

  await userEvent.keyboard('k')

  textCaret(editor, 0)
})

it('leaves an image through a pointer focus change without leaving Normal mode', async () => {
  const editor = await mount([picture('image', 'Abcd'), plain('next', 'Next')])
  setCaret(editor, 1)
  await userEvent.keyboard('j')
  imageCaret(editor)

  const next = field('next')
  await userEvent.click(next)

  expect(document.activeElement).toBe(next)
  expect(mode()).toBe('NORMAL')
  expect(editor).not.toHaveClass('node-input-image-caret')

  await userEvent.keyboard('x')

  expect((next as HTMLTextAreaElement).value).toHaveLength(3)
})

it('moves G to text before the last node image', async () => {
  await mount([plain('first', 'First'), picture('last', 'Last')])

  await userEvent.keyboard('G')

  textCaret(field('last'), 0, 1)
  expect(document.querySelector('.attachment-image-caret')).toBeNull()
})

it('moves from a root image to the next node text caret', async () => {
  const root = await mount([picture('root', 'Root'), plain('next', 'Next')])
  setCaret(root, 3)

  await userEvent.keyboard('l')

  imageCaret(root)

  await userEvent.keyboard('j')

  textCaret(field('next'), 0, 1)
})

it('keeps the saved return column when k enters the image of a rich-text node', async () => {
  const links = [{ start: 0, end: 10, url: 'https://ab' }]
  const editor = await mount([
    { ...picture('image', 'https://ab Image'), links },
    { ...plain('next', 'https://ab After'), links },
  ])
  expect(editor.isContentEditable).toBe(true)

  await userEvent.keyboard('0llllljj')

  textCaret(field('next'), 0)

  await userEvent.keyboard('lllk')

  imageCaret(editor)

  await userEvent.keyboard('k')

  textCaret(editor, 3)
})

it('advances onto the image after toggling the final text character and after a Visual deletion of it', async () => {
  const editor = await mount([picture('image', 'ab')])
  setCaret(editor, 1)

  await userEvent.keyboard('~')

  expect(editor).toHaveValue('aB')
  imageCaret(editor)
  expect(caretOffset(editor)).toBe(2)

  await userEvent.keyboard('u')

  expect(editor).toHaveValue('ab')

  setCaret(editor, 1)
  await userEvent.keyboard('vd')

  expect(editor).toHaveValue('a')
  expect(mode()).toBe('NORMAL')
  expect(caretOffset(editor)).toBe(1)
  imageCaret(editor)
})

it('synchronizes text caret destinations after gg and viewport motions', async () => {
  const first = await mount([picture('first', 'A'), picture('last', 'Longer')])

  for (const motion of ['gg', 'H']) {
    await userEvent.keyboard('G')
    expect(document.activeElement).toBe(field('last'))

    await userEvent.keyboard(motion)

    textCaret(first, 0)
    expect(document.querySelector('.attachment-image-caret')).toBeNull()
  }

  await userEvent.keyboard('{Control>}d{/Control}')

  textCaret(field('last'), 0)

  await userEvent.keyboard('{Control>}u{/Control}')

  textCaret(first, 0)
})

it('does not restore a different image’s saved text position after G', async () => {
  const first = await mount([picture('first', 'ABCD'), picture('last', 'Longer')])
  setCaret(first, 1)
  await userEvent.keyboard('j')
  imageCaret(first)

  await userEvent.keyboard('G')

  const last = field('last')
  textCaret(last, 0)

  await userEvent.keyboard('j')

  imageCaret(last)

  await userEvent.keyboard('h')

  textCaret(last, 0, 1)
})

it('clears a stale image caret after leaving an attached current parent with Ctrl+o', async () => {
  await mount([picture('parent', 'Parent', [plain('child', 'Child')])], 'child', 'parent')
  await userEvent.keyboard('k')
  imageCaret(parentField())

  await userEvent.keyboard('{Control>}o{/Control}')

  const root = field('parent')
  expect(root).toHaveValue('Parent')
  expect(document.activeElement).toBe(root)
  expect(root).not.toHaveClass('node-input-image-caret')
})

it('clears a stale image caret when zM closes the folds hiding it', async () => {
  const parent = await mount([picture('parent', 'Parent', [picture('child', 'Child')])])
  await userEvent.keyboard('za')
  const child = field('child')
  child.focus()
  await new Promise(requestAnimationFrame)
  setCaret(child, 4)
  expect(caretOffset(child)).toBe(4)
  await userEvent.keyboard('l')
  imageCaret(child)

  await userEvent.keyboard('z{Shift>}M{/Shift}')

  textCaret(parent, 0)
  expect(parent).toHaveValue('Parent')
  expect(document.querySelector('[data-node-id="child"]')).toBeNull()
  expect(document.querySelector('.attachment-image-caret')).toBeNull()
})

it('moves the image caret to the change that undo and redo apply', async () => {
  const leadIn = 'Before the image\n'.repeat(70)
  const editor = await mount([picture('root', leadIn + 'ab')])
  setCaret(editor, leadIn.length + 1)

  await userEvent.keyboard('x')

  expect(editor).toHaveValue(leadIn + 'a')
  imageCaret(editor)

  await userEvent.keyboard('u')

  expect(editor).toHaveValue(leadIn + 'ab')
  textCaret(editor, leadIn.length + 1, leadIn.length + 2)

  const viewport = document.querySelector<HTMLElement>('.scroll-viewport')!
  const image = document.querySelector<HTMLImageElement>('[alt="Attached image"]')!
  const bounds = viewport.getBoundingClientRect()
  viewport.scrollTop = 0
  expect(image.getBoundingClientRect().top).toBeGreaterThanOrEqual(bounds.bottom)

  await userEvent.keyboard('{Control>}r{/Control}')

  expect(editor).toHaveValue(leadIn + 'a')
  imageCaret(editor)
  await expect.poll(() => image.getBoundingClientRect().bottom).toBeLessThanOrEqual(bounds.bottom)
  expect(image.getBoundingClientRect().top).toBeGreaterThanOrEqual(bounds.top)
  expect(image.getBoundingClientRect().left).toBeGreaterThanOrEqual(bounds.left)
  expect(image.getBoundingClientRect().right).toBeLessThanOrEqual(bounds.right)
})

it('retains the image return position when focus-changing commands do nothing', async () => {
  const editor = await mount([picture('root', 'abcd'), plain('peer', 'peer')])
  setCaret(editor, 1)
  await userEvent.keyboard('j')
  imageCaret(editor)

  for (const keys of ['u', '{Control>}r{/Control}', '{Control>}o{/Control}', 'V{Escape}']) {
    await userEvent.keyboard(keys)

    imageCaret(editor)
    expect(field('peer')).not.toHaveClass('node-input-image-caret')
  }

  await userEvent.keyboard('k')

  textCaret(editor, 1)
})

it('clears a stale image caret after navigating to an ancestor from the location breadcrumb', async () => {
  await mount([{ id: 'grandparent', text: 'Grandparent', children: [picture('root', 'ab')] }], 'root', 'grandparent')
  await userEvent.keyboard('gd')
  const parent = parentField()
  expect(parent).toHaveValue('ab')
  setCaret(parent, 1)
  await userEvent.keyboard('l')
  imageCaret(parent)

  await page.getByRole('button', { name: 'Grandparent' }).click()

  expect(parentField()).toHaveValue('Grandparent')
  expect(field('root')).toHaveValue('ab')
  expect(field('root')).not.toHaveClass('node-input-image-caret')
})

it('clears a stale image caret after a whole-node Visual command keeps the same node selected', async () => {
  const editor = await mount([picture('root', 'ab')])
  setCaret(editor, 1)
  await userEvent.keyboard('l')
  imageCaret(editor)

  await userEvent.keyboard('{Shift>}V{/Shift}{Shift>}U{/Shift}')

  expect(mode()).toBe('NORMAL')
  expect(editor).toHaveValue('AB')
  expect(editor).not.toHaveClass('node-input-image-caret')
})

it.each(['gd', 'click'])('clears a stale image caret when entering a childless node through %s', async (entry) => {
  const editor = await mount([picture('root', 'ab')])
  setCaret(editor, 1)
  await userEvent.keyboard('l')
  imageCaret(editor)

  if (entry === 'gd') await userEvent.keyboard('gd')
  else await page.getByRole('button', { name: 'Enter node 1' }).click()

  expect(parentField()).toHaveValue('ab')
  expect(parentField()).not.toHaveClass('node-input-image-caret')
})

it('keeps the attached image caret and indicator through a cancelled drag', async () => {
  const editor = (await mount([picture('image-only', ''), plain('next', 'Next')])) as HTMLTextAreaElement
  imageCaret(editor)

  await hold(editor.closest('.node-row')!, 1)

  const frozen = [editor.selectionStart, editor.selectionEnd]
  expect(document.activeElement).not.toBe(editor)

  await userEvent.keyboard('{Escape}')
  await userEvent.pointer('[/MouseLeft]')

  await expect.poll(() => document.activeElement).toBe(editor)
  imageCaret(editor)
  expect(mode()).toBe('NORMAL')
  expect([editor.selectionStart, editor.selectionEnd]).toEqual(frozen)
})

it.each(['', 'abcd'])('keeps the caret when an attached node with text "%s" is dropped onto a row', async (text) => {
  const editor = await mount([picture('source', text), plain('parent', 'Parent')])
  const row = editor.closest('.node-row')!
  const target = field('parent').closest('.node-row')!
  await hold(text === '' ? row : editor, text === '' ? 1 : 8)
  const cursor = caretOffset(editor)

  await userEvent.pointer({ coords: center(target, 30) })

  expect(target).toHaveClass('node-row-drop-on')

  await userEvent.pointer('[/MouseLeft]')

  await expect.poll(() => field('source').closest('.node-row')!.getAttribute('data-depth')).toBe('1')
  const moved = field('source')
  expect(mode()).toBe('NORMAL')
  expect(caretOffset(moved)).toBe(cursor)
  if (text === '') imageCaret(moved)
  else {
    expect(cursor).toBeLessThan(text.length - 1)
    textCaret(moved, cursor)
  }
  await expect.poll(() => document.querySelector<HTMLImageElement>('img[alt="Attached image"]')?.naturalWidth).toBe(200)
  expect(document.querySelector('img[alt="Attached image"]')).toBeVisible()
})

// @requirement PRODUCT.md §20.2.19
it.each([
  { from: 'an empty node', keys: 'vcnew', source: 'empty' },
  { from: 'an empty node', keys: 'vsnew', source: 'empty' },
  { from: 'an image after text', keys: '$lvcnew', source: 'picture' },
  { from: 'an image without text', keys: 'vsnew', source: 'bare' },
])('repeats the text typed after $keys on $from', async ({ keys, source }) => {
  await mount([plain('empty', ''), picture('picture', 'ab'), picture('bare', ''), plain('target', 'abc')], source)

  await userEvent.keyboard(keys + '{Escape}')
  await expect.poll(mode).toBe('NORMAL')
  expect(field(source)).toHaveValue(source === 'picture' ? 'abnew' : 'new')
  field('target').focus()
  await userEvent.keyboard('0l.')

  // As in Vim, the repeat replaces one character and leaves the caret on the last typed one.
  await expect.poll(() => (field('target') as HTMLTextAreaElement).value).toBe('anewc')
  textCaret(field('target'), 3, 4)

  await userEvent.keyboard('u')

  await expect.poll(() => (field('target') as HTMLTextAreaElement).value).toBe('abc')
})

// @requirement PRODUCT.md §20.2.19
it.each(['c', 's'])('leaves the caret on the last typed character after repeating whole-node %s', async (command) => {
  await mount([plain('a', 'first'), plain('b', 'second'), plain('c', 'third')])

  await userEvent.keyboard('V' + command + 'new{Escape}')
  textCaret(document.activeElement as HTMLElement, 2, 3)
  field('b').focus()
  await userEvent.keyboard('.')

  await expect.poll(() => (document.activeElement as HTMLTextAreaElement).value).toBe('new')
  expect(document.activeElement).not.toBe(field('c'))
  textCaret(document.activeElement as HTMLElement, 2, 3)
})

// @requirement PRODUCT.md §20.2.20
it.each(['l', 'w', 'W', 'e', 'E', '$', 'j', 'J', 'k', 'K'])(
  'selects no text when Visual %s starts on the image of a one-line node',
  async (motion) => {
    const input = await mount([picture('picture', 'ab'), plain('next', 'next')])
    await userEvent.keyboard('$l')
    imageCaret(input)

    await userEvent.keyboard('v' + motion)

    expect(mode()).toBe('VISUAL')
    textCaretRange(input, 2, 2)

    await userEvent.keyboard('d')

    expect(input).toHaveValue('ab')
    imageCaret(input)
  },
)

// @requirement PRODUCT.md §20.2.20
it.each(['h', 'b', '0', '^'])('extends Visual %s from the image back over the text', async (motion) => {
  const input = await mount([picture('picture', 'ab')])
  await userEvent.keyboard('$l')

  await userEvent.keyboard('v' + motion)

  textCaretRange(input, motion === 'h' ? 1 : 0, 2)
})

// @requirement PRODUCT.md §20.2.20
it.each(['h', '0', '^'])('extends Visual %s from an image after a final line break', async (motion) => {
  const input = await mount([picture('picture', 'ab\n')])
  await userEvent.keyboard('jj')
  imageCaret(input)

  await userEvent.keyboard('v' + motion)

  textCaretRange(input, 1, 3)
})

// @requirement PRODUCT.md §20.2.20
it('keeps the image end of a Visual range after o and T, and leaves the image upward in a longer text', async () => {
  const input = await mount([picture('picture', 'one\ntwo')])
  await userEvent.keyboard('jj')
  imageCaret(input)

  await userEvent.keyboard('vbolwe$jTo')

  textCaretRange(input, 4, 7)

  await userEvent.keyboard('{Escape}')
  imageCaret(input)
  await userEvent.keyboard('vjTo')

  textCaretRange(input, 7, 7)

  await userEvent.keyboard('k')

  expect((input as HTMLTextAreaElement).selectionStart).toBeLessThan(4)
  expect((input as HTMLTextAreaElement).selectionEnd).toBe(7)
})

it('replays gp onto an image and a Visual shift without losing the image caret', async () => {
  await mount([plain('a', 'A'), plain('b', 'B'), picture('picture', 'ab')])
  await userEvent.keyboard('0{Shift>}Y{/Shift}')
  field('picture').focus()

  await userEvent.keyboard('$gp')

  expect(field('picture')).toHaveValue('abA')
  imageCaret(field('picture'))

  await userEvent.keyboard('u$.')

  expect(field('picture')).toHaveValue('abA')
  imageCaret(field('picture'))

  await userEvent.keyboard('k')

  expect(field('picture')).not.toHaveClass('node-input-image-caret')

  setCaret(field('picture'), 0)
  await userEvent.keyboard('v{Shift>}>{/Shift}{Escape}u')
  field('picture').focus()
  await userEvent.keyboard('$l.')

  await expect.poll(() => field('picture').closest('.node-row')!.getAttribute('data-depth')).toBe('1')
  imageCaret(field('picture'))

  await userEvent.keyboard('k')

  expect(field('picture')).not.toHaveClass('node-input-image-caret')
})
