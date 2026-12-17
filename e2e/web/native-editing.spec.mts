// @editing-modes: independent
import { test, expect, capture, pressPaste, primaryKey } from './fixtures.mts'

// @requirement PRODUCT.md §1.4
// Real browser events exercise rich fields in the tree and the current parent. A field stays the
// same natively editable element in every Vim mode, as on desktop.
test('preserves native editing across modes and input scopes', async ({ newContext, baseURL }) => {
  const context = await newContext({ viewport: { width: 1100, height: 760 } })

  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const page = await context.newPage()
  const errors: string[] = []

  page.on('pageerror', (error) => errors.push(error.message))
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
                id: 'first',
                text: 'https://ab Alpha café 😀',
                links: [{ start: 0, end: 10, url: 'https://ab' }],
                children: [],
              },
              {
                id: 'second',
                text: 'https://ab Beta',
                links: [{ start: 0, end: 10, url: 'https://ab' }],
                children: [],
              },
            ],
          },
        ],
      },
      location: { currentParentId: 'parent', selectedNodeId: 'first' },
    })
    await window.treeApi.setVimEnabled(true)
  })
  await page.reload()
  await page.waitForFunction(() => window.prototypeStore?.getSnapshot().status === 'ready')
  const field = (scope: string) =>
    scope === 'parent'
      ? page.getByRole('textbox', { name: 'Current parent', exact: true })
      : page.locator('.node-row[data-node-id="first"] .node-input')
  const mode = async (label: string) => {
    await expect(page.getByLabel('Vim mode')).toHaveText(label)
    expect(await page.evaluate(() => (document.activeElement as HTMLElement).isContentEditable)).toBe(true)
    expect(
      await page.evaluate(() => document.activeElement === window.nativeEditingField),
      'Mode change replaced focus',
    ).toBeTruthy()
  }
  for (const scope of ['tree', 'parent']) {
    const input = field(scope)

    await input.click()
    await input.evaluate((element: HTMLElement) => {
      window.nativeEditingField = element
    })
    await mode('NORMAL')
    const original = await input.innerText()

    await page.keyboard.press('0')
    await page.keyboard.press('i')
    await mode('INSERT')
    await page.keyboard.type('Probe ')
    await page.keyboard.press('Escape')
    await mode('NORMAL')

    await expect(input).toHaveText('Probe ' + original)

    await page.keyboard.press('u')

    await expect(input).toHaveText(original)

    await page.keyboard.press('0')
    await page.keyboard.press('R')
    await mode('REPLACE')
    await page.keyboard.type('Z')
    await page.keyboard.press('Escape')
    await mode('NORMAL')

    await expect(input).not.toHaveText(original)

    await page.keyboard.press('u')

    await expect(input).toHaveText(original)

    await page.keyboard.type('0vl')
    await mode('VISUAL')

    expect(await page.evaluate(() => getSelection()!.toString())).toBe(original.slice(0, 2))

    await page.keyboard.press('Escape')
    await mode('NORMAL')

    // The field is editable, but the browser's own word deletion must not edit it outside Insert (§20.2.27).
    await page.keyboard.press('$')
    await page.keyboard.press('Alt+Backspace')
    await page.keyboard.press('Alt+Delete')

    await expect(input).toHaveText(original)
  }

  // Whole-node Visual keeps the field editable too.
  const input = field('tree')

  await input.click()
  await page.keyboard.press('V')
  await page.keyboard.press('j')

  await expect(page.locator('.node-row-visual-selected')).toHaveCount(2)
  expect(await page.evaluate(() => (document.activeElement as HTMLElement).isContentEditable)).toBe(true)

  await page.keyboard.press('Escape')
  await input.click()
  // Double-click selection and a held node drag both start on the Normal-mode field.
  await input.dblclick({ position: { x: 120, y: 10 } })

  expect((await page.evaluate(() => getSelection()!.toString())).length > 1).toBeTruthy()

  await page.keyboard.press('Escape')
  const box = (await input.boundingBox())!

  await page.mouse.move(box.x + 15, box.y + box.height / 2)
  await page.mouse.down()

  await expect(page.locator('body')).toHaveClass(/node-drag-active/)

  await page.keyboard.press('Escape')
  await page.mouse.up()

  await expect(page.locator('body')).not.toHaveClass(/node-drag-active/)
  await expect(input).toBeFocused()

  // Disabling Vim completes a buffered Replace session in the same field.
  const beforeReplace = await input.innerText()

  await page.keyboard.type('0RZ')
  await page.evaluate(() => window.treeApi.setVimEnabled(false))

  await expect(page.getByLabel('Vim mode')).toHaveCount(0)
  await expect(input).toHaveAttribute('contenteditable', 'true')
  await expect(input).toBeFocused()

  await page.keyboard.press(`${primaryKey}+z`)

  await expect(input).toHaveText(beforeReplace)

  await input.fill('Typed é 😀 after switching ')
  await page.evaluate(() => navigator.clipboard.writeText('https://example.com/note'))
  await pressPaste(page)
  await expect(input.locator('a')).toHaveText('https://example.com/note')
  await test.step('copies, cuts and pastes through headless Chrome virtual clipboard', async () => {
    await page.keyboard.press(`${primaryKey}+a`)
    await page.keyboard.press(`${primaryKey}+c`)

    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe('Typed é 😀 after switching https://example.com/note')

    await page.keyboard.press(`${primaryKey}+x`)

    await expect(input).toHaveText('')
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe('Typed é 😀 after switching https://example.com/note')

    await pressPaste(page)

    await expect(input).toHaveText('Typed é 😀 after switching https://example.com/note')
    await expect(input.locator('a')).toHaveAttribute('href', 'https://example.com/note')
  })
  await page.evaluate(() => window.prototypeStore.flushPersistence())
  await page.reload()

  await expect(field('tree')).toHaveText('Typed é 😀 after switching https://example.com/note')
  await expect(field('tree')).toHaveAttribute('contenteditable', 'true')
  await expect(field('tree').locator('a')).toHaveAttribute('href', 'https://example.com/note')

  await capture(page, 'chrome-standard.png')

  expect(errors).toEqual([])
})

// @requirement PRODUCT.md §10
// The browser delivers the shortcut with nothing selected as a native cut event. The desktop application never
// receives that event (docs/decisions/0003-renderer-owns-standard-editing-commands.md).
test('keeps typing in one undo step across a cut with nothing selected', async ({ newContext, baseURL }) => {
  const context = await newContext({ viewport: { width: 1100, height: 760 } })
  const page = await context.newPage()

  await page.goto(baseURL!)
  await page.waitForFunction(() => window.prototypeStore?.getSnapshot().status === 'ready')
  // The fake clock keeps the pause boundary from separating the typing on a slow run.
  await page.clock.install()
  const input = page.locator('[data-node-id="welcome"] .node-input')
  const original = await input.inputValue()

  await input.click()
  await input.evaluate((element: HTMLTextAreaElement, end) => element.setSelectionRange(end, end), original.length)
  await page.keyboard.type('ab')
  await page.keyboard.press(`${primaryKey}+x`)
  await page.keyboard.type('cd')

  await expect(input).toHaveValue(original + 'abcd')

  await page.keyboard.press(`${primaryKey}+z`)

  await expect(input).toHaveValue(original)
})
