// @editing-modes: independent
import { closeApp, expect, launchTree, parent, readPersisted, seedDocument, test } from './fixtures'

test('fades clipped tabs only at scrollable edges', { tag: '@render' }, async ({ userDataDir }, info) => {
  const names = ['Design notes', 'Ideas', 'Test project', 'Review notes', 'Research']
  seedDocument(userDataDir, {
    version: 7,
    document: {
      roots: Array.from({ length: 500 }, (_, i) => ({
        id: 'p' + i,
        text: names[i] ?? 'Note ' + i,
        ...(i < 3 ? { starred: true } : { marked: true }),
        children: [{ id: 'n' + i, text: 'Project notes', children: [] }],
      })),
    },
    location: { currentParentId: 'p2', selectedNodeId: 'n2' },
    view: {
      expandedIds: [],
      tabColumnWidth: 360,
      workspaceTabs: {
        active: 2,
        list: [
          { location: { currentParentId: 'p0', selectedNodeId: 'n0' } },
          { location: { currentParentId: 'p1', selectedNodeId: 'n1' } },
          {},
        ],
      },
    },
  })
  const { window } = await launchTree(userDataDir, { vimPreference: false })
  const list = window.getByRole('tablist')
  const column = window.locator('.workspace-tab-column')
  expect(await list.getByRole('tab').count()).toBeLessThan(80)
  const opacity = (edge: string) => column.evaluate((el, pseudo) => Number(getComputedStyle(el, pseudo).opacity), edge)
  await list.evaluate((el) => {
    el.scrollTop = 0
  })
  await expect.poll(() => opacity('::before')).toBe(0)
  await expect.poll(() => opacity('::after')).toBe(1)
  await list.evaluate((el) => {
    el.scrollTop = 16
  })
  await expect.poll(() => opacity('::before')).toBe(1)
  for (const appearance of ['white', 'light', 'dark', 'gray'] as const) {
    await window.evaluate((value) => globalThis.window.treeApi.setAppearance(value), appearance)
    await window.emulateMedia({ colorScheme: appearance === 'dark' ? 'dark' : 'light' })
    await expect(window.locator('html')).toHaveAttribute('data-appearance', appearance)
    await window.screenshot({
      path: info.outputPath(appearance + '.png'),
      clip: { x: 0, y: 0, width: 600, height: 210 },
    })
  }
  const star = list.getByRole('tab', { name: 'Test project, starred' })
  const tabBox = (await star.boundingBox())!
  const listBox = (await list.boundingBox())!
  const beforeDrag = await list.evaluate((el) => el.scrollTop)
  await window.mouse.move(tabBox.x + 60, tabBox.y + tabBox.height / 2)
  await window.mouse.down()
  await window.mouse.move(tabBox.x + 60, listBox.y + listBox.height - 5, { steps: 6 })
  await window.evaluate(async () => {
    for (let frame = 0; frame < 6; frame++) await new Promise(requestAnimationFrame)
  })
  await window.mouse.up()
  expect(await list.evaluate((el) => el.scrollTop)).toBe(beforeDrag)
  await expect(star).toBeInViewport()

  await list.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await expect.poll(() => opacity('::after')).toBe(0)
  await expect(list.getByRole('tab', { name: 'Note 499, marked' })).toHaveAttribute('aria-posinset', '500')
  await list.getByRole('tab', { name: 'Note 499, marked' }).click()
  await expect(parent(window)).toHaveValue('Note 499')
})

test(
  'undo and redo switch to the change and preserve the departing place',
  { tag: ['@linux', '@input'] },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      version: 7,
      document: {
        roots: ['Projects', 'Ideas'].map((id) => ({
          id,
          text: id,
          children: [{ id: id + '1', text: 'Original', children: [] }],
        })),
      },
      location: { currentParentId: 'Projects', selectedNodeId: 'Projects1' },
      view: {
        expandedIds: [],
        workspaceTabs: { active: 0, list: [{}, { location: { currentParentId: 'Ideas', selectedNodeId: 'Ideas1' } }] },
      },
    })
    const { window } = await launchTree(userDataDir, { vimPreference: false })
    await window.keyboard.press('End')
    await window.keyboard.type('X')
    for (const [key, value] of [
      ['Meta+z', 'Original'],
      ['Meta+Shift+z', 'OriginalX'],
    ] as const) {
      await window.keyboard.press('Meta+2')
      await window.keyboard.press('End')
      await window.keyboard.press(key)
      await expect(window.locator('.workspace-tab-text')).toHaveText(['Projects', 'Ideas'])
      await expect(window.locator('[data-node-id="Projects1"] .node-input')).toHaveValue(value)
      await expect(window.locator('.workspace-tab-active')).toHaveAttribute('title', 'Projects')
      await window.keyboard.press('Meta+2')
      const ideas = window.locator('[data-node-id="Ideas1"] .node-input')
      await expect(ideas).toBeFocused()
      expect(await ideas.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe('Original'.length)
    }
  },
)

