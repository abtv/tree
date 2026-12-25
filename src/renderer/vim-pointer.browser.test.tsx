import { expect, it, vi } from 'vitest'
import { cdp, userEvent } from 'vitest/browser'
import { center, characterPoint, hold, path } from './test/drag-pointer'
import type { TreeNode } from '../domain/document'
import { nodeText } from './editor-dom'
import { HOLD_ACTIVATION_MS } from './node-drag'
import { editorAt, renderApp } from './test/browser-harness'
import { syntheticImage } from './test/synthetic-image'
import './test/desktop-layout'

// @requirement PRODUCT.md §20.2.6
// @requirement PRODUCT.md §20.2.20
// Electron retains native multi-click gestures, the drag hold threshold and the selected pixels.
const mode = () => document.querySelector('[aria-label="Vim mode"]')?.textContent?.trim()

function selectedText(editor: HTMLElement) {
  return editor instanceof HTMLTextAreaElement
    ? editor.value.slice(editor.selectionStart, editor.selectionEnd)
    : (document.getSelection()?.toString() ?? '')
}

function blockStart(editor: HTMLElement) {
  if (editor instanceof HTMLTextAreaElement) return editor.selectionStart
  const selection = document.getSelection()!.getRangeAt(0)
  const prefix = document.createRange()
  prefix.selectNodeContents(editor)
  prefix.setEnd(selection.startContainer, selection.startOffset)
  return prefix.toString().length
}

type Point = { x: number; y: number }

/** The pointer while its button is still down: it can move on, and Escape or a letter key can be pressed under it. */
type HeldPointer = { move: (to: Point) => Promise<void>; key: (name: string) => Promise<void> }

async function drag(
  from: Point,
  to: Point,
  steps = 4,
  clicks = 1,
  whileHeld?: (pointer: HeldPointer) => Promise<void>,
  shift = false,
) {
  // Vitest advances fake timers while userEvent.pointer is pending. On a busy
  // machine this can turn a text press into a held node drag. Drive Chromium
  // directly so its trusted input and frames run with the hold clock paused.
  const session = cdp()
  const frame = window.frameElement!.getBoundingClientRect()
  const point = ({ x, y }: Point) => ({
    x: frame.left + (x * frame.width) / innerWidth,
    y: frame.top + (y * frame.height) / innerHeight,
  })
  const start = point(from)
  const modifiers = shift ? 8 : 0
  const down = { button: 'left' as const, buttons: 1, force: 0.5, modifiers }
  await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...start })

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    // A multi-click drag holds its last press: the earlier clicks are complete presses at the start.
    for (let click = 1; click < clicks; click += 1) {
      await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...start, ...down, clickCount: click })
      await session.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        ...start,
        button: 'left',
        clickCount: click,
      })
    }
    await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...start, ...down, clickCount: clicks })
    let position = from
    const move = async (target: Point): Promise<void> => {
      for (const { coords } of path(position, target, steps)) {
        await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point(coords), ...down })
      }
      position = target
    }
    // The key goes through the same protocol as the pointer, so the hold clock stays paused for it.
    const key = async (name: string): Promise<void> => {
      const event =
        name === 'Escape'
          ? { key: name, code: name, windowsVirtualKeyCode: 27 }
          : { key: name, code: `Key${name.toUpperCase()}`, windowsVirtualKeyCode: name.toUpperCase().charCodeAt(0) }
      await session.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...event })
      await session.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
    }
    try {
      await move(to)
      await whileHeld?.({ move, key })
    } finally {
      await session.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        ...point(position),
        button: 'left',
        clickCount: clicks,
        modifiers,
      })
    }
    vi.advanceTimersByTime(0)
  } finally {
    vi.useRealTimers()
  }
}

