import { expect, it } from 'vitest'
import type { TreeNode } from './document'
import { canRepeatVimForest, canRepeatVimText, MAX_VIM_PUT_NODES, MAX_VIM_REPEAT_TEXT_UNITS } from './vim-repeat-limits'

it('accepts the exact text limit and always permits a single copy', () => {
  const text = '😀'

  expect(canRepeatVimText(text, MAX_VIM_REPEAT_TEXT_UNITS / 2)).toBe(true)
  expect(canRepeatVimText(text, MAX_VIM_REPEAT_TEXT_UNITS / 2 + 1)).toBe(false)
  expect(canRepeatVimText(text, Number.MAX_SAFE_INTEGER)).toBe(false)
  expect(canRepeatVimText('a'.repeat(MAX_VIM_REPEAT_TEXT_UNITS + 1), 1)).toBe(true)
})

it('counts every descendant against the node budget and accepts its exact boundary', () => {
  const leaf: TreeNode = { id: 'leaf', text: '', children: [] }
  const parent: TreeNode = { id: 'parent', text: '', children: [leaf] }

  const copies = MAX_VIM_PUT_NODES / 2

  expect(canRepeatVimForest([parent], copies)).toBe(true)
  expect(canRepeatVimForest([parent], copies + 1)).toBe(false)
  expect(canRepeatVimForest([parent], Number.MAX_SAFE_INTEGER)).toBe(false)
})

it.each([0, -1, 2.5])('refuses %d copies of a forest, which is not a whole positive count', (copies) => {
  const leaf: TreeNode = { id: 'leaf', text: 'a', children: [] }

  expect(canRepeatVimForest([leaf], copies)).toBe(false)
})

it('uses UTF-16 units across the forest and keeps one copy unrestricted', () => {
  const child: TreeNode = { id: 'child', text: '😀'.repeat(MAX_VIM_REPEAT_TEXT_UNITS / 4), children: [] }
  const parent: TreeNode = { id: 'parent', text: 'a', children: [child] }

  expect(canRepeatVimForest([child], 2)).toBe(true)
  expect(canRepeatVimForest([parent], 2)).toBe(false)
  expect(canRepeatVimForest([{ ...parent, text: child.text + child.text }], 1)).toBe(true)
})
