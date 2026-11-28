// @editing-modes: both
import {
  closeApp,
  describeForEachEditingMode,
  expect,
  lockSystemClipboard,
  launchTree,
  node,
  nodeTexts,
  parent,
  pressShifted,
  readPersisted,
  seedDocument,
  setCursor,
  test,
} from './fixtures'

function nestedSeed(): { document: unknown; location: unknown } {
  return {
    document: {
      roots: [
        {
          id: 'a',
          text: 'Alpha',
          children: [
            {
              id: 'a1',
              text: 'Alpha child one',
              children: [{ id: 'a1a', text: 'Alpha grandchild', children: [] }],
            },
            { id: 'a2', text: 'Alpha child two', children: [] },
          ],
        },
        { id: 'b', text: 'Bravo', children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'a' },
  }
}

function emptyCreationSeed(focused: boolean): { document: unknown; location: unknown } {
  return {
    document: {
      roots: [{ id: 'branch', text: 'Test', children: [{ id: 'text', text: 'something', children: [] }] }],
    },
    location: { currentParentId: focused ? 'branch' : null, selectedNodeId: 'text' },
  }
}

function wideNestedSeed(topCount: number, expandedCount: number): { document: unknown; location: unknown } {
  return {
    document: {
      roots: Array.from({ length: topCount }, (_, index) => ({
        id: `t${index}`,
        text: `Top ${index}`,
        children:
          index < expandedCount
            ? Array.from({ length: 2 }, (_, childIndex) => ({
                id: `t${index}c${childIndex}`,
                text: `Top ${index} child ${childIndex}`,
                children: [],
              }))
            : [],
      })),
    },
    location: { currentParentId: null, selectedNodeId: 't0' },
  }
}

// @requirement PRODUCT.md §2.4
describeForEachEditingMode('inline node expansion', ({ mode, screenshotName }) => {
  // @requirement PRODUCT.md §8.2
  test('Backspace on an empty row returns to the end of the preceding expanded child', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          {
            id: 'parent',
            text: 'Bugfixes',
            children: [{ id: 'child', text: 'Child', children: [{ id: 'last', text: 'Last child', children: [] }] }],
          },
          { id: 'empty', text: '', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'empty' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'insert' })

    await window.getByRole('button', { name: 'Expand node 1' }).click()
    await window.getByRole('button', { name: 'Expand node 2' }).click()
    await node(window, 4).focus()

    await window.keyboard.press('Backspace')

    await expect.poll(() => nodeTexts(window)).toEqual(['Bugfixes', 'Child', 'Last child'])
    await expect(node(window, 3)).toBeFocused()
    await expect(node(window, 3)).toHaveJSProperty('selectionStart', 10)
    await expect(node(window, 3)).toHaveJSProperty('selectionEnd', 10)

    await window.keyboard.type('!')

    await expect(node(window, 3)).toHaveValue('Last child!')

    await window.screenshot({ path: test.info().outputPath(`backspace-expanded-${mode}.png`) })
    await window.keyboard.press('Meta+z')

    await expect(node(window, 3)).toHaveValue('Last child')

    await window.keyboard.press('Meta+z')

    await expect.poll(() => nodeTexts(window)).toEqual(['Bugfixes', 'Child', 'Last child', ''])

    await window.keyboard.press('Meta+Shift+z')

    await expect.poll(() => nodeTexts(window)).toEqual(['Bugfixes', 'Child', 'Last child'])
  })

  // @requirement PRODUCT.md §5.1
  test('Enter at text end follows expansion and focuses the new node', { tag: '@linux' }, async ({ userDataDir }) => {
    seedDocument(userDataDir, nestedSeed())
    const { window } = await launchTree(userDataDir, { initialMode: 'insert' })
    const locationBefore = await window.getByLabel('Current location').innerText()
    await node(window, 1).focus()

    await setCursor(node(window, 1), 'Alpha'.length)
    await window.keyboard.press('Enter')

    await expect.poll(() => nodeTexts(window)).toEqual(['Alpha', '', 'Bravo'])
    await expect(node(window, 2)).toBeFocused()
    await expect(node(window, 2)).toHaveJSProperty('selectionStart', 0)

    await window.screenshot({ path: test.info().outputPath(`enter-collapsed-${mode}.png`) })
    await window.keyboard.press('Meta+z')

    await expect.poll(() => nodeTexts(window)).toEqual(['Alpha', 'Bravo'])

    await window.getByRole('button', { name: 'Expand node 1' }).click()
    await node(window, 1).focus()

    await setCursor(node(window, 1), 'Alpha'.length)
    await window.keyboard.press('Enter')

    await expect.poll(() => nodeTexts(window)).toEqual(['Alpha', '', 'Alpha child one', 'Alpha child two', 'Bravo'])
    await expect(node(window, 2)).toBeFocused()
    await expect(node(window, 2)).toHaveJSProperty('selectionStart', 0)
    await expect(node(window, 2)).toHaveJSProperty('selectionEnd', 0)
    if (mode === 'vim') await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')

    const bounds = await Promise.all([1, 2, 3].map((index) => node(window, index).boundingBox()))

    expect(bounds[1]!.x).toBe(bounds[2]!.x)
    expect(bounds[1]!.x).toBeGreaterThan(bounds[0]!.x)
    expect(bounds[1]!.y).toBeLessThan(bounds[2]!.y)
    expect(await window.getByLabel('Current location').innerText()).toBe(locationBefore)

    await window.screenshot({ path: test.info().outputPath(`enter-expanded-${mode}.png`) })
    await window.keyboard.press('Meta+z')

    await expect.poll(() => nodeTexts(window)).toEqual(['Alpha', 'Alpha child one', 'Alpha child two', 'Bravo'])

    await window.keyboard.press('Meta+Shift+z')

    await expect.poll(() => nodeTexts(window)).toEqual(['Alpha', '', 'Alpha child one', 'Alpha child two', 'Bravo'])
    await expect(node(window, 2)).toBeFocused()

    await window.keyboard.type('New child')

    await expect(node(window, 2)).toHaveValue('New child')
  })

  // @requirement PRODUCT.md §5.1
  test(
    'keeps Enter on an empty inline node before a following sibling at the same level',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: [
            {
              id: 'parent',
              text: 'Inbox',
              children: [
                { id: 'blank', text: '', children: [] },
                { id: 'next', text: 'Next task', children: [] },
              ],
            },
          ],
        },
        location: { currentParentId: null, selectedNodeId: 'blank' },
      })
      const { window } = await launchTree(userDataDir, { initialMode: 'insert' })

      await window.getByRole('button', { name: 'Expand node 1' }).click()
      await node(window, 2).focus()

      await window.keyboard.press('Enter')
      await window.keyboard.press('Enter')

      await expect.poll(() => nodeTexts(window)).toEqual(['Inbox', '', '', '', 'Next task'])
      await expect(node(window, 4)).toBeFocused()
      await expect(node(window, 4)).toHaveJSProperty('selectionStart', 0)
      if (mode === 'vim') await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')

      const bounds = await Promise.all([2, 3, 4, 5].map((index) => node(window, index).boundingBox()))

      expect(bounds.map((box) => box!.x)).toEqual(Array(4).fill(bounds[0]!.x))

      await window.screenshot({ path: test.info().outputPath(`empty-before-sibling-${mode}.png`) })
      await window.keyboard.press('Meta+z')

      await expect.poll(() => nodeTexts(window)).toEqual(['Inbox', '', '', 'Next task'])

      await window.keyboard.press('Meta+Shift+z')

      await expect.poll(() => nodeTexts(window)).toEqual(['Inbox', '', '', '', 'Next task'])
      await expect(node(window, 4)).toBeFocused()

      await window.keyboard.type('New task')

      await expect(node(window, 4)).toHaveValue('New task')
    },
  )

  // @requirement PRODUCT.md §5.1
  test(
    'creates one empty child then moves that empty node one level left with Enter',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, emptyCreationSeed(false))
      const { window } = await launchTree(userDataDir, { initialMode: 'insert' })

      await window.getByRole('button', { name: 'Expand node 1' }).click()
      await node(window, 2).focus()

      await setCursor(node(window, 2), 'something'.length)
      await window.keyboard.press('Enter')

      await expect.poll(() => nodeTexts(window)).toEqual(['Test', 'something', ''])
      await expect(node(window, 3)).toBeFocused()

      const childX = (await node(window, 3).boundingBox())!.x

      await window.keyboard.press('Enter')

      await expect.poll(() => nodeTexts(window)).toEqual(['Test', 'something', ''])
      await expect(node(window, 3)).toBeFocused()
      await expect(node(window, 3)).toHaveJSProperty('selectionStart', 0)

      const bounds = await Promise.all([1, 3].map((index) => node(window, index).boundingBox()))

      expect(bounds[1]!.x).toBe(bounds[0]!.x)
      expect(bounds[1]!.x).toBeLessThan(childX)

      await window.screenshot({ path: test.info().outputPath(`empty-node-enter-${mode}.png`) })
      await window.keyboard.press('Meta+z')

      await expect.poll(() => nodeTexts(window)).toEqual(['Test', 'something', ''])
      await expect.poll(async () => (await node(window, 3).boundingBox())!.x).toBe(childX)

      await window.keyboard.press('Meta+Shift+z')

      await expect.poll(async () => (await node(window, 3).boundingBox())!.x).toBe(bounds[0]!.x)
      await expect(node(window, 3)).toBeFocused()

      await window.keyboard.type('new sibling')

      await expect(node(window, 3)).toHaveValue('new sibling')
    },
  )

  test('keeps repeated Enter creation within the focused parent', { tag: '@linux' }, async ({ userDataDir }) => {
    seedDocument(userDataDir, emptyCreationSeed(true))
    const { window } = await launchTree(userDataDir, { initialMode: 'insert' })
    await node(window, 1).focus()

    await setCursor(node(window, 1), 'something'.length)
    await window.keyboard.press('Enter')
    await window.keyboard.press('Enter')

    await expect.poll(() => nodeTexts(window)).toEqual(['something', '', ''])
    await expect(parent(window)).toHaveValue('Test')
    await expect(node(window, 3)).toBeFocused()

    const bounds = await Promise.all([1, 2, 3].map((index) => node(window, index).boundingBox()))

    expect(bounds.map((box) => box!.x)).toEqual([bounds[0]!.x, bounds[0]!.x, bounds[0]!.x])
  })

  test('moves through expanded rows on ArrowDown, including entering a branch', async ({ userDataDir }) => {
    seedDocument(userDataDir, nestedSeed())
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })

    await window.getByRole('button', { name: 'Expand node 1' }).click()
    await window.getByRole('button', { name: 'Expand node 2' }).click()
    await node(window, 1).click()
    // Vim editing starts in Normal mode; ArrowDown follows the same visible-row order in Insert mode.
    if (mode === 'vim') await window.keyboard.press('i')

    await window.keyboard.press('ArrowDown')

    await expect(node(window, 2)).toBeFocused()
  })

  test('selects the collapsing node with the caret at the start when collapse hides the caret', async ({
    userDataDir,
  }) => {
    seedDocument(userDataDir, nestedSeed())
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })

    await window.getByRole('button', { name: 'Expand node 1' }).click()
    await node(window, 2).click()

    await expect(node(window, 2)).toBeFocused()

    await window.getByRole('button', { name: 'Collapse node 1' }).click()

    await expect(node(window, 1)).toBeFocused()
    expect(await node(window, 1).evaluate((element) => (element as HTMLTextAreaElement).selectionStart)).toBe(0)
  })

  test('toggles the selected node fold with Cmd+E without moving the caret and keeps typing', async ({
    userDataDir,
  }) => {
    seedDocument(userDataDir, nestedSeed())
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await node(window, 1).focus()

    await window.keyboard.press('Meta+e')

    await expect(node(window, 2)).toHaveValue('Alpha child one')
    await expect(node(window, 1)).toBeFocused()

    await window.keyboard.press('Meta+e')

    expect(await nodeTexts(window)).toEqual(['Alpha', 'Bravo'])
    await expect(node(window, 1)).toBeFocused()

    // A leaf has no fold, so Cmd+E does nothing there.
    await node(window, 2).focus()

    await window.keyboard.press('Meta+e')

    expect(await nodeTexts(window)).toEqual(['Alpha', 'Bravo'])

    // Typing continues after the toggle; Vim editing enters Insert mode first.
    await node(window, 1).focus()
    if (mode === 'vim') await window.keyboard.press('i')

    await window.keyboard.press('Meta+e')
    await window.keyboard.type('X')

    await expect(node(window, 1)).toHaveValue('XAlpha')
    await expect(node(window, 2)).toHaveValue('Alpha child one')
  })

  test('leaves the caret unchanged when collapsing a branch that does not contain it', async ({ userDataDir }) => {
    seedDocument(userDataDir, nestedSeed())
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })

    await window.getByRole('button', { name: 'Expand node 1' }).click()
    // Bravo is a's own next real sibling, not one of the children hidden by collapsing "a".
    await node(window, 4).click()

    await expect(node(window, 4)).toBeFocused()

    await window.getByRole('button', { name: 'Collapse node 1' }).click()

    await expect(node(window, 2)).toBeFocused()
    await expect(node(window, 2)).toHaveValue('Bravo')
    expect(await nodeTexts(window)).toEqual(['Alpha', 'Bravo'])
  })

  test('keeps each node’s expansion when entering and leaving a node', { tag: '@linux' }, async ({ userDataDir }) => {
    seedDocument(userDataDir, nestedSeed())
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })

    await window.getByRole('button', { name: 'Expand node 1' }).click()
    await window.getByRole('button', { name: 'Expand node 2' }).click()

    expect(await nodeTexts(window)).toEqual([
      'Alpha',
      'Alpha child one',
      'Alpha grandchild',
      'Alpha child two',
      'Bravo',
    ])

    await node(window, 1).click()
    await window.keyboard.press('Meta+.')

    await expect(parent(window)).toHaveValue('Alpha')
    // The entered location shows the child's remembered expansion.
    await expect.poll(() => nodeTexts(window)).toEqual(['Alpha child one', 'Alpha grandchild', 'Alpha child two'])

    await window.keyboard.press('Meta+,')

    await expect(node(window, 1)).toBeFocused()
    await expect
      .poll(() => nodeTexts(window))
      .toEqual(['Alpha', 'Alpha child one', 'Alpha grandchild', 'Alpha child two', 'Bravo'])
    await expect(window.getByRole('button', { name: 'Collapse node 1' })).toBeVisible()
  })

  test(
    'keeps the location when deleting and undoing a visible descendant',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, nestedSeed())
      const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
      const expandedRows = ['Alpha', 'Alpha child one', 'Alpha grandchild', 'Alpha child two', 'Bravo']
      const locationBefore = await window.getByLabel('Current location').innerText()

      await window.getByRole('button', { name: 'Expand node 1' }).click()
      await window.getByRole('button', { name: 'Expand node 2' }).click()

      await node(window, 3).click()
      await window.keyboard.press('Meta+Backspace')

      // The only child is gone; its own parent is selected and nothing was entered.
      await expect.poll(() => nodeTexts(window)).toEqual(['Alpha', 'Alpha child one', 'Alpha child two', 'Bravo'])
      await expect(node(window, 2)).toBeFocused()
      await expect(window.getByLabel('Current location')).toHaveText(locationBefore)

      await window.keyboard.press('Meta+z')

      await expect.poll(() => nodeTexts(window)).toEqual(expandedRows)
      await expect(node(window, 3)).toBeFocused()
      await expect(window.getByLabel('Current location')).toHaveText(locationBefore)
    },
  )

  test('restores expansion and the selected descendant after relaunch with no other change', async ({
    userDataDir,
  }) => {
    seedDocument(userDataDir, nestedSeed())
    const first = await launchTree(userDataDir, { initialMode: 'normal' })

    // Only view changes: expansion and selection. Quit must save them without any text edit.
    await first.window.getByRole('button', { name: 'Expand node 1' }).click()
    await first.window.getByRole('button', { name: 'Expand node 2' }).click()
    await node(first.window, 3).click()

    await expect(node(first.window, 3)).toHaveValue('Alpha grandchild')

    await closeApp(first.app)
    const persisted = readPersisted(userDataDir)

    expect(persisted.version).toBe(6)
    expect(persisted.location).toEqual({ currentParentId: null, selectedNodeId: 'a1a' })
    expect(new Set(persisted.view?.expandedIds)).toEqual(new Set(['a', 'a1']))

    const second = await launchTree(userDataDir, { initialMode: 'normal' })

    await expect
      .poll(() => nodeTexts(second.window))
      .toEqual(['Alpha', 'Alpha child one', 'Alpha grandchild', 'Alpha child two', 'Bravo'])
    await expect(node(second.window, 3)).toHaveValue('Alpha grandchild')
    await expect(node(second.window, 3)).toBeFocused()
  })

  test(
    'opens an older document collapsed, moving a hidden selection to its displayed ancestor',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      // A version 1 seed predates persisted expansion, so the selected grandchild starts hidden.
      seedDocument(userDataDir, { ...nestedSeed(), location: { currentParentId: 'a', selectedNodeId: 'a1a' } })
      const { window } = await launchTree(userDataDir, { initialMode: 'normal' })

      await expect(parent(window)).toHaveValue('Alpha')
      await expect.poll(() => nodeTexts(window)).toEqual(['Alpha child one', 'Alpha child two'])
      await expect(node(window, 1)).toHaveValue('Alpha child one')
      await expect(node(window, 1)).toBeFocused()
      expect(await node(window, 1).evaluate((element) => (element as HTMLTextAreaElement).selectionStart)).toBe(0)
    },
  )

  test('crosses an expanded branch boundary with ArrowLeft and ArrowRight', async ({ userDataDir }) => {
    // ArrowLeft/ArrowRight boundary crossing is an Insert-mode arrow-key path (PRODUCT §4.3); Normal
    // mode's h/l stay within the node's own text (§20.2.9) and never cross a node boundary.
    seedDocument(userDataDir, nestedSeed())
    const { window } = await launchTree(userDataDir)

    await window.getByRole('button', { name: 'Expand node 1' }).click()
    await window.getByRole('button', { name: 'Expand node 2' }).click()
    // Rows: Alpha(1), Alpha child one(2), Alpha grandchild(3), Alpha child two(4), Bravo(5).

    // Leaving the branch rightward from its last visible descendant reaches the row after the whole
    // branch (Alpha child two), not Alpha child one's own real next sibling — there is none.
    await node(window, 3).click()
    await window.keyboard.press('End')
    await window.keyboard.press('ArrowRight')

    await expect(node(window, 4)).toBeFocused()
    expect(await node(window, 4).evaluate((element) => (element as HTMLTextAreaElement).selectionStart)).toBe(0)

    // Entering the branch leftward from that row returns to the branch's last visible descendant,
    // not Alpha child one's own actual sibling head.
    await window.keyboard.press('Home')
    await window.keyboard.press('ArrowLeft')

    await expect(node(window, 3)).toBeFocused()
    expect(await node(window, 3).evaluate((element) => (element as HTMLTextAreaElement).selectionStart)).toBe(
      'Alpha grandchild'.length,
    )
  })

  test('matches the collapsed, expanded, nested, and focused disclosure appearance', async ({ userDataDir }) => {
    seedDocument(userDataDir, nestedSeed())
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })
    const locationBefore = await window.getByLabel('Current location').innerText()

    expect(await nodeTexts(window)).toEqual(['Alpha', 'Bravo'])
    await expect(window.locator('.node-list')).toHaveScreenshot(screenshotName('inline-expansion-collapsed-light.png'))

    await window.getByRole('button', { name: 'Expand node 1' }).click()

    expect(await nodeTexts(window)).toEqual(['Alpha', 'Alpha child one', 'Alpha child two', 'Bravo'])
    await expect(window.getByLabel('Current location')).toHaveText(locationBefore)
    await expect(node(window, 1)).toBeFocused()

    await window.getByRole('button', { name: 'Expand node 2' }).click()

    await expect(window.locator('.node-list')).toHaveScreenshot(screenshotName('inline-expansion-nested-light.png'))

    await window.emulateMedia({ colorScheme: 'dark' })

    await expect(window.locator('.node-list')).toHaveScreenshot(screenshotName('inline-expansion-nested-dark.png'))

    await window.emulateMedia({ colorScheme: 'light' })
    await window.getByRole('button', { name: 'Collapse node 1' }).click()

    expect(await nodeTexts(window)).toEqual(['Alpha', 'Bravo'])
    await expect(window.getByLabel('Current location')).toHaveText(locationBefore)
    await expect(node(window, 1)).toBeFocused()
  })

  test('keeps the outer ring and disclosure triangle distinguishable from the light document surface', async ({
    userDataDir,
  }) => {
    seedDocument(userDataDir, nestedSeed())
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })

    const contrast = await window.evaluate(() => {
      const luminance = (color: string): number => {
        const channels = (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number)
        const [r, g, b] = channels.map((value) => {
          const s = value / 255
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0)
      }
      const ratio = (a: string, b: string): number => {
        const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
        return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05)
      }
      const surface = getComputedStyle(document.documentElement).backgroundColor
      const ring = document.querySelector('.node-enter-control-has-children')
      const triangle = document.querySelector('.node-disclosure-triangle')
      if (!ring || !triangle) throw new Error('Expected a node with children')
      return {
        ring: ratio(getComputedStyle(ring).backgroundColor, surface),
        triangle: ratio(getComputedStyle(triangle, '::before').borderLeftColor, surface),
      }
    })

    expect(contrast.ring).toBeGreaterThanOrEqual(1.25)
    expect(contrast.triangle).toBeGreaterThanOrEqual(2.5)
  })
})