for (const flag of ['starred', 'marked'] as const) {
  test('preserves the ' + flag + ' source place on entry', { tag: ['@linux', '@input'] }, async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      version: 7,
      document: {
        roots: [
          {
            id: 'parent',
            text: 'Projects',
            [flag]: true,
            children: [
              { id: 'other', text: 'Other note', children: [] },
              { id: 'child', text: 'Tree project', children: [{ id: 'task', text: 'Task', children: [] }] },
            ],
          },
        ],
      },
      location: { currentParentId: 'parent', selectedNodeId: 'child' },
    })
    const { window } = await launchTree(userDataDir, { vimPreference: false })
    const row = window.locator('[data-node-id="child"] .node-input')
    await expect(window.getByRole('tab')).toHaveAccessibleName('Projects, ' + flag)
    await row.press('End')
    if (flag === 'marked') {
      await window.getByRole('button', { name: 'Enter node 1', exact: true }).click()
      await expect(parent(window)).toHaveValue('Other note')
    } else {
      await window.keyboard.press('Meta+.')
      await expect(parent(window)).toHaveValue('Tree project')
    }
    await window.keyboard.press('Meta+,')
    await expect(row).toBeFocused()
    expect(await row.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe('Tree project'.length)
    await expect(window.locator('.workspace-tab-text')).toHaveText([
      'Projects',
      flag === 'marked' ? 'Other note' : 'Tree project',
    ])
    await window.locator('.location-bar').getByRole('button', { name: 'Top level' }).click()
    await expect(window.getByRole('tab', { name: 'Top level' })).toHaveAttribute('aria-selected', 'true')
    await window.getByRole('tab', { name: 'Projects, ' + flag }).click()
    await expect(row).toBeFocused()
    expect(await row.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe('Tree project'.length)
  })
}

test(
  'drops places in a deleted branch and restores flagged nodes on undo',
  { tag: ['@linux', '@input'] },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      version: 7,
      document: {
        roots: [
          {
            id: 'branch',
            text: 'Branch',
            starred: true,
            children: [
              { id: 'task', text: 'Task', marked: true, children: [] },
              { id: 'ordinary', text: 'Ordinary', children: [] },
            ],
          },
          { id: 'other', text: 'Other', marked: true, children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'branch' },
      view: {
        expandedIds: [],
        workspaceTabs: {
          active: 0,
          list: [{}, { location: { currentParentId: 'ordinary', selectedNodeId: 'ordinary' } }],
        },
      },
    })
    const { window } = await launchTree(userDataDir, { vimPreference: false })
    const titles = window.locator('.workspace-tab-text')
    await expect(titles).toHaveCount(5)
    await window.keyboard.press('Meta+Backspace')
    await expect(titles).toHaveText(['Other', 'Top level'])
    await expect(window.locator('.workspace-tab-active')).toHaveAttribute('title', 'Top level')
    await window.keyboard.press('Meta+z')
    await expect(titles).toHaveCount(4)
    await expect(window.getByRole('tab', { name: 'Task, marked' })).toHaveCount(1)
    await window.getByRole('tab', { name: 'Task, marked' }).click()
    await window.keyboard.press('Meta+Shift+z')
    await expect(titles).toHaveText(['Other', 'Top level'])
  },
)

