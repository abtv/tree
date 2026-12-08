// @editing-modes: vim
import type { Locator, Page } from '@playwright/test'
import { caretGeometry } from './caret-line-geometry'
import { characterBoxes, doubleClickDragText, dragText, textX } from './text-pointer'
import {
  agendaDay,
  clickApplicationMenuItem,
  dragSelectText,
  expect,
  launchTree as launchTreeBase,
  lockSystemClipboard,
  node,
  nodeTexts,
  parent,
  pressShifted,
  seedDocument,
  setAgendaToday,
  setCursor,
  setMainWindowBounds,
  sharedApplicationAdopted,
  showView,
  test,
  typeInto,
  writeClipboardText,
} from './fixtures'
import { macOSSnapshot } from './macos-snapshot'

const launchTree = (userDataDir: string) => launchTreeBase(userDataDir, { initialMode: 'normal' })

/** The visible rows' text, indented by two spaces per level below the shallowest visible row. */
const outline = (window: Page): Promise<string[]> =>
  window.locator('.node-row').evaluateAll((rows) => {
    const depths = rows.map((row) => Number((row as HTMLElement).dataset.depth))
    const base = Math.min(...depths)
    return rows.map((row, index) => {
      const input = row.querySelector('[aria-label^="Node "]')
      const text = input instanceof HTMLTextAreaElement ? input.value : (input?.textContent ?? '')
      return `${'  '.repeat(depths[index]! - base)}${text}`
    })
  })

const selectionColors = (field: ReturnType<typeof node>) =>
  field.evaluate((element) => {
    const style = element.ownerDocument.defaultView?.getComputedStyle(element, '::selection')
    return { background: style?.backgroundColor, color: style?.color }
  })

const caretOffset = (field: ReturnType<typeof node>) =>
  field.evaluate((element) => {
    if (element instanceof HTMLTextAreaElement) return element.selectionStart
    const selection = window.getSelection()
    if (selection === null || selection.rangeCount === 0) return -1
    const prefix = document.createRange()
    prefix.selectNodeContents(element)
    prefix.setEnd(selection.getRangeAt(0).startContainer, selection.getRangeAt(0).startOffset)
    return prefix.toString().length
  })

const selectedText = (field: ReturnType<typeof node>) =>
  field.evaluate((element) =>
    element instanceof HTMLTextAreaElement
      ? element.value.slice(element.selectionStart, element.selectionEnd)
      : (window.getSelection()?.toString() ?? ''),
  )

