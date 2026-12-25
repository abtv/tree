// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { nodeLinks, type TreeNode } from '../domain/document'
import { setCaret } from './editor-dom'
import { EditorComposition } from './editor-composition'
import { createTextEditHandlers } from './node-input-text-handlers'
import { createRealStoreHarness } from './test/real-store-harness'
import { createVimCommandState } from './vim-command-state'

afterEach(() => document.body.replaceChildren())

const url = 'https://example.test'

function textarea(text: string, cursor = text.length) {
  const input = document.createElement('textarea')
  input.value = text
  document.body.append(input)
  input.setSelectionRange(cursor, cursor)
  return input
}

function richInput(text: string, cursor = text.length) {
  const input = document.createElement('div')
  input.contentEditable = 'true'
  input.textContent = text
  document.body.append(input)
  setCaret(input, cursor)
  return input
}

async function fixture(text = 'hello') {
  const node: TreeNode = { id: 'node', text, children: [] }
  const harness = await createRealStoreHarness({ document: { roots: [node] } })
  const deps = {
    store: harness.store,
    composition: new EditorComposition(),
    schedulePendingCaret: vi.fn(),
    requestProjectionCommit: vi.fn(),
    commandState: createVimCommandState(),
    onCompositionFinished: vi.fn(),
  } satisfies Parameters<typeof createTextEditHandlers>[0]
  return { ...harness, deps, handlers: () => createTextEditHandlers(deps, harness.node()) }
}

describe('rich composition caret', () => {
  it('consumes the committed caret without queuing another one for an unchanged input event', async () => {
    const f = await fixture('2026-10-14 ')
    const input = richInput('2026-10-14 composed', 18)
    f.deps.composition.start(input, '2026-10-14 ')

    f.handlers().onContentInput({ currentTarget: input, nativeEvent: { isComposing: true } } as never)

    expect(f.node().text).toBe('2026-10-14 composed')
    expect(f.deps.schedulePendingCaret).not.toHaveBeenCalled()

    f.handlers().onCompositionEnd({ currentTarget: input } as never)

    expect(f.deps.schedulePendingCaret).toHaveBeenCalledWith({ nodeId: 'node', input, cursor: 18 })
    expect(f.deps.requestProjectionCommit).toHaveBeenCalledOnce()

    f.handlers().onContentInput({ currentTarget: input, nativeEvent: { isComposing: false } } as never)

    expect(f.deps.schedulePendingCaret).toHaveBeenCalledOnce()
  })
})

it.each(['owned', 'native'] as const)('leaves the selection to a rich %s composition', async (source) => {
  const f = await fixture()
  const input = richInput('hello!')
  if (source === 'owned') f.deps.composition.start(input, 'hello')

  f.handlers().onContentInput({ currentTarget: input, nativeEvent: { isComposing: source === 'native' } } as never)

  expect(f.node().text).toBe('hello!')
  expect(f.deps.schedulePendingCaret).not.toHaveBeenCalled()
})

describe('textarea text edits', () => {
  it('keeps incomplete URLs as plain text without scheduling a caret', async () => {
    const f = await fixture('http:')

    f.handlers().onTextChange({ currentTarget: textarea('http:/') } as never)

    expect(f.node().text).toBe('http:/')
    expect(nodeLinks(f.node())).toEqual([])
    expect(f.deps.schedulePendingCaret).not.toHaveBeenCalled()
  })

  // A scheme without a host is no address yet, so its node is still a text area.
  it('recognizes a completed URL and schedules refocus before the editor replacement', async () => {
    const f = await fixture('https://')
    const input = textarea(url, 5)
    f.deps.schedulePendingCaret.mockImplementation(() => {
      expect(f.node().text).toBe('https://')
    })

    f.handlers().onTextChange({ currentTarget: input, nativeEvent: { isComposing: false } } as never)

    expect(f.node().text).toBe(url)
    expect(nodeLinks(f.node())).toEqual([{ start: 0, end: url.length, url }])
    expect(f.deps.schedulePendingCaret).toHaveBeenCalledExactlyOnceWith({ nodeId: 'node', cursor: 5, refocus: true })
  })

  // @requirement PRODUCT.md §13
  it('schedules refocus when whitespace separates an address from the characters before it', async () => {
    const f = await fixture(`x${url}`)

    f.handlers().onTextChange({
      currentTarget: textarea(`x ${url}`, 2),
      nativeEvent: { isComposing: false },
    } as never)

    expect(f.node().text).toBe(`x ${url}`)
    expect(f.deps.schedulePendingCaret).toHaveBeenCalledExactlyOnceWith({ nodeId: 'node', cursor: 2, refocus: true })
  })

  // @requirement PRODUCT.md §13
  it('schedules nothing while an address stays joined to other characters', async () => {
    const f = await fixture(`(${url})`)

    f.handlers().onTextChange({
      currentTarget: textarea(`(${url})!`),
      nativeEvent: { isComposing: false },
    } as never)

    expect(f.node().text).toBe(`(${url})!`)
    expect(f.deps.schedulePendingCaret).not.toHaveBeenCalled()
  })

  // The store has the address at once; only the replacement of the text area waits (`NodeInput`).
  it.each(['owned', 'native'] as const)('schedules no editor replacement during %s composition', async (source) => {
    const f = await fixture('https://')
    const input = textarea(url)
    const handlers = f.handlers()
    if (source === 'owned') f.deps.composition.start(input, 'https://')

    handlers.onTextChange({ currentTarget: input, nativeEvent: { isComposing: source === 'native' } } as never)

    expect(f.node().text).toBe(url)
    expect(f.deps.schedulePendingCaret).not.toHaveBeenCalled()
  })
})

