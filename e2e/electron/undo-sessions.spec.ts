// @editing-modes: both
import {
  clickApplicationMenuItem,
  configureHiddenParallelTests,
  describeForEachEditingMode,
  expect,
  firePaste,
  launchTree,
  node,
  test,
  typeInto,
  writeClipboardText,
} from './fixtures'

describeForEachEditingMode('text edit sessions', ({ mode }) => {
  configureHiddenParallelTests()

  const typeAcrossPause = async (userDataDir: string) => {
    const { window } = await launchTree(userDataDir)
    await window.clock.install()

    await typeInto(node(window, 1), 'first')
    await window.clock.fastForward(5_200)
    await typeInto(node(window, 1), ' second')

    await expect(node(window, 1)).toHaveValue('first second')

    await window.keyboard.press('Meta+z')

    return window
  }

  // @requirement PRODUCT.md §10
  if (mode === 'standard')
    test('starts a new undo entry after five seconds without a text change', async ({ userDataDir }) => {
      const window = await typeAcrossPause(userDataDir)

      await expect(node(window, 1)).toHaveValue('first')

      await window.keyboard.press('Meta+z')

      await expect(node(window, 1)).toHaveValue('')
    })

  // @requirement PRODUCT.md §20.2.10
  if (mode === 'vim')
    test('keeps one undo entry for a Vim Insert session across a pause of five seconds', async ({ userDataDir }) => {
      const window = await typeAcrossPause(userDataDir)

      await expect(node(window, 1)).toHaveValue('')
    })

  // @requirement PRODUCT.md §20.2.10
  if (mode === 'vim')
    test('ends the Vim Insert undo entry when Vim editing is switched off', async ({ userDataDir }) => {
      const { app, window } = await launchTree(userDataDir)
      await window.clock.install()
      await typeInto(node(window, 1), 'first')
      await window.clock.fastForward(5_200)

      await clickApplicationMenuItem(app, 'Edit', 'Vim Editing')
      await expect(window.getByLabel('Vim mode')).toHaveCount(0)
      await window.keyboard.type(' second')

      await expect(node(window, 1)).toHaveValue('first second')

      await window.keyboard.press('Meta+z')

      await expect(node(window, 1)).toHaveValue('first')
    })

  // @requirement PRODUCT.md §10
  if (mode === 'standard')
    test('keeps standard typing out of a Vim Insert session started right after Vim is switched on', async ({
      userDataDir,
    }) => {
      const { app, window } = await launchTree(userDataDir)
      // The fake clock keeps the pause boundary from separating the two sessions on a slow run.
      await window.clock.install()
      await typeInto(node(window, 1), 'first')

      await clickApplicationMenuItem(app, 'Edit', 'Vim Editing')
      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
      await window.keyboard.press('Shift+A')
      await window.keyboard.type(' second')
      await window.keyboard.press('Escape')

      await expect(node(window, 1)).toHaveValue('first second')

      await window.keyboard.press('u')

      await expect(node(window, 1)).toHaveValue('first')
    })

  test('ends the edit session on cursor movement, paste, and structural commands', async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir)

    // An explicit cursor move separates the following edit from the previous session.
    await typeInto(node(window, 1), 'ab')
    await window.keyboard.press('ArrowLeft')
    await typeInto(node(window, 1), 'X')

    await expect(node(window, 1)).toHaveValue('aXb')

    await window.keyboard.press('Meta+z')

    await expect(node(window, 1)).toHaveValue('ab')

    // macOS moves the caret natively with Ctrl+B, which is an explicit cursor move too.
    if (process.platform === 'darwin') {
      await window.keyboard.press('End')
      await typeInto(node(window, 1), 'c')
      await window.keyboard.press('Control+b')
      await typeInto(node(window, 1), 'Y')

      await expect(node(window, 1)).toHaveValue('abYc')

      await window.keyboard.press('Meta+z')

      await expect(node(window, 1)).toHaveValue('abc')

      await window.keyboard.press('Meta+z')

      await expect(node(window, 1)).toHaveValue('ab')
    }

    await window.keyboard.press('Meta+z')

    await expect(node(window, 1)).toHaveValue('')

    // Paste is recorded separately from the preceding typing session.
    await typeInto(node(window, 1), 'ab')
    await window.keyboard.press('End')
    await writeClipboardText(app, 'Z')
    await firePaste(node(window, 1))

    await expect(node(window, 1)).toHaveValue('abZ')

    await window.keyboard.press('Meta+z')

    await expect(node(window, 1)).toHaveValue('ab')

    // A structural command is recorded separately from the text-editing session.
    await window.keyboard.press('Enter')

    await expect(window.locator('[aria-label^="Node "]')).toHaveCount(2)

    await window.keyboard.press('Meta+z')

    await expect(window.locator('[aria-label^="Node "]')).toHaveCount(1)
    await expect(node(window, 1)).toHaveValue('ab')

    await window.keyboard.press('Meta+z')

    await expect(node(window, 1)).toHaveValue('')
  })

  test('ends the edit session when focus switches to another node', async ({ userDataDir }) => {
    const { window } = await launchTree(userDataDir)

    await typeInto(node(window, 1), 'ab')
    await window.keyboard.press('Enter')
    await typeInto(node(window, 2), 'cd')
    await window.keyboard.press('ArrowUp')

    await expect(node(window, 1)).toBeFocused()

    await typeInto(node(window, 1), 'X')

    await expect(node(window, 1)).toHaveValue('abX')

    await window.keyboard.press('Meta+z')

    await expect(node(window, 1)).toHaveValue('ab')
    await expect(node(window, 2)).toHaveValue('cd')

    await window.keyboard.press('Meta+z')

    await expect(node(window, 2)).toHaveValue('')
  })
})

test.describe('Escape in standard editing', () => {
  test.use({ editingMode: 'standard' })

  test('leaves the text, caret, selection, and undo grouping unchanged', async ({ userDataDir }) => {
    const { window } = await launchTree(userDataDir)
    const editor = node(window, 1)
    const selection = () =>
      editor.evaluate((element) => [
        (element as HTMLTextAreaElement).selectionStart,
        (element as HTMLTextAreaElement).selectionEnd,
      ])

    await typeInto(editor, 'ab')
    await window.keyboard.press('ArrowLeft')
    await window.keyboard.press('Escape')

    await expect(editor).toBeFocused()
    await expect(editor).toHaveValue('ab')
    expect(await selection()).toEqual([1, 1])

    await window.keyboard.press('Meta+a')
    await window.keyboard.press('Escape')

    await expect(editor).toBeFocused()
    expect(await selection()).toEqual([0, 2])

    // Escape does not end the text session, so the edits before and after it undo together.
    await window.keyboard.press('End')
    await window.keyboard.type('c')
    await window.keyboard.press('Escape')
    await window.keyboard.type('d')

    await expect(editor).toHaveValue('abcd')

    await window.keyboard.press('Meta+z')

    await expect(editor).toHaveValue('ab')
  })
})
