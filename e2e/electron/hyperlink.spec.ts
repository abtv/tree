// @editing-modes: both
import {
  closeApp,
  describeForEachEditingMode,
  expect,
  fireIdleSave,
  firePaste,
  idleSavePoll,
  launchTree,
  node,
  nodeTexts,
  readPersisted,
  seedDocument,
  setCursor,
  test,
  tryReadPersisted,
  writeClipboardText,
} from './fixtures'

// Vim handles pointer presses in an editor itself, so the click-to-edit and Cmd+click case keeps both modes. Link
// recognition, draft restoration and paste-inside-link rules live in src/domain/document-links.test.ts and
// document.test.ts; typing URLs key by key lives in src/renderer/typed-input.browser.test.tsx.
describeForEachEditingMode('external hyperlinks', () => {
  test(
    'edits on plain click and opens on Cmd+click through the main process',
    { tag: ['@linux', '@boundary'] },
    async ({ userDataDir }) => {
      const { app, window } = await launchTree(userDataDir)

      await app.evaluate(({ shell }) => {
        const control = globalThis as typeof globalThis & { __openedUrls?: string[] }
        control.__openedUrls = []
        shell.openExternal = async (url: string): Promise<void> => {
          control.__openedUrls!.push(url)
        }
      })

      await writeClipboardText(app, 'https://example.com')
      await firePaste(node(window, 1))
      const initialUrl = window.url()

      await window.getByRole('link', { name: 'https://example.com' }).click()

      await expect(node(window, 1)).toBeFocused()
      expect(await app.evaluate(() => (globalThis as { __openedUrls?: string[] }).__openedUrls ?? [])).toEqual([])

      await window.getByRole('link', { name: 'https://example.com' }).click({ modifiers: ['Meta'] })

      await expect
        .poll(() => app.evaluate(() => (globalThis as { __openedUrls?: string[] }).__openedUrls ?? []))
        .toEqual(['https://example.com/'])
      expect(window.url()).toBe(initialUrl)
    },
  )
})