// @requirement PRODUCT.md §2.4
test.describe('inline node expansion (mode-independent)', () => {
  test('keeps expansion when navigating via the location breadcrumb', { tag: '@linux' }, async ({ userDataDir }) => {
    seedDocument(userDataDir, nestedSeed())
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })

    await window.getByRole('button', { name: 'Expand node 1' }).click()

    expect(await nodeTexts(window)).toEqual(['Alpha', 'Alpha child one', 'Alpha child two', 'Bravo'])

    await node(window, 1).click()
    await window.keyboard.press('Meta+.')

    await expect(parent(window)).toBeVisible()

    await window.getByRole('button', { name: 'Top level' }).click()

    await expect.poll(() => nodeTexts(window)).toEqual(['Alpha', 'Alpha child one', 'Alpha child two', 'Bravo'])
    await expect(window.getByRole('button', { name: 'Collapse node 1' })).toBeVisible()
  })

  test('restores the remembered expansion of a location entered before relaunch', async ({ userDataDir }) => {
    seedDocument(userDataDir, nestedSeed())
    const first = await launchTree(userDataDir, { initialMode: 'normal' })

    await node(first.window, 1).click()
    await first.window.keyboard.press('Meta+.')

    await expect(parent(first.window)).toHaveValue('Alpha')

    await first.window.getByRole('button', { name: 'Expand node 1' }).click()
    await node(first.window, 2).click()

    await expect(node(first.window, 2)).toHaveValue('Alpha grandchild')

    await closeApp(first.app)
    const persisted = readPersisted(userDataDir)

    expect(persisted.location).toEqual({ currentParentId: 'a', selectedNodeId: 'a1a' })
    expect(persisted.view?.expandedIds).toEqual(['a1'])

    const second = await launchTree(userDataDir, { initialMode: 'normal' })

    await expect(parent(second.window)).toHaveValue('Alpha')
    await expect
      .poll(() => nodeTexts(second.window))
      .toEqual(['Alpha child one', 'Alpha grandchild', 'Alpha child two'])
    await expect(node(second.window, 2)).toBeFocused()

    // 'Alpha' itself was never expanded, so it stays collapsed at the top level.
    await second.window.getByRole('button', { name: 'Top level' }).click()

    await expect.poll(() => nodeTexts(second.window)).toEqual(['Alpha', 'Bravo'])
  })

  test('keeps a starred node’s own view apart from the root view across a relaunch', async ({ userDataDir }) => {
    const seed = nestedSeed()
    const alpha = (seed.document as { roots: Array<Record<string, unknown>> }).roots[0]!
    const starredSeed = {
      ...seed,
      version: 5,
      document: { roots: [{ ...alpha, starred: true }, ...(seed.document as { roots: unknown[] }).roots.slice(1)] },
      view: { expandedIds: ['a', 'a1'] },
    }
    seedDocument(userDataDir, starredSeed)
    const first = await launchTree(userDataDir, { initialMode: 'normal' })
    const rootRows = ['Alpha', 'Alpha child one', 'Alpha grandchild', 'Alpha child two', 'Bravo']

    await expect.poll(() => nodeTexts(first.window)).toEqual(rootRows)

    await node(first.window, 1).click()
    await first.window.keyboard.press('Meta+.')

    // The starred node's first view copies the folds the root view shows below it.
    await expect(parent(first.window)).toHaveValue('Alpha')
    await expect.poll(() => nodeTexts(first.window)).toEqual(['Alpha child one', 'Alpha grandchild', 'Alpha child two'])

    await first.window.getByRole('button', { name: 'Collapse node 1' }).click()

    await expect.poll(() => nodeTexts(first.window)).toEqual(['Alpha child one', 'Alpha child two'])

    await first.window.getByRole('button', { name: 'Top level' }).click()

    await expect.poll(() => nodeTexts(first.window)).toEqual(rootRows)

    await closeApp(first.app)
    const persisted = readPersisted(userDataDir)

    expect(persisted.version).toBe(6)
    expect(new Set(persisted.view?.expandedIds)).toEqual(new Set(['a', 'a1']))
    expect(persisted.view?.starredExpandedIds).toEqual({ a: [] })

    const second = await launchTree(userDataDir, { initialMode: 'normal' })

    await expect.poll(() => nodeTexts(second.window)).toEqual(rootRows)

    await node(second.window, 1).click()
    await second.window.keyboard.press('Meta+.')

    await expect(parent(second.window)).toHaveValue('Alpha')
    await expect.poll(() => nodeTexts(second.window)).toEqual(['Alpha child one', 'Alpha child two'])
  })

  test('windows on the flattened visible row count once inline descendants push past the threshold', async ({
    userDataDir,
  }) => {
    const topCount = 100
    const expandedCount = 10
    seedDocument(userDataDir, wideNestedSeed(topCount, expandedCount))
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })

    // 100 top-level roots render unwindowed, including at the threshold itself.
    await expect(window.locator('.node-list')).not.toHaveClass(/node-list-windowed/)

    // Expand by stable node id, not by rendered position: each expansion shifts every later
    // top-level node's flattened row index, so a position-based label would drift mid-loop.
    await window.evaluate((count) => {
      for (let index = 0; index < count; index += 1) {
        const row = document.querySelector(`[data-node-id="t${index}"]`)
        const button = row?.querySelector('.node-disclosure-triangle')
        if (button instanceof HTMLElement) button.click()
      }
    }, expandedCount)

    // 100 top-level rows + 10 * 2 expanded children = 120 visible rows, above the threshold.
    await expect(window.locator('.node-list')).toHaveClass(/node-list-windowed/)

    const mountedRows = await window.locator('.node-row').count()

    expect(mountedRows).toBeLessThan(topCount + expandedCount * 2)
  })
})