// @requirement PRODUCT.md §13
describe.each(['onContentInput', 'onContentChange'] as const)('%s of a rich editor', (handler) => {
  it('stores the text, whose hyperlinks follow each edit', async () => {
    const original = `see ${url}`
    const link = { start: 4, end: original.length, url }
    const f = await fixture(original)
    const input = richInput(original, 3)

    f.handlers()[handler]({ currentTarget: input } as never)

    expect(f.node().text).toBe(original)
    expect(nodeLinks(f.node())).toEqual([link])
    expect(f.deps.schedulePendingCaret).not.toHaveBeenCalled()

    input.textContent = 'see https//example.test'

    setCaret(input, 3)
    f.handlers()[handler]({ currentTarget: input } as never)

    expect(f.node().text).toBe('see https//example.test')
    expect(nodeLinks(f.node())).toEqual([])

    input.textContent = original

    setCaret(input, 3)
    f.handlers()[handler]({ currentTarget: input } as never)

    expect(f.node().text).toBe(original)
    expect(nodeLinks(f.node())).toEqual([link])
    if (handler === 'onContentInput') {
      expect(f.deps.schedulePendingCaret).toHaveBeenLastCalledWith({ nodeId: 'node', input, cursor: 3 })
    } else {
      expect(f.deps.schedulePendingCaret).not.toHaveBeenCalled()
    }
  })

  it('takes the text of drawn anchors without their addresses', async () => {
    const f = await fixture('plain')
    const input = richInput('')
    input.innerHTML = `see <a href="https://other.example">${url}</a>!`

    f.handlers()[handler]({ currentTarget: input } as never)

    // The hyperlink is the word of the text, which here includes the mark typed after the anchor.
    expect(f.node().text).toBe(`see ${url}!`)
    expect(nodeLinks(f.node())).toEqual([{ start: 4, end: 5 + url.length, url: `${url}!` }])
  })
})

it('treats a missing content-change text value as empty', async () => {
  const f = await fixture()

  f.handlers().onContentChange({ currentTarget: { textContent: null } } as never)

  expect(f.node().text).toBe('')
})

describe('composition transitions', () => {
  it.each(['textarea', 'rich'] as const)(
    'clears pending commands and starts composition in a %s editor',
    async (kind) => {
      const f = await fixture()
      const input = kind === 'textarea' ? textarea('hello') : richInput('hello')
      f.deps.commandState.pending = { operator: 'd' }

      f.handlers().onCompositionStart({ currentTarget: input } as never)

      expect(f.deps.commandState.pending).toBeUndefined()
      expect(f.deps.composition.owns(input)).toBe(true)
      expect(f.deps.composition.initialText(input)).toBe('hello')
    },
  )

  it('reports a composition that left the text unchanged', async () => {
    const f = await fixture()
    const input = textarea('hello')
    f.deps.composition.start(input, 'hello')

    f.handlers().onCompositionEnd({ currentTarget: input } as never)

    expect(f.deps.onCompositionFinished).toHaveBeenCalledExactlyOnceWith('node', input, false)
  })

  it.each(['textarea', 'rich'] as const)('ends composition in a %s editor', async (kind) => {
    const f = await fixture()
    const input = kind === 'textarea' ? textarea('composed', 4) : richInput('composed', 4)
    f.deps.composition.start(input, 'hello')

    f.handlers().onCompositionEnd({ currentTarget: input } as never)

    expect(f.deps.composition.owns(input)).toBe(false)
    expect(f.deps.onCompositionFinished).toHaveBeenCalledExactlyOnceWith('node', input, true)
    // A textarea keeps its own caret; only the rich editor projects one after composition.
    expect(f.deps.schedulePendingCaret).toHaveBeenCalledTimes(kind === 'rich' ? 1 : 0)
  })
})
