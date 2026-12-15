// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { blockNativeEdits, rejectsNativeEdit } from './native-edit-guard'
import type { VimMode } from './vim-editing'

let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  dispose = undefined
  document.body.replaceChildren()
})

function editor(tag: 'div' | 'textarea' = 'div'): HTMLElement {
  const input = document.createElement(tag)
  input.className = 'node-input'
  document.body.append(input)
  return input
}

function beforeInput(target: Element, inputType: string, isComposing = false): InputEvent {
  const event = new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType, isComposing })
  target.dispatchEvent(event)
  return event
}

// @requirement PRODUCT.md §20.2.27
it.each(['normal', 'visual', 'visual-node'] as const)('rejects every native edit in %s mode', (mode) => {
  for (const inputType of ['insertText', 'deleteWordBackward', 'deleteWordForward', 'historyUndo', 'formatBold']) {
    expect(rejectsNativeEdit(mode, { inputType, composing: false }), inputType).toBe(true)
  }
})

// @requirement PRODUCT.md §20.2.27
it.each(['insert', 'replace'] as const)('rejects only native formatting in %s mode', (mode) => {
  for (const inputType of ['insertText', 'deleteWordBackward', 'insertFromPaste', 'historyUndo']) {
    expect(rejectsNativeEdit(mode, { inputType, composing: false }), inputType).toBe(false)
  }
  for (const inputType of ['formatBold', 'formatItalic', 'formatUnderline']) {
    expect(rejectsNativeEdit(mode, { inputType, composing: false }), inputType).toBe(true)
  }
})

// @requirement PRODUCT.md §20.2.27
it('keeps the edits of a text composition in every mode', () => {
  for (const mode of ['normal', 'visual', 'visual-node', 'insert', 'replace'] as const) {
    expect(rejectsNativeEdit(mode, { inputType: 'insertText', composing: true }), mode).toBe(false)
    for (const inputType of ['insertCompositionText', 'insertFromComposition', 'deleteCompositionText']) {
      expect(rejectsNativeEdit(mode, { inputType, composing: false }), `${mode} ${inputType}`).toBe(false)
    }
  }
})

// @requirement PRODUCT.md §20.2.27
it('keeps a native cut in every mode', () => {
  for (const mode of ['normal', 'visual', 'visual-node', 'insert', 'replace'] as const) {
    expect(rejectsNativeEdit(mode, { inputType: 'deleteByCut', composing: false }), mode).toBe(false)
  }
})

// @requirement PRODUCT.md §20.2.27
it('rejects a native edit of a node editor before its own listeners and follows the current mode', () => {
  let mode: VimMode = 'normal'
  const rich = editor()
  const text = document.createTextNode('text')
  const mark = document.createElement('span')
  mark.append(text)
  rich.append(mark)
  const plain = editor('textarea')
  dispose = blockNativeEdits(
    document,
    () => mode,
    () => false,
  )
  let canceledAtTarget = false
  plain.addEventListener('beforeinput', (received) => {
    canceledAtTarget = received.defaultPrevented
  })

  expect(beforeInput(plain, 'deleteWordBackward').defaultPrevented).toBe(true)
  expect(canceledAtTarget).toBe(true)
  expect(beforeInput(mark, 'insertText').defaultPrevented).toBe(true)

  mode = 'insert'

  expect(beforeInput(plain, 'deleteWordBackward').defaultPrevented).toBe(false)
  expect(beforeInput(mark, 'insertText').defaultPrevented).toBe(false)
  expect(beforeInput(mark, 'formatBold').defaultPrevented).toBe(true)
})

// @requirement PRODUCT.md §20.2.27
it('leaves other fields, compositions and released listeners alone', () => {
  const input = editor()
  const prompt = document.createElement('input')
  document.body.append(prompt)
  let composingInput: HTMLElement | undefined
  dispose = blockNativeEdits(
    document,
    () => 'normal',
    (candidate) => candidate === composingInput,
  )

  expect(beforeInput(prompt, 'insertText').defaultPrevented).toBe(false)
  expect(beforeInput(input, 'insertText', true).defaultPrevented).toBe(false)

  composingInput = input

  expect(beforeInput(input, 'insertText').defaultPrevented).toBe(false)

  composingInput = undefined

  expect(beforeInput(input, 'insertText').defaultPrevented).toBe(true)

  dispose()

  expect(beforeInput(input, 'insertText').defaultPrevented).toBe(false)
})