test.describe('Vim editing: navigation and Visual modes', () => {
  test.use({ sharedApplicationReset: sharedApplicationAdopted() })

  for (const rich of [false, true]) {
    test(
      `extends character Visual across wrapped ${rich ? 'rich' : 'plain'} lines without leaving the node`,
      {
        tag: ['@linux', '@render'],
      },
      async ({ userDataDir }) => {
        const base = 'A synthetic note with enough words to wrap over several visible lines. '.repeat(30)
        const url = 'https://example.test'
        const text = base + url
        seedDocument(userDataDir, {
          document: {
            roots: [
              {
                id: 'wrapped',
                text,
                children: [],
                ...(rich ? { links: [{ start: base.length, end: text.length, url }] } : {}),
              },
              { id: 'next', text: 'Unselected neighbor', children: [] },
            ],
          },
          location: { currentParentId: null, selectedNodeId: 'wrapped' },
        })
        const { app, window } = await launchTree(userDataDir)
        await setMainWindowBounds(app, { width: 640, height: 640 })
        const first = node(window, 1)
        await first.focus()
        await setCursor(first, 4)
        await window.keyboard.press('j')
        const secondLine = await caretOffset(first)
        await window.keyboard.press('k')
        await window.keyboard.press('v')
        await window.keyboard.press('j')

        await expect.poll(() => selectedText(first)).toBe(text.slice(4, secondLine + 1))
        await window.keyboard.press('k')

        await expect.poll(() => selectedText(first)).toBe(text.slice(4, 5))
        await window.keyboard.press('2')
        await window.keyboard.press('j')

        expect((await selectedText(first)).length).toBeGreaterThan(secondLine - 3)
        await window.keyboard.press('o')
        await window.keyboard.press('j')

        await expect.poll(() => caretOffset(first)).toBe(secondLine)
        await window.keyboard.press('Escape')

        await expect.poll(() => caretOffset(first)).toBe(secondLine)
        await window.keyboard.press('v')
        await window.keyboard.press('9')
        await window.keyboard.press('J')
        const clamped = await selectedText(first)
        await window.keyboard.press('j')

        await expect(first).toBeFocused()
        expect(await selectedText(first)).toBe(clamped)
        await expect
          .poll(() => window.locator('.scroll-viewport').evaluate((element) => element.scrollTop))
          .toBeGreaterThan(0)
        await window.keyboard.press('9')
        await window.keyboard.press('K')
        const top = await selectedText(first)
        await window.keyboard.press('k')

        expect(await selectedText(first)).toBe(top)
        await expect(first).toBeFocused()
        await expect.poll(() => window.locator('.scroll-viewport').evaluate((element) => element.scrollTop)).toBe(0)
        await expect(node(window, 2)).toHaveValue('Unselected neighbor')
      },
    )
  }

  // @requirement PRODUCT.md §2.1
  // @requirement PRODUCT.md §20.2.20
  test('keeps the Visual selection visible on the tinted active line', { tag: '@render' }, async ({ userDataDir }) => {
    const text = 'A synthetic note with enough words to wrap over several visible lines. '.repeat(3)
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'wrapped', text, children: [] },
          { id: 'next', text: 'Neighbor', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'wrapped' },
    })
    const { app, window } = await launchTree(userDataDir)
    await setMainWindowBounds(app, { width: 640, height: 400 })
    const first = node(window, 1)
    const row = window.locator('.node-row[data-node-id="wrapped"]')
    await first.focus()
    await setCursor(first, 4)
    await window.keyboard.press('v')
    await window.keyboard.press('j')

    // The pale highlight differs from the tint by less than the default per-pixel threshold.
    await expect(row).toHaveAttribute('style', /--active-line-top: 20px/)
    await expect(row).toHaveScreenshot(macOSSnapshot('vim-visual-active-line-selection-light.png'), { threshold: 0.02 })

    await window.emulateMedia({ colorScheme: 'dark' })

    await expect(row).toHaveScreenshot(macOSSnapshot('vim-visual-active-line-selection-dark.png'), { threshold: 0.02 })
  })

  test.describe('wrapped Normal navigation', { tag: '@render' }, () => {
    test.use({ sharedApplicationReset: 'off' })

    // @requirement PRODUCT.md §20.2.9
    test('keeps the visual column across wrapped bidirectional text', async ({ userDataDir }) => {
      const url = 'https://example.com'
      const text = '\u05d0\u05d1\u05d2\u05d3\u05d4\u05d5\u05d6\u05d7\u05d8 '.repeat(20) + url
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'bidi', text, links: [{ start: text.length - url.length, end: text.length, url }], children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'bidi' },
      })
      const { app, window } = await launchTree(userDataDir)

      await setMainWindowBounds(app, { width: 680, height: 640 })
      const first = node(window, 1)
      await first.focus()
      const positions = await first.evaluate((element) => {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
        const positions: { left: number; top: number }[] = []
        let child = walker.nextNode()
        while (child !== null) {
          for (let index = 0; index < (child.textContent?.length ?? 0); index += 1) {
            const range = document.createRange()
            range.setStart(child, index)
            range.setEnd(child, index + 1)
            const { left, top } = range.getBoundingClientRect()
            positions.push({ left, top })
          }
          child = walker.nextNode()
        }
        return positions
      })
      const start = 3
      const origin = positions[start]!
      const nextTop = positions.find((position) => position.top > origin.top + 1)!.top
      const candidates = positions
        .map((position, offset) => ({ ...position, offset }))
        .filter((position) => Math.abs(position.top - nextTop) < 1)
        .sort((a, b) => Math.abs(a.left - origin.left) - Math.abs(b.left - origin.left))

      await setCursor(first, start)
      await window.keyboard.press('j')

      await expect.poll(() => caretOffset(first)).toBe(candidates[0]!.offset)

      await window.keyboard.press('k')

      await expect.poll(() => caretOffset(first)).toBe(start)
    })

    for (const rich of [false, true]) {
      // @requirement PRODUCT.md §20.2.9
      test(`walks wrapped visual lines before leaving a ${rich ? 'rich' : 'plain'} node with j and k`, async ({
        userDataDir,
      }) => {
        const base = 'A long synthetic note with several words that wrap across visible lines. '.repeat(4)
        const url = 'https://example.com'
        const text = rich ? base + url : base
        seedDocument(userDataDir, {
          document: {
            roots: [
              {
                id: 'wrapped',
                text,
                children: [],
                ...(rich ? { links: [{ start: base.length, end: text.length, url }] } : {}),
              },
              { id: 'next', text: 'Next node', children: [] },
            ],
          },
          location: { currentParentId: null, selectedNodeId: 'wrapped' },
        })
        const { app, window } = await launchTree(userDataDir)

        await setMainWindowBounds(app, { width: 540, height: 640 })
        const first = node(window, 1)

        expect(await first.evaluate((element) => element instanceof HTMLTextAreaElement)).toBe(!rich)

        await first.focus()

        await setCursor(first, 0)
        await window.keyboard.press('j')

        await expect(first).toBeFocused()

        const secondLine = await caretOffset(first)

        expect(secondLine).toBeGreaterThan(0)

        await window.keyboard.press('ArrowUp')

        await expect.poll(() => caretOffset(first)).toBe(0)

        await window.keyboard.press('ArrowDown')

        await expect.poll(() => caretOffset(first)).toBe(secondLine)

        await window.keyboard.press('k')

        await expect.poll(() => caretOffset(first)).toBe(0)

        const narrowWidth = await first.evaluate((element) => element.getBoundingClientRect().width)

        await setMainWindowBounds(app, { width: 1100, height: 640 })

        await expect
          .poll(() => first.evaluate((element) => element.getBoundingClientRect().width))
          .toBeGreaterThan(narrowWidth)

        await window.keyboard.press('j')

        expect(await caretOffset(first)).toBeGreaterThan(secondLine)

        await window.keyboard.press('k')

        await expect.poll(() => caretOffset(first)).toBe(0)

        await setMainWindowBounds(app, { width: 640, height: 640 })

        await expect.poll(() => first.evaluate((element) => element.getBoundingClientRect().width)).toBe(narrowWidth)

        await window.keyboard.press('j')

        await expect.poll(() => caretOffset(first)).toBe(secondLine)

        await window.keyboard.press('k')
        await setCursor(first, 10)
        await window.keyboard.press('j')

        expect(await caretOffset(first)).toBeGreaterThan(secondLine)

        await window.keyboard.press('k')

        await expect.poll(() => caretOffset(first)).toBe(10)

        await setCursor(first, 0)
        await window.keyboard.press('2')
        await window.keyboard.press('j')

        await expect(first).toBeFocused()
        expect(await caretOffset(first)).toBeGreaterThan(secondLine)

        await window.keyboard.press('2')
        await window.keyboard.press('k')

        await expect.poll(() => caretOffset(first)).toBe(0)

        await window.keyboard.press('9')
        await window.keyboard.press('9')
        await window.keyboard.press('j')

        await expect(node(window, 2)).toBeFocused()

        await window.keyboard.press('k')

        await expect(first).toBeFocused()
        expect(await caretOffset(first)).toBeGreaterThan(secondLine)
      })
    }

    // @requirement PRODUCT.md §20.2.9
    test('counts wrapped lines in unmounted destinations with the same offsets as mounted rows', async ({
      userDataDir,
    }) => {
      const node = (window: Page, index: number) => window.getByRole('textbox', { name: `Node ${index}`, exact: true })
      seedDocument(userDataDir, {
        document: {
          roots: Array.from({ length: 600 }, (_, index) => ({
            id: `n${index}`,
            text: index === 100 ? 'A wrapped destination with synthetic words. '.repeat(12) : `Row ${index}`,
            children: [],
          })),
        },
        location: { currentParentId: null, selectedNodeId: 'n0' },
      })
      const { app, window } = await launchTree(userDataDir)

      await setMainWindowBounds(app, { width: 680, height: 640 })
      await node(window, 1).focus()

      await expect(node(window, 101)).toHaveCount(0)

      const finishMeasurement = await window.evaluateHandle(() => {
        let live = 0
        let peak = 0
        const countRows = (nodes: NodeList): number =>
          [...nodes].filter((entry) => entry instanceof Element && entry.matches('.node-row[aria-hidden="true"]'))
            .length
        const observer = new MutationObserver((records) => {
          for (const record of records) {
            live += countRows(record.addedNodes) - countRows(record.removedNodes)
            peak = Math.max(peak, live)
          }
        })
        observer.observe(document.querySelector('.node-list')!, { childList: true, subtree: true })
        return () => {
          observer.disconnect()
          return { live, peak }
        }
      })
      await window.keyboard.type('101j')

      await expect(node(window, 101)).toBeFocused()
      expect(await finishMeasurement.evaluate((finish) => finish())).toEqual({ live: 0, peak: 1 })

      const secondLine = await caretOffset(node(window, 101))

      expect(secondLine).toBeGreaterThan(0)

      await window.keyboard.press('k')

      await expect.poll(() => caretOffset(node(window, 101))).toBe(0)

      await window.keyboard.press('k')

      await expect(node(window, 100)).toBeFocused()

      await window.keyboard.type('2j')

      await expect(node(window, 101)).toBeFocused()
      await expect.poll(() => caretOffset(node(window, 101))).toBe(secondLine)
      await expect(window.locator('.node-list [aria-hidden="true"].node-row')).toHaveCount(0)
    })

    // @requirement PRODUCT.md §20.2.9
    test('walks the current-parent heading before moving to its first child and back', async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            {
              id: 'heading',
              text: 'A long synthetic current parent heading. '.repeat(5),
              children: [{ id: 'child', text: 'Child', children: [] }],
            },
          ],
        },
        location: { currentParentId: 'heading', selectedNodeId: 'heading' },
      })
      const { app, window } = await launchTree(userDataDir)

      await setMainWindowBounds(app, { width: 680, height: 640 })
      await parent(window).focus()

      await setCursor(parent(window), 0)
      await window.keyboard.press('j')

      await expect(parent(window)).toBeFocused()
      expect(await caretOffset(parent(window))).toBeGreaterThan(0)

      await window.keyboard.press('k')

      await expect.poll(() => caretOffset(parent(window))).toBe(0)

      await window.keyboard.type('99j')

      await expect(node(window, 1)).toBeFocused()

      await window.keyboard.press('k')

      await expect(parent(window)).toBeFocused()
      expect(await caretOffset(parent(window))).toBeGreaterThan(0)
    })
  })

  // @requirement PRODUCT.md §20.2.20
  test('leaves character Visual at its active endpoint', { tag: '@render' }, async ({ userDataDir }) => {
    const { window } = await launchTree(userDataDir)
    const editor = node(window, 1)
    await editor.press('i')
    await typeInto(editor, 'abcdef')
    await window.keyboard.press('Escape')
    // The exact exit-key × direction × attachment table lives in editor-input-handlers.test.ts.
    for (const [exitKey, keys, endpoint] of [
      ['Escape', '0lvll', 3],
      ['v', '0lvllo', 1],
    ] as const) {
      await window.keyboard.type(keys)
      if (exitKey === 'Escape' && endpoint === 3) {
        await expect(window).toHaveScreenshot('vim-visual-active-endpoint.png')
      }

      await window.keyboard.press(exitKey)

      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

      const offset = await editor.evaluate((element) => {
        if (element instanceof HTMLTextAreaElement) {
          return {
            cursor: element.selectionStart,
            selected: element.value.slice(element.selectionStart, element.selectionEnd),
          }
        }
        const selection = element.ownerDocument.getSelection()!
        const range = element.ownerDocument.createRange()
        range.selectNodeContents(element)
        range.setEnd(selection.anchorNode!, selection.anchorOffset)
        return { cursor: range.toString().length, selected: selection.toString() }
      })

      expect(offset).toEqual({ cursor: endpoint, selected: 'abcdef'[endpoint] })

      if (exitKey === 'Escape' && endpoint === 3) {
        await expect(window).toHaveScreenshot('vim-normal-active-endpoint.png')
      }

      await expect(editor).toHaveValue('abcdef')
    }
  })

  test(
    'replays shifts and joins with exact sibling spans and stops counted dot on failure',
    {
      tag: ['@boundary', '@render'],
    },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: { roots: ['A', 'B', 'C', 'D'].map((text) => ({ id: text, text, children: [] })) },
        location: { currentParentId: null, selectedNodeId: 'C' },
      })
      const { app, window } = await launchTree(userDataDir)
      await node(window, 3).focus()

      await pressShifted(window, 'V')
      await window.keyboard.press('k')
      await pressShifted(window, '>')

      await expect.poll(() => outline(window)).toEqual(['A', '  B', '  C', 'D'])

      await window.keyboard.press('Escape')
      await window.keyboard.press('u')
      await node(window, 2).focus()

      await clickApplicationMenuItem(app, 'Edit', 'Vim Editing')

      await expect(window.getByLabel('Vim mode')).toHaveCount(0)

      await clickApplicationMenuItem(app, 'Edit', 'Vim Editing')

      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

      await node(window, 2).focus()

      await window.keyboard.press('3')
      await window.keyboard.press('.')

      await expect.poll(() => outline(window)).toEqual(['A', '  B', '  C', 'D'])
      await expect(node(window, 2)).toBeFocused()
      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      await expect(window.locator('.node-list')).toHaveScreenshot('vim-repeat-shift-light.png')

      await window.keyboard.press('u')

      await expect.poll(() => outline(window)).toEqual(['A', 'B', 'C', 'D'])

      // The original join clamps to three siblings. Dot requires all three, rather than a partial join.
      await node(window, 2).focus()

      await window.keyboard.press('9')
      await window.keyboard.press('g')
      await pressShifted(window, 'J')
      await window.keyboard.press('u')
      await node(window, 1).focus()

      await window.keyboard.press('3')
      await window.keyboard.press('.')

      await expect.poll(() => outline(window)).toEqual(['ABC', 'D'])
      await expect(node(window, 1)).toBeFocused()
      await expect(node(window, 1)).toHaveJSProperty('selectionStart', 1)

      await window.keyboard.press('u')

      await expect.poll(() => outline(window)).toEqual(['A', 'B', 'C', 'D'])

      await window.keyboard.press('Control+r')

      await expect.poll(() => outline(window)).toEqual(['ABC', 'D'])
    },
  )

  for (const nested of [false, true]) {
    test.describe(() => {
      test.use({ sharedApplicationReset: nested ? 'off' : sharedApplicationAdopted() })
      // @requirement PRODUCT.md §20.2.9
      test(
        `scrolls to the first row with gg after wheel scrolling away (${nested ? 'nested' : 'top level'})`,
        {
          tag: '@render',
        },
        async ({ userDataDir }) => {
          const children = Array.from({ length: 90 }, (_, index) => ({
            id: `c${index}`,
            text: `Child ${index}`,
            children: [],
          }))
          seedDocument(userDataDir, {
            document: { roots: nested ? [{ id: 'p', text: 'Parent', children }] : children },
            location: { currentParentId: nested ? 'p' : null, selectedNodeId: 'c60' },
          })
          const { window } = await launchTree(userDataDir)

          await expect(window.getByRole('textbox', { name: 'Node 61', exact: true })).toBeFocused()

          const viewport = window.locator('.scroll-viewport')

          await viewport.evaluate((element) => {
            element.setAttribute('data-wheel-scroll-ended', 'false')
            element.addEventListener(
              'wheel',
              () => {
                const start = element.scrollTop
                const onScrollEnd = () => {
                  if (element.scrollTop - start <= 100) return
                  element.setAttribute('data-wheel-scroll-ended', 'true')
                  element.removeEventListener('scrollend', onScrollEnd)
                }
                element.addEventListener('scrollend', onScrollEnd)
              },
              { once: true },
            )
          })
          await window.mouse.move(400, 300)
          await window.mouse.wheel(0, 3000)

          // Native wheel scrolling must finish before gg starts a new navigation reveal.
          await expect(viewport).toHaveAttribute('data-wheel-scroll-ended', 'true')
          await expect.poll(() => viewport.evaluate((element) => element.scrollTop)).toBeGreaterThan(1000)

          await window.keyboard.press('g')
          await window.keyboard.press('g')

          const target = nested
            ? window.getByRole('textbox', { name: 'Current parent' })
            : window.getByRole('textbox', { name: 'Node 1', exact: true })

          await expect(target).toBeFocused()
          await expect(target).toBeInViewport({ ratio: 1 })
        },
      )
    })
  }

  test.describe(() => {
    test.use({ sharedApplicationReset: 'off' })
    // @requirement PRODUCT.md §20.2.20
    test(
      'uses the whole-node yellow highlight for character-wise Visual mode',
      { tag: '@render' },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: { roots: [{ id: 'root', text: 'Visual selection', children: [] }] },
          location: { currentParentId: null, selectedNodeId: 'root' },
        })
        const { window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        await editor.focus()

        await window.keyboard.press('V')
        const wholeNodeBackground = await window
          .locator('.node-row-visual-selected')
          .evaluate((element) => element.ownerDocument.defaultView?.getComputedStyle(element).backgroundColor)
        const wholeNodeColors = await window.locator('.node-row-visual-selected').evaluate((element) => {
          const style = element.ownerDocument.defaultView?.getComputedStyle(element)
          return { background: style?.backgroundColor, color: style?.color }
        })
        const visualNodeLabelColors = await window.getByLabel('Vim mode').evaluate((element) => {
          const style = element.ownerDocument.defaultView?.getComputedStyle(element)
          return { background: style?.backgroundColor, color: style?.color }
        })

        expect(visualNodeLabelColors).toEqual(wholeNodeColors)

        await window.keyboard.press('Escape')
        await window.keyboard.press('v')
        const characterSelectionBackground = await editor.evaluate(
          (element) => element.ownerDocument.defaultView?.getComputedStyle(element, '::selection').backgroundColor,
        )
        const visualLabel = window.getByLabel('Vim mode')
        const visualLabelColors = await visualLabel.evaluate((element) => {
          const style = element.ownerDocument.defaultView?.getComputedStyle(element)
          return { background: style?.backgroundColor, color: style?.color }
        })

        expect(characterSelectionBackground).toBe(wholeNodeBackground)
        expect(visualLabelColors).toEqual(wholeNodeColors)
        await expect(editor).toHaveScreenshot('vim-visual-selection-yellow-light.png')
        await expect(visualLabel).toHaveScreenshot('vim-visual-label-yellow-light.png')

        await window.emulateMedia({ colorScheme: 'dark' })

        await expect(editor).toHaveScreenshot('vim-visual-selection-yellow-dark.png')
        await expect(visualLabel).toHaveScreenshot('vim-visual-label-yellow-dark.png')
      },
    )
  })

  // @requirement PRODUCT.md §20.2.19
  test(
    'discards structural dot recording when a pointer click lands elsewhere',
    { tag: ['@linux', '@input'] },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'a', text: 'A', children: [] },
            { id: 'b', text: 'bee', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'a' },
      })
      const { window } = await launchTree(userDataDir)
      await node(window, 1).focus()

      await window.keyboard.press('o')
      await typeInto(node(window, 2), 'Opened')
      await node(window, 3).click()
      await window.keyboard.press('Escape')
      await window.keyboard.press('.')

      await expect(node(window, 2)).toHaveValue('Opened')
      await expect(node(window, 3)).toHaveValue('bee')
      await expect.poll(() => nodeTexts(window)).toEqual(['A', 'Opened', 'bee'])
    },
  )

  // @requirement PRODUCT.md §20.2.19
  // use-node-input-bindings.test.tsx owns Cmd+A, Cmd+X and Cmd+V. Keep one real clipboard read.
  test(
    'keeps the prior dot change after Meta+v interrupts structural Insert',
    { tag: '@boundary' },
    async ({ userDataDir }) => {
      await lockSystemClipboard()
      seedDocument(userDataDir, {
        document: { roots: [{ id: 'a', text: 'ABC', children: [] }] },
        location: { currentParentId: null, selectedNodeId: 'a' },
      })
      const { app, window } = await launchTree(userDataDir)
      await node(window, 1).focus()

      await window.keyboard.press('x')

      await expect(node(window, 1)).toHaveValue('BC')

      await window.keyboard.press('o')
      const opened = node(window, 2)

      await window.keyboard.type('Opened')
      await opened.evaluate((element) => (element as HTMLTextAreaElement).setSelectionRange(0, 2))
      await writeClipboardText(app, 'P')
      await window.keyboard.press('Meta+v')

      await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')
      await expect(opened).toHaveValue('POpened')

      await window.keyboard.press('Escape')
      await node(window, 1).focus()

      await setCursor(node(window, 1), 0)
      await window.keyboard.press('.')

      await expect(node(window, 1)).toHaveValue('C')
      await expect(window.locator('.node-row')).toHaveCount(2)
    },
  )

  // @requirement PRODUCT.md §20.2.19
  // App.vim-repeat.test.tsx owns o/O/c/s. Keep native node creation and Visual replacement.
  for (const command of ['o', 's']) {
    test(
      `preserves the previous dot change after a pointer interrupts structural ${command}`,
      {
        tag: ['@linux', '@input'],
      },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: { roots: [{ id: 'a', text: 'ABC', children: [] }] },
          location: { currentParentId: null, selectedNodeId: 'a' },
        })
        const { window } = await launchTree(userDataDir)
        await node(window, 1).focus()

        await window.keyboard.press('x')
        if (command === 's') await pressShifted(window, 'V')
        await window.keyboard.press(command)
        const editor = node(window, command === 'o' ? 2 : 1)

        await window.keyboard.type('Opened')
        await editor.click()

        await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')

        await window.keyboard.press('Escape')
        await setCursor(editor, 0)
        await window.keyboard.press('.')

        await expect(editor).toHaveValue('pened')
        await expect(window.locator('.node-row')).toHaveCount(command === 'o' ? 2 : 1)
      },
    )
  }
  test.describe(() => {
    test.use({ sharedApplicationReset: 'off' })
    test('starts in Normal mode', { tag: ['@linux', '@boundary'] }, async ({ userDataDir }) => {
      const { window } = await launchTree(userDataDir)
      const editor = node(window, 1)

      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      await expect(editor).toHaveCSS('caret-color', 'rgba(0, 0, 0, 0)')
      await expect(editor).not.toHaveCSS('background-image', 'none')
      await expect(editor).toHaveCSS('animation-name', 'none')
      await expect(editor).toHaveJSProperty('selectionStart', 0)
      await expect(editor).toHaveJSProperty('selectionEnd', 0)
    })
  })

  test.describe(() => {
    test.use({ sharedApplicationReset: 'off' })
    test(
      'uses the highlight pair for a pointer Visual selection and a Visual select-all',
      {
        tag: ['@input', '@render'],
      },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: {
            roots: [
              { id: 'first', text: 'With images', children: [] },
              { id: 'second', text: 'Next node', children: [] },
            ],
          },
          location: { currentParentId: null, selectedNodeId: 'first' },
        })
        const { window } = await launchTree(userDataDir)
        const first = node(window, 1)
        const second = node(window, 2)

        // The one-character block caret is not a deliberate selection and keeps the ink block.
        await expect(first).toBeFocused()
        await expect(first).not.toHaveClass(/node-input-text-selected/)
        expect(await selectionColors(first)).toEqual({ background: 'rgb(55, 63, 67)', color: 'rgb(255, 255, 255)' })

        // A pointer drag enters character Visual mode and uses the highlight pair, in both appearances.
        // The press starts on the block caret's character and stays still before moving: neither the
        // block nor a later render may turn it into a native text drag or move its anchor. The drag ends
        // on the seventh character, which a Vim drag includes.
        const firstX = (await first.boundingBox())!.x
        await dragSelectText(window, first, 6, (await textX(first, 6)) - firstX + 2, 300)

        await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
        expect(
          await first.evaluate((element) => [
            (element as HTMLTextAreaElement).selectionStart,
            (element as HTMLTextAreaElement).selectionEnd,
          ]),
        ).toEqual([0, 7])
        await expect(first).toHaveClass(/node-input-text-selected/)
        expect(await selectionColors(first)).toEqual({ background: 'rgb(241, 228, 189)', color: 'rgb(59, 56, 51)' })
        await expect(first).toHaveScreenshot('vim-normal-text-selection-light.png')

        await window.emulateMedia({ colorScheme: 'dark' })

        expect(await selectionColors(first)).toEqual({ background: 'rgb(43, 43, 43)', color: 'rgb(240, 223, 175)' })
        await expect(first).toHaveScreenshot('vim-normal-text-selection-dark.png')

        await window.emulateMedia({ colorScheme: 'light' })

        // A click returns to Normal mode, and the block caret replaces the highlight.
        await first.click({ position: { x: 20, y: 10 } })

        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
        await expect(first).not.toHaveClass(/node-input-text-selected/)
        expect(await selectionColors(first)).toEqual({ background: 'rgb(55, 63, 67)', color: 'rgb(255, 255, 255)' })

        // Select-all is a Visual selection of the whole text, with the same highlight pair.
        await window.keyboard.press('Meta+a')

        await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
        await expect(first).toHaveClass(/node-input-text-selected/)
        expect(await selectionColors(first)).toEqual({ background: 'rgb(241, 228, 189)', color: 'rgb(59, 56, 51)' })

        // The highlight stays with the selecting row: the newly focused row shows its ink block caret.
        await second.focus()

        await expect(second).not.toHaveClass(/node-input-text-selected/)
        expect(await selectionColors(second)).toEqual({ background: 'rgb(55, 63, 67)', color: 'rgb(255, 255, 255)' })
      },
    )

    test(
      'enters character Visual mode from a pointer drag in either direction',
      { tag: '@input' },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: { roots: [{ id: 'first', text: 'alpha beta gamma', children: [] }] },
          location: { currentParentId: null, selectedNodeId: 'first' },
        })
        const { window } = await launchTree(userDataDir)
        const editor = node(window, 1)

        // The drag selects from the pressed character through the one under the pointer, as in Vim.
        await dragText(window, editor, 6, 9)

        await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
        expect(await selectedText(editor)).toBe('beta')

        // Motions move the end where the drag stopped; `o` exchanges the ends, as in Vim.
        await window.keyboard.press('l')
        await window.keyboard.press('o')
        await window.keyboard.press('h')

        expect(await selectedText(editor)).toBe(' beta ')

        // Visual `d` also writes the system clipboard.
        await lockSystemClipboard()
        await window.keyboard.press('d')

        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
        await expect(editor).toHaveValue('alphagamma')

        await window.keyboard.press('u')
        await expect(editor).toHaveValue('alpha beta gamma')
        await dragText(window, editor, 9, 6)

        await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
        expect(await selectedText(editor)).toBe('beta')

        await window.keyboard.press('h')

        expect(await selectedText(editor)).toBe(' beta')

        await window.keyboard.press('Escape')

        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
        expect(await caretOffset(editor)).toBe(5)
      },
    )

    // A keyword on the first word renders the rich editor without shifting any character offset.
    const richPrefix = (rich: boolean, word = 'alpha') => (rich ? { keywords: [word] } : {})
    const expectEditorKind = (editor: Locator, rich: boolean): Promise<void> =>
      expect.poll(() => editor.evaluate((element) => element instanceof HTMLTextAreaElement)).toBe(!rich)

    for (const rich of [false, true]) {
      // @requirement PRODUCT.md §20.2.6
      test(
        `places the Normal block and drag ends on the ${rich ? 'rich' : 'plain'} characters under the pointer`,
        {
          tag: '@input',
        },
        async ({ userDataDir }) => {
          seedDocument(userDataDir, {
            document: { roots: [{ id: 'first', text: 'alpha beta gamma', children: [] }], ...richPrefix(rich) },
            location: { currentParentId: null, selectedNodeId: 'first' },
          })
          const { window } = await launchTree(userDataDir)
          const editor = node(window, 1)
          await expectEditorKind(editor, rich)
          const boxes = await characterBoxes(editor)
          const y = (boxes[7]!.top + boxes[7]!.bottom) / 2
          const across = (offset: number, fraction: number): number =>
            boxes[offset]!.left + (boxes[offset]!.right - boxes[offset]!.left) * fraction
          const press = async (from: number, to: number): Promise<void> => {
            await window.mouse.move(from, y)
            // The node-drag hold runs on a paused clock, as in `dragSelectText`.
            await window.clock.install()
            await window.clock.pauseAt(Date.now() + 60_000)
            try {
              await window.mouse.down()
              await window.mouse.move(to, y, { steps: 4 })
              await window.mouse.up()
            } finally {
              await window.clock.resume()
            }
          }

          // A click on the right half of `e` places the block on `e`, as in Vim, not on the boundary
          // nearest the pointer, which would put it on `t`.
          await press(across(7, 0.8), across(7, 0.8))

          await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
          expect(await caretOffset(editor)).toBe(7)
          expect(await selectedText(editor)).toBe('e')

          // A hand that moves a few pixels across the middle of one character still clicks it.
          await press(across(9, 0.2), across(9, 0.8))

          await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
          expect(await caretOffset(editor)).toBe(9)

          // A drag includes the pressed character and the one under the pointer in either direction,
          // whichever half of each the pointer is on.
          await press(across(6, 0.8), across(9, 0.2))

          await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
          expect(await selectedText(editor)).toBe('beta')

          await press(across(9, 0.2), across(6, 0.8))

          await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
          expect(await selectedText(editor)).toBe('beta')

          await window.keyboard.press('h')

          expect(await selectedText(editor)).toBe(' beta')
        },
      )

      // @requirement PRODUCT.md §20.2.6
      test(
        `places the Normal block on the last character of a wrapped ${rich ? 'rich' : 'plain'} line clicked past its end`,
        {
          tag: '@input',
        },
        async ({ userDataDir }) => {
          const words = Array.from({ length: 40 }, (_, index) => `word${index}`).join(' ')
          seedDocument(userDataDir, {
            document: { roots: [{ id: 'first', text: `note ${words}`, children: [] }], ...richPrefix(rich, 'note') },
            location: { currentParentId: null, selectedNodeId: 'first' },
          })
          const { window } = await launchTree(userDataDir)
          const editor = node(window, 1)
          await expectEditorKind(editor, rich)
          const boxes = await characterBoxes(editor)
          const secondLine = boxes.findIndex((box) => box.top > boxes[0]!.top + 1)
          const lastOnFirstLine = secondLine - 1
          const firstLine = boxes[0]!
          const editorBox = (await editor.boundingBox())!

          expect(secondLine).toBeGreaterThan(0)

          // Past the end of the first visual line, the native caret sits at the boundary that also
          // starts the second line; Vim puts the cursor on the clicked line's last character.
          await window.mouse.click(editorBox.x + editorBox.width - 3, (firstLine.top + firstLine.bottom) / 2)

          await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
          expect(await caretOffset(editor)).toBe(lastOnFirstLine)
        },
      )

      // @requirement PRODUCT.md §20.2.6
      test(
        `selects to the end of the ${rich ? 'rich' : 'plain'} text when a drag leaves the node below it, and clicks by character from whole-node Visual`,
        {
          tag: '@input',
        },
        async ({ userDataDir }) => {
          seedDocument(userDataDir, {
            document: {
              roots: [
                { id: 'first', text: 'alpha beta gamma', children: [] },
                { id: 'second', text: 'delta epsilon', children: [] },
              ],
              ...richPrefix(rich),
            },
            location: { currentParentId: null, selectedNodeId: 'first' },
          })
          const { window } = await launchTree(userDataDir)
          const editor = node(window, 1)
          await expectEditorKind(editor, rich)
          const boxes = await characterBoxes(editor)
          const y = (boxes[7]!.top + boxes[7]!.bottom) / 2
          const editorBox = (await editor.boundingBox())!
          await window.mouse.move(boxes[6]!.left + 1, y)
          await window.clock.install()
          await window.clock.pauseAt(Date.now() + 60_000)
          try {
            await window.mouse.down()
            // Below the node, over the next row, at the x of a character before the press.
            await window.mouse.move(boxes[2]!.left + 1, editorBox.y + editorBox.height + 8, { steps: 6 })
            await window.mouse.up()
          } finally {
            await window.clock.resume()
          }

          await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
          await expect(editor).toBeFocused()
          expect(await selectedText(editor)).toBe('beta gamma')

          // A click on the right half of a character ends whole-node Visual mode on that character.
          await window.keyboard.press('Escape')
          await window.keyboard.press('V')

          await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL NODE')

          await window.mouse.click(boxes[7]!.left + (boxes[7]!.right - boxes[7]!.left) * 0.8, y)

          await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
          expect(await caretOffset(editor)).toBe(7)
        },
      )

      if (!rich)
        // @requirement PRODUCT.md §20.2.6
        test(
          'places the Normal block by character on lines separated by hard line breaks',
          { tag: ['@linux', '@input'] },
          async ({ userDataDir }) => {
            seedDocument(userDataDir, {
              document: { roots: [{ id: 'first', text: 'alpha\n\nbeta gamma', children: [] }] },
              location: { currentParentId: null, selectedNodeId: 'first' },
            })
            const { window } = await launchTree(userDataDir)
            const editor = node(window, 1)
            const boxes = await characterBoxes(editor)
            const editorBox = (await editor.boundingBox())!
            const rowMiddle = (offset: number): number => (boxes[offset]!.top + boxes[offset]!.bottom) / 2

            // Past the end of the first line the click is on its last character, not on its line break.
            await window.mouse.click(editorBox.x + editorBox.width - 3, rowMiddle(0))

            await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
            expect(await caretOffset(editor)).toBe(4)

            // On the empty line, the only character is its line break, as Vim's empty line is.
            await window.mouse.click(boxes[0]!.left + 1, rowMiddle(6) + 2)

            expect(await caretOffset(editor)).toBe(6)

            await window.mouse.click(boxes[8]!.left + (boxes[8]!.right - boxes[8]!.left) * 0.8, rowMiddle(8))

            expect(await caretOffset(editor)).toBe(8)
          },
        )

      // @requirement PRODUCT.md §20.2.6
      test(
        `follows a held ${rich ? 'rich' : 'plain'} pointer drag with the mode before the release`,
        {
          tag: '@input',
        },
        async ({ userDataDir }) => {
          seedDocument(userDataDir, {
            document: { roots: [{ id: 'first', text: 'alpha beta gamma', children: [] }], ...richPrefix(rich) },
            location: { currentParentId: null, selectedNodeId: 'first' },
          })
          const { window } = await launchTree(userDataDir)
          const editor = node(window, 1)
          await expectEditorKind(editor, rich)
          const box = (await editor.boundingBox())!
          const y = box.y + box.height / 2
          // The press is on the right half of `b`, where the native press anchors after it, and the
          // drag stops on the right half of `a`, where the native end already includes it.
          const start = (await textX(editor, 7)) - 3
          const end = (await textX(editor, 10)) - 3
          await window.mouse.move(start, y)
          // The node-drag hold runs on a paused clock, as in `dragSelectText`; the drag cancels it.
          await window.clock.install()
          await window.clock.pauseAt(Date.now() + 60_000)
          try {
            await window.mouse.down()
            await window.mouse.move(end, y, { steps: 8 })
          } finally {
            await window.clock.resume()
          }

          // The button is still held: the mode already matches the selection being dragged, and the
          // highlight includes the pressed character although the press was on its right half.
          await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
          expect(await selectedText(editor)).toBe('beta')

          // Dragging back to the press leaves only a caret, which is Normal mode again.
          await window.mouse.move(start, y, { steps: 8 })

          await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

          await window.mouse.move(end, y, { steps: 8 })
          await window.mouse.up()

          await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
          expect(await selectedText(editor)).toBe('beta')

          await window.keyboard.press('l')

          expect(await selectedText(editor)).toBe('beta ')
        },
      )
    }

    // @requirement PRODUCT.md §20.2.6
    // @requirement PRODUCT.md §20.2.8
    test(
      'leaves character Visual mode for Normal when a slow click on its text becomes a node drag',
      {
        tag: '@input',
      },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: {
            roots: [
              { id: 'first', text: 'alpha beta gamma', children: [] },
              { id: 'second', text: 'delta epsilon', children: [] },
            ],
          },
          location: { currentParentId: null, selectedNodeId: 'first' },
        })
        const { window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        const box = (await editor.boundingBox())!
        await window.keyboard.press('v')
        await window.keyboard.press('l')

        await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')

        await window.mouse.move(await textX(editor, 7), box.y + box.height / 2)
        await window.clock.install()
        await window.clock.pauseAt(Date.now() + 60_000)
        try {
          await window.mouse.down()
          // The press stays still past the hold, so it becomes a node drag, which clears the selection.
          await window.clock.runFor(300)

          await expect(window.locator('.node-row-dragging')).toHaveCount(1)

          await window.mouse.up()
        } finally {
          await window.clock.resume()
        }

        // Character Visual mode without a selection is never left behind.
        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
        await expect(editor).toBeFocused()
        await expect.poll(() => selectedText(editor)).toBe('e')
        expect(await nodeTexts(window)).toEqual(['alpha beta gamma', 'delta epsilon'])

        await window.keyboard.press('x')

        await expect(editor).toHaveValue('alpha bta gamma')
      },
    )

    // @requirement PRODUCT.md §20.2.6
    test(
      'ends whole-node Visual mode with a click on node text, so dd deletes only the clicked node',
      {
        tag: '@input',
      },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: {
            roots: [
              { id: 'first', text: 'alpha', children: [] },
              { id: 'second', text: 'bravo', children: [] },
              { id: 'third', text: 'charlie', children: [] },
            ],
          },
          location: { currentParentId: null, selectedNodeId: 'first' },
        })
        const { window } = await launchTree(userDataDir)
        await window.keyboard.press('Shift+V')
        await window.keyboard.press('j')

        await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL NODE')
        await expect(window.locator('.node-row-visual-selected')).toHaveCount(2)

        const third = node(window, 3)
        const box = (await third.boundingBox())!
        await third.click({ position: { x: (await textX(third, 2)) - box.x, y: box.height / 2 } })

        await expect(third).toBeFocused()
        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
        await expect(window.locator('.node-row-visual-selected')).toHaveCount(0)

        await lockSystemClipboard()
        await window.keyboard.press('d')
        await window.keyboard.press('d')

        await expect.poll(() => nodeTexts(window)).toEqual(['alpha', 'bravo'])
      },
    )

    test(
      'places the Normal caret where a click lands inside a select-all selection',
      { tag: ['@linux', '@input'] },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: { roots: [{ id: 'first', text: 'alpha beta gamma', children: [] }] },
          location: { currentParentId: null, selectedNodeId: 'first' },
        })
        const { window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        await window.keyboard.press('Meta+a')

        expect(await selectedText(editor)).toBe('alpha beta gamma')

        const box = (await editor.boundingBox())!
        await editor.click({ position: { x: (await textX(editor, 7)) - box.x, y: box.height / 2 } })

        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
        expect(await caretOffset(editor)).toBe(7)

        await window.keyboard.press('x')

        await expect(editor).toHaveValue('alpha bta gamma')
      },
    )

    test(
      'selects with Shift-click, drags to the end and by word, and a triple-click in character Visual mode',
      {
        tag: '@input',
      },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: { roots: [{ id: 'first', text: 'alpha beta gamma', children: [] }] },
          location: { currentParentId: null, selectedNodeId: 'first' },
        })
        const { window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        const box = (await editor.boundingBox())!
        await editor.click({
          position: { x: (await textX(editor, 10)) - box.x, y: box.height / 2 },
          modifiers: ['Shift'],
        })

        await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
        expect(await selectedText(editor)).toBe('alpha beta')

        await window.keyboard.press('l')

        expect(await selectedText(editor)).toBe('alpha beta ')

        await window.keyboard.press('Escape')
        await dragText(window, editor, 11, 16)

        await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
        expect(await selectedText(editor)).toBe('gamma')

        await window.keyboard.press('l')

        expect(await selectedText(editor)).toBe('gamma')

        // A backward drag from a double-click selects whole words, with the active end at the release.
        await window.keyboard.press('Escape')
        await doubleClickDragText(window, editor, 13, 2)

        await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
        expect(await selectedText(editor)).toBe('alpha beta gamma')

        await window.keyboard.press('l')

        expect(await selectedText(editor)).toBe('lpha beta gamma')

        await editor.click({ position: { x: (await textX(editor, 3)) - box.x, y: box.height / 2 }, clickCount: 3 })

        await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
        expect(await selectedText(editor)).toBe('alpha beta gamma')

        await lockSystemClipboard()
        await window.keyboard.press('d')

        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
        await expect(editor).toHaveValue('')
      },
    )

    test(
      'starts a new Visual selection from a press inside the current one and leaves it with a click',
      {
        tag: '@input',
      },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: { roots: [{ id: 'first', text: 'alpha beta gamma', children: [] }] },
          location: { currentParentId: null, selectedNodeId: 'first' },
        })
        const { window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        await editor.dblclick({ position: { x: (await textX(editor, 8)) - (await editor.boundingBox())!.x, y: 10 } })

        await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
        expect(await selectedText(editor)).toBe('beta')

        // A press on the selected word selects anew instead of dragging the word's text elsewhere.
        await dragText(window, editor, 8, 14)

        await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
        await expect(editor).toHaveValue('alpha beta gamma')
        expect(await selectedText(editor)).toBe('ta gamm')

        await lockSystemClipboard()
        await window.keyboard.press('y')
        await window.keyboard.press('$')
        await window.keyboard.press('p')

        await expect(editor).toHaveValue('alpha beta gammata gamm')

        await window.keyboard.press('u')
        await window.keyboard.press('v')
        await window.keyboard.press('h')
        await editor.click({ position: { x: (await textX(editor, 2)) - (await editor.boundingBox())!.x, y: 10 } })

        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

        await window.keyboard.press('x')

        await expect(editor).toHaveValue('alha beta gamma')
      },
    )

    test(
      'directs a drag released beside a wrapped text area by the text it reached',
      { tag: '@input' },
      async ({ userDataDir }) => {
        const text = 'A synthetic note with enough words to wrap over several visible lines. '.repeat(5)
        seedDocument(userDataDir, {
          document: { roots: [{ id: 'wrapped', text, children: [] }] },
          location: { currentParentId: null, selectedNodeId: 'wrapped' },
        })
        const { app, window } = await launchTree(userDataDir)
        await setMainWindowBounds(app, { width: 1600, height: 700 })
        const editor = node(window, 1)
        const box = (await editor.boundingBox())!
        const metrics = await editor.evaluate((element) => {
          const style = getComputedStyle(element)
          return {
            top: parseFloat(style.paddingTop) + parseFloat(style.borderTopWidth),
            line: parseFloat(style.lineHeight),
            viewport: element.ownerDocument.documentElement.clientWidth,
          }
        })
        const lineY = (line: number) => box.y + metrics.top + metrics.line * (line + 0.5)
        const beside = box.x + box.width + 20
        const range = () =>
          editor.evaluate((element) => [
            (element as HTMLTextAreaElement).selectionStart,
            (element as HTMLTextAreaElement).selectionEnd,
          ])
        const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
          await window.mouse.move(from.x, from.y)
          await window.clock.install()
          await window.clock.pauseAt(Date.now() + 60_000)
          try {
            await window.mouse.down()
            await window.mouse.move(to.x, to.y, { steps: 8 })
            await window.mouse.up()
          } finally {
            await window.clock.resume()
          }
        }

        expect(beside).toBeLessThan(metrics.viewport)

        // Pressed on the first line, released to the right of the text area beside the second line.
        await drag({ x: box.x + box.width / 2, y: lineY(0) }, { x: beside, y: lineY(1) })

        await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
        const [, forwardEnd] = await range()

        await window.keyboard.press('Escape')

        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
        expect(await caretOffset(editor)).toBe(forwardEnd! - 1)

        // Pressed on the second line, released beside the first line.
        await drag({ x: box.x + box.width / 2, y: lineY(1) }, { x: beside, y: lineY(0) })

        await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
        const [backwardStart] = await range()

        await window.keyboard.press('Escape')

        expect(await caretOffset(editor)).toBe(backwardStart)
      },
    )

    for (const rich of [false, true]) {
      test(
        `anchors a drag that begins in another ${rich ? 'rich' : 'plain'} node at the press`,
        {
          tag: '@input',
        },
        async ({ userDataDir }) => {
          const url = 'https://example.test'
          const text = `delta epsilon zeta ${url}`
          seedDocument(userDataDir, {
            document: {
              roots: [
                { id: 'first', text: 'alpha beta gamma', children: [] },
                {
                  id: 'second',
                  text,
                  children: [],
                  ...(rich ? { links: [{ start: text.length - url.length, end: text.length, url }] } : {}),
                },
              ],
            },
            location: { currentParentId: null, selectedNodeId: 'first' },
          })
          const { window } = await launchTree(userDataDir)
          const second = node(window, 2)

          // A drag selects the characters under the press and the pointer, both included, as in Vim.
          await dragText(window, second, 12, 6)

          await expect(second).toBeFocused()
          await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
          expect(await selectedText(second)).toBe('epsilon')

          await window.keyboard.press('h')

          expect(await selectedText(second)).toBe(' epsilon')

          // A click in another node leaves Visual mode with the caret where the click lands.
          const first = node(window, 1)
          const box = (await first.boundingBox())!
          await first.click({ position: { x: (await textX(first, 6)) - box.x, y: box.height / 2 } })

          await expect(first).toBeFocused()
          await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
          expect(await caretOffset(first)).toBe(6)

          // A drag that begins in another node from character Visual mode starts a new selection there.
          await window.keyboard.press('v')
          await window.keyboard.press('l')
          await dragText(window, second, 6, 12)

          await expect(second).toBeFocused()
          await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
          expect(await selectedText(second)).toBe('epsilon')
        },
      )
    }
  })

  test.describe(() => {
    test.use({ sharedApplicationReset: 'off' })
    test(
      'shows the Normal-mode block caret on individual hyperlink characters in both appearances',
      {
        tag: '@render',
      },
      async ({ userDataDir }) => {
        const text = 'https://example.test'
        seedDocument(userDataDir, {
          document: {
            roots: [{ id: 'root', text, links: [{ start: 0, end: text.length, url: text }], children: [] }],
          },
          location: { currentParentId: null, selectedNodeId: 'root' },
        })
        const { window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        const link = editor.getByRole('link')
        const selected = () => editor.evaluate((field) => field.ownerDocument.defaultView?.getSelection()?.toString())

        await expect(link).not.toHaveClass(/link-selected/)
        expect(await selected()).toBe('h')
        expect(await selectionColors(link)).toEqual({ background: 'rgb(55, 63, 67)', color: 'rgb(255, 255, 255)' })
        expect(await selectionColors(editor)).toEqual({ background: 'rgb(55, 63, 67)', color: 'rgb(255, 255, 255)' })
        await expect(editor).toHaveScreenshot('vim-normal-link-character-light.png')

        await window.emulateMedia({ colorScheme: 'dark' })

        await expect
          .poll(() =>
            link.evaluate(
              (element) => element.ownerDocument.defaultView?.getComputedStyle(element, '::selection').backgroundColor,
            ),
          )
          .toBe('rgb(220, 220, 204)')
        expect(await selectionColors(link)).toEqual({ background: 'rgb(220, 220, 204)', color: 'rgb(63, 63, 63)' })
        expect(await selectionColors(editor)).toEqual({ background: 'rgb(220, 220, 204)', color: 'rgb(63, 63, 63)' })
        await expect(editor).toHaveScreenshot('vim-normal-link-character-dark.png')

        await editor.press('$')

        expect(await selected()).toBe('t')
        await expect(link).not.toHaveClass(/link-selected/)
      },
    )

    test(
      'keeps character Visual selections inside and across a hyperlink on the highlight pair',
      {
        tag: '@render',
      },
      async ({ userDataDir }) => {
        const url = 'https://example.test'
        const text = `go to ${url} now`
        const start = text.indexOf(url)
        seedDocument(userDataDir, {
          document: {
            roots: [{ id: 'root', text, links: [{ start, end: start + url.length, url }], children: [] }],
          },
          location: { currentParentId: null, selectedNodeId: 'root' },
        })
        const { window } = await launchTree(userDataDir)
        const editor = node(window, 1)
        const link = editor.getByRole('link')
        const selection = () =>
          editor.evaluate((field) => {
            const current = field.ownerDocument.defaultView?.getSelection()
            return { text: current?.toString(), collapsed: current?.isCollapsed }
          })

        await editor.focus()

        // Inside the link, then from plain text into it: the link keeps the highlight pair, not its own colors.
        for (const [cursor, motions, selected, light, dark] of [
          [start, 3, 'http', 'vim-visual-link-selection-light.png', 'vim-visual-link-selection-dark.png'],
          [0, 8, 'go to htt', 'vim-visual-spanning-selection-light.png', 'vim-visual-spanning-selection-dark.png'],
        ] as const) {
          await setCursor(editor, cursor)
          await window.keyboard.press('v')
          for (let step = 0; step < motions; step += 1) await window.keyboard.press('l')

          expect(await selection()).toEqual({ text: selected, collapsed: false })
          await expect(link).not.toHaveClass(/link-selected/)
          expect(await selectionColors(editor)).toEqual({ background: 'rgb(241, 228, 189)', color: 'rgb(59, 56, 51)' })
          expect(await selectionColors(link)).toEqual({ background: 'rgb(241, 228, 189)', color: 'rgb(59, 56, 51)' })
          await expect(editor).toHaveScreenshot(light)

          await window.emulateMedia({ colorScheme: 'dark' })

          expect(await selectionColors(editor)).toEqual({ background: 'rgb(43, 43, 43)', color: 'rgb(240, 223, 175)' })
          expect(await selectionColors(link)).toEqual({ background: 'rgb(43, 43, 43)', color: 'rgb(240, 223, 175)' })
          await expect(editor).toHaveScreenshot(dark)

          await window.emulateMedia({ colorScheme: 'light' })
          await window.keyboard.press('Escape')
        }

        // A selection that covers the whole link marks it, and its background matches the text selection.
        await setCursor(editor, 0)
        await window.keyboard.press('v')
        await window.keyboard.press('$')

        await expect(link).toHaveClass(/link-selected/)
        expect(
          await link.evaluate(
            (element) => element.ownerDocument.defaultView?.getComputedStyle(element).backgroundColor,
          ),
        ).toBe(
          await editor.evaluate(
            (element) => element.ownerDocument.defaultView?.getComputedStyle(element, '::selection').backgroundColor,
          ),
        )
      },
    )
  })

  test.describe(() => {
    test.use({ sharedApplicationReset: 'off' })
    test(
      'keeps the Normal-mode linked character on one line through wrapping and resize',
      { tag: '@render' },
      async ({ userDataDir }) => {
        const firstUrl = `https://example.test/${'wrapped-segment-'.repeat(10)}`
        const secondUrl = `https://sample.test/${'neighbor-segment-'.repeat(10)}`
        seedDocument(userDataDir, {
          document: {
            roots: [
              { id: 'first', text: firstUrl, links: [{ start: 0, end: firstUrl.length, url: firstUrl }], children: [] },
              {
                id: 'second',
                text: secondUrl,
                links: [{ start: 0, end: secondUrl.length, url: secondUrl }],
                children: [],
              },
            ],
          },
          location: { currentParentId: null, selectedNodeId: 'first' },
        })
        const { app, window } = await launchTree(userDataDir)
        const first = node(window, 1)
        const second = node(window, 2)
        const firstLink = first.getByRole('link')
        const selectedCharacter = () =>
          first.evaluate((field) => {
            const selection = field.ownerDocument.defaultView?.getSelection()
            if (!selection || selection.rangeCount === 0) return undefined
            const rects = selection.getRangeAt(0).getClientRects()
            const rect = rects[0]
            return { text: selection.toString(), width: rect?.width ?? 0, height: rect?.height ?? 0 }
          })

        expect(await firstLink.evaluate((link) => link.getClientRects().length)).toBeGreaterThan(1)
        expect(await selectedCharacter()).toMatchObject({ text: 'h' })
        expect((await selectedCharacter())?.width).toBeGreaterThan(0)

        await first.press('$')

        expect(await selectedCharacter()).toMatchObject({ text: '-' })
        expect((await selectedCharacter())?.width).toBeGreaterThan(0)

        await second.focus()

        await expect(second).toBeFocused()

        await first.focus()

        await window.emulateMedia({ colorScheme: 'dark' })
        await first.press('$')
        await setMainWindowBounds(app, { width: 680 })

        await expect.poll(async () => (await selectedCharacter())?.width ?? 0).toBeGreaterThan(0)
        expect((await selectedCharacter())?.height).toBeLessThanOrEqual(21)
      },
    )

    // @requirement PRODUCT.md §20.2.12
    test('leaves the current node with Ctrl+o', { tag: ['@linux', '@input'] }, async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [{ id: 'root', text: 'Root', children: [{ id: 'child', text: 'Child', children: [] }] }],
        },
        location: { currentParentId: 'root', selectedNodeId: 'child' },
      })
      const { window } = await launchTree(userDataDir)

      await expect(window.getByRole('textbox', { name: 'Current parent' })).toHaveValue('Root')
      await expect(node(window, 1)).toHaveValue('Child')

      await node(window, 1).focus()

      await window.keyboard.press('Control+o')

      await expect(window.getByRole('textbox', { name: 'Current parent' })).toHaveCount(0)
      await expect(node(window, 1)).toHaveValue('Root')
      await expect(node(window, 1)).toBeFocused()
    })
  })

  test(
    'H and L select fully visible rows without scrolling the clipped ones into view',
    { tag: '@render' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: Array.from({ length: 100 }, (_, index) => ({ id: `n${index}`, text: `Row ${index}`, children: [] })),
        },
        location: { currentParentId: null, selectedNodeId: 'n0' },
      })
      const { window } = await launchTree(userDataDir)
      const row = (index: number) => window.getByRole('textbox', { name: `Node ${index}`, exact: true })
      await row(1).focus()

      // Scroll by half a row, so the first row is clipped at the top.
      await window.evaluate(() => {
        const viewport = document.querySelector('.scroll-viewport')!
        const first = document.querySelector('.node-row')!.getBoundingClientRect()
        viewport.scrollTop += first.top - viewport.getBoundingClientRect().top + first.height / 2
      })
      const scrollTop = await window.evaluate(() => document.querySelector('.scroll-viewport')!.scrollTop)
      const focusedRowFit = (): Promise<{ fits: boolean; scrollTop: number }> =>
        window.evaluate(() => {
          const viewport = document.querySelector('.scroll-viewport')!.getBoundingClientRect()
          const row = document.activeElement!.closest('.node-row')!.getBoundingClientRect()
          return {
            fits: row.top >= viewport.top && row.bottom <= viewport.bottom,
            scrollTop: document.querySelector('.scroll-viewport')!.scrollTop,
          }
        })

      // Row 1 is clipped and row 2 lies within the 25 px edge context (PRODUCT.md §20.8), so H skips both.
      await window.keyboard.press('H')

      await expect(row(3)).toBeFocused()
      expect(await focusedRowFit()).toEqual({ fits: true, scrollTop })

      await window.keyboard.press('L')

      expect(await focusedRowFit()).toEqual({ fits: true, scrollTop })
    },
  )

  // @requirement PRODUCT.md §20.8
  test(
    'j and k at the window edge scroll by about one row instead of centering the row',
    { tag: '@render' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: Array.from({ length: 100 }, (_, index) => ({ id: `n${index}`, text: `Row ${index}`, children: [] })),
        },
        location: { currentParentId: null, selectedNodeId: 'n0' },
      })
      const { window } = await launchTree(userDataDir)
      const focusedRow = (): Promise<{
        top: number
        bottom: number
        height: number
        scrollTop: number
        view: number[]
      }> =>
        window.evaluate(() => {
          const viewport = document.querySelector('.scroll-viewport')!
          const view = viewport.getBoundingClientRect()
          const row = document.activeElement!.closest('.node-row')!.getBoundingClientRect()
          return {
            top: row.top - view.top,
            bottom: view.bottom - row.bottom,
            height: row.height,
            scrollTop: viewport.scrollTop,
            view: [view.top, view.bottom],
          }
        })

      await expect(window.getByRole('textbox', { name: 'Node 1', exact: true })).toBeFocused()

      const start = await focusedRow()
      const rowsPerScreen = Math.floor((start.view[1]! - start.view[0]!) / start.height)

      // Walking down keeps the text line visible with one row of context, without centering it.
      let scrolledBy = 0
      for (let step = 0; step < rowsPerScreen + 2 && scrolledBy === 0; step += 1) {
        await window.keyboard.press('j')
        const state = await focusedRow()

        expect(state.top).toBeGreaterThanOrEqual(0)
        expect(state.bottom).toBeGreaterThanOrEqual(0)

        scrolledBy = state.scrollTop
        if (scrolledBy > 0) {
          expect(scrolledBy).toBeLessThanOrEqual(state.height * 3)

          const caret = await caretGeometry(window)

          expect(caret.bottom).toBeGreaterThanOrEqual(state.height * 0.9)
          expect(caret.bottom).toBeLessThanOrEqual(state.height * 1.1)
        }
      }

      expect(scrolledBy).toBeGreaterThan(0)

      // Walking back up scrolls the same way at the top edge: the row lands one row height below it.
      await window.keyboard.type('30j')
      await window.keyboard.press('Control+u')
      const before = (await focusedRow()).scrollTop
      for (let step = 0; step < rowsPerScreen * 2; step += 1) {
        await window.keyboard.press('k')
        const state = await focusedRow()

        expect(state.top).toBeGreaterThanOrEqual(0)

        if (state.scrollTop < before) {
          expect(state.top).toBeGreaterThanOrEqual(state.height * 0.9)
          expect(state.top).toBeLessThanOrEqual(state.height * 1.1)

          return
        }
      }
      throw new Error('Walking back up never scrolled the content.')
    },
  )

  test.describe(() => {
    test.use({ sharedApplicationReset: 'off' })
    /** A parent with expanded children that have expanded grandchildren; some of the text wraps over lines. */
    function longNestedSeed(): Parameters<typeof seedDocument>[1] {
      const wrapped = 'The quick brown fox jumps over the lazy dog. '.repeat(7).trim()
      const children = Array.from({ length: 40 }, (_, index) => ({
        id: `c${index}`,
        text: index % 3 === 0 ? `C${index} ${wrapped}` : `Child ${index}`,
        children: [0, 1].map((child) => ({
          id: `g${index}_${child}`,
          text: (index + child) % 4 === 0 ? `G${index}.${child} ${wrapped}` : `Grand ${index}.${child}`,
          children: [],
        })),
      }))
      return {
        document: { roots: [{ id: 'p', text: 'Parent', children }] },
        location: { currentParentId: 'p', selectedNodeId: 'c0' },
        view: { expandedIds: children.map((child) => child.id) },
      } as Parameters<typeof seedDocument>[1]
    }

    const selectedRowGeometry = (window: Page): Promise<{ top: number; gap: number; scrollTop: number; max: number }> =>
      window.evaluate(() => {
        const viewport = document.querySelector('.scroll-viewport')!
        const view = viewport.getBoundingClientRect()
        const active = document.activeElement as HTMLElement
        const row = (active.closest('.node-row') ?? active.parentElement!).getBoundingClientRect()
        return {
          top: Math.round(row.top - view.top),
          gap: Math.round(view.bottom - row.bottom),
          scrollTop: Math.round(viewport.scrollTop),
          max: Math.round(viewport.scrollHeight - viewport.clientHeight),
        }
      })

    // @requirement PRODUCT.md §20.8
    test(
      'reaches the same scroll position at the document edges by walking, gg, and G',
      { tag: '@render' },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, longNestedSeed())
        const { window } = await launchTree(userDataDir)

        await expect(window.locator('.node-input:focus')).toHaveCount(1)

        const settled = async (): Promise<Awaited<ReturnType<typeof selectedRowGeometry>>> => {
          let previous = await selectedRowGeometry(window)
          for (let attempt = 0; attempt < 20; attempt += 1) {
            await window.waitForTimeout(30)
            const next = await selectedRowGeometry(window)
            if (JSON.stringify(next) === JSON.stringify(previous)) return next
            previous = next
          }
          return previous
        }

        // From the top: G first, then a walk down from the top, then the same from the other direction.
        await window.keyboard.press('G')
        const lastByG = await settled()

        await window.keyboard.type('gg')
        const firstByGg = await settled()
        for (let step = 0; step < 125; step += 1) await window.keyboard.press('j')

        expect(await settled()).toEqual(lastByG)

        for (let step = 0; step < 125; step += 1) await window.keyboard.press('k')

        expect(await settled()).toEqual(firstByGg)
        expect(firstByGg.scrollTop).toBe(0)
        expect(lastByG.scrollTop).toBe(lastByG.max)
      },
    )

    // @requirement PRODUCT.md §20.8
    test(
      'H and L choose rows clear of the edge context and do not scroll',
      { tag: ['@linux', '@render'] },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, longNestedSeed())
        const { window } = await launchTree(userDataDir)

        await expect(window.locator('.node-input:focus')).toHaveCount(1)

        await window.keyboard.type('30j')

        await expect.poll(async () => (await selectedRowGeometry(window)).scrollTop).toBeGreaterThan(0)

        const resting = await selectedRowGeometry(window)

        await window.keyboard.press('H')

        await expect.poll(async () => (await selectedRowGeometry(window)).top).toBeLessThan(resting.top)

        const afterH = await selectedRowGeometry(window)

        expect(afterH.top).toBeGreaterThanOrEqual(25)
        expect(afterH.scrollTop).toBe(resting.scrollTop)

        await window.keyboard.press('L')

        await expect.poll(async () => (await selectedRowGeometry(window)).top).toBeGreaterThan(afterH.top)

        const afterL = await selectedRowGeometry(window)

        expect(afterL.gap).toBeGreaterThanOrEqual(25)
        expect(afterL.scrollTop).toBe(resting.scrollTop)
      },
    )

    // @requirement PRODUCT.md §20.8
    test(
      'a click on a fully visible row near the edge does not move the content',
      { tag: '@render' },
      async ({ userDataDir }) => {
        seedDocument(userDataDir, longNestedSeed())
        const { window } = await launchTree(userDataDir)

        await expect(window.locator('.node-input:focus')).toHaveCount(1)

        await window.keyboard.type('30j')
        // Bring the focused row's neighbour to 10 px above the bottom edge: fully visible, inside the context.
        const target = await window.evaluate(() => {
          const viewport = document.querySelector('.scroll-viewport')!
          const view = viewport.getBoundingClientRect()
          const rows = [...document.querySelectorAll<HTMLElement>('.node-row')]
          const row = rows.find((candidate) => {
            const rect = candidate.getBoundingClientRect()
            return rect.height <= 30 && rect.top > view.top + 100
          })!
          viewport.scrollTop += row.getBoundingClientRect().bottom - (view.bottom - 10)
          return row.dataset.nodeId!
        })
        const scrollTop = (): Promise<number> =>
          window.evaluate(() => Math.round(document.querySelector('.scroll-viewport')!.scrollTop))
        const before = await scrollTop()

        await window.locator(`.node-row[data-node-id="${target}"] .node-input`).click()
        await window.waitForTimeout(150)

        expect(await scrollTop()).toBe(before)
      },
    )
  })

  test.describe(() => {
    test.use({ sharedApplicationReset: 'off' })
    test('changes, replaces, swaps, and cases a Visual selection', { tag: '@render' }, async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: { roots: [{ id: 'root', text: 'AbCd', children: [] }] },
        location: { currentParentId: null, selectedNodeId: 'root' },
      })
      const { window } = await launchTree(userDataDir)
      const editor = node(window, 1)

      await setCursor(editor, 0)
      await window.keyboard.press('v')
      await window.keyboard.press('l')
      await window.keyboard.press('o')
      await window.keyboard.press('g')
      await window.keyboard.press('u')

      await expect(editor).toHaveValue('abCd')
      // Vim leaves the caret at the start of the operated range for a Visual-mode case change.
      await expect(editor).toHaveJSProperty('selectionStart', 0)
      await expect(editor).toHaveJSProperty('selectionEnd', 1)
      await expect(editor).toHaveScreenshot('vim-visual-case-caret-light.png')

      await window.emulateMedia({ colorScheme: 'dark' })

      await expect(editor).toHaveScreenshot('vim-visual-case-caret-dark.png')

      await window.emulateMedia({ colorScheme: 'light' })

      await setCursor(editor, 0)
      await window.keyboard.press('v')
      await window.keyboard.press('l')
      await lockSystemClipboard()
      await window.keyboard.press('y')
      await window.keyboard.press('$')
      await window.keyboard.press('v')
      await window.keyboard.press('h')
      await window.keyboard.type('999999999999p')

      await expect(editor).toHaveValue('abCd')
      await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')
      await expect(editor).toHaveJSProperty('selectionStart', 2)
      await expect(editor).toHaveJSProperty('selectionEnd', 4)

      await window.keyboard.press('p')

      await expect(editor).toHaveValue('abab')

      await setCursor(editor, 0)
      await window.keyboard.press('v')
      await window.keyboard.press('l')
      await window.keyboard.press('c')
      await window.keyboard.type('Z')
      await window.keyboard.press('Escape')

      await expect(editor).toHaveValue('Zab')
    })
  })

  test(
    'ends character Visual on a focus-changing shortcut and clears a whole-node Visual exit',
    {
      tag: '@input',
    },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'alpha', text: 'Alpha', children: [] },
            { id: 'bravo', text: 'Bravo', children: [] },
            { id: 'charlie', text: 'Charlie', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'alpha' },
      })
      const { window } = await launchTree(userDataDir)
      const alpha = node(window, 1)
      await alpha.focus()

      await setCursor(alpha, 0)

      // A focus-changing shortcut ends character Visual mode, as reaching another place does in Vim,
      // so the reached node shows the Normal block and the next motion moves it.
      await window.keyboard.press('v')
      await window.keyboard.press('l')

      await expect(alpha).toHaveJSProperty('selectionStart', 0)
      await expect(alpha).toHaveJSProperty('selectionEnd', 2)

      await window.keyboard.press('Meta+.')

      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

      const heading = window.getByRole('textbox', { name: 'Current parent' })

      await expect(heading).toHaveValue('Alpha')

      await window.keyboard.press('l')

      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      await expect(heading).toHaveJSProperty('selectionStart', 1)
      await expect(heading).toHaveJSProperty('selectionEnd', 2)

      // A whole-node Visual g prefix must not survive Escape and turn the next Normal d into gd.

      await window.keyboard.press('Meta+,')

      await expect(heading).toHaveCount(0)

      const alphaAgain = node(window, 1)

      await expect(alphaAgain).toHaveValue('Alpha')

      await alphaAgain.focus()

      await window.keyboard.press('V')

      await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL NODE')

      await window.keyboard.press('g')
      await window.keyboard.press('Escape')

      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

      await lockSystemClipboard()
      await window.keyboard.press('d')
      await window.keyboard.press('d')

      await expect(window.locator('.node-row')).toHaveCount(2)
      await expect(node(window, 1)).toHaveValue('Bravo')
    },
  )

  // @requirement PRODUCT.md §20.2.6
  test(
    'ends character Visual at the Normal block when an undo or a top-level leave changes nothing',
    {
      tag: ['@linux', '@input'],
    },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: { roots: [{ id: 'alpha', text: 'Alpha', children: [] }] },
        location: { currentParentId: null, selectedNodeId: 'alpha' },
      })
      const { window } = await launchTree(userDataDir)
      const alpha = node(window, 1)
      await alpha.focus()
      await setCursor(alpha, 0)
      await window.keyboard.press('v')
      await window.keyboard.press('l')
      await window.keyboard.press('l')

      await expect(alpha).toHaveJSProperty('selectionStart', 0)
      await expect(alpha).toHaveJSProperty('selectionEnd', 3)

      // Nothing is undone and nothing else places a caret, so only the Normal block may remain, at
      // the active end, rather than the old highlight under a NORMAL indicator.
      await window.keyboard.press('Meta+z')

      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      await expect(alpha).toHaveJSProperty('selectionStart', 2)
      await expect(alpha).toHaveJSProperty('selectionEnd', 3)

      await window.keyboard.press('v')
      await window.keyboard.press('h')

      await expect(alpha).toHaveJSProperty('selectionStart', 1)
      await expect(alpha).toHaveJSProperty('selectionEnd', 3)

      await window.keyboard.press('Meta+,')

      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      await expect(alpha).toHaveJSProperty('selectionStart', 1)
      await expect(alpha).toHaveJSProperty('selectionEnd', 2)

      await window.keyboard.press('x')

      await expect(alpha).toHaveValue('Apha')
    },
  )

  // @requirement PRODUCT.md §20.2.6
  // @requirement PRODUCT.md §23.5
  test('ends character Visual when an Agenda day collapse hides the entry that holds it', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      version: 8,
      document: {
        roots: [{ id: 'first', text: 'Tree origin', children: [] }],
        agendaDays: [agendaDay('2026-10-10', [{ id: 'calendar', text: 'alpha beta gamma', children: [] }])],
      },
      location: { currentParentId: null, selectedNodeId: 'first' },
    })
    const { app, window } = await launchTree(userDataDir)
    await setAgendaToday(window)
    await showView(app, 'agenda')
    const entry = window.locator('[data-node-id="calendar"] .node-input')
    await entry.click()
    await window.keyboard.press('Escape')
    for (const key of ['0', 'f', 'a', 'v', 'e']) await window.keyboard.press(key)

    await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL')

    // The collapse moves selection and focus to the day row; a selection the user never made must
    // not appear there under a VISUAL indicator.
    await window.getByRole('button', { name: 'Collapse Sat Oct 10', exact: true }).click()

    const saturday = window.getByRole('textbox', { name: 'Sat Oct 10', exact: true })

    await expect(entry).toHaveCount(0)
    await expect(saturday).toHaveAttribute('data-selected', 'true')
    await expect(saturday).toBeFocused()
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
  })

  // @requirement PRODUCT.md §20.2.6
  test(
    'drops a pending Normal-mode command before Cmd+A and undo',
    { tag: ['@linux', '@input'] },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [{ id: 'alpha', text: 'one two three', children: [] }],
        },
        location: { currentParentId: null, selectedNodeId: 'alpha' },
      })
      const { window } = await launchTree(userDataDir)
      const alpha = node(window, 1)
      await alpha.focus()

      await setCursor(alpha, 0)

      // Cmd+A replaces the selection but runs on the same input, so it must drop a pending operator
      // before the next motion can consume it.
      await window.keyboard.press('d')
      await window.keyboard.press('Meta+a')
      await window.keyboard.press('w')

      await expect(alpha).toHaveValue('one two three')

      // The undo shortcut also runs on the same input without blurring.
      await window.keyboard.press('d')
      await window.keyboard.press('Meta+z')
      await window.keyboard.press('$')

      await expect(alpha).toHaveValue('one two three')
    },
  )

  test(
    'exits whole-node Visual on a focus-changing shortcut',
    { tag: ['@linux', '@input'] },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            { id: 'alpha', text: 'Alpha', children: [] },
            { id: 'bravo', text: 'Bravo', children: [] },
            { id: 'charlie', text: 'Charlie', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'alpha' },
      })
      const { window } = await launchTree(userDataDir)
      const alpha = node(window, 1)
      await alpha.focus()

      await setCursor(alpha, 0)

      await window.keyboard.press('V')
      await window.keyboard.press('j')

      await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL NODE')
      await expect(window.locator('.node-row-visual-selected')).toHaveCount(2)

      // The range belongs to the displayed level, so entering the focused node must end the mode
      // instead of leaving a range that the new level cannot resolve.
      await window.keyboard.press('Meta+.')

      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      await expect(window.getByRole('textbox', { name: 'Current parent' })).toHaveValue('Bravo')

      await window.keyboard.press('Meta+,')

      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      await expect(window.locator('.node-row-visual-selected')).toHaveCount(0)
      await expect(node(window, 1)).toHaveValue('Alpha')

      // Cmd+A also ends whole-node Visual, and the full selection it applies must survive the exit.
      await node(window, 1).focus()

      await window.keyboard.press('V')

      await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL NODE')

      await window.keyboard.press('Meta+a')

      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      await expect(node(window, 1)).toHaveJSProperty('selectionStart', 0)
      await expect(node(window, 1)).toHaveJSProperty('selectionEnd', 5)
    },
  )

  // @requirement PRODUCT.md §20.2.6
  test(
    'ends character Visual after a paste and moves the Normal block from the paste end',
    {
      tag: ['@boundary', '@render'],
    },
    async ({ userDataDir }) => {
      await lockSystemClipboard()
      seedDocument(userDataDir, {
        document: { roots: [{ id: 'alpha', text: 'Alpha', children: [] }] },
        location: { currentParentId: null, selectedNodeId: 'alpha' },
      })
      const { app, window } = await launchTree(userDataDir)
      const editor = node(window, 1)
      await editor.focus()

      await setCursor(editor, 0)
      await window.keyboard.press('v')
      await window.keyboard.press('l')
      await window.keyboard.press('l')

      await expect(editor).toHaveJSProperty('selectionStart', 0)
      await expect(editor).toHaveJSProperty('selectionEnd', 3)

      await writeClipboardText(app, 'PASTED')
      await window.evaluate(() => {
        document.addEventListener('paste', (event) => event.preventDefault(), true)
      })

      await window.keyboard.press('Meta+v')

      await expect(editor).toHaveValue('PASTEDAlpha')
      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

      // The paste replaced the selection, so Visual mode ended; the next motion moves the Normal block
      // from the paste end rather than re-selecting from the pre-paste anchor.
      await window.keyboard.press('l')

      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      await expect(editor).toHaveJSProperty('selectionStart', 7)
      await expect(editor).toHaveJSProperty('selectionEnd', 8)
      await expect(window.locator('.node-list')).toHaveScreenshot(macOSSnapshot('vim-paste-ends-visual-light.png'))
    },
  )

  test('keeps whole-node Visual mode and its range across a paste', { tag: '@boundary' }, async ({ userDataDir }) => {
    await lockSystemClipboard()
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'alpha', text: 'Alpha', children: [] },
          { id: 'bravo', text: 'Bravo', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'alpha' },
    })
    const { app, window } = await launchTree(userDataDir)
    const alpha = node(window, 1)
    await alpha.focus()

    await setCursor(alpha, 0)
    await window.keyboard.press('V')
    await window.keyboard.press('j')

    await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL NODE')
    await expect(window.locator('.node-row-visual-selected')).toHaveCount(2)

    await writeClipboardText(app, 'X')

    await window.keyboard.press('Meta+v')

    // A paste is not a focus-changing command, so the whole-node range survives and the paste lands
    // in the focused node's text.
    await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL NODE')
    await expect(window.locator('.node-row-visual-selected')).toHaveCount(2)
    await expect(node(window, 2)).toHaveValue('XBravo')

    await window.keyboard.press('Escape')

    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
  })

  test.describe('shared navigation reset', { tag: '@boundary' }, () => {
    for (const selection of ['character', 'whole-node'] as const) {
      test(`poisons ${selection} Visual memory and registers before reset`, async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: {
            roots: [
              { id: 'poison', text: 'POISON', children: [] },
              { id: 'peer', text: 'PEER', children: [] },
            ],
          },
          location: { currentParentId: null, selectedNodeId: 'poison' },
        })
        const { app, window } = await launchTree(userDataDir)
        const editor = node(window, 1)

        await setCursor(editor, 0)
        await lockSystemClipboard()
        if (selection === 'character') {
          await editor.press('v')
          await editor.press('l')
          await editor.press('y')

          await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('PO')

          await editor.press('x')

          await expect(editor).toHaveValue('OISON')
        } else {
          await editor.press('x')

          await expect(editor).toHaveValue('OISON')

          await editor.press('y')
          await editor.press('y')

          await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('OISON')
        }

        await editor.press(selection === 'character' ? 'v' : 'V')
        await window.keyboard.press(selection === 'character' ? 'l' : 'j')
        const expectedMode = selection === 'character' ? 'VISUAL' : 'VISUAL NODE'

        await expect(window.getByLabel('Vim mode')).toHaveText(expectedMode)

        await window.keyboard.press('Escape')
        await window.keyboard.press('g')
        await window.keyboard.press('v')

        await expect(window.getByLabel('Vim mode')).toHaveText(expectedMode)
        if (selection === 'whole-node') {
          await expect(window.locator('.node-row-visual-selected')).toHaveCount(2)
        }
      })

      test(`starts clean after ${selection} navigation and register poison`, async ({ userDataDir }) => {
        seedDocument(userDataDir, {
          document: {
            roots: [
              { id: 'clean', text: 'abc', children: [] },
              { id: 'neighbor', text: 'def', children: [] },
            ],
          },
          location: { currentParentId: null, selectedNodeId: 'clean' },
        })
        const { app, window } = await launchTree(userDataDir)
        const editor = node(window, 1)

        await expect(editor).toBeFocused()
        await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

        await writeClipboardText(app, '')
        for (const command of ['p', 'P', '.', 'u', 'gv']) {
          for (const key of command) await editor.press(key)

          await expect(nodeTexts(window)).resolves.toEqual(['abc', 'def'])
          await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
          await expect(window.locator('.node-row-visual-selected')).toHaveCount(0)
        }

        await expect(editor).toBeFocused()
        await expect(editor).toHaveJSProperty('selectionStart', 0)
        await expect(editor).toHaveJSProperty('selectionEnd', 1)
      })
    }
  })
})
