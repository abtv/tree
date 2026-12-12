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

// The pause boundary, the Vim Insert hold, the node switch and standard Escape run through the real App and store in
// src/renderer/App.undo-sessions.test.tsx and src/renderer/editing.browser.test.tsx. These cases keep the native Vim
// Editing menu toggles, the macOS Ctrl+B caret move and the system-clipboard paste.
describeForEachEditingMode('text edit sessions', ({ mode }) => {
  configureHiddenParallelTests()

  // @requirement PRODUCT.md §20.2.10
  if (mode === 'vim')
    test(
      'ends the Vim Insert undo entry when Vim editing is switched off',
      { tag: ['@linux', '@boundary'] },
      async ({ userDataDir }) => {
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
      },
    )

  // @requirement PRODUCT.md §10
  if (mode === 'standard')
    test(
      'keeps standard typing out of a Vim Insert session started right after Vim is switched on',
      { tag: ['@linux', '@boundary'] },
      async ({ userDataDir }) => {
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
      },
    )

  test(
    'ends the edit session on cursor movement, paste, and structural commands',
    { tag: ['@input', '@boundary'] },
    async ({ userDataDir }) => {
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
    },
  )
})