test.describe('external hyperlinks (mode-independent)', () => {
  // @requirement PRODUCT.md §13
  test(
    'recognizes URLs within every line of a native plain-text paste',
    { tag: ['@boundary', '@native-clipboard'] },
    async ({ userDataDir }) => {
      const url = 'https://example.com/path'
      const lines = [`See ${url} now`, `Second ${url} end`]
      const { app, window } = await launchTree(userDataDir)
      await writeClipboardText(app, lines.join('\n'))

      await window.keyboard.press('Meta+v')

      await expect.poll(() => nodeTexts(window)).toEqual(lines)
      for (const index of [1, 2]) {
        const link = node(window, index).getByRole('link')
        await expect(link).toHaveAttribute('href', url)
        await expect(link).toHaveCSS('color', 'rgb(58, 110, 165)')
      }
      await expect(node(window, 2)).toBeFocused()
      await closeApp(app)

      expect(readPersisted(userDataDir).document.roots.map((node) => node.links)).toEqual(
        lines.map((text) => [{ start: text.indexOf(url), end: text.indexOf(url) + url.length, url }]),
      )
    },
  )

  // @requirement PRODUCT.md §13
  test(
    'draws the hyperlinks of saved notes from their text, whatever link ranges were saved with them',
    { tag: ['@boundary', '@render'] },
    async ({ userDataDir }) => {
      const url = 'https://example.com/path'
      const joined = `(${url})`
      seedDocument(userDataDir, {
        document: {
          roots: [
            // Earlier builds saved link ranges: a separate address could have none, a joined one could have one.
            { id: 'bare', text: `Read ${url} today`, children: [] },
            { id: 'joined', text: joined, links: [{ start: 1, end: 1 + url.length, url }], children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'bare' },
      })
      const { window } = await launchTree(userDataDir)

      const link = node(window, 1).getByRole('link')
      await expect(link).toHaveText(url)
      await expect(link).toHaveAttribute('href', url)
      await expect(link).toHaveCSS('text-decoration-line', 'underline')
      // Only a plain text area has a value.
      await expect(node(window, 2)).toHaveValue(joined)
      await expect(node(window, 2).getByRole('link')).toHaveCount(0)
    },
  )
})

// The shared Insert link appearance keeps Standard-mode baselines (docs/DEVELOPMENT.md §8).
test.describe('external hyperlinks (standard editing)', () => {
  test.use({ editingMode: 'standard' })

  // @requirement PRODUCT.md §16.1.1
  test(
    'saves a deletion beside an unchanged link at idle, not immediately',
    { tag: ['@linux', '@boundary'] },
    async ({ userDataDir }, testInfo) => {
      const url = 'https://example.com'
      const text = `${url} remove this`
      const link = { start: 0, end: url.length, url }
      seedDocument(userDataDir, {
        document: { roots: [{ id: 'root', text, links: [link], children: [] }] },
        location: { currentParentId: null, selectedNodeId: 'root' },
      })
      const { window } = await launchTree(userDataDir)
      const editor = node(window, 1)
      await window.clock.install()
      await setCursor(editor, url.length)

      await window.keyboard.press('Shift+End')
      await window.keyboard.press('Backspace')

      await expect(editor).toHaveText(url)
      await expect(editor.getByRole('link')).toHaveAttribute('href', url)
      await window.evaluate(() => globalThis.window.treeApi.load())
      expect(readPersisted(userDataDir).document.roots[0]?.text).toBe(text)
      await editor.screenshot({ path: testInfo.outputPath('unchanged-link-after-delete.png') })

      await fireIdleSave(window)

      await expect
        .poll(() => tryReadPersisted(userDataDir)?.document.roots[0], idleSavePoll)
        .toMatchObject({
          text: url,
          links: [link],
        })
    },
  )

  test(
    'edits linked characters with immediate styling and destination updates',
    { tag: '@render' },
    async ({ userDataDir }) => {
      const url = 'https://example.com'
      seedDocument(userDataDir, {
        document: { roots: [{ id: 'root', text: url, links: [{ start: 0, end: url.length, url }], children: [] }] },
        location: { currentParentId: null, selectedNodeId: 'root' },
      })
      const { window } = await launchTree(userDataDir)
      const editor = node(window, 1)
      await editor.focus()

      await setCursor(editor, 2)
      await editor.press('Backspace')

      await expect(editor).toHaveText('htps://example.com')
      await expect(editor.getByRole('link')).toHaveCount(0)
      await expect(editor).toHaveAttribute('contenteditable', 'true')

      await editor.press('t')
      const link = editor.getByRole('link', { name: url })

      await expect(link).toHaveAttribute('href', url)
      await expect(link).toHaveCSS('text-decoration-line', 'underline')
      await expect(link).toHaveCSS('color', 'rgb(58, 110, 165)')

      await setCursor(editor, url.length)
      await editor.press('/')
      await editor.press('a')

      await expect(editor.getByRole('link', { name: `${url}/a` })).toHaveAttribute('href', `${url}/a`)
      await expect(editor).toHaveScreenshot('editable-link-insert-light-standard.png')

      await window.emulateMedia({ colorScheme: 'dark' })

      await expect(editor.getByRole('link')).toHaveCSS('color', 'rgb(140, 208, 211)')
      await expect(editor).toHaveScreenshot('editable-link-insert-dark-standard.png')
    },
  )
})

test.describe('external hyperlinks (Vim editing only)', () => {
  // @requirement PRODUCT.md §13
  test(
    'retains a copied second-line URL through text-register put and history',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      const url = 'https://example.com/path'
      const line = `See ${url} now`
      const text = `First line\n${line}`
      seedDocument(userDataDir, {
        document: {
          roots: [
            {
              id: 'source',
              text,
              links: [{ start: text.indexOf(url), end: text.indexOf(url) + url.length, url }],
              children: [],
            },
            { id: 'target', text: 'Destination\nTarget', children: [] },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'source' },
      })
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal', vimPreference: true })
      await writeClipboardText(app, 'old clipboard')
      await setCursor(node(window, 1), 'First line\n'.length)

      await window.keyboard.press('y')
      await window.keyboard.press('$')
      await window.keyboard.press('j')
      await expect(node(window, 2)).toBeFocused()
      await window.keyboard.press('j')
      await window.keyboard.press('$')
      await window.keyboard.press('p')

      await expect.poll(() => nodeTexts(window)).toEqual([text, `Destination\nTarget${line}`])
      const link = node(window, 2).getByRole('link')
      await expect(link).toHaveAttribute('href', url)
      await expect(link).toHaveCSS('color', 'rgb(58, 110, 165)')

      await window.keyboard.press('u')
      await expect.poll(() => nodeTexts(window)).toEqual([text, 'Destination\nTarget'])
      await window.keyboard.press('Control+r')
      await expect(link).toHaveAttribute('href', url)
      await node(window, 1).focus()
      await expect(link).toHaveCSS('color', 'rgb(58, 110, 165)')
      await window.emulateMedia({ colorScheme: 'dark' })
      await expect(link).toHaveCSS('color', 'rgb(140, 208, 211)')
    },
  )

  // @requirement PRODUCT.md §13
  // @requirement PRODUCT.md §20.2.12
  // @requirement PRODUCT.md §20.2.16
  test(
    'opens the hyperlink under the Normal-mode caret with Enter',
    { tag: ['@linux', '@boundary'] },
    async ({ userDataDir }, testInfo) => {
      const url = 'https://example.com/page'
      // The leading h joins the address, so the word is no hyperlink until the h is deleted.
      const text = `h${url} B`
      seedDocument(userDataDir, {
        document: { roots: [{ id: 'root', text, children: [] }] },
        location: { currentParentId: null, selectedNodeId: 'root' },
      })
      // Normal mode is the editor's real startup state; most other E2E tests opt into an
      // Insert-mode session instead, so this test asks for the default explicitly.
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal', vimPreference: true })

      await app.evaluate(({ shell }) => {
        const control = globalThis as typeof globalThis & { __openedUrls?: string[] }
        control.__openedUrls = []
        shell.openExternal = async (openedUrl: string): Promise<void> => {
          control.__openedUrls!.push(openedUrl)
        }
      })
      const editor = node(window, 1)
      const anchor = editor.getByRole('link', { name: url, exact: true })
      const openedUrls = () => app.evaluate(() => (globalThis as { __openedUrls?: string[] }).__openedUrls ?? [])

      // The address inside the joined word (index 1) is plain text, so Enter opens nothing.
      await expect(anchor).toHaveCount(0)
      await setCursor(editor, 1)
      await window.keyboard.press('Enter')

      await expect.poll(openedUrls).toEqual([])

      // Deleting the h leaves the address as a word of its own. The block is on its first character.
      await setCursor(editor, 0)
      await window.keyboard.press('x')

      await expect.poll(() => nodeTexts(window)).toEqual([`${url} B`])
      await expect(anchor).toHaveAttribute('href', url)
      await expect(editor).toBeFocused()
      await expect(editor).toHaveCSS('cursor', 'default')
      await editor.screenshot({ path: testInfo.outputPath('hyperlink-after-adjacent-vim-delete.png') })
      await window.keyboard.press('Enter')

      await expect.poll(openedUrls).toEqual([url])

      // Last character of the link.
      await setCursor(editor, url.length - 1)
      await window.keyboard.press('Enter')

      await expect.poll(openedUrls).toEqual([url, url])

      // The space after the link (index url.length): no link there, Enter does nothing.
      await setCursor(editor, url.length)
      await window.keyboard.press('Enter')

      await expect.poll(openedUrls).toEqual([url, url])

      await window.keyboard.press('u')

      await expect.poll(() => nodeTexts(window)).toEqual([text])
      await expect(anchor).toHaveCount(0)
      await setCursor(editor, 1)
      await window.keyboard.press('Enter')
      await expect.poll(openedUrls).toEqual([url, url])
    },
  )
})