/** A press that opens the native editor menu, answered with one command, or dismissed without one. */
async function openMenu({ x, y }: Point, press: 'secondary' | 'Ctrl', command: 'selectAll' | null, readingMs = 0) {
  // A native menu can keep the release while the user reads it.
  const showEditorContextMenu = vi.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, readingMs))
    return command
  })
  vi.stubGlobal('treeApi', { ...window.treeApi, showEditorContextMenu })
  const session = cdp()
  const frame = window.frameElement!.getBoundingClientRect()
  const event = {
    x: frame.left + (x * frame.width) / innerWidth,
    y: frame.top + (y * frame.height) / innerHeight,
    button: press === 'secondary' ? ('right' as const) : ('left' as const),
    modifiers: press === 'Ctrl' ? 2 : 0,
    clickCount: 1,
  }
  await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...event })
  // The desktop harness uses Apple shortcuts. Only macOS sends contextmenu for Ctrl+primary.
  if (press === 'Ctrl' && !navigator.platform.startsWith('Mac')) {
    document.elementFromPoint(x, y)!.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        ctrlKey: true,
        clientX: x,
        clientY: y,
      }),
    )
  }
  if (readingMs > 0) await showEditorContextMenu.mock.results[0]!.value
  await session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...event })
  await expect.poll(() => showEditorContextMenu, { interval: 10 }).toHaveBeenCalledOnce()
}

const note = (id: string, text: string): TreeNode => ({
  id,
  text,
  ...(text.endsWith(' https://ab')
    ? { links: [{ start: text.length - 10, end: text.length, url: 'https://ab' }] }
    : {}),
  children: [],
})
const sample = 'alpha beta gamma'

async function mount(text: string, peer?: TreeNode) {
  const first = note('first', text)
  const { container } = await renderApp({ vimEnabled: true, document: { roots: peer ? [first, peer] : [first] } })
  const editor = await editorAt(container, 1)
  await expect.element(editor).toHaveFocus()
  // The focus commit can precede the initial Normal block and the final font metrics.
  await document.fonts.ready
  await expect.poll(() => selectedText(editor), { interval: 10 }).toBe(text[0])
  return { editor, container }
}

