// @editing-modes: both
import {
  describeForEachEditingMode,
  expect,
  launchTree,
  node,
  seedDocument,
  setCursor,
  setMainWindowBounds,
  test,
} from './fixtures'

// The compact window uses the desktop font and the native frame. Only Vim can
// release the space before the outline because standard editing keeps its drag handle there.
describeForEachEditingMode('compact desktop layout', ({ mode, screenshotName }) => {
  // @requirement PRODUCT.md §2.1.1
  test('fits the outline to the editing mode at 400 points and below', { tag: '@render' }, async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      version: 7,
      document: {
        roots: [
          { id: 'first', text: 'Add a focus mode for small windows', children: [] },
          { id: 'second', text: 'Color themes', children: [{ id: 'child', text: 'Choose a color', children: [] }] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'first' },
      view: { expandedIds: ['second'] },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal', appearance: 'light' })
    const editor = node(window, 1)
    const position = () => editor.evaluate((field) => (field as HTMLTextAreaElement).selectionStart)
    const geometry = () =>
      window.evaluate(() => {
        const inputs = Array.from(document.querySelectorAll('.node-row .node-input'))
        const left = inputs.map(
          (input) => input.getBoundingClientRect().left + parseFloat(getComputedStyle(input).paddingLeft),
        )
        return {
          start: left[0],
          indent: left[2]! - left[1]!,
          trailing: innerWidth - inputs[0]!.getBoundingClientRect().right,
        }
      })
    await editor.focus()
    await setCursor(editor, 5)
    await window.mouse.move(290, 290)

    for (const width of [320, 401, 400]) {
      await setMainWindowBounds(app, { width, height: 320 })
      await expect.poll(() => window.evaluate(() => innerWidth)).toBe(width)
      const narrow = width <= 400
      const compactVim = narrow && mode === 'vim'

      await expect
        .poll(geometry)
        .toEqual({ start: compactVim ? 42 : 68, indent: narrow ? 16 : 20, trailing: compactVim ? 12 : 28 })
      await expect(editor).toBeFocused()
      expect(await position()).toBe(5)
      if (width === 320 && compactVim) {
        await expect(window.locator('.node-list')).toHaveScreenshot(screenshotName('compact-plain.png'))
      }
    }
  })
})
