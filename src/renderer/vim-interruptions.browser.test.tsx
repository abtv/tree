import { expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { nodeText, setCaret } from './editor-dom'
import { editorAt, renderApp } from './test/browser-harness'
import type { TreeNode } from '../domain/document'

// @requirement PRODUCT.md §20.2.4
// @requirement PRODUCT.md §20.2.6
// @requirement PRODUCT.md §20.2.10
// @requirement PRODUCT.md §20.2.12
// @requirement PRODUCT.md §20.2.19
// The Electron cases retain the native word drag, clipboard interruptions, image clicks and rich double-click.
const undo = '{Meta>}z{/Meta}'
const mode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()
const plain = (id: string, text: string, children: TreeNode[] = []): TreeNode => ({ id, text, children })

async function mount(roots: TreeNode[], start = 0, parent = false) {
  const { container, snapshot } = await renderApp({
    vimEnabled: true,
    document: { roots },
    location: parent
      ? { currentParentId: 'root', selectedNodeId: 'child' }
      : { currentParentId: null, selectedNodeId: roots[0]!.id },
  })
  await editorAt(container, 1)
  const row = (index: number) => container.querySelector<HTMLElement>(`[aria-label="Node ${index}"]`)!
  const first = row(1)
  expect(document.activeElement).toBe(first)
  setCaret(first, start)
  return { first, row, snapshot }
}

it('does not repeat an Insert session interrupted by pointer focus', async () => {
  const { first, row } = await mount([plain('a', 'a'), plain('b', 'b')])
  await userEvent.keyboard('iX')

  await userEvent.click(row(2))
  await userEvent.keyboard('{Escape}.')

  expect(row(2)).toHaveValue('b')
  expect(first).toHaveValue('Xa')
})

it('shows an underline caret only in Replace in plain and linked editors', async () => {
  const links = [{ start: 1, end: 4, url: 'https://example.org' }]
  const { row } = await mount([plain('plain', 'abcdef'), { ...plain('linked', 'abcdef'), links }, plain('empty', '')])
  const expectShape = (index: number, shape: string) => {
    expect(document.activeElement).toBe(row(index))
    expect(getComputedStyle(row(index)).getPropertyValue('caret-shape')).toBe(shape)
  }

  await userEvent.keyboard('lR')

  expect(mode()).toBe('REPLACE')
  expectShape(1, 'underscore')

  for (const [index, x] of [
    [2, 18],
    [3, 8],
  ] as const) {
    await userEvent.click(row(index), { position: { x, y: 8 } })

    expect(mode()).toBe('REPLACE')
    expectShape(index, 'underscore')
  }

  await userEvent.keyboard('{Escape}i')

  expect(mode()).toBe('INSERT')
  expectShape(3, 'auto')
})

it("continues Replace after double-clicking another node's word (plain)", async () => {
  const { first, row } = await mount([plain('root', 'start'), plain('peer', 'one word tail')])
  await userEvent.keyboard('RX')

  await userEvent.dblClick(row(2), { position: { x: 55, y: 8 } })

  expect(mode()).toBe('REPLACE')
  expect(first).toHaveValue('Xtart')

  await userEvent.keyboard('YZ')

  expect(row(2)).toHaveValue('one YZtail')

  await userEvent.keyboard('{Escape}' + undo)

  expect(row(2)).toHaveValue('one word tail')

  await userEvent.keyboard(undo)

  expect(first).toHaveValue('start')
})

it('moves buffered Replace from a linked editor to the clicked text in another node', async () => {
  const url = 'https://example.org'
  const links = [{ start: 6, end: 6 + url.length, url }]
  const { first, row } = await mount([{ ...plain('one', 'alpha ' + url), links }, plain('two', 'needle')])
  await userEvent.keyboard('0lRZ')

  const next = row(2) as HTMLTextAreaElement
  await userEvent.click(next, { position: { x: 12, y: 8 } })

  expect(document.activeElement).toBe(next)
  expect(mode()).toBe('REPLACE')
  const caret = next.selectionStart

  await userEvent.keyboard('Q{Escape}')

  expect(next.value).toBe('needle'.slice(0, caret) + 'Q' + 'needle'.slice(caret + 1))

  await userEvent.keyboard(undo)

  expect(next.value).toBe('needle')
  expect(nodeText(first)).toBe('aZpha ' + url)
})

it('continues Replace at the clicked caret of the same node and undoes each click-separated edit', async () => {
  const { first } = await mount([plain('root', 'abcdef')], 2)
  await userEvent.keyboard('RX')

  await userEvent.click(first, { position: { x: 1, y: 8 } })

  expect(mode()).toBe('REPLACE')

  await userEvent.keyboard('Y')

  expect(first).toHaveValue('YbXdef')

  await userEvent.keyboard('{Escape}')

  expect(mode()).toBe('NORMAL')

  await userEvent.keyboard(undo)

  expect(first).toHaveValue('abXdef')

  await userEvent.keyboard(undo)

  expect(first).toHaveValue('abcdef')
})

it('commits a pending Replace session before entering the node with its enter control', async () => {
  await mount([plain('root', 'ab', [plain('child', 'child')])])
  await userEvent.keyboard('RX')

  await page.getByRole('button', { name: 'Enter node 1' }).click()

  await expect.element(page.getByRole('textbox', { name: 'Current parent' })).toHaveValue('Xb')
  expect(mode()).toBe('NORMAL')
})

it('commits a pending Replace session before Cmd+Backspace deletes the node', async () => {
  const { row } = await mount([plain('root', 'ab'), plain('peer', 'peer')])
  await userEvent.keyboard('RX')

  await userEvent.keyboard('{Meta>}{Backspace}{/Meta}')

  expect(row(1)).toHaveValue('peer')

  await userEvent.keyboard(undo)

  expect(row(1)).toHaveValue('Xb')
})

it('commits a pending Replace session before Cmd+A selects all', async () => {
  const { first } = await mount([plain('root', 'abcd')], 2)
  await userEvent.keyboard('RX')
  expect(first).toHaveValue('abXd')

  await userEvent.keyboard('{Meta>}a{/Meta}')

  expect(first).toHaveValue('abXd')
  expect(mode()).toBe('VISUAL')
  expect(first).toHaveProperty('selectionStart', 0)
  expect(first).toHaveProperty('selectionEnd', 4)
})

it('does not record a plain Insert session as repeatable after entering the node with its enter control', async () => {
  const { row } = await mount([plain('root', 'ab', [plain('child', 'child')])])
  await userEvent.keyboard('iX')

  await page.getByRole('button', { name: 'Enter node 1' }).click()

  expect(row(1)).toHaveValue('child')

  await userEvent.keyboard('{Escape}.')

  expect(row(1)).toHaveValue('child')
  await expect.element(page.getByRole('textbox', { name: 'Current parent' })).toHaveValue('Xab')
})

it('does not record a plain Insert session as repeatable after a breadcrumb navigates to an ancestor', async () => {
  const { row, snapshot } = await mount([plain('root', 'Root', [plain('child', 'ab')])], 0, true)
  await userEvent.keyboard('iX')

  await page.getByRole('button', { name: 'Top level' }).click()

  expect(row(1)).toHaveValue('Root')

  await userEvent.keyboard('{Escape}.')

  expect(row(1)).toHaveValue('Root')
  expect(snapshot().document.roots[0]!.children[0]!.text).toBe('Xab')
})

it.each([false, true])('continues Replace in another node (pending edit %s)', async (pending) => {
  const { first, row } = await mount([plain('root', 'abcd'), plain('peer', 'peer')])
  await userEvent.keyboard(pending ? 'RX' : 'R')

  await userEvent.click(row(2), { position: { x: 1, y: 8 } })

  expect(document.activeElement).toBe(row(2))
  expect(mode()).toBe('REPLACE')

  await userEvent.keyboard('Y')

  expect(mode()).toBe('REPLACE')
  expect(first).toHaveValue(pending ? 'Xbcd' : 'abcd')
  expect(row(2)).toHaveValue('Yeer')

  await userEvent.keyboard('{Escape}')

  expect(mode()).toBe('NORMAL')
  expect(row(2)).toHaveValue('Yeer')
})

// @requirement PRODUCT.md §20.2.8
const siblings = () => [plain('alpha', 'Alpha'), plain('bravo', 'Bravo'), plain('charlie', 'Charlie')]
function selection(editor: Element) {
  if (!(editor instanceof HTMLTextAreaElement)) throw new Error('Expected a plain editor')
  return [editor.selectionStart, editor.selectionEnd]
}

it.each(['o', 's'])('preserves the previous dot change after a pointer interrupts structural %s', async (command) => {
  const { row } = await mount([plain('a', 'ABC')])
  await userEvent.keyboard('x')
  if (command === 's') await userEvent.keyboard('{Shift>}V{/Shift}')
  await userEvent.keyboard(command + 'Opened')
  const editor = row(command === 'o' ? 2 : 1)

  await userEvent.click(editor)

  expect(mode()).toBe('INSERT')

  await userEvent.keyboard('{Escape}')
  setCaret(editor, 0)
  await userEvent.keyboard('.')

  expect(editor).toHaveValue('pened')
  expect(document.querySelectorAll('.node-row')).toHaveLength(command === 'o' ? 2 : 1)
})

it('discards structural dot recording when a pointer click lands elsewhere', async () => {
  const { row } = await mount([plain('a', 'A'), plain('b', 'bee')])
  await userEvent.keyboard('o')
  expect(document.activeElement).toBe(row(2))
  await userEvent.keyboard('Opened')

  await userEvent.click(row(3))
  await userEvent.keyboard('{Escape}.')

  expect([...document.querySelectorAll<HTMLElement>('.node-list .node-input')].map(nodeText)).toEqual([
    'A',
    'Opened',
    'bee',
  ])
})

it('leaves the current node with Ctrl+o', async () => {
  const { row } = await mount([plain('root', 'Root', [plain('child', 'Child')])], 0, true)
  const parent = page.getByRole('textbox', { name: 'Current parent' })
  await expect.element(parent).toHaveValue('Root')
  expect(row(1)).toHaveValue('Child')

  await userEvent.keyboard('{Control>}o{/Control}')

  await expect.element(parent).not.toBeInTheDocument()
  expect(row(1)).toHaveValue('Root')
  expect(document.activeElement).toBe(row(1))
})

it('ends character Visual on a focus-changing shortcut and clears a whole-node Visual exit', async () => {
  const { first, row } = await mount(siblings())
  await userEvent.keyboard('vl')
  expect(selection(first)).toEqual([0, 2])

  await userEvent.keyboard('{Meta>}.{/Meta}')

  const heading = page.getByRole('textbox', { name: 'Current parent' })
  expect(mode()).toBe('NORMAL')
  await expect.element(heading).toHaveValue('Alpha')

  await userEvent.keyboard('l')

  expect(mode()).toBe('NORMAL')
  expect(selection(heading.element())).toEqual([1, 2])

  await userEvent.keyboard('{Meta>},{/Meta}')

  await expect.element(heading).not.toBeInTheDocument()
  expect(row(1)).toHaveValue('Alpha')

  row(1).focus()
  await userEvent.keyboard('V')

  expect(mode()).toBe('VISUAL NODE')

  await userEvent.keyboard('g{Escape}')

  expect(mode()).toBe('NORMAL')

  // A stale g would turn dd into gd.
  await userEvent.keyboard('dd')

  expect(document.querySelectorAll('.node-row')).toHaveLength(2)
  expect(row(1)).toHaveValue('Bravo')
})

it('ends character Visual at the Normal block when an undo or a top-level leave changes nothing', async () => {
  const { first } = await mount([plain('alpha', 'Alpha')])
  await userEvent.keyboard('vll')
  expect(selection(first)).toEqual([0, 3])

  await userEvent.keyboard(undo)

  expect(mode()).toBe('NORMAL')
  expect(selection(first)).toEqual([2, 3])

  await userEvent.keyboard('vh')

  expect(selection(first)).toEqual([1, 3])

  await userEvent.keyboard('{Meta>},{/Meta}')

  expect(mode()).toBe('NORMAL')
  expect(selection(first)).toEqual([1, 2])

  await userEvent.keyboard('x')

  expect(first).toHaveValue('Apha')
})

it('drops a pending Normal-mode command before Cmd+A and undo', async () => {
  const { first } = await mount([plain('alpha', 'one two three')])

  await userEvent.keyboard('d{Meta>}a{/Meta}')

  expect(mode()).toBe('VISUAL')
  expect(selection(first)).toEqual([0, 13])

  await userEvent.keyboard('w')

  expect(mode()).toBe('VISUAL')
  expect(first).toHaveValue('one two three')

  // Leave Visual first. Otherwise d deletes the selection and undo silently restores it.
  await userEvent.keyboard('{Escape}0d')

  expect(mode()).toBe('NORMAL')
  expect(selection(first)).toEqual([0, 1])
  expect(first).toHaveValue('one two three')

  await userEvent.keyboard(undo + '{Shift>}${/Shift}')

  expect(first).toHaveValue('one two three')
  expect(selection(first)).toEqual([12, 13])
})

it('exits whole-node Visual on a focus-changing shortcut', async () => {
  const { row } = await mount(siblings())
  const selected = () => document.querySelectorAll('.node-row-visual-selected')
  await userEvent.keyboard('Vj')
  expect(mode()).toBe('VISUAL NODE')
  expect(selected()).toHaveLength(2)

  // ArrowRight cancels g, so Shift+J must extend the range instead of joining it.
  await userEvent.keyboard('g{ArrowRight}{Shift>}J{/Shift}')

  expect(selected()).toHaveLength(3)
  expect(document.activeElement).toBe(row(3))

  await userEvent.keyboard('k')

  expect(document.activeElement).toBe(row(2))

  await userEvent.keyboard('{Meta>}.{/Meta}')

  expect(mode()).toBe('NORMAL')
  await expect.element(page.getByRole('textbox', { name: 'Current parent' })).toHaveValue('Bravo')

  await userEvent.keyboard('{Meta>},{/Meta}')

  expect(mode()).toBe('NORMAL')
  expect(selected()).toHaveLength(0)
  expect(row(1)).toHaveValue('Alpha')

  row(1).focus()
  await userEvent.keyboard('V')

  expect(mode()).toBe('VISUAL NODE')

  await userEvent.keyboard('{Meta>}a{/Meta}')

  expect(mode()).toBe('VISUAL')
  expect(selected()).toHaveLength(0)
  expect(selection(row(1))).toEqual([0, 5])
})