for (const rich of [false, true]) {
  const kind = rich ? 'rich' : 'plain'
  // A link selects the rich editor without changing the offsets under the pointer.
  const content = (text: string) => (rich ? text + ' https://ab' : text)
  async function mountText(text = sample, peer?: TreeNode) {
    const { editor } = await mount(content(text), peer)
    expect(editor instanceof HTMLTextAreaElement).toBe(!rich)
    return { editor, at: characterPoint(editor) }
  }

  it(`places the Normal block and drag ends on the ${kind} characters under the pointer`, async () => {
    const { editor, at } = await mountText()

    // The right half of e still belongs to e. A small movement inside a character still clicks it.
    await drag(at(7, 0.8), at(7, 0.8))

    expect(mode()).toBe('NORMAL')
    expect(blockStart(editor)).toBe(7)
    expect(selectedText(editor)).toBe('e')

    await drag(at(9), at(9, 0.8))

    expect(mode()).toBe('NORMAL')
    expect(blockStart(editor)).toBe(9)

    for (const [from, to] of [
      [at(6, 0.8), at(9)],
      [at(9), at(6, 0.8)],
    ] as const) {
      await drag(from, to)

      expect(mode()).toBe('VISUAL')
      expect(selectedText(editor)).toBe('beta')
    }

    await userEvent.keyboard('h')

    expect(selectedText(editor)).toBe(' beta')
  })

  it(`keeps the Normal block where Escape left it while a cancelled ${kind} press is still held`, async () => {
    const { editor, at } = await mountText()

    // The drag from b past the middle of the last a of beta is following its selection when Escape arrives.
    await drag(at(6), at(9, 0.8), 4, 1, async (pointer) => {
      expect(mode()).toBe('VISUAL')
      expect(selectedText(editor)).toBe('beta')

      await pointer.key('Escape')

      expect(mode()).toBe('NORMAL')

      // The button is still down, so the native drag goes on extending a selection from the press.
      await pointer.move(at(13))

      await expect.poll(() => selectedText(editor), { interval: 10 }).toBe('a')
      expect(mode()).toBe('NORMAL')
      expect(blockStart(editor)).toBe(9)
    })

    expect(mode()).toBe('NORMAL')
    expect(selectedText(editor)).toBe('a')
    expect(blockStart(editor)).toBe(9)

    // Escape on a press that has not left its character keeps the block on that character.
    await drag(at(7, 0.8), at(7, 0.8), 4, 1, async (pointer) => {
      await pointer.key('Escape')
      await pointer.move(at(13))

      await expect.poll(() => selectedText(editor), { interval: 10 }).toBe('e')
      expect(mode()).toBe('NORMAL')
    })

    expect(mode()).toBe('NORMAL')
    expect(blockStart(editor)).toBe(7)

    await userEvent.keyboard('x')

    await expect
      .poll(() => (editor instanceof HTMLTextAreaElement ? editor.value : editor.textContent), { interval: 10 })
      .toBe(content('alpha bta gamma'))
  })

  it(`leaves the Normal block under the pointer when Escape cancels a ${kind} press held in whole-node Visual mode`, async () => {
    const { editor, at } = await mountText(sample, note('second', 'delta epsilon'))

    // The first press is on the focused node; the second is on the range's node the keyboard left, so
    // it moves the focus off the active end, which ends the mode and lets the drag select text.
    for (const [keys, from, to, character, offset, held] of [
      ['llV', at(6), at(8, 0.8), 't', 8, 'VISUAL NODE'],
      ['Vj', at(13), at(11), 'g', 11, 'VISUAL'],
    ] as const) {
      await userEvent.keyboard(keys)
      expect(mode()).toBe('VISUAL NODE')

      await drag(from, to, 4, 1, async (pointer) => {
        expect(mode()).toBe(held)

        await pointer.key('Escape')

        // The text the press selected goes with the mode, before the pointer moves again.
        expect(mode()).toBe('NORMAL')
        await expect.poll(() => selectedText(editor), { interval: 10 }).toBe(character)
        expect(document.activeElement).toBe(editor)
        expect(blockStart(editor)).toBe(offset)

        await pointer.move(at(15))

        await expect.poll(() => selectedText(editor), { interval: 10 }).toBe(character)
        expect(blockStart(editor)).toBe(offset)
      })

      expect(mode()).toBe('NORMAL')
      expect(selectedText(editor)).toBe(character)
      expect(blockStart(editor)).toBe(offset)
    }
  })

  it(`keeps what a key left while the ${kind} drag that key gave up is still held`, async () => {
    const { editor, at } = await mountText()

    // y leaves the Normal block on the first selected character, from a single press and from a
    // double-click that selects by word. The native drag would extend a selection from it.
    for (const [from, to, clicks, selected] of [
      [at(6), at(9, 0.8), 1, 'beta'],
      [at(7), at(12), 2, 'beta gamma'],
    ] as const) {
      await drag(from, to, 4, clicks, async (pointer) => {
        expect(mode()).toBe('VISUAL')
        expect(selectedText(editor)).toBe(selected)

        await pointer.key('y')

        expect(mode()).toBe('NORMAL')

        await pointer.move(at(15))

        await expect.poll(() => selectedText(editor), { interval: 10 }).toBe('b')
        expect(mode()).toBe('NORMAL')
        expect(blockStart(editor)).toBe(6)
      })

      expect(mode()).toBe('NORMAL')
      expect(selectedText(editor)).toBe('b')
      expect(blockStart(editor)).toBe(6)
    }

    // o keeps character Visual mode with the range its commands use.
    await drag(at(6), at(9, 0.8), 4, 1, async (pointer) => {
      await pointer.key('o')
      await pointer.move(at(13))

      await expect.poll(() => selectedText(editor), { interval: 10 }).toBe('beta')
      expect(mode()).toBe('VISUAL')
    })

    expect(mode()).toBe('VISUAL')
    expect(selectedText(editor)).toBe('beta')

    await userEvent.keyboard('{Escape}')

    // c leaves the Insert caret where the selection began. The native drag would move it to the pointer.
    await drag(at(6), at(9, 0.8), 4, 1, async (pointer) => {
      await pointer.key('c')

      expect(mode()).toBe('INSERT')

      await pointer.move(at(13))

      await expect.poll(() => blockStart(editor), { interval: 10 }).toBe(6)
      expect(selectedText(editor)).toBe('')
    })

    expect(mode()).toBe('INSERT')

    await userEvent.keyboard('XY{Escape}')

    await expect
      .poll(() => (editor instanceof HTMLTextAreaElement ? editor.value : editor.textContent), { interval: 10 })
      .toBe(content('alpha XY gamma'))
  })

  // @requirement PRODUCT.md §11
  it(`keeps the mode a key left on a still ${kind} press held past the node-drag hold`, async () => {
    const { editor, at } = await mountText()

    await drag(at(7, 0.8), at(7, 0.8), 4, 1, async (pointer) => {
      // v on the pressed character starts character Visual mode there.
      await pointer.key('v')

      expect(mode()).toBe('VISUAL')
      expect(selectedText(editor)).toBe('e')

      // The hold that turns a still press into a node drag passes, and the page renders twice.
      vi.advanceTimersByTime(HOLD_ACTIVATION_MS)
      await new Promise((resolve) => requestAnimationFrame(resolve))
      await new Promise((resolve) => requestAnimationFrame(resolve))

      expect(document.querySelector('.node-row-dragging')).toBeNull()
      expect(mode()).toBe('VISUAL')
      expect(selectedText(editor)).toBe('e')
      expect(document.activeElement).toBe(editor)
    })

    expect(mode()).toBe('VISUAL')
    expect(selectedText(editor)).toBe('e')
  })

  // @requirement PRODUCT.md §11
  it(`leaves the Normal block on the ${kind} character under a click held past the node-drag hold`, async () => {
    const { editor, at } = await mountText()

    // The right half of e still belongs to e. Escape cancels the drag that the hold began.
    for (const cancels of [false, true]) {
      await userEvent.keyboard('0')

      await drag(at(7, 0.8), at(7, 0.8), 4, 1, async (pointer) => {
        vi.advanceTimersByTime(HOLD_ACTIVATION_MS)
        await expect.poll(() => document.querySelector('.node-row-dragging'), { interval: 10 }).not.toBeNull()

        if (cancels) await pointer.key('Escape')
      })

      await expect.poll(() => selectedText(editor), { interval: 10 }).toBe('e')
      expect(mode()).toBe('NORMAL')
      expect(editor).toHaveFocus()
      expect(blockStart(editor)).toBe(7)
    }

    await userEvent.keyboard('x')

    await expect
      .poll(() => (editor instanceof HTMLTextAreaElement ? editor.value : editor.textContent), { interval: 10 })
      .toBe(content('alpha bta gamma'))
  })

  it(`leaves a caret under the pointer when a key gives up a ${kind} press held in whole-node Visual mode`, async () => {
    const { editor, at } = await mountText()
    await userEvent.keyboard('V')

    await drag(at(6), at(8, 0.8), 4, 1, async (pointer) => {
      expect(mode()).toBe('VISUAL NODE')

      // o keeps whole-node Visual mode, which shows a caret and no text selection.
      await pointer.key('o')

      expect(mode()).toBe('VISUAL NODE')
      await expect.poll(() => selectedText(editor), { interval: 10 }).toBe('')
      expect(blockStart(editor)).toBe(8)

      await pointer.move(at(13))

      await expect.poll(() => blockStart(editor), { interval: 10 }).toBe(8)
      expect(selectedText(editor)).toBe('')
    })

    // The key gave up the press, so its release is not the click that ends the mode.
    expect(mode()).toBe('VISUAL NODE')
    expect(blockStart(editor)).toBe(8)

    await userEvent.keyboard('{Escape}')

    expect(mode()).toBe('NORMAL')
    await expect.poll(() => selectedText(editor), { interval: 10 }).toBe('t')
    expect(blockStart(editor)).toBe(8)
  })

  it(`acts on the pressed ${kind} node when a key follows a press outside the whole-node range`, async () => {
    const { editor, at } = await mountText(sample, note('second', 'delta epsilon'))
    await userEvent.keyboard('jV')
    expect(mode()).toBe('VISUAL NODE')

    await drag(at(6), at(6, 0.8), 4, 1, async (pointer) => {
      // The press moved the focus out of the range, which ends the mode before the release.
      await expect.poll(mode, { interval: 10 }).toBe('NORMAL')
      expect(editor).toHaveFocus()
      expect(document.querySelectorAll('.node-row-visual-selected')).toHaveLength(0)

      await pointer.key('x')
    })

    expect(mode()).toBe('NORMAL')
    await expect
      .poll(() => (editor instanceof HTMLTextAreaElement ? editor.value : editor.textContent), { interval: 10 })
      .toBe(content('alpha eta gamma'))
    expect(blockStart(editor)).toBe(6)
    expect(document.querySelectorAll('.node-row')).toHaveLength(2)
  })

  // @requirement PRODUCT.md §13.2
  it.each(['secondary', 'Ctrl'] as const)(
    `runs the menu of a %s click on the ${kind} node under the pointer`,
    async (press) => {
      const { editor, container } = await mount(content(sample), note('second', content('delta epsilon')))
      const second = await editorAt(container, 2)
      const at = characterPoint(second)
      const texts = () => [editor, second].map(nodeText)
      await userEvent.keyboard('vl')
      expect(mode()).toBe('VISUAL')

      await openMenu(at(6), press, 'selectAll')

      await expect.poll(mode, { interval: 10 }).toBe('VISUAL')
      await expect.poll(() => selectedText(second), { interval: 10 }).toBe(content('delta epsilon'))
      expect(second).toHaveFocus()

      await userEvent.keyboard('d')

      await expect.poll(texts, { interval: 10 }).toEqual([content(sample), ''])
      expect(mode()).toBe('NORMAL')
    },
  )

  // @requirement PRODUCT.md §13.2
  it.each(['secondary', 'Ctrl'] as const)(
    `leaves the caret under a %s click on a ${kind} node whose menu is dismissed`,
    async (press) => {
      const { container } = await mount(content(sample), note('second', content('delta epsilon')))
      const second = await editorAt(container, 2)
      const at = characterPoint(second)
      const expectBlock = async (offset: number) => {
        await expect.poll(mode, { interval: 10 }).toBe('NORMAL')
        await expect.poll(() => selectedText(second), { interval: 10 }).toHaveLength(1)
        expect(second).toHaveFocus()
        expect(blockStart(second)).toBe(offset)
        expect(document.querySelectorAll('.node-row-visual-selected')).toHaveLength(0)
      }

      // The right half of a character still belongs to it.
      for (const [index, keys] of ['', 'vl', 'V'].entries()) {
        await userEvent.keyboard('{Escape}gg' + keys)

        await openMenu(at(6 + index, 0.8), press, null)

        await expectBlock(6 + index)
      }

      await openMenu(at(2, 0.8), press, null)

      await expectBlock(2)

      await userEvent.keyboard('vl')
      await openMenu(at(3), press, null)

      expect(mode()).toBe('VISUAL')
      expect(selectedText(second)).toBe('lt')

      await openMenu(at(8, 0.8), press, null)

      await expectBlock(8)

      // The menu stays open past the node-drag hold.
      await userEvent.keyboard('vl')
      await openMenu(at(9), press, null, 300)

      expect(mode()).toBe('VISUAL')
      expect(selectedText(second)).toBe('si')
      expect(second).toHaveFocus()

      await userEvent.keyboard('{Escape}ggi')
      await openMenu(at(6), press, null)

      expect(mode()).toBe('INSERT')
      expect(second).toHaveFocus()

      await userEvent.keyboard('X')

      await expect.poll(() => nodeText(second), { interval: 10 }).toBe(content('delta Xepsilon'))
    },
  )

  const menuClicks = ['secondary', 'Ctrl'] as const
  const focusCases = rich ? ['native', 'start'] : ['native']
  it.each(menuClicks.flatMap((press) => focusCases.map((focus) => ({ press, focus }))))(
    `leaves the caret under a $press click on a ${kind} node during a composition elsewhere ($focus selection)`,
    async ({ press, focus }) => {
      const { editor, container } = await mount(sample, note('second', content('delta epsilon')))
      const second = await editorAt(container, 2)
      await userEvent.keyboard('wve')
      await cdp().send('Input.imeSetComposition', { text: '´', selectionStart: 1, selectionEnd: 1 })
      await expect.poll(() => nodeText(editor)).toBe('alpha ´ gamma')

      // Reproduce a rich editor receiving focus with a temporary caret at the start.
      if (focus === 'start')
        second.addEventListener('focus', () => document.getSelection()!.collapse(second, 0), { once: true })

      await openMenu(characterPoint(second)(6, 0.8), press, null)

      await expect.poll(() => selectedText(second), { interval: 10 }).toBe('e')
      expect(second).toHaveFocus()
      expect(blockStart(second)).toBe(6)
      expect(mode()).toBe('NORMAL')

      await userEvent.keyboard('x')

      await expect.poll(() => nodeText(second), { interval: 10 }).toBe(content('delta psilon'))
    },
  )

  it(`places the Normal block on the last character of a wrapped ${kind} line clicked past its end`, async () => {
    const words = Array.from({ length: 40 }, (_, i) => 'word' + i).join(' ')
    const text = 'note ' + words
    const { editor, at } = await mountText(text)
    const secondLine = Array.from(text).findIndex((_, offset) => at(offset).y > at(0).y + 1)
    expect(secondLine).toBeGreaterThan(0)

    await userEvent.pointer({
      coords: { x: editor.getBoundingClientRect().right - 3, y: at(0).y },
      keys: '[MouseLeft]',
    })

    expect(mode()).toBe('NORMAL')
    expect(blockStart(editor)).toBe(secondLine - 1)
  })

  it(`selects to the end of the ${kind} text when a drag leaves the node below it, and clicks by character from whole-node Visual`, async () => {
    const { editor, at } = await mountText(sample, note('second', 'delta epsilon'))

    // The pointer finishes to the left of the press, but below the node.
    await drag(at(6), { x: at(2).x, y: editor.getBoundingClientRect().bottom + 8 }, 6)

    expect(mode()).toBe('VISUAL')
    expect(editor).toHaveFocus()
    expect(selectedText(editor)).toBe(content(sample).slice(6))

    await userEvent.keyboard('{Escape}V')
    expect(mode()).toBe('VISUAL NODE')

    await userEvent.pointer({ coords: at(7, 0.8), keys: '[MouseLeft]' })

    expect(mode()).toBe('NORMAL')
    expect(blockStart(editor)).toBe(7)
  })

  it(`anchors a drag that begins in another ${kind} node at the press`, async () => {
    const url = 'https://example.test'
    // An address as the last word makes the node a rich editor (PRODUCT §13).
    const text = 'delta epsilon zeta ' + (rich ? url : 'eta')
    const { editor, container } = await mount(sample, {
      ...note('second', text),
      ...(rich ? { links: [{ start: text.length - url.length, end: text.length, url }] } : {}),
    })
    const second = await editorAt(container, 2)
    expect(second instanceof HTMLTextAreaElement).toBe(!rich)
    const at = characterPoint(second)

    await drag(at(12), at(6), 8)

    expect(second).toHaveFocus()
    expect(mode()).toBe('VISUAL')
    expect(selectedText(second)).toBe('epsilon')

    await userEvent.keyboard('h')

    expect(selectedText(second)).toBe(' epsilon')

    await userEvent.pointer({ coords: characterPoint(editor)(6), keys: '[MouseLeft]' })

    expect(editor).toHaveFocus()
    expect(mode()).toBe('NORMAL')
    expect(blockStart(editor)).toBe(6)

    await userEvent.keyboard('vl')
    expect(mode()).toBe('VISUAL')

    await drag(at(6), at(12), 8)

    expect(second).toHaveFocus()
    expect(mode()).toBe('VISUAL')
    expect(selectedText(second)).toBe('epsilon')
  })

  it.each([
    { name: 'drag', from: 7, to: 36 },
    { name: 'click', from: 36, to: 36 },
  ])(`extends the selection of the focused ${kind} node with a Shift $name on another node`, async ({ from, to }) => {
    // The second node is longer, so every Chromium host reaches the end of the first one.
    const { editor, container } = await mount(content(sample), note('second', sample + ' delta epsilon zeta eta'))
    const at = characterPoint(await editorAt(container, 2))
    await userEvent.pointer({ coords: characterPoint(editor)(6), keys: '[MouseLeft]' })

    await drag(at(from), at(to), 4, 1, undefined, true)

    expect(editor).toHaveFocus()
    expect(mode()).toBe('VISUAL')
    const extended = content(sample).slice(6)
    expect(selectedText(editor)).toBe(extended)

    await userEvent.keyboard('h')

    expect(selectedText(editor)).toBe(extended.slice(0, -1))

    await userEvent.keyboard('0d')

    // The anchor is the character that had the caret before the press.
    expect(mode()).toBe('NORMAL')
    expect(nodeText(editor)).toBe(content(sample).slice(7))
  })

  it(`extends the ${kind} selection backward with a Shift click on the start of the node above`, async () => {
    const { container } = await mount(content(sample), note('second', content(sample)))
    const editor = await editorAt(container, 2)
    await userEvent.pointer({ coords: characterPoint(editor)(6), keys: '[MouseLeft]' })
    const start = characterPoint(await editorAt(container, 1))(0)

    await drag(start, start, 1, 1, undefined, true)

    expect(editor).toHaveFocus()
    expect(mode()).toBe('VISUAL')
    expect(selectedText(editor).startsWith('alpha ')).toBe(true)

    await userEvent.keyboard('l')

    expect(selectedText(editor).startsWith('lpha ')).toBe(true)
  })

  it.each([
    { name: 'an empty node', start: '', image: false, keys: '', from: 1, to: 2 },
    { name: 'an image', start: '', image: true, keys: '', from: 1, to: 2 },
    { name: 'an image after text', start: sample, image: true, keys: '$l', from: 1, to: 2 },
    { name: 'whole-node Visual mode', start: content(sample), image: false, keys: 'Vj', from: 2, to: 1 },
  ])(`puts the block on the pressed ${kind} character after a Shift click from $name`, async (test) => {
    if (test.image) {
      const image = await syntheticImage()
      vi.stubGlobal('treeApi', { ...window.treeApi, readAttachment: async () => image })
    }
    const first: TreeNode = {
      ...note('first', test.start),
      ...(test.image ? { attachment: { id: 'image', mimeType: 'image/png' } } : {}),
    }
    const { container } = await renderApp({
      vimEnabled: true,
      document: { roots: [first, note('second', content(sample))] },
    })
    await expect.element(await editorAt(container, 1)).toHaveFocus()
    await document.fonts.ready
    if (test.image) await expect.poll(() => container.querySelector('img')?.naturalWidth).toBe(200)
    if (test.keys !== '') await userEvent.keyboard(test.keys)
    const focused = await editorAt(container, test.from)
    await expect.element(focused).toHaveFocus()
    expect(focused.classList.contains('node-input-image-caret')).toBe(test.image)
    const editor = await editorAt(container, test.to)
    const pressed = characterPoint(editor)(9)

    await drag(pressed, pressed, 1, 1, undefined, true)

    expect(editor).toHaveFocus()
    expect(mode()).toBe('NORMAL')
    expect(selectedText(editor)).toHaveLength(1)
    expect(blockStart(editor)).toBe(9)
  })

  it(`selects the first ${kind} character with a Shift click above the block on it`, async () => {
    const { container } = await mount(content(sample), note('second', content(sample)))
    const second = await editorAt(container, 2)
    await userEvent.pointer({ coords: characterPoint(second)(0), keys: '[MouseLeft]' })
    expect(second).toHaveFocus()
    expect(blockStart(second)).toBe(0)
    expect(selectedText(second)).toBe('a')
    const pressed = characterPoint(await editorAt(container, 1))(9)

    await drag(pressed, pressed, 1, 1, undefined, true)

    expect(second).toHaveFocus()
    expect(mode()).toBe('VISUAL')
    expect(selectedText(second)).toBe('a')
  })

  // @requirement PRODUCT.md §20.2.8
  it.each([
    { name: 'canceled', cancels: true },
    { name: 'dropped in place', cancels: false },
  ])(`keeps the Normal block of the focused ${kind} node during a Shift node drag $name`, async ({ cancels }) => {
    const { editor, container } = await mount(content(sample), note('second', content(sample)))
    const at = characterPoint(await editorAt(container, 2))
    const own = characterPoint(editor)
    await userEvent.pointer({ coords: own(6), keys: '[MouseLeft]' })
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))

    await drag(
      at(9),
      at(9),
      1,
      1,
      async (pointer) => {
        await expect.poll(mode, { interval: 10 }).toBe('VISUAL')
        vi.advanceTimersByTime(HOLD_ACTIVATION_MS)
        await expect.poll(() => container.querySelector('.node-row-dragging'), { interval: 10 }).not.toBeNull()

        // The pointer passes over the text of both nodes and returns to the row it dragged.
        for (const target of [at(14), own(12), own(2), at(9)]) {
          await pointer.move(target)
          await frame()
          await frame()
          expect.soft(mode()).toBe('NORMAL')
          expect.soft(selectedText(editor)).toHaveLength(1)
        }
        if (cancels) {
          await pointer.key('Escape')
          await pointer.move(own(12))
          await frame()
          await pointer.move(at(9))
        }
      },
      true,
    )
    await frame()
    await frame()

    expect(container.querySelector('.node-row-dragging')).toBeNull()
    expect(editor).toHaveFocus()
    expect(mode()).toBe('NORMAL')
    expect(selectedText(editor)).toHaveLength(1)
  })
}