test(
  'search opens each flagged leaf in its own existing tab',
  { tag: ['@linux', '@input'] },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      version: 7,
      document: {
        roots: [
          {
            id: 'p',
            text: 'Projects',
            children: [
              { id: 'a', text: 'Design note', starred: true, children: [] },
              { id: 'b', text: 'Budget note', marked: true, children: [] },
              { id: 'c', text: 'Draft note', children: [] },
            ],
          },
        ],
      },
      location: { currentParentId: 'p', selectedNodeId: 'c' },
    })
    const { window } = await launchTree(userDataDir, { vimPreference: false })
    for (const [query, title] of [
      ['Design note', 'Design note'],
      ['Budget note', 'Budget note'],
      ['Draft note', 'Projects'],
    ] as const) {
      await window.keyboard.press('Meta+;')
      await window.getByRole('searchbox').fill(query)
      await expect(window.getByRole('option', { name: query })).toHaveAttribute('aria-selected', 'true')
      await window.keyboard.press('Enter')
      await expect(window.locator('.workspace-tab-active')).toHaveAttribute('title', title)
      await expect(window.locator('.workspace-tab-text')).toHaveCount(3)
      if (query === title) await expect(parent(window)).toBeFocused()
    }
    await window.getByRole('tab', { name: 'Budget note, marked' }).click()
    await parent(window).click()
    await window.keyboard.press('Meta+Shift+p')
    await window.getByRole('combobox', { name: 'Command' }).fill('toggle-mark-node')
    await window.keyboard.press('Enter')
    await window.getByRole('tab', { name: 'Projects', exact: true }).click()
    await window.keyboard.press('Meta+;')
    await window.getByRole('searchbox').fill('Budget note')
    await window.getByRole('option', { name: 'Budget note', exact: true }).click()
    await expect(window.getByRole('tab', { name: 'Budget note', exact: true })).toHaveAttribute('aria-selected', 'true')

    // Removing the mark left two ordinary tabs. Search replaces the active one first.
    await window.keyboard.press('Meta+;')
    await window.getByRole('option', { name: 'Top level', exact: true }).click()
    await expect(window.locator('.workspace-tab-text')).toHaveText(['Design note', 'Top level', 'Projects'])
    await window.getByRole('tab', { name: 'Design note, starred' }).click()
    await window.keyboard.press('Meta+;')
    await window.getByRole('searchbox').fill('Budget note')
    await window.getByRole('option', { name: 'Budget note', exact: true }).click()
    await expect(window.getByRole('tab', { name: 'Projects', exact: true })).toHaveAttribute('aria-selected', 'true')
    await expect(window.locator('[data-node-id="b"] .node-input')).toBeFocused()
  },
)

test(
  'groups restored tabs, confines drags and follows stars and marks',
  { tag: ['@input', '@render'] },
  async ({ userDataDir }) => {
    const ids = ['Plain A', 'Marked A', 'Starred A', 'Plain B', 'Marked B', 'Starred B']
    const place = (id: string) => ({ currentParentId: id, selectedNodeId: id + ' child' })
    seedDocument(userDataDir, {
      version: 7,
      document: {
        roots: ids.map((id) => ({
          id,
          text: id,
          children: [{ id: id + ' child', text: 'Child of ' + id, children: [] }],
          ...(id.startsWith('Starred') ? { starred: true } : {}),
          ...(id.startsWith('Marked') ? { marked: true } : {}),
        })),
      },
      location: place('Plain A'),
      view: {
        expandedIds: [],
        workspaceTabs: {
          active: 0,
          list: ids.map((id, i) => ({
            ...(i === 0 ? {} : { location: place(id) }),
            ...(id === 'Plain A' ? { pinned: true } : {}),
          })),
        },
      },
    })
    const { app, window } = await launchTree(userDataDir, { vimPreference: false })
    const titles = window.locator('.workspace-tab-text')
    const order = (...names: string[]) => expect(titles).toHaveText(names)
    const tab = (name: string) => window.locator('.workspace-tab').filter({ hasText: name })
    const drag = async (from: string, to: string) => {
      const start = (await tab(from).boundingBox())!
      const end = (await tab(to).boundingBox())!
      await window.mouse.move(start.x + 70, start.y + start.height / 2)
      await window.mouse.down()
      await window.mouse.move(end.x + 70, end.y + end.height / 2, { steps: 8 })
      await window.mouse.up()
    }

    await order('Starred A', 'Starred B', 'Marked A', 'Marked B', 'Plain A', 'Plain B')
    await expect(tab('Plain A')).toHaveAttribute('aria-selected', 'true')
    await expect(window.locator('.workspace-tab > .node-mark')).toHaveCount(2)
    await expect(tab('Starred B')).toHaveAccessibleName('Starred B, starred')
    await expect(tab('Marked A').locator('.node-mark')).toBeVisible()
    await expect(tab('Plain A').locator('.node-mark')).toHaveCount(0)
    await drag('Starred A', 'Plain B')
    await drag('Marked B', 'Starred B')
    await drag('Plain B', 'Starred B')
    await order('Starred B', 'Starred A', 'Marked B', 'Marked A', 'Plain B', 'Plain A')
    await window.keyboard.press('Meta+4')
    await expect(tab('Marked A')).toHaveAttribute('aria-selected', 'true')
    const toggleFlag = async (command: string) => {
      await parent(window).click()
      await window.keyboard.press('Meta+Shift+p')
      await window.getByRole('combobox', { name: 'Command' }).fill(command)
      await window.keyboard.press('Enter')
    }
    await toggleFlag('toggle-star-node')
    await order('Starred B', 'Starred A', 'Marked A', 'Marked B', 'Plain B', 'Plain A')
    await expect(tab('Marked A')).toHaveAccessibleName('Marked A, starred')
    await toggleFlag('toggle-mark-node')
    await drag('Marked A', 'Plain A')
    await order('Starred B', 'Starred A', 'Marked B', 'Marked A', 'Plain B', 'Plain A')
    await tab('Marked B').click()
    await window.keyboard.press('Meta+w')
    await tab('Marked A').click({ button: 'middle' })
    await expect(tab('Marked B').getByRole('button', { name: 'Close tab' })).toHaveCount(0)
    await expect
      .poll(() =>
        app.evaluate(
          ({ Menu }) =>
            Menu.getApplicationMenu()
              ?.items.find((item) => item.label === 'File')
              ?.submenu?.items.find((item) => item.label === 'Close Tab')?.enabled,
        ),
      )
      .toBe(false)
    await order('Starred B', 'Starred A', 'Marked B', 'Marked A', 'Plain B', 'Plain A')
    await toggleFlag('toggle-mark-node')
    await order('Starred B', 'Starred A', 'Marked A', 'Marked B', 'Plain B', 'Plain A')
    await expect(tab('Marked B')).toHaveAttribute('aria-selected', 'true')
    await expect(parent(window)).toHaveValue('Marked B')
    await expect(tab('Marked B').locator('.node-mark')).toHaveCount(0)
    await tab('Marked B').hover()
    await expect(tab('Marked B').getByRole('button', { name: 'Close tab' })).toBeVisible()

    await tab('Starred B').click()
    await toggleFlag('toggle-star-node')
    await expect(tab('Starred B')).toHaveAttribute('aria-selected', 'true')
    await expect(tab('Starred B').locator('.node-mark')).toHaveCount(0)

    await expect(tab('Starred B').locator('.node-star')).toHaveCount(0)
    await order('Starred A', 'Marked A', 'Starred B', 'Marked B', 'Plain B', 'Plain A')
    const fileItems = await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()
        ?.items.find((item) => item.label === 'File')
        ?.submenu?.items.map((item) => item.label),
    )
    expect(fileItems).not.toContain('Pin Tab')
    expect(fileItems).not.toContain('Unpin Tab')
    await closeApp(app)
    expect(JSON.stringify(readPersisted(userDataDir).view?.workspaceTabs)).not.toContain('pinned')
    const reopened = await launchTree(userDataDir, { vimPreference: false })
    await expect(reopened.window.locator('.workspace-tab-text')).toHaveText([
      'Starred A',
      'Marked A',
      'Starred B',
      'Marked B',
      'Plain B',
      'Plain A',
    ])
    await expect(reopened.window.locator('.workspace-tab-active')).toHaveAttribute('title', 'Starred B')
  },
)

