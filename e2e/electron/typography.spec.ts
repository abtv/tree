// @editing-modes: independent
import {
  expect,
  launchTree,
  node,
  screenshotContentSize,
  seedDocument,
  setMainWindowContentSize,
  test,
  typeInto,
} from './fixtures'

// The disabled ligatures are set on the document root, whatever the editing mode. The shared Insert typography keeps
// Standard-mode baselines (docs/DEVELOPMENT.md §8), so these cases run once, in Standard editing, with the baseline
// names they had under the per-mode helper.
test.describe('typography (standard editing)', { tag: '@render' }, () => {
  test.use({ editingMode: 'standard' })

  // @requirement PRODUCT.md §20.3
  test('typed URL characters render as typed, without font ligatures', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'root', text: '', links: [], children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'root' },
    })
    const { app, window } = await launchTree(userDataDir)

    await setMainWindowContentSize(app, screenshotContentSize)
    const editor = node(window, 1)

    await typeInto(editor, 'http://localhost:8080 test me')

    await expect(editor).toHaveText('http://localhost:8080 test me')
    // The bundled font draws "://l" as a ligature that moves the second slash and reads as ": /l".
    await expect(editor).toHaveCSS('font-variant-ligatures', 'none')
    await expect(editor).toHaveScreenshot('typed-url-without-ligatures-standard.png')
  })

  // @requirement PRODUCT.md §20.3
  test('linked text renders without font ligatures', async ({ userDataDir }) => {
    const url = 'http://localhost:8080'
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'root', text: url, links: [{ start: 0, end: url.length, url }], children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'root' },
    })
    const { app, window } = await launchTree(userDataDir)

    await setMainWindowContentSize(app, screenshotContentSize)
    const editor = node(window, 1)

    await expect(editor).toHaveAttribute('contenteditable', 'true')
    await expect(editor).toHaveCSS('font-variant-ligatures', 'none')
    await expect(editor).toHaveScreenshot('linked-url-without-ligatures-standard.png')
  })
})