// @requirement PRODUCT.md §2.4
test.describe('inline node expansion (Vim editing only)', () => {
  // @requirement PRODUCT.md §20.2.10
  // @requirement PRODUCT.md §20.2.19
  test('keeps o and its dot replay before a following sibling at the empty node level', async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          {
            id: 'parent',
            text: 'Inbox',
            children: [
              { id: 'blank', text: '', children: [] },
              { id: 'next', text: 'Next task', children: [] },
            ],
          },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'blank' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'normal', vimPreference: true })

    await window.getByRole('button', { name: 'Expand node 1' }).click()
    await node(window, 2).focus()

    await window.keyboard.press('o')

    await expect.poll(() => nodeTexts(window)).toEqual(['Inbox', '', '', 'Next task'])
    await expect(node(window, 3)).toBeFocused()
    await expect(node(window, 3)).toHaveJSProperty('selectionStart', 0)
    await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')

    await window.screenshot({ path: test.info().outputPath('empty-before-sibling-o.png') })
    await window.keyboard.type('Inserted')
    await window.keyboard.press('Escape')
    await node(window, 2).focus()

    await window.keyboard.press('.')

    await expect.poll(() => nodeTexts(window)).toEqual(['Inbox', '', 'Inserted', 'Inserted', 'Next task'])
    await expect(node(window, 3)).toBeFocused()
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

    await window.keyboard.press('u')

    await expect.poll(() => nodeTexts(window)).toEqual(['Inbox', '', 'Inserted', 'Next task'])
  })

  // @requirement PRODUCT.md §20.2.10
  test('moves a last empty inline child left with o and stops at the focused boundary', async ({ userDataDir }) => {
    seedDocument(userDataDir, emptyCreationSeed(false))
    const { window } = await launchTree(userDataDir, { initialMode: 'normal', vimPreference: true })

    await window.getByRole('button', { name: 'Expand node 1' }).click()
    await node(window, 2).focus()

    await window.keyboard.press('o')

    await expect.poll(() => nodeTexts(window)).toEqual(['Test', 'something', ''])
    await expect(node(window, 3)).toBeFocused()

    const childX = (await node(window, 3).boundingBox())!.x

    await window.keyboard.press('Escape')
    await window.keyboard.press('o')

    await expect.poll(() => nodeTexts(window)).toEqual(['Test', 'something', ''])
    await expect(node(window, 3)).toBeFocused()
    await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')

    const bounds = await Promise.all([1, 3].map((index) => node(window, index).boundingBox()))

    expect(bounds[1]!.x).toBe(bounds[0]!.x)
    expect(bounds[1]!.x).toBeLessThan(childX)

    await window.screenshot({ path: test.info().outputPath('empty-node-o.png') })
    await window.keyboard.type('outside')

    await expect(node(window, 3)).toHaveValue('outside')

    await window.keyboard.press('Escape')
    await node(window, 1).focus()

    await window.keyboard.press('g')
    await window.keyboard.press('d')

    await expect(parent(window)).toHaveValue('Test')

    await node(window, 1).focus()

    await window.keyboard.press('o')

    await expect.poll(() => nodeTexts(window)).toEqual(['something', ''])
    await expect(parent(window)).toHaveValue('Test')
    await expect(node(window, 2)).toBeFocused()

    await window.keyboard.press('Escape')
    await window.keyboard.press('o')

    await expect.poll(() => nodeTexts(window)).toEqual(['something', '', ''])
    await expect(parent(window)).toHaveValue('Test')
    await expect(node(window, 3)).toBeFocused()
  })

  test('moves through expanded rows on j and k, including entering and leaving branches', async ({ userDataDir }) => {
    seedDocument(userDataDir, nestedSeed())
    const { window } = await launchTree(userDataDir, { initialMode: 'normal', vimPreference: true })

    await window.getByRole('button', { name: 'Expand node 1' }).click()
    await window.getByRole('button', { name: 'Expand node 2' }).click()
    await node(window, 1).click()
    await window.keyboard.press('j')

    await expect(node(window, 2)).toBeFocused()

    await window.keyboard.press('j')

    await expect(node(window, 3)).toBeFocused()

    await window.keyboard.press('j')

    await expect(node(window, 4)).toBeFocused()

    await window.keyboard.press('j')

    await expect(node(window, 5)).toBeFocused()

    await window.keyboard.press('k')

    await expect(node(window, 4)).toBeFocused()

    await node(window, 1).click()
    await window.keyboard.press('2')
    await window.keyboard.press('j')

    await expect(node(window, 3)).toBeFocused()

    await window.keyboard.press('2')
    await window.keyboard.press('k')

    await expect(node(window, 1)).toBeFocused()
  })

  // @requirement PRODUCT.md §20.2.15
  test('folds inline expansion with the Vim fold keys, moving the caret to the displayed ancestor it hides', async ({
    userDataDir,
  }) => {
    seedDocument(userDataDir, nestedSeed())
    const { window } = await launchTree(userDataDir, { initialMode: 'normal', vimPreference: true })
    await node(window, 1).focus()

    // The capital fold keys are pressed with Shift held down, as a physical keyboard sends it.
    // za toggles the selected node's own fold; zc and zo close and open it.
    await window.keyboard.press('z')
    await window.keyboard.press('a')

    await expect(node(window, 2)).toHaveValue('Alpha child one')

    await window.keyboard.press('z')
    await window.keyboard.press('c')

    await expect(node(window, 2)).toHaveValue('Bravo')

    await window.keyboard.press('z')
    await window.keyboard.press('o')

    await expect(node(window, 2)).toHaveValue('Alpha child one')

    // zR opens every fold recursively, including the nested grandchild.
    await node(window, 2).focus()

    await window.keyboard.press('z')
    await pressShifted(window, 'R')

    expect(await nodeTexts(window)).toEqual([
      'Alpha',
      'Alpha child one',
      'Alpha grandchild',
      'Alpha child two',
      'Bravo',
    ])

    // zM closes every fold and hands the caret to the displayed ancestor of the hidden descendant.
    await node(window, 3).focus()

    await window.keyboard.press('z')
    await pressShifted(window, 'M')

    await expect(node(window, 1)).toBeFocused()
    expect(await node(window, 1).evaluate((element) => (element as HTMLTextAreaElement).selectionStart)).toBe(0)
    expect(await nodeTexts(window)).toEqual(['Alpha', 'Bravo'])

    // zC discards the nested choice, so reopening the root shows one level; a leaf ignores zO.
    await node(window, 1).focus()

    await window.keyboard.press('z')
    await window.keyboard.press('a')
    await node(window, 2).focus()

    await window.keyboard.press('z')
    await window.keyboard.press('a')
    await node(window, 1).focus()

    await window.keyboard.press('z')
    await pressShifted(window, 'C')
    await window.keyboard.press('z')
    await window.keyboard.press('o')

    expect(await nodeTexts(window)).toEqual(['Alpha', 'Alpha child one', 'Alpha child two', 'Bravo'])

    await node(window, 4).focus()

    await window.keyboard.press('z')
    await pressShifted(window, 'O')

    expect(await nodeTexts(window)).toEqual(['Alpha', 'Alpha child one', 'Alpha child two', 'Bravo'])

    // zO on the root opens the whole nested subtree, including the grandchild.
    await node(window, 1).focus()

    await window.keyboard.press('z')
    await pressShifted(window, 'O')

    expect(await nodeTexts(window)).toEqual([
      'Alpha',
      'Alpha child one',
      'Alpha grandchild',
      'Alpha child two',
      'Bravo',
    ])
  })

  // @requirement PRODUCT.md §20.2.10
  // @requirement PRODUCT.md §20.2.19
  test('opens below with o and dot at the visible level without changing folds or location', async ({
    userDataDir,
  }) => {
    seedDocument(userDataDir, nestedSeed())
    const { window } = await launchTree(userDataDir, { initialMode: 'normal', vimPreference: true })
    const locationBefore = await window.getByLabel('Current location').innerText()
    await node(window, 1).focus()

    expect(await nodeTexts(window)).toEqual(['Alpha', 'Bravo'])

    await window.keyboard.press('o')

    await expect(node(window, 2)).toBeFocused()
    await expect(node(window, 2)).toHaveJSProperty('selectionStart', 0)
    await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')
    expect(await nodeTexts(window)).toEqual(['Alpha', '', 'Bravo'])

    await window.screenshot({ path: test.info().outputPath('o-collapsed.png') })
    await window.keyboard.type('New')
    await window.keyboard.press('Escape')

    expect(await nodeTexts(window)).toEqual(['Alpha', 'New', 'Bravo'])

    await window.keyboard.press('u')

    expect(await nodeTexts(window)).toEqual(['Alpha', '', 'Bravo'])

    await window.keyboard.press('u')

    expect(await nodeTexts(window)).toEqual(['Alpha', 'Bravo'])

    await window.keyboard.press('Control+r')

    expect(await nodeTexts(window)).toEqual(['Alpha', '', 'Bravo'])

    await window.keyboard.press('Control+r')

    expect(await nodeTexts(window)).toEqual(['Alpha', 'New', 'Bravo'])

    await window.keyboard.press('u')
    await window.keyboard.press('u')

    // Replay uses the target's current fold, rather than the original insertion level.
    await node(window, 1).focus()

    await window.keyboard.press('z')
    await window.keyboard.press('o')
    await window.keyboard.press('.')

    expect(await nodeTexts(window)).toEqual(['Alpha', 'New', 'Alpha child one', 'Alpha child two', 'Bravo'])
    await expect(node(window, 2)).toBeFocused()
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
    expect(await window.getByLabel('Current location').innerText()).toBe(locationBefore)

    await window.keyboard.press('u')
    await node(window, 1).focus()

    await window.keyboard.press('o')

    await expect(node(window, 2)).toBeFocused()
    await expect(node(window, 2)).toHaveJSProperty('selectionStart', 0)
    await expect(window.getByLabel('Vim mode')).toHaveText('INSERT')
    expect(await nodeTexts(window)).toEqual(['Alpha', '', 'Alpha child one', 'Alpha child two', 'Bravo'])

    const rows = window.locator('.node-row')

    expect(await rows.nth(1).getAttribute('data-depth')).toBe(await rows.nth(2).getAttribute('data-depth'))
    expect(Number(await rows.nth(1).getAttribute('data-depth'))).toBe(
      Number(await rows.nth(0).getAttribute('data-depth')) + 1,
    )

    await window.screenshot({ path: test.info().outputPath('o-expanded.png') })
    await window.keyboard.type('Child')
    await window.keyboard.press('Escape')
    await node(window, 1).focus()

    await window.keyboard.press('z')
    await window.keyboard.press('c')
    await window.keyboard.press('.')

    expect(await nodeTexts(window)).toEqual(['Alpha', 'Child', 'Bravo'])
    await expect(node(window, 2)).toBeFocused()
    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

    await window.keyboard.press('u')

    expect(await nodeTexts(window)).toEqual(['Alpha', 'Bravo'])

    await node(window, 1).focus()

    await window.keyboard.press('z')
    await window.keyboard.press('o')

    expect(await nodeTexts(window)).toEqual(['Alpha', 'Child', 'Alpha child one', 'Alpha child two', 'Bravo'])

    // A leaf still gets a sibling below.
    await node(window, 5).focus()

    await window.keyboard.press('o')
    await window.keyboard.press('Escape')

    expect(await nodeTexts(window)).toEqual(['Alpha', 'Child', 'Alpha child one', 'Alpha child two', 'Bravo', ''])
  })

  test(
    'keeps the location when deleting with dd and undoing with u a visible descendant',
    { tag: '@linux' },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, nestedSeed())
      const { window } = await launchTree(userDataDir, { initialMode: 'normal', vimPreference: true })
      const expandedRows = ['Alpha', 'Alpha child one', 'Alpha grandchild', 'Alpha child two', 'Bravo']
      const locationBefore = await window.getByLabel('Current location').innerText()

      await window.getByRole('button', { name: 'Expand node 1' }).click()
      await window.getByRole('button', { name: 'Expand node 2' }).click()

      await node(window, 3).click()
      await lockSystemClipboard()
      await window.keyboard.press('d')
      await window.keyboard.press('d')

      // The only child is gone; its own parent is selected and nothing was entered.
      await expect.poll(() => nodeTexts(window)).toEqual(['Alpha', 'Alpha child one', 'Alpha child two', 'Bravo'])
      await expect(node(window, 2)).toBeFocused()
      await expect(window.getByLabel('Current location')).toHaveText(locationBefore)

      await window.keyboard.press('u')

      await expect.poll(() => nodeTexts(window)).toEqual(expandedRows)
      await expect(node(window, 3)).toBeFocused()
      await expect(window.getByLabel('Current location')).toHaveText(locationBefore)
    },
  )

  test('keeps gg on the first displayed root while G reaches the last visible row', async ({ userDataDir }) => {
    seedDocument(userDataDir, nestedSeed())
    const { window } = await launchTree(userDataDir, { initialMode: 'normal', vimPreference: true })

    await window.getByRole('button', { name: 'Expand node 1' }).click()
    await node(window, 2).click()

    await expect(node(window, 2)).toBeFocused()

    // gg always targets the first displayed root, never the focused descendant's own real parent.
    await window.keyboard.press('g')
    await window.keyboard.press('g')

    await expect(node(window, 1)).toBeFocused()
    await expect(node(window, 1)).toHaveValue('Alpha')

    // G now reaches the last visible row of the location (Bravo), walking past the expanded branch,
    // instead of stopping at the descendant's own last real sibling (Alpha child two).
    await node(window, 2).click()
    await window.keyboard.press('G')

    await expect(node(window, 4)).toBeFocused()
    await expect(node(window, 4)).toHaveValue('Bravo')

    // {count}gg selects the counted visible row like {count}G, and gk moves up like k.
    await window.keyboard.press('3')
    await window.keyboard.press('g')
    await window.keyboard.press('g')

    await expect(node(window, 3)).toBeFocused()

    await window.keyboard.press('g')
    await window.keyboard.press('k')

    await expect(node(window, 2)).toBeFocused()
  })

  test('ends whole-node Visual mode when an ancestor collapses and hides its anchor and focus', async ({
    userDataDir,
  }) => {
    seedDocument(userDataDir, nestedSeed())
    const { window } = await launchTree(userDataDir, { initialMode: 'normal', vimPreference: true })

    await window.getByRole('button', { name: 'Expand node 1' }).click()
    await node(window, 2).click()
    await window.keyboard.press('V')

    await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL NODE')

    await window.getByRole('button', { name: 'Collapse node 1' }).click()

    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
    await expect(node(window, 1)).toBeFocused()
  })

  test('keeps whole-node Visual, dd, and yy scoped to actual siblings across an expanded branch', async ({
    userDataDir,
  }) => {
    // V, dd, and yy act on the focused node's actual sibling level (§2.4), unlike motion, which
    // follows visible rows. This pins that split: with Alpha expanded, its real next sibling (Bravo)
    // is three visible rows away, so a range or count that mistakenly followed visible rows instead
    // of siblings would stop short of Bravo or reach past it into Alpha's own descendants.
    seedDocument(userDataDir, {
      document: {
        roots: [
          {
            id: 'a',
            text: 'Alpha',
            children: [
              {
                id: 'a1',
                text: 'Alpha child one',
                children: [{ id: 'a1a', text: 'Alpha grandchild', children: [] }],
              },
              { id: 'a2', text: 'Alpha child two', children: [] },
            ],
          },
          { id: 'b', text: 'Bravo', children: [] },
          { id: 'c', text: 'Charlie', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'a' },
    })
    const { window } = await launchTree(userDataDir, { initialMode: 'normal', vimPreference: true })

    await window.getByRole('button', { name: 'Expand node 1' }).click()
    await window.getByRole('button', { name: 'Expand node 2' }).click()
    // Rows: Alpha(1), Alpha child one(2), Alpha grandchild(3), Alpha child two(4), Bravo(5), Charlie(6).

    // V + j extends the range to Alpha's real next sibling (Bravo, row 5), highlighting every row
    // between the anchor and that sibling, and must not stop at Alpha child one (row 2).
    await node(window, 1).click()
    await window.keyboard.press('V')
    await window.keyboard.press('j')

    await expect(window.getByLabel('Vim mode')).toHaveText('VISUAL NODE')
    await expect(window.locator('.node-row-visual-selected')).toHaveCount(5)

    await window.keyboard.press('Escape')

    await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')

    // 2yy yanks Alpha's whole subtree and Bravo as a two-sibling forest, then p puts fresh-ID copies
    // of both subtrees after Charlie — not two flattened visible rows.
    await node(window, 1).click()
    await window.keyboard.press('2')
    await lockSystemClipboard()
    await window.keyboard.press('y')
    await window.keyboard.press('y')
    await node(window, 6).click()
    await window.keyboard.press('p')

    expect(await nodeTexts(window)).toEqual([
      'Alpha',
      'Alpha child one',
      'Alpha grandchild',
      'Alpha child two',
      'Bravo',
      'Charlie',
      'Alpha',
      'Bravo',
    ])

    // 2dd deletes Alpha's whole subtree and Bravo as the same two-sibling range, leaving Charlie and
    // the pasted copies untouched.
    await node(window, 1).click()
    await window.keyboard.press('2')
    await window.keyboard.press('d')
    await window.keyboard.press('d')

    expect(await nodeTexts(window)).toEqual(['Charlie', 'Alpha', 'Bravo'])
  })
})