// A save failure locks editing (PRODUCT.md §16.2). A locked rich field is not editable, so the native drag selects
// text outside it; an editable field keeps the native selection inside itself.
it.each([
  ['single press', 1, 6],
  ['double-click', 2, 7],
])('keeps the Visual selection of a %s drag that leaves a locked rich node inside it', async (_kind, clicks, press) => {
  const text = sample + ' https://ab'
  const { container, store } = await renderApp({
    vimEnabled: true,
    document: { roots: [note('first', text), note('second', 'delta epsilon')] },
    services: {
      save: async () => {
        throw new Error('Synthetic save failure')
      },
    },
  })
  const editor = await editorAt(container, 1)
  await expect.element(editor).toHaveFocus()
  await document.fonts.ready
  await expect.poll(() => selectedText(editor), { interval: 10 }).toBe(text[0])
  for (const edit of ['delta one', 'delta two', 'delta three']) {
    store.editText('second', edit)
    await store.flushPersistence().catch(() => undefined)
  }
  await expect.poll(() => store.getSnapshot()).toMatchObject({ persistenceLocked: true })
  await expect.poll(() => editor.isContentEditable).toBe(false)
  const at = characterPoint(editor)
  const second = await editorAt(container, 2)

  // The pointer finishes inside the text of the node below.
  await drag(at(press), center(second, 40), 6, clicks)

  const selection = document.getSelection()!

  expect(mode()).toBe('VISUAL')
  expect(editor).toHaveFocus()
  expect(editor.contains(selection.anchorNode) && editor.contains(selection.focusNode)).toBe(true)
  expect(selection.toString()).toBe(text.slice(6))
})

