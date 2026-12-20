// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { createEditorStoreDouble } from './test/editor-store-double'
import { fixture, image, installNodeInputBindingsLifecycle, node } from './test/node-input-bindings-fixture'
import { useNodeInputBindings } from './use-node-input-bindings'
import { getCaret, setCaret } from './editor-dom'

// jsdom lays out no text, so the character hit test is replaced: each character is one pixel wide,
// and a pointer's `clientX` names the character under it (2.25 and 2.75 are both halves of 2).
vi.mock('./editor-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./editor-dom')>()),
  textCellAtPoint: vi.fn((_element: HTMLElement, x: number) => Math.floor(x)),
}))

installNodeInputBindingsLifecycle()

describe('useNodeInputBindings', () => {
  it('uses current text and caret for contenteditable input and focus', async () => {
    const f = await fixture({ document: { roots: [node('a', 'Alpha'), node('b', 'Beta')] }, mode: 'insert' })
    const input = document.createElement('div')
    input.contentEditable = 'true'
    input.tabIndex = 0
    input.textContent = 'Beta'
    document.body.append(input)

    f.bindings('b').inputRef(input)
    setCaret(input, 2)
    act(() => f.bindings('b').onFocus({ currentTarget: input } as never))

    expect(f.snapshot().focus).toMatchObject({ nodeId: 'b', cursor: 2 })
    expect(document.activeElement).toBe(input)
    expect(getCaret(input)).toBe(2)

    input.textContent = 'Beta!'

    setCaret(input, 5)
    act(() => f.bindings('b').onContentInput({ currentTarget: input } as never))

    expect(f.node('b').text).toBe('Beta!')
    expect(getCaret(input)).toBe(5)

    act(() => f.result.current.setVimMode('normal'))

    expect(getCaret(input)).toBe(4)
  })

  it('groups edits before native Cut separately from the following edit', async () => {
    const f = await fixture({ mode: 'insert' })

    f.type('helloX')
    f.input().setSelectionRange(5, 6)
    act(() => f.bindings().onCut({ currentTarget: f.input() } as never))
    f.type('hello')
    act(() => f.store.undo())

    expect(f.node().text).toBe('helloX')
  })

  // @requirement PRODUCT.md §10
  it('keeps typing in one undo step across a native Cut that has nothing selected', async () => {
    const f = await fixture({ mode: 'insert' })
    const initial = f.node().text

    f.type('hello')
    act(() => f.bindings().onCut({ currentTarget: f.input() } as never))
    f.type('helloX')
    f.type('helloXY')
    act(() => f.store.undo())

    expect(f.node().text).toBe(initial)
  })

  it.each(['normal', 'insert'] as const)(
    'updates pointer image state only when mouse-up is in %s mode',
    async (mode) => {
      const f = await fixture({ document: { roots: [image()] }, mode })
      f.input().setSelectionRange(2, 2)

      act(() => f.bindings().onMouseUp({ currentTarget: f.input() } as never))

      expect(f.result.current.imageCaretNodeId).toBe(mode === 'normal' ? 'node' : undefined)
    },
  )

  it.each(['menu', 'paste'])('reports asynchronous %s failures through the store', async (path) => {
    const error = new Error('test failure')
    const f = await fixture({
      services: {
        readClipboard: async () => {
          throw error
        },
      },
    })

    await act(async () => {
      if (path === 'menu') {
        window.treeApi = {
          showEditorContextMenu: async () => {
            throw error
          },
        } as unknown as Window['treeApi']
        f.bindings().onContextMenu({
          currentTarget: f.input(),
          clientX: 1,
          clientY: 2,
          preventDefault: () => undefined,
        } as never)
      } else f.bindings().onPaste({ currentTarget: f.input(), preventDefault: () => undefined } as never)
    })

    expect(f.snapshot().operationError).toBe('test failure')
    expect(f.node().text).toBe('hello')
  })

  // @requirement PRODUCT.md §16.2
  it.each([
    ['node', 'Escape', '3', 'XXX'],
    ['node', 'blur', '3', 'X'],
    ['peer', 'Escape', '3', 'XXX'],
    ['peer', 'blur', '3', 'X'],
    ['peer', 'Escape', '999999999999', 'X'],
  ])('recovers a Replace on %s first ended by %s with count %s', async (target, firstFinish, count, repeatedText) => {
    let shouldFail = true
    const save = vi.fn(async () => {
      if (shouldFail) throw new Error('save failure')
    })
    const f = await fixture({
      document: { roots: [node('node', 'hello'), node('peer', 'another node')] },
      services: { save },
    })
    const element = f.input()
    save.mockClear()
    element.setSelectionRange(0, 0)
    f.press('x')
    expect(f.node().text).toBe('ello')
    for (let attempt = 1; attempt <= 2; attempt++) {
      await act(async () => vi.runOnlyPendingTimersAsync())
      expect(save).toHaveBeenCalledTimes(attempt)
    }
    for (const digit of count) f.press(digit)
    f.press('R')
    f.press('X')
    expect(element.value).toBe('Xllo')
    await act(async () => vi.runOnlyPendingTimersAsync())
    expect(f.snapshot().persistenceLocked).toBe(true)

    f.press('Q')
    expect(element.value).toBe('Xllo')
    if (firstFinish === 'blur') act(() => f.bindings().onBlur())
    f.press('Escape')

    expect(f.result.current.vimMode).toBe('normal')
    expect(f.bindings().readReplaceDraft?.()).toBe('Xllo')
    expect(f.node().text).toBe('ello')

    f.press('R')
    expect(f.result.current.vimMode).toBe('normal')
    act(() => f.bindings().onBlur())

    expect(f.bindings().readReplaceDraft?.()).toBe('Xllo')
    await expect(act(async () => f.store.flushPersistence())).rejects.toThrow('save failure')
    expect(f.bindings().readReplaceDraft?.()).toBe('Xllo')

    const destination = f.input(target)
    act(() => f.store.selectNode(target, 0))
    expect(f.result.current.readEditorCaret()).toBe(0)

    const unlockedTexts: string[] = []
    const unsubscribe = f.store.subscribe(() => {
      if (!f.snapshot().persistenceLocked) unlockedTexts.push(f.node('node').text)
    })
    shouldFail = false
    await act(async () => f.store.flushPersistence())
    unsubscribe()

    const recoveredText = repeatedText + 'ello'.slice(repeatedText.length)
    expect(unlockedTexts[0]).toBe(recoveredText)
    expect(f.snapshot().persistenceLocked).toBeUndefined()
    expect(f.result.current.vimMode).toBe('normal')
    expect(f.node('node').text).toBe(recoveredText)
    expect(f.bindings('node').readReplaceDraft?.()).toBeUndefined()
    expect(f.snapshot().location.selectedNodeId).toBe(target)
    expect(f.result.current.readEditorCaret()).toBe(0)
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ document: f.snapshot().document }))

    destination.setSelectionRange(1, 1)
    f.press('.')

    const beforeRepeat = target === 'node' ? recoveredText : 'another node'
    expect(f.node(target).text).toBe(beforeRepeat[0] + repeatedText + beforeRepeat.slice(1 + repeatedText.length))
  })

  it('ignores context menus while persistence is locked', async () => {
    const f = await fixture({
      services: {
        save: async () => {
          throw new Error('save failure')
        },
      },
    })
    const showEditorContextMenu = vi.fn(async () => null)
    window.treeApi = { showEditorContextMenu } as unknown as Window['treeApi']

    f.type('changed')
    for (let attempt = 0; attempt < 3; attempt += 1)
      await act(async () => {
        try {
          await f.store.flushPersistence()
        } catch {
          /* Expected injected save failure. */
        }
      })

    expect(f.snapshot().persistenceLocked).toBe(true)

    const preventDefault = vi.fn()

    act(() => f.bindings().onContextMenu({ currentTarget: f.input(), preventDefault } as never))

    expect(preventDefault).not.toHaveBeenCalled()
    expect(showEditorContextMenu).not.toHaveBeenCalled()
    expect(f.bindings().disabled).toBe(true)
  })

  it('tracks whole-node Visual endpoints and routes a sibling-range yank to a later put', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B')] } })

    f.press('V')

    expect(f.result.current.selection).toEqual({ anchorId: 'a', focusId: 'a' })

    f.press('j')

    expect(f.result.current.selection).toEqual({ anchorId: 'a', focusId: 'b' })
    expect(f.snapshot().location.selectedNodeId).toBe('b')

    f.press('y')

    expect(f.result.current.vimMode).toBe('normal')
    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'A\nB' })

    f.press('p')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'B', 'A', 'B'])
    expect(new Set(f.snapshot().document.roots.map((item) => item.id)).size).toBe(4)

    act(() => f.store.selectNode('b', 0))
    f.press('V')
    f.press('k')
    f.press('o')

    expect(f.result.current.selection).toEqual({ anchorId: 'a', focusId: 'b' })

    f.press('c')

    expect(f.result.current.vimMode).toBe('insert')

    f.type('Changed')
    f.press('Escape')
    const changedId = f.node().id

    act(() => f.store.selectNode(f.snapshot().document.roots[1]!.id, 0))
    f.press('.')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['Changed', 'Changed'])
    expect(f.snapshot().document.roots[0]!.id).toBe(changedId)

    act(() => f.store.enter())
    f.press('V')

    expect(f.result.current.vimMode).toBe('normal')
  })

  it('copies reverse whole-node Visual ranges with empty entries and indented descendants', async () => {
    const a = node('a', 'A', [node('child', 'Excluded')])
    const b = node('b', '')
    const c = { ...node('c', ''), attachment: { id: 'image', mimeType: 'image/png' as const } }
    const d = node('d', 'D')
    const f = await fixture({
      document: { roots: [a, b, c, d] },
      location: { currentParentId: null, selectedNodeId: 'd' },
    })

    f.press('V')
    f.press('3')
    f.press('k')
    f.press('y')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'A\n    Excluded\n\n\nD' })
    expect(f.result.current.vimMode).toBe('normal')
  })

  it('uses text priority for one Visual node and otherwise copies its image or preserves the clipboard', async () => {
    const f = await fixture({ document: { roots: [image('Text')] } })

    f.press('j')
    f.press('V')
    f.press('y')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'Text' })

    const imageOnly = await fixture({ document: { roots: [image('')] } })

    imageOnly.press('V')
    imageOnly.press('y')

    expect(imageOnly.clipboard.content).toEqual({ kind: 'image', attachmentId: 'image' })

    const empty = await fixture({ document: { roots: [node('empty', '')] } })

    empty.press('V')
    empty.press('y')

    expect(empty.clipboard.content).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.2.22
  it('exports vertical-operator and operator yanks, but not text deletes, to the system clipboard', async () => {
    const f = await fixture({ document: { roots: [node('a', 'ABC DEF'), node('b', 'B', [node('b1', 'B1')])] } })

    f.press('y')
    f.press('j')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'ABC DEF\nB\n    B1' })

    f.press('0')
    f.press('y')
    f.press('w')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'ABC ' })

    f.press('v')
    f.press('l')
    f.press('d')

    expect(f.clipboard.content).toEqual({ kind: 'text', text: 'ABC ' })
    expect(f.node().text).toBe('C DEF')
  })

  it('resyncs the image caret after a whole-node Visual command keeps the same node selected', async () => {
    const f = await fixture({ document: { roots: [image('AB')] } })
    f.input().setSelectionRange(1, 1)

    f.press('l')

    expect(f.result.current.imageCaretNodeId).toBe('node')

    f.press('V')
    f.press('u')

    expect(f.node().text).toBe('ab')
    expect(f.snapshot().focus).toMatchObject({ nodeId: 'node', cursor: 0 })
    expect(f.result.current.vimMode).toBe('normal')
    expect(f.result.current.imageCaretNodeId).toBeUndefined()
  })

  // @requirement PRODUCT.md §20.2.23
  it.each(['text-start', 'text-middle', 'text-final', 'empty', 'image', 'image-only'] as const)(
    'preserves %s caret and return state across repeated clamped Visual Node motions',
    async (kind) => {
      const attached = kind === 'image' || kind === 'image-only'
      const text = kind === 'empty' || kind === 'image-only' ? '' : 'abcd'
      const f = await fixture({ document: { roots: [attached ? image(text) : node('node', text)] } })
      const cursor = kind === 'text-start' || text === '' ? 0 : kind === 'text-final' ? 3 : 1
      f.input().focus()
      f.input().setSelectionRange(cursor, cursor)
      if (kind === 'image') f.press('j')
      if (kind === 'image-only') f.press('h')
      f.press('V')
      const before = f.snapshot()
      const selection = f.result.current.selection
      const caret = [f.input().selectionStart, f.input().selectionEnd]
      const authority = f.result.current.vimTextCommandState.getCaretState!('node', cursor, attached)
      for (const keys of [['j'], ['k'], ['9', '9', 'j'], ['9', '9', 'k'], ['g', 'g'], ['G']]) {
        for (const key of keys) f.press(key)

        expect(f.snapshot()).toBe(before)
        expect(f.result.current.selection).toBe(selection)
        expect(f.result.current.vimMode).toBe('visual-node')
        expect([f.input().selectionStart, f.input().selectionEnd]).toEqual(caret)
        expect(f.result.current.imageCaretNodeId).toBe(attached ? 'node' : undefined)
        expect(f.result.current.vimTextCommandState.getCaretState!('node', cursor, attached)).toEqual(authority)
      }
      f.press('Escape')
      if (kind === 'image') {
        f.press('k')

        expect(f.input().selectionStart).toBe(1)
        expect(f.result.current.imageCaretNodeId).toBeUndefined()
      }
    },
  )

  it('keeps a non-final image return position across commands without a new focus intent', async () => {
    const f = await fixture({ document: { roots: [image('abcd')] } })
    f.input().setSelectionRange(1, 1)

    f.press('j')

    expect(f.result.current.imageCaretNodeId).toBe('node')

    const focus = f.snapshot().focus

    f.press('u')
    f.press('r', { ctrlKey: true })
    f.press('o', { ctrlKey: true })
    f.press('V')
    f.press('Escape')

    expect(f.snapshot().focus).toEqual(focus)
    expect(f.result.current.imageCaretNodeId).toBe('node')

    f.press('k')

    expect(f.input().selectionStart).toBe(1)
    expect(f.result.current.imageCaretNodeId).toBeUndefined()

    f.press('j')
    act(() => f.store.selectNode('node', 0))
    f.press('u')

    expect(f.result.current.imageCaretNodeId).toBeUndefined()
  })

  it('keeps an explicit image destination when a child-to-parent motion creates a focus intent', async () => {
    const parent = { ...image('Parent'), id: 'parent', children: [node('child', 'child')] }
    const f = await fixture({
      document: { roots: [parent] },
      location: { currentParentId: 'parent', selectedNodeId: 'child' },
    })

    f.press('k')

    expect(f.snapshot().location).toEqual({ currentParentId: 'parent', selectedNodeId: 'parent' })
    expect(f.snapshot().focus).toMatchObject({ nodeId: 'parent', cursor: 'child'.length })
    expect(f.result.current.imageCaretNodeId).toBe('parent')
  })

  it('captures opened child text for structural dot repeat after Escape', async () => {
    const f = await fixture({
      document: { roots: [node('a', 'A')] },
      location: { currentParentId: 'a', selectedNodeId: 'a' },
    })
    f.input('a')

    f.press('o')
    const childId = f.node().id

    expect(f.result.current.vimMode).toBe('insert')

    act(() => f.bindings('a').onBlur())
    f.type('Opened')
    f.press('Escape')
    f.press('.')

    expect(f.node('a').children.map((item) => item.text)).toEqual(['Opened'])
    expect(f.node(childId).children.map((item) => item.text)).toEqual(['Opened'])
    expect(f.node().id).not.toBe(childId)
  })

  // @requirement PRODUCT.md §20.2.19
  it.each(['a', 'b'])('discards structural recording when a pointer click lands on %s', async (targetId) => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'bee')] } })
    f.input('a')

    f.press('o')
    const openedId = f.node().id

    f.type('Opened', openedId)
    act(() => f.bindings(targetId).onMouseDown({ currentTarget: f.input(targetId), button: 0 } as never))
    act(() => f.bindings(openedId).onBlur())
    f.press('Escape', {}, targetId)
    act(() => f.store.selectNode('a', 0))
    f.press('.')
    const texts = f.snapshot().document.roots.map((item) => item.text)

    expect(texts.filter((text) => text === 'Opened').length).toBe(1)
    expect(texts.filter((text) => text === 'bee').length).toBe(1)
  })

  // @requirement PRODUCT.md §20.2.19
  it('discards structural recording after a same-node pointer interruption without blur', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A')] } })

    f.press('o')
    const openedId = f.node().id

    f.type('Opened', openedId)
    act(() => f.bindings(openedId).onMouseDown({ currentTarget: f.input(openedId), button: 0 } as never))
    f.press('Escape')
    f.press('.')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'Opened'])
  })

  // @requirement PRODUCT.md §20.2.19
  it.each(['o', 'O', 'c', 's'])(
    'preserves the previous repeat after a pointer interrupts structural %s',
    async (command) => {
      const f = await fixture({ document: { roots: [node('a', 'ABC'), node('b', 'bee')] } })
      f.input('a').setSelectionRange(0, 0)

      f.press('x')
      if (command === 'c' || command === 's') f.press('V')

      f.press(command)
      const createdId = f.node().id

      f.type('Opened')
      act(() => f.bindings(createdId).onMouseDown({ currentTarget: f.input(createdId), button: 0 } as never))
      f.press('Escape')
      f.input(createdId).setSelectionRange(0, 0)
      const roots = f.snapshot().document.roots.length

      f.press('.')

      expect(f.node(createdId).text).toBe('pened')
      expect(f.snapshot().document.roots).toHaveLength(roots)
      expect(f.node('b').text).toBe('bee')
    },
  )

  // @requirement PRODUCT.md §20.2.19
  it.each(['a', 'x', 'v'])('keeps the previous repeat after Cmd+%s interrupts structural Insert', async (key) => {
    const f = await fixture({ document: { roots: [node('a', 'ABC')] } })
    f.input('a').setSelectionRange(0, 0)

    f.press('x')

    expect(f.node('a').text).toBe('BC')

    f.press('o')
    f.type('Opened')
    f.input().setSelectionRange(0, 2)

    f.press(key, { metaKey: true })

    expect(f.result.current.vimMode).toBe('insert')

    f.press('Escape')
    act(() => f.store.selectNode('a', 0))
    f.press('.')

    expect(f.node('a').text).toBe('C')
    expect(f.snapshot().document.roots).toHaveLength(2)
  })

  it.each(['blur', 'pointer'])('does not record a plain Insert session finished by %s', async (finish) => {
    const f = await fixture({ document: { roots: [node('a', 'a')] } })

    f.press('i')
    f.type('aX')
    if (finish === 'blur') act(() => f.bindings().onBlur())
    else act(() => f.bindings().onMouseDown({ currentTarget: f.input(), button: 0 } as never))

    expect(f.result.current.vimMode).toBe('insert')

    f.press('Escape')
    f.press('.')

    // The interrupted session is discarded, so `.` does not insert a second X.
    expect(f.node('a').text).toBe('aX')
  })

  it('replays a completed Insert session at another node caret', async () => {
    const f = await fixture({ document: { roots: [node('a', 'a'), node('b', 'b')] } })
    f.input().setSelectionRange(0, 0)

    f.press('i')
    f.type('Xa')
    f.press('Escape')

    expect(f.node('a').text).toBe('Xa')

    f.input('b').setSelectionRange(0, 0)

    act(() => f.store.selectNode('b', 0))
    f.press('.')

    expect(f.node('a').text).toBe('Xa')
    expect(f.node('b').text).toBe('Xb')
  })

  // @requirement PRODUCT.md §20.2.10
  it('repeats the typed text of a counted Insert at Escape in one undo step', async () => {
    const f = await fixture({ document: { roots: [node('a', 'ab')] } })
    f.input().setSelectionRange(1, 1)

    f.press('3')
    f.press('i')
    f.type('axyb')
    f.input().setSelectionRange(3, 3)
    f.press('Escape')

    expect(f.node('a').text).toBe('axyxyxyb')
    expect(getCaret(f.input())).toBe(6)
    expect(f.result.current.vimMode).toBe('normal')

    act(() => f.store.undo())

    expect(f.node('a').text).toBe('ab')
  })

  // @requirement PRODUCT.md §20.2.11
  it.each([
    ['cc', ['c', 'c'], 0, 'new'],
    ['cw', ['c', 'w'], 0, 'new two'],
    ['s', ['s'], 0, 'Xne two'],
    ['C', ['C'], 4, 'one new'],
    ['Visual c', ['v', 'l', 'c'], 0, 'Xe two'],
  ] as const)('undoes %s and the text typed after it in one step', async (_name, keys, caret, typed) => {
    const f = await fixture({ document: { roots: [node('a', 'one two')] } })
    f.input().setSelectionRange(caret, caret)

    for (const key of keys) f.press(key)

    expect(f.result.current.vimMode).toBe('insert')

    f.type(typed)
    f.press('Escape')

    expect(f.node('a').text).toBe(typed)

    act(() => f.store.undo())

    expect(f.node('a').text).toBe('one two')

    act(() => f.store.redo())

    expect(f.node('a').text).toBe(typed)
  })

  // @requirement PRODUCT.md §20.2.11
  it('keeps a change command without typed text as one undo step of its own', async () => {
    const f = await fixture({ document: { roots: [node('a', 'one two')] } })
    f.input().setSelectionRange(0, 0)
    f.press('x')

    f.press('c')
    f.press('w')
    f.press('Escape')

    expect(f.node('a').text).toBe(' two')

    act(() => f.store.undo())

    expect(f.node('a').text).toBe('ne two')

    act(() => f.store.undo())

    expect(f.node('a').text).toBe('one two')
  })

  // @requirement PRODUCT.md §20.2.19
  it('replays a counted Insert with its count, and with the count given to dot', async () => {
    const f = await fixture({ document: { roots: [node('a', 'a'), node('b', 'b')] } })
    f.input().setSelectionRange(0, 0)

    f.press('2')
    f.press('A')
    f.type('a-')
    f.press('Escape')

    expect(f.node('a').text).toBe('a--')

    f.input('b').setSelectionRange(0, 0)
    act(() => f.store.selectNode('b', 0))
    f.press('.')

    expect(f.node('b').text).toBe('b--')

    f.press('3')
    f.press('.')

    expect(f.node('b').text).toBe('b-----')
  })

  // @requirement PRODUCT.md §20.2.4
  it('repeats the typed text of a counted Replace at Escape', async () => {
    const f = await fixture({ document: { roots: [node('a', 'abcdefg')] } })
    f.input().setSelectionRange(0, 0)

    f.press('2')
    f.press('R')
    f.press('x')
    f.press('y')
    f.press('Escape')

    expect(f.node('a').text).toBe('xyxyefg')
    expect(getCaret(f.input())).toBe(3)
  })

  // @requirement PRODUCT.md §20.2.10
  it.each([
    { entry: 'i', first: 'xabc', replayed: 'xdef' },
    { entry: 'R', first: 'xbc', replayed: 'xef' },
  ])('keeps one copy and records it when $entry exceeds the repeat limit', async ({ entry, first, replayed }) => {
    const f = await fixture({ document: { roots: [node('a', 'abc'), node('b', 'def')] } })
    f.input().setSelectionRange(0, 0)

    for (const digit of '999999999999') f.press(digit)
    f.press(entry)
    if (entry === 'R') f.press('x')
    else {
      f.type('xabc')
      f.input().setSelectionRange(1, 1)
    }
    f.press('Escape')

    expect(f.node('a').text).toBe(first)
    expect(f.result.current.vimMode).toBe('normal')
    expect(getCaret(f.input())).toBe(0)

    f.press('u')
    expect(f.node('a').text).toBe('abc')
    act(() => f.store.selectNode('b', 0))
    f.input('b').setSelectionRange(0, 0)
    f.press('.')

    expect(f.node('b').text).toBe(replayed)
  })

  it('replays a completed change in another node', async () => {
    const f = await fixture({ document: { roots: [node('a', 'one two'), node('b', 'three four')] } })
    f.input().setSelectionRange(0, 0)

    f.press('c')
    f.press('w')
    f.type('X two')
    f.press('Escape')

    expect(f.node('a').text).toBe('X two')

    f.input('b').setSelectionRange(0, 0)

    act(() => f.store.selectNode('b', 0))
    f.press('.')

    expect(f.node('b').text).toBe('X four')
  })

  it('replays a completed substitute in another node', async () => {
    const f = await fixture({ document: { roots: [node('a', 'abc'), node('b', 'xyz')] } })
    f.input().setSelectionRange(0, 0)

    f.press('s')
    f.type('Qbc')
    f.press('Escape')

    expect(f.node('a').text).toBe('Qbc')

    f.input('b').setSelectionRange(0, 0)

    act(() => f.store.selectNode('b', 0))
    f.press('.')

    expect(f.node('b').text).toBe('Qyz')
  })

  it('replays a completed deletion-only Insert session in another node', async () => {
    const f = await fixture({ document: { roots: [node('a', 'abcd'), node('b', 'xyz')] } })
    f.input().setSelectionRange(1, 1)

    f.press('i')
    f.type('acd')
    f.press('Escape')

    expect(f.node('a').text).toBe('acd')

    f.input('b').setSelectionRange(0, 0)

    act(() => f.store.selectNode('b', 0))
    f.press('.')

    expect(f.node('b').text).toBe('yz')
  })

  it('keeps the previous repeatable change when a blur interrupts an Insert session', async () => {
    const f = await fixture({ document: { roots: [node('a', 'abcd')] } })
    f.input().setSelectionRange(0, 0)

    f.press('x')

    expect(f.node('a').text).toBe('bcd')

    f.press('i')
    f.type('Zbcd')
    act(() => f.bindings().onBlur())
    f.press('Escape')
    f.press('.')

    // The prior `x` repeats; the interrupted insert is not recorded.
    expect(f.node('a').text).toBe('Zbc')
  })

  it('does not capture an Escape delivered to a node other than the session origin', async () => {
    const f = await fixture({ document: { roots: [node('a', 'a'), node('b', 'b')] } })
    f.input('a').setSelectionRange(0, 0)

    f.press('i', {}, 'a')
    f.type('Xa', 'a')
    // The session's own input never blurs here, so the origin-node check is the only guard.
    f.input('b').setSelectionRange(0, 0)

    f.press('Escape', {}, 'b')
    f.press('.', {}, 'b')

    expect(f.node('a').text).toBe('Xa')
    expect(f.node('b').text).toBe('b')
  })

  it('does not record a plain Insert session ended by a shutdown flush', async () => {
    const f = await fixture({ document: { roots: [node('a', 'a')] } })

    f.press('i')
    f.type('aX')
    await act(async () => {
      await f.store.flushPersistence()
    })
    f.press('Escape')
    f.press('.')

    expect(f.node('a').text).toBe('aX')
  })

  it('edits content using existing links and defaults to no links for plain text', async () => {
    const text = 'https://example.test'
    const links = [{ start: 0, end: text.length, url: text }]
    const f = await fixture({ document: { roots: [{ ...node('node', text), links }] }, mode: 'insert' })
    const input = document.createElement('div')
    input.textContent = text

    act(() => f.bindings().onContentChange({ currentTarget: input } as never))

    expect(f.node()).toMatchObject({ text, links })

    input.textContent = 'x'

    act(() => f.bindings().onContentChange({ currentTarget: input } as never))

    expect(f.node().text).toBe('x')
    expect(f.node().links ?? []).toEqual([])
  })

  it('reuses a pending link draft while its text still matches the edited node', async () => {
    const original = 'see https://example.test',
      edited = 'see https//example.test'
    const links = [{ start: 4, end: original.length, url: original.slice(4) }]
    const f = await fixture({ document: { roots: [{ ...node('node', original), links }] }, mode: 'insert' })
    const input = document.createElement('div')
    input.textContent = edited

    act(() => f.bindings().onContentInput({ currentTarget: input } as never))

    expect(f.node().text).toBe(edited)
    expect(f.node().links ?? []).toEqual([])

    input.textContent = original

    act(() => f.bindings().onContentInput({ currentTarget: input } as never))

    expect(f.node()).toMatchObject({ text: original, links })
  })

  it('uses Cmd+click to request opening the edited link', async () => {
    const f = await fixture(),
      url = 'https://example.test'
    const input = document.createElement('div')
    input.innerHTML = `<a href="${url}">${url}</a>`
    const open = vi.spyOn(window, 'open').mockImplementation(() => null),
      preventDefault = vi.fn()
    const event = (metaKey: boolean) => ({ target: input.firstChild, currentTarget: input, metaKey, preventDefault })

    f.bindings().onClick(event(false) as never)

    expect(open).not.toHaveBeenCalled()

    f.bindings().onClick(event(true) as never)

    expect(open).toHaveBeenCalledWith(url, '_blank', 'noopener,noreferrer')
    expect(preventDefault).toHaveBeenCalledTimes(2)

    f.bindings().onClick({ ...event(true), target: document.createElement('a') } as never)
    f.bindings().onClick({ ...event(true), target: input } as never)

    expect(open).toHaveBeenCalledTimes(1)
  })

  it.each(['textarea', 'contenteditable'])(
    'ends the text session only for non-collapsed %s selections',
    async (kind) => {
      const f = await fixture({ mode: 'insert' })
      const input = kind === 'textarea' ? f.input() : document.createElement('div')
      if (kind === 'contenteditable') {
        input.textContent = 'hello'
        document.body.append(input)
      }
      const select = (start: number, end: number) => {
        if (input instanceof HTMLTextAreaElement) input.setSelectionRange(start, end)
        else {
          const range = document.createRange()
          range.setStart(input.firstChild!, start)
          range.setEnd(input.firstChild!, end)
          getSelection()!.removeAllRanges()
          getSelection()!.addRange(range)
        }
        act(() => f.bindings().onSelect({ currentTarget: input } as never))
      }

      f.type('helloX')
      select(1, 1)
      f.type('helloXY')
      act(() => f.store.undo())

      expect(f.node().text).toBe('hello')

      f.type('helloX')
      select(0, 2)
      f.type('helloXY')
      act(() => f.store.undo())

      expect(f.node().text).toBe('helloX')
    },
  )

  it('opens the native editor menu with the current selection and copies that text', async () => {
    const f = await fixture(),
      showEditorContextMenu = vi.fn(async () => 'copy' as const)
    window.treeApi = { showEditorContextMenu } as unknown as Window['treeApi']
    f.input().setSelectionRange(1, 4)
    const preventDefault = vi.fn()

    await act(async () => {
      f.bindings().onContextMenu({ currentTarget: f.input(), clientX: 10, clientY: 20, preventDefault } as never)
    })

    expect(preventDefault).toHaveBeenCalledOnce()
    expect(showEditorContextMenu).toHaveBeenCalledWith({
      x: 10,
      y: 20,
      canCut: true,
      canCopy: true,
      canPaste: true,
      canSelectAll: true,
    })
    expect(f.clipboard.written).toEqual({ text: 'ell', html: 'ell' })
  })

  it.each(['native', 'menu'])('commits pending Replace before %s Paste', async (path) => {
    const f = await fixture({ document: { roots: [node('node', 'abcd')] } })
    f.clipboard.current = { kind: 'text', text: '!' }
    f.input().setSelectionRange(2, 2)

    f.press('R')
    f.press('X')
    await act(async () => {
      if (path === 'native')
        f.bindings().onPaste({ currentTarget: f.input(), preventDefault: () => undefined } as never)
      else {
        window.treeApi = { showEditorContextMenu: async () => 'paste' } as unknown as Window['treeApi']
        f.bindings().onContextMenu({
          currentTarget: f.input(),
          clientX: 1,
          clientY: 2,
          preventDefault: () => undefined,
        } as never)
      }
    })

    expect(f.node().text).toBe('abX!d')
    expect(f.result.current.vimMode).toBe('normal')

    act(() => f.store.undo())

    expect(f.node().text).toBe('abXd')

    act(() => f.store.undo())

    expect(f.node().text).toBe('abcd')
  })

  it('keeps selection through right-click commit so context-menu Cut removes it', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcd')] } })
    window.treeApi = { showEditorContextMenu: async () => 'cut' } as unknown as Window['treeApi']
    f.input().setSelectionRange(2, 2)

    f.press('R')
    f.press('X')
    f.press('a', { metaKey: true })

    expect([f.input().selectionStart, f.input().selectionEnd]).toEqual([0, 4])

    act(() =>
      f.bindings().onMouseDown({ currentTarget: f.input(), button: 2, preventDefault: () => undefined } as never),
    )

    expect([f.input().selectionStart, f.input().selectionEnd]).toEqual([0, 4])

    await act(async () => {
      f.bindings().onContextMenu({
        currentTarget: f.input(),
        clientX: 1,
        clientY: 2,
        preventDefault: () => undefined,
      } as never)
    })

    expect(f.node().text).toBe('')
    expect(f.clipboard.written?.text).toBe('abXd')
    expect(f.result.current.vimMode).toBe('normal')
  })

  it('commits a pending Replace session exactly once when the store re-enters the finish path', async () => {
    const f = await fixture({ document: { roots: [node('node', 'ab')] } })
    f.input().setSelectionRange(2, 2)

    f.press('R')
    f.press('X')
    // A real store notification can synchronously blur while the first commit is on the stack.
    const unregister = f.store.subscribe(() => f.bindings().onBlur())

    f.press('Escape')
    unregister()

    expect(f.node().text).toBe('abX')
    expect(f.result.current.vimMode).toBe('normal')

    act(() => f.store.undo())

    expect(f.node().text).toBe('ab')

    act(() => f.store.undo())

    expect(f.node().text).toBe('ab')
  })

  it('reads the register written directly by the keyboard handler through the shared owner', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B'), node('c', 'C')] } })

    f.press('y')
    f.press('y')
    f.press('V')
    f.press('j')
    f.press('d')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['C'])

    f.press('p')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['C', 'A', 'B'])
  })

  it('uses the keyboard subtree register to replace a whole-node Visual range', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B'), node('c', 'C')] } })

    f.press('y')
    f.press('y')
    act(() => f.store.selectNode('b', 0))
    f.press('V')
    f.press('j')
    f.press('p')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A'])
    expect(f.node().id).not.toBe('a')
    expect(f.result.current.vimMode).toBe('normal')

    f.press('.')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A'])
  })

  it('exchanges the register on whole-node Visual p, keeps it on P, and applies the count to both', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B'), node('c', 'C')] } })

    f.press('y')
    f.press('y')
    act(() => f.store.selectNode('b', 0))
    f.press('V')
    f.press('2')
    f.press('p')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A', 'A', 'C'])
    expect(f.result.current.vimMode).toBe('normal')

    // The replaced `B` is now the register, so a Normal put inserts it after the first copy.
    f.press('p')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A', 'B', 'A', 'C'])

    // Both the put and the exchange were single undoable commands.
    act(() => f.store.undo())

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A', 'A', 'C'])

    act(() => f.store.undo())

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'B', 'C'])
  })

  it('keeps the incoming register on whole-node Visual P so it can replace repeatedly', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B'), node('c', 'C')] } })

    f.press('y')
    f.press('y')
    act(() => f.store.selectNode('b', 0))
    f.press('V')
    f.press('P')
    act(() => f.store.selectNode('c', 0))
    f.press('V')
    f.press('P')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A', 'A'])
  })

  it('repeats a counted whole-node Visual put with the same count', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B'), node('c', 'C')] } })

    f.press('y')
    f.press('y')
    act(() => f.store.selectNode('b', 0))
    f.press('V')
    f.press('2')
    f.press('P')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A', 'A', 'C'])

    f.press('.')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'A', 'A', 'A', 'C'])
  })

  it('captures structural and Replace sessions from a contenteditable input', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A')] } })

    f.press('o')
    const openedId = f.node().id
    const input = document.createElement('div')
    input.contentEditable = 'true'
    input.tabIndex = 0
    input.textContent = 'Opened'
    document.body.append(input)

    f.bindings(openedId).inputRef(input)
    act(() => f.bindings(openedId).onContentInput({ currentTarget: input } as never))
    setCaret(input, 6)
    const press = (key: string) =>
      act(() =>
        f.bindings().onKeyDown({
          currentTarget: input,
          key,
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          preventDefault: () => undefined,
        } as never),
      )

    press('Escape')
    press('.')

    expect(f.snapshot().document.roots.map((item) => item.text)).toEqual(['A', 'Opened', 'Opened'])

    const repeatedId = f.node().id

    f.bindings(repeatedId).inputRef(input)
    setCaret(input, 0)
    press('R')
    act(() => f.bindings().onCompositionStart({ currentTarget: input } as never))
    input.textContent = 'あOpened'

    act(() => f.bindings().onContentInput({ currentTarget: input } as never))
    setCaret(input, 1)
    act(() => f.bindings().onCompositionEnd({ currentTarget: input } as never))
    press('X')
    press('Escape')

    expect(f.node().text).toBe('あXpened')
    expect(f.result.current.vimMode).toBe('normal')
  })

  it('requests the native menu for a contenteditable selection and copies its linked text', async () => {
    const url = 'https://example.test'
    const f = await fixture({
      document: { roots: [{ ...node('node', url), links: [{ start: 0, end: url.length, url }] }] },
    })
    const input = document.createElement('div')
    input.contentEditable = 'true'
    input.textContent = url
    document.body.append(input)
    const range = document.createRange()

    range.selectNodeContents(input)
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(range)
    const showEditorContextMenu = vi.fn(async () => 'copy' as const)
    window.treeApi = { showEditorContextMenu } as unknown as Window['treeApi']

    await act(async () =>
      f
        .bindings()
        .onContextMenu({ currentTarget: input, clientX: 1, clientY: 2, preventDefault: () => undefined } as never),
    )

    expect(showEditorContextMenu).toHaveBeenCalledWith({
      x: 1,
      y: 2,
      canCut: true,
      canCopy: true,
      canPaste: true,
      canSelectAll: true,
    })
    expect(f.clipboard.written).toEqual({ text: url, html: `<a href="${url}">${url}</a>` })

    act(() => f.store.createSibling('after'))
    await act(async () => f.store.paste(f.node().id, 0))

    expect(f.node()).toMatchObject({ text: url, links: [{ start: 0, end: url.length, url }] })
  })

  it.each([0, 2])('preserves the expected native pointer behavior for button %s', async (button) => {
    const f = await fixture(),
      preventDefault = vi.fn()

    act(() => f.bindings().onMouseDown({ currentTarget: f.input(), button, preventDefault } as never))

    expect(preventDefault).toHaveBeenCalledTimes(button === 2 ? 1 : 0)
  })

  it('ignores focus intents for nodes that are not registered', async () => {
    const f = await fixture({ document: { roots: [node('a', 'A'), node('b', 'B')] } })
    const input = f.input('a')
    input.focus()

    act(() => f.store.selectNode('b', 0))
    await act(async () => {})

    expect(document.activeElement).toBe(input)
    expect(f.snapshot().location.selectedNodeId).toBe('b')
  })

  it.each(['insert', 'normal'] as const)('focuses registered inputs with the %s caret', async (mode) => {
    const f = await fixture({ mode }),
      input = f.input()

    act(() => f.store.selectNode('node', 3))
    await act(async () => {})

    expect(document.activeElement).toBe(input)
    expect([input.selectionStart, input.selectionEnd]).toEqual(mode === 'normal' ? [3, 4] : [3, 3])
  })

  it('collapses the Normal caret on an attached node at its terminal image position', async () => {
    const f = await fixture({ document: { roots: [image('hello')] } }),
      input = f.input()

    act(() => f.store.selectNode('node', 5))

    expect([input.selectionStart, input.selectionEnd]).toEqual([5, 5])
    expect(f.result.current.imageCaretNodeId).toBe('node')

    act(() => f.bindings().onFocus({ currentTarget: input } as never))

    expect([input.selectionStart, input.selectionEnd]).toEqual([5, 5])
  })

  it('clears an unfinished Vim operator on blur and composition start', async () => {
    const f = await fixture(),
      before = f.snapshot().document

    f.press('d')
    act(() => f.bindings().onBlur())
    f.press('d')

    expect(f.snapshot().document).toEqual(before)

    act(() => f.bindings().onCompositionStart({ currentTarget: f.input() } as never))
    f.press('d')

    expect(f.snapshot().document).toEqual(before)

    act(() => f.bindings().onCompositionEnd({ currentTarget: f.input() } as never))
    f.press('d')

    expect(f.snapshot().document).toEqual(before)
  })

  it('overwrites and appends in Replace mode, then commits one repeatable range edit', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcd')] } })
    f.input().setSelectionRange(2, 2)

    f.press('R')
    f.press('X')
    f.press('Y')
    f.press('Z')

    expect(f.input().value).toBe('abXYZ')
    expect(f.node().text).toBe('abcd')

    f.press('Backspace')

    expect(f.input().value).toBe('abXY')

    f.press('Escape')

    expect(f.node().text).toBe('abXY')
    expect(f.result.current.vimMode).toBe('normal')

    act(() => f.store.undo())

    expect(f.node().text).toBe('abcd')

    act(() => f.store.redo())
    f.input().setSelectionRange(0, 0)

    f.press('.')

    expect(f.node().text).toBe('XYXY')
  })

  it('resumes Replace mode after native text composition', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abcd')] } })
    f.input().setSelectionRange(2, 2)

    f.press('R')
    act(() => f.bindings().onCompositionStart({ currentTarget: f.input() } as never))
    f.type('abあcd')
    f.input().setSelectionRange(3, 3)

    act(() => f.bindings().onCompositionEnd({ currentTarget: f.input() } as never))
    f.press('X')
    f.press('Escape')

    expect(f.node().text).toBe('abあXd')
    expect(f.result.current.vimMode).toBe('normal')
  })

  it('keeps the native insertion end when composition consumes a typed Replace buffer', async () => {
    const f = await fixture({ document: { roots: [node('node', 'abc')] } })
    const input = f.input()
    input.setSelectionRange(3, 3)

    f.press('R')
    f.press('X')

    expect(getCaret(input)).toBe(4)

    act(() => f.bindings().onCompositionStart({ currentTarget: input } as never))

    expect(f.node().text).toBe('abcX')
    expect(f.result.current.vimMode).toBe('replace')
    expect(input.selectionStart).toBe(4)
    expect(input.selectionEnd).toBe(4)
  })

  it('registers a pending-edit finisher with the store and unregisters it on unmount', () => {
    const unregister = vi.fn()
    let finish: (() => boolean) | undefined
    const registerPendingEditFinisher = vi.fn((callback: () => boolean) => {
      finish = callback
      return unregister
    })
    const store = createEditorStoreDouble({ registerPendingEditFinisher })
    const { unmount } = renderHook(() =>
      useNodeInputBindings({ store, vimEnabled: true, onPreviewAttachment: () => undefined }),
    )

    expect(registerPendingEditFinisher).toHaveBeenCalledOnce()
    expect(finish).toBeTypeOf('function')

    unmount()

    expect(unregister).toHaveBeenCalledOnce()
  })

  it.each([false, true])('flushes a Replace session once, with typed content: %s', async (typed) => {
    const f = await fixture({ document: { roots: [node('node', 'abcd')] } })
    f.input().setSelectionRange(2, 2)

    f.press('R')
    if (typed) f.press('X')

    await act(async () => f.store.flushPersistence())

    expect(f.node().text).toBe(typed ? 'abXd' : 'abcd')
    expect(f.result.current.vimMode).toBe('normal')
    if (typed) {
      expect(f.input().value).toBe('abXd')
      expect(f.input().selectionStart).toBe(3)
    }
    if (typed) expect(f.saves.at(-1)).toMatchObject({ document: { roots: [{ text: 'abXd' }] } })

    const before = f.snapshot().document

    await act(async () => f.store.flushPersistence())

    expect(f.snapshot().document).toBe(before)

    if (typed) {
      act(() => f.store.undo())

      expect(f.node().text).toBe('abcd')
    }
  })

  it.each(['blur', 'pointer'])(
    'activates image caret when Replace commits at its terminal position through %s',
    async (path) => {
      const f = await fixture({ document: { roots: [image()] } })
      f.input().setSelectionRange(2, 2)

      f.press('R')
      f.press('X')
      act(() => {
        if (path === 'blur') f.bindings().onBlur()
        else f.bindings().onMouseDown({ currentTarget: f.input(), button: 0 } as never)
      })

      expect(f.node().text).toBe('abX')
      expect(f.result.current.imageCaretNodeId).toBe('node')
    },
  )
})