test(
  'enters the most recently used Projects tab from Top level',
  { tag: ['@linux', '@input'] },
  async ({ userDataDir }) => {
    const place = (selectedNodeId: string) => ({ currentParentId: 'projects', selectedNodeId })
    seedDocument(userDataDir, {
      version: 7,
      document: {
        roots: [
          {
            id: 'projects',
            text: 'Projects',
            starred: true,
            children: [
              { id: 'tree', text: 'Tree project', children: [] },
              { id: 'telegram', text: 'Telegram project', children: [] },
            ],
          },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'projects' },
      view: {
        expandedIds: [],
        workspaceTabs: {
          active: 2,
          list: [{ pinned: true, location: place('tree') }, { pinned: true, location: place('telegram') }, {}],
        },
      },
    })
    const { app, window } = await launchTree(userDataDir, { vimPreference: false })
    const titles = window.locator('.workspace-tab-text')
    const row = (id: string) => window.locator('[data-node-id="' + id + '"] .node-input')
    await window.keyboard.press('Meta+2')
    await row('telegram').press('End')
    await window.keyboard.press('Meta+3')
    await row('projects').press('End')
    await window.keyboard.press('Meta+.')
    await expect(titles).toHaveText(['Projects', 'Projects', 'Top level'])
    await expect(row('telegram')).toBeFocused()
    expect(await row('telegram').evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(
      'Telegram project'.length,
    )
    await window.keyboard.press('Meta+,')
    await expect(row('projects')).toBeFocused()
    expect(await row('projects').evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe('Projects'.length)
    await window.locator('[data-node-id="projects"] .node-enter-control').click()
    await expect(row('telegram')).toBeFocused()
    await expect(titles).toHaveText(['Projects', 'Projects', 'Top level'])
    await window.keyboard.press('Meta+3')
    await closeApp(app)
    const reopened = await launchTree(userDataDir, { vimPreference: false })
    await reopened.window.keyboard.press('Meta+.')
    await expect(reopened.window.locator('[data-node-id="telegram"] .node-input')).toBeFocused()
  },
)