// @requirement PRODUCT.md §20.2.4
// @requirement PRODUCT.md §20.2.8
it('rests on a character after a row drag that ends a backward selection before an image', async () => {
  const { container, node } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ ...note('image', 'text'), attachment: { id: 'image', mimeType: 'image/png' } }] },
  })
  const editor = await editorAt(container, 1)
  await expect.element(editor).toHaveFocus()
  await document.fonts.ready
  await expect.poll(() => selectedText(editor), { interval: 10 }).toBe('t')
  const at = characterPoint(editor)
  await drag(at(3), at(1))
  expect(mode()).toBe('VISUAL')
  expect(selectedText(editor)).toBe('ext')

  await hold(container.querySelector<HTMLElement>('.node-row')!, 2)
  await userEvent.keyboard('{Escape}')
  await userEvent.pointer('[/MouseLeft]')

  await expect.poll(mode).toBe('NORMAL')
  await expect.poll(() => [blockStart(editor), selectedText(editor)]).toEqual([3, 't'])

  await userEvent.keyboard('x')

  await expect.poll(() => node().text).toBe('tex')
})

it('places the Normal block by character on lines separated by hard line breaks', async () => {
  const { editor } = await mount('alpha\n\nbeta gamma')
  const at = characterPoint(editor)

  await userEvent.pointer({ coords: { x: editor.getBoundingClientRect().right - 3, y: at(0).y }, keys: '[MouseLeft]' })

  expect(mode()).toBe('NORMAL')
  expect(blockStart(editor)).toBe(4)

  await userEvent.pointer({ coords: { x: at(0).x, y: at(6).y + 2 }, keys: '[MouseLeft]' })

  expect(blockStart(editor)).toBe(6)

  await userEvent.pointer({ coords: at(8, 0.8), keys: '[MouseLeft]' })

  expect(blockStart(editor)).toBe(8)
})
