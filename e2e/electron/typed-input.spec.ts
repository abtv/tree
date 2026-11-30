// @editing-modes: independent
import { expect, launchTree, node, seedDocument, setCursor, test, typeInto } from './fixtures'

const TYPED = 'a -> b => c != d == e <= f >= g :: h // i'

// src/renderer/typed-input.browser.test.tsx types realistic lines key by key in both editing modes, including
// links and caret positions. This Electron run types one line through the production renderer and owns the
// shared Insert typography baseline (docs/DEVELOPMENT.md §9).
// @requirement PRODUCT.md §13
test('types operator-like punctuation exactly as typed', { tag: '@render' }, async ({ userDataDir }) => {
  seedDocument(userDataDir, {
    document: { roots: [{ id: 'root', text: '', links: [], children: [] }] },
    location: { currentParentId: null, selectedNodeId: 'root' },
  })
  const { window } = await launchTree(userDataDir, { vimPreference: false })
  const editor = node(window, 1)

  await typeInto(editor, '')
  await setCursor(editor, 0)
  await editor.pressSequentially(TYPED)

  await expect(editor).toHaveText(TYPED)
  await expect(editor).toBeFocused()
  await expect(editor).toHaveScreenshot('typed-operator-punctuation-standard.png')
})
