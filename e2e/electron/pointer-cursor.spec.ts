// @editing-modes: both
import {
  describeForEachEditingMode,
  expect,
  launchTree,
  node,
  seedDocument,
  setMainWindowContentSize,
  test,
} from './fixtures'

describeForEachEditingMode('pointer cursor', () => {
  // @requirement PRODUCT.md §20.8
  test('keeps the cursor on a clicked empty final line of a clipped Tree node', async ({ userDataDir }) => {
    const text = 'Synthetic text line.\n'.repeat(60)
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'first', text: 'First node', children: [] },
          { id: 'long', text, children: [] },
          { id: 'last', text: 'Last node', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'first' },
    })
    const { app, window } = await launchTree(userDataDir)
    await setMainWindowContentSize(app, { width: 640, height: 420 })
    const input = node(window, 2)
    await expect(input).not.toBeFocused()
    const { x, y, before } = await input.evaluate((element) => {
      const viewport = element.closest('.scroll-viewport')!
      const style = getComputedStyle(element)
      const blankLineBottom = () => element.getBoundingClientRect().bottom - Number.parseFloat(style.paddingBottom)
      viewport.scrollTop += blankLineBottom() - viewport.getBoundingClientRect().bottom + 5
      return {
        x: element.getBoundingClientRect().left + Number.parseFloat(style.paddingLeft) + 4,
        y: blankLineBottom() - Number.parseFloat(style.lineHeight) / 2,
        before: viewport.scrollTop,
      }
    })

    await window.mouse.click(x, y)
    await expect(input).toBeFocused()
    await window.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )

    const after = await input.evaluate((element) => {
      if (!(element instanceof HTMLTextAreaElement)) throw new Error('The plain node did not render a textarea')
      const viewport = element.closest('.scroll-viewport')!
      const paddingBottom = Number.parseFloat(getComputedStyle(element).paddingBottom)
      return {
        offset: element.selectionStart,
        end: element.selectionEnd,
        gap: viewport.getBoundingClientRect().bottom - element.getBoundingClientRect().bottom + paddingBottom,
        scroll: viewport.scrollTop,
      }
    })
    expect(after.offset).toBe(text.length)
    expect(after.end).toBe(text.length)
    expect(after.scroll).toBeLessThan(before)
    expect(after.gap).toBeGreaterThanOrEqual(0)
  })
})
