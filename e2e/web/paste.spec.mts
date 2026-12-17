// @editing-modes: independent
import { test, expect, capture, pressPaste, primaryKey } from './fixtures.mts'

// @requirement PRODUCT.md §13.1
test('keeps every link in a long rich selection copied between nodes', async ({ newContext, baseURL }) => {
  const context = await newContext()
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const page = await context.newPage()
  await page.goto(baseURL!)
  await page.waitForFunction(() => window.prototypeStore?.getSnapshot().status === 'ready')
  await page.evaluate(() => window.treeApi.setVimEnabled(false))
  await page.reload()
  const input = page.locator('.node-row[data-node-id="welcome"] .node-input')
  // The first link must survive even when it touches an unlinked letter.
  await input.fill('X')
  const urls = Array.from({ length: 101 }, (_, index) => `https://example.test/${index}`)
  const text = urls.join(' ')
  await page.evaluate((value) => navigator.clipboard.writeText(value), text)
  await pressPaste(page)
  await expect(input.locator('a')).toHaveCount(urls.length)

  await page.keyboard.press(`${primaryKey}+a`)
  await page.keyboard.press(`${primaryKey}+c`)
  await expect
    .poll(() => page.evaluate(async () => (await navigator.clipboard.read())[0]?.types))
    .toContain('text/html')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await pressPaste(page)

  const pasted = page.getByRole('textbox', { name: 'Node 2', exact: true })
  await expect(pasted).toHaveText(`X${text}`)
  await expect(pasted.locator('a')).toHaveCount(urls.length)
  await expect(pasted.locator('a').last()).toHaveAttribute('href', urls.at(-1)!)
})

for (const vimEnabled of [false, true]) {
  // @requirement PRODUCT.md §13
  test(`recognizes a plain URL immediately after native paste (${vimEnabled ? 'Vim Insert' : 'standard'})`, async ({
    newContext,
    baseURL,
  }) => {
    const context = await newContext()

    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const page = await context.newPage()

    await page.goto(baseURL!)
    await page.waitForFunction(() => window.prototypeStore?.getSnapshot().status === 'ready')

    await page.evaluate(async (enabled) => {
      await window.treeApi.setVimEnabled(enabled)
    }, vimEnabled)
    await page.reload()
    const input = page.locator('.node-row[data-node-id="welcome"] .node-input')
    if (vimEnabled) {
      await input.click()
      await page.keyboard.press('i')
    }

    await input.fill('')
    const url = 'https://example.com/settings/data-controls'

    await page.evaluate(async (text) => navigator.clipboard.writeText(text), url)
    await pressPaste(page)
    const link = input.locator('a')

    await expect(link).toHaveText(url)
    await expect(link).toHaveAttribute('href', url)
    await expect(input).toBeFocused()

    await input.fill('')
    const surrounded = `First line\nSee ${url} now`
    await page.evaluate(async (text) => navigator.clipboard.writeText(text), surrounded)
    await pressPaste(page)

    const pastedInput = page.getByRole('textbox', { name: 'Node 2', exact: true })
    const pastedLink = pastedInput.locator('a')
    await expect(input).toHaveText('First line')
    await expect(pastedInput).toHaveText(`See ${url} now`)
    await expect(pastedLink).toHaveText(url)
    await expect(pastedLink).toHaveAttribute('href', url)
    await expect(pastedInput).toBeFocused()

    const opened = page.waitForEvent('popup')
    await pastedLink.click({ modifiers: [primaryKey] })
    const popup = await opened
    await popup.close()
    await capture(page, `native-url-paste-${vimEnabled ? 'vim' : 'standard'}.png`)
  })
}