// @requirement PRODUCT.md §20.5
test.describe('appearance colors by depth', () => {
  test('preserves depth colors when entering and leaving focused parents', async ({ userDataDir }) => {
    seedDocument(userDataDir, nestedSeed())
    const { window } = await launchTree(userDataDir, { initialMode: 'normal' })

    await window.getByRole('button', { name: 'Expand node 1' }).click()
    await window.getByRole('button', { name: 'Expand node 2' }).click()
    // Rows: Alpha(1), Alpha child one(2), Alpha grandchild(3), Alpha child two(4), Bravo(5).
    const colors = async (): Promise<string[]> =>
      Promise.all([1, 2, 3, 5].map((index) => node(window, index).evaluate((el) => getComputedStyle(el).color)))

    await window.emulateMedia({ colorScheme: 'dark' })

    expect(await colors()).toEqual([
      'rgb(223, 175, 143)',
      'rgb(240, 223, 175)',
      'rgb(140, 208, 211)',
      'rgb(223, 175, 143)',
    ])
    await window.screenshot({ path: test.info().outputPath('stable-node-text-dark.png') })

    await node(window, 1).click()
    await window.keyboard.press('Meta+.')
    await expect(parent(window)).toHaveText('Alpha')
    await expect(parent(window)).toHaveCSS('color', 'rgb(223, 175, 143)')
    await expect(node(window, 1)).toHaveCSS('color', 'rgb(240, 223, 175)')
    await expect(node(window, 2)).toHaveCSS('color', 'rgb(140, 208, 211)')

    await node(window, 1).click()
    await window.keyboard.press('Meta+.')
    await expect(parent(window)).toHaveText('Alpha child one')
    await expect(parent(window)).toHaveCSS('color', 'rgb(240, 223, 175)')
    await expect(node(window, 1)).toHaveCSS('color', 'rgb(140, 208, 211)')
    await expect(window.locator('.editor-shell')).toHaveScreenshot('depth-colors-focused-dark.png')

    await window.keyboard.press('Meta+,')
    await window.keyboard.press('Meta+,')

    expect(await colors()).toEqual([
      'rgb(223, 175, 143)',
      'rgb(240, 223, 175)',
      'rgb(140, 208, 211)',
      'rgb(223, 175, 143)',
    ])

    await window.emulateMedia({ colorScheme: 'light' })

    expect(new Set(await colors()).size).toBe(1)
  })
})
