// @editing-modes: independent
import { expect, launchTree, node, seedDocument, test } from './fixtures'
import { expectExternalDropBlocked } from '../external-drop'

// The window-capture guard is mode-independent; `e2e/web/external-drop.spec.mts` checks both modes in Chrome.
test.describe('external drops', () => {
  // @requirement PRODUCT.md §11
  test(
    'rejects external HTML before native insertion in rich and plain editors',
    { tag: '@input' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            {
              id: 'rich',
              text: 'https://ab Original',
              links: [{ start: 0, end: 10, url: 'https://ab' }],
              children: [],
            },
            { id: 'plain', text: 'Original', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'rich' },
      })
      const { window } = await launchTree(userDataDir)

      await expect(node(window, 1)).toHaveAttribute('contenteditable', 'true')
      await expectExternalDropBlocked(window, node(window, 1))
      await expectExternalDropBlocked(window, node(window, 2))
    },
  )
})