// @requirement PRODUCT.md §1.4
test('uses native text paste in every Vim mode and editor location', async ({ newContext, baseURL }) => {
  const context = await newContext()
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const page = await context.newPage()
  await page.goto(baseURL!)
  await page.waitForFunction(() => window.prototypeStore?.getSnapshot().status === 'ready')
  await page.evaluate(async () => {
    await window.treeApi.save({
      version: 1,
      document: {
        roots: [
          {
            id: 'parent',
            text: 'https://ab Parent',
            links: [{ start: 0, end: 10, url: 'https://ab' }],
            children: [
              {
                id: 'child',
                text: 'https://ab Child',
                links: [{ start: 0, end: 10, url: 'https://ab' }],
                children: [],
              },
            ],
          },
        ],
      },
      location: { currentParentId: 'parent', selectedNodeId: 'child' },
    })
    await window.treeApi.setVimEnabled(true)
  })
  await page.reload()
  await page.waitForFunction(() => window.prototypeStore?.getSnapshot().status === 'ready')
  await page.evaluate(async () => {
    await navigator.clipboard.writeText('PASTED')
    navigator.clipboard.read = async () => {
      throw new Error('Separate clipboard read forbidden')
    }
  })
  for (const scope of ['tree', 'parent']) {
    const input =
      scope === 'parent'
        ? page.getByRole('textbox', { name: 'Current parent', exact: true })
        : page.locator('.node-row[data-node-id="child"] .node-input')
    for (const mode of ['normal', 'insert', 'replace', 'visual']) {
      await input.click()
      await page.keyboard.press('Escape')
      await page.keyboard.press('0')
      if (mode === 'insert') await page.keyboard.press('i')
      if (mode === 'replace') await page.keyboard.press('R')
      if (mode === 'visual') await page.keyboard.press('v')
      const before = await input.innerText()

      await pressPaste(page)

      await expect(input, `${scope} ${mode}`).toHaveText('PASTED' + before)

      await page.keyboard.press('Escape')
      await page.keyboard.press('u')

      await expect(input).toHaveText(before)
    }
  }
})

// @requirement PRODUCT.md §1.4
test('pastes an external image from the native event without requesting clipboard read access', async ({
  newContext,
  baseURL,
}) => {
  const context = await newContext()

  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const page = await context.newPage()

  await page.goto(baseURL!)
  await page.waitForFunction(() => window.prototypeStore?.getSnapshot().status === 'ready')

  await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 24
    canvas.getContext('2d')!.fillRect(0, 0, 24, 24)
    const image = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': image! })])
    const read = File.prototype.arrayBuffer
    const gate = new Promise<void>((resolve) => {
      window.finishPastedFileRead = resolve
    })
    File.prototype.arrayBuffer = async function () {
      if (this.type === 'image/png') {
        File.prototype.arrayBuffer = read
        await gate
      }
      return read.call(this)
    }
    window.programmaticReads = 0
    navigator.clipboard.read = async () => {
      window.programmaticReads++
      throw new Error('Programmatic paste requires an additional confirmation')
    }
    document.addEventListener('paste', () => {
      window.nativePastes = (window.nativePastes ?? 0) + 1
    })
  })
  const input = page.locator('.node-row[data-node-id="welcome"] .node-input')

  await input.fill('')
  await page.evaluate(() => window.prototypeStore.flushPersistence())
  await pressPaste(page)

  await expect(page.locator('#prototype-save-status')).toHaveText('Saving…')
  const warning = page.waitForEvent('dialog')
  await page.close({ runBeforeUnload: true })
  const dialog = await warning
  expect(dialog.type()).toBe('beforeunload')
  await dialog.dismiss()
  await page.evaluate(() => window.finishPastedFileRead())

  await expect(page.locator('.node-row[data-node-id="welcome"] img')).toHaveCount(1)
  await expect(page.locator('#prototype-save-status')).toHaveText('Saved locally in this browser')
  const persisted = await page.evaluate(() => window.treeApi.load())
  expect(persisted).toMatchObject({
    document: {
      roots: expect.arrayContaining([expect.objectContaining({ id: 'welcome', attachment: expect.anything() })]),
    },
  })
  expect(await page.evaluate(() => window.programmaticReads)).toBe(0)
  expect(await page.evaluate(() => window.nativePastes)).toBe(1)

  await capture(page, 'native-image-paste.png')
  await page.keyboard.press(`${primaryKey}+z`)

  await expect(page.locator('.node-row[data-node-id="welcome"] img')).toHaveCount(0)

  await page.keyboard.press(`${primaryKey}+Shift+z`)

  await expect(page.locator('.node-row[data-node-id="welcome"] img')).toHaveCount(1)

  await page.evaluate(() => window.prototypeStore.flushPersistence())
  await page.reload()

  await expect(page.locator('.node-row[data-node-id="welcome"] img')).toHaveCount(1)
})
