import { afterEach, expect, it, vi } from 'vitest'
import { cdp, page, userEvent } from 'vitest/browser'
import { appearanceColorScheme, appearanceThemeSource } from '../shared/appearance'
import { setCaret } from './editor-dom'
import { renderApp } from './test/browser-harness'
import './test/desktop-layout'

// @requirement PRODUCT.md §2.5
// Electron owns preference IPC, the actual menu commands and the selected-link screenshots.
// Exercise the same CSS and Chrome media query for each appearance in the renderer.
const appearances = ['light', 'dark', 'gray', 'white'] as const
const surfaces = {
  light: 'rgb(251, 248, 241)',
  dark: 'rgb(63, 63, 63)',
  gray: 'rgb(221, 221, 221)',
  white: 'rgb(255, 255, 255)',
}

async function setAppearance(appearance: (typeof appearances)[number] | 'system') {
  const root = document.documentElement
  root.dataset.appearance = appearance
  root.style.colorScheme = appearanceColorScheme(appearance)
  const features =
    appearance === 'system' ? [] : [{ name: 'prefers-color-scheme', value: appearanceThemeSource(appearance) }]
  await cdp().send('Emulation.setEmulatedMedia', { features })
  if (appearance !== 'system')
    await expect.poll(() => getComputedStyle(root).backgroundColor).toBe(surfaces[appearance])
}

afterEach(async () => {
  vi.useRealTimers()
  await setAppearance('system')
})

const element = (selector: string) => document.querySelector<HTMLElement>(selector)!
const color = (el: Element) => getComputedStyle(el).color
const decoration = (el: Element) => getComputedStyle(el).textDecorationLine
const title = (id: string) => element(`[data-result-id="${id}"] .recent-node-text`)
const search = async () => {
  await userEvent.keyboard('{Meta>};{/Meta}')
  const input = page.getByRole('searchbox')
  await expect.element(input).toHaveFocus()
  return input
}
async function focusedNode() {
  const node = page.getByRole('textbox', { name: 'Node 1', exact: true })
  await expect.element(node).toHaveFocus()
  return node.element() as HTMLElement
}

const toggle = '{Meta>}{Enter}{/Meta}'

// @requirement PRODUCT.md §20.5
// @requirement PRODUCT.md §20.2.6
it('uses the same selection colors in Replace and Insert for plain text and links', async () => {
  const url = 'https://example.com'
  const link = { start: 0, end: url.length, url }
  await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'plain', text: 'Words', children: [] },
        { id: 'linked', text: url, links: [link], children: [] },
      ],
    },
  })
  const editor = await focusedNode()
  const selection = (target: Element) => {
    const style = getComputedStyle(target, '::selection')
    return [style.color, style.backgroundColor]
  }

  for (const appearance of appearances) {
    await setAppearance(appearance)
    await userEvent.keyboard('i')
    const expected = selection(editor)

    await userEvent.keyboard('{Escape}R')

    expect.soft(selection(editor)).toEqual(expected)
    expect.soft(selection(element('[aria-label="Node 2"] a'))).toEqual(expected)
    await userEvent.keyboard('{Escape}')
  }
})

// @requirement PRODUCT.md §2.6
// @requirement PRODUCT.md §2.7
// @requirement PRODUCT.md §20.10
// @requirement PRODUCT.md §20.11
it.each(['starred', 'marked'] as const)('preserves the %s indicator and dates in a deleted heading', async (flag) => {
  const { store } = await renderApp({
    vimEnabled: true,
    document: {
      roots: [{ id: 'live', text: 'Notes', children: [] }],
      trash: [
        {
          id: 'branch',
          text: 'Trip 2026-12-13 or 2026-02-31',
          [flag]: true,
          children: [{ id: 'leaf', text: 'Tickets', children: [] }],
        },
      ],
    },
  })
  await focusedNode()
  store.openWorkspaceTab(0, 'trash')
  await expect.element(page.getByText('Trip', { exact: false })).toHaveFocus()

  await userEvent.keyboard('{Enter}')

  await expect.element(page.getByText('Tickets')).toHaveFocus()
  const heading = element('.read-only-outline .current-parent')
  const marker = getComputedStyle(heading, '::before')
  expect(marker.content).not.toBe('none')
  expect(marker.clipPath.startsWith('polygon')).toBe(flag === 'starred')
  const date = heading.querySelector('.date-text')!
  const invalid = heading.querySelector('.date-like-text')!
  expect(date).toHaveTextContent('2026-12-13')
  expect(invalid).toHaveTextContent('2026-02-31')
  expect(getComputedStyle(date).fontWeight).toBe('400')
  expect(getComputedStyle(invalid).textDecorationStyle).toBe('wavy')

  await userEvent.keyboard('gg')

  const input = heading.querySelector('.current-parent-input')!
  expect(input).toHaveFocus()
  expect(getComputedStyle(heading, '::after').height).toBe(getComputedStyle(input).lineHeight)
})

// @requirement PRODUCT.md §27.6
// @requirement PRODUCT.md §2.5
// @requirement PRODUCT.md §20.5
it('keeps the same link and struck text colors in notes and Deleted Nodes', async () => {
  const url = 'https://example.com'
  const linked = (id: string) => ({ id, text: url, links: [{ start: 0, end: url.length, url }], children: [] })
  const done = (id: string) => ({ ...linked(id), struckThrough: true as const })
  const { store } = await renderApp({
    vimEnabled: false,
    document: { roots: [linked('live'), done('done')], trash: [linked('old'), done('closed')] },
  })
  const editor = await focusedNode()
  const struck = element('[aria-label="Node 2"]')

  store.openWorkspaceTab(0, 'trash')
  await expect.element(page.getByRole('region', { name: 'Deleted Nodes' })).toBeVisible()

  const archived = element('[data-read-only-node="closed"]')
  for (const appearance of appearances) {
    await setAppearance(appearance)

    expect.soft(color(element('[data-read-only-node="old"] a'))).toBe(color(editor.querySelector('a')!))
    expect.soft(color(archived)).toBe(color(struck))
    expect.soft(decoration(archived)).toBe('line-through')
    expect.soft(color(archived.querySelector('a')!)).toBe(color(struck))
    expect.soft(decoration(archived.querySelector('a')!)).toBe('none')
  }
})

it('keeps completion after toggling a node and searching for its text', async () => {
  await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        {
          id: 'team',
          text: '#team-a',
          children: [
            {
              id: 'standup',
              text: '#standup',
              children: [{ id: 'done', text: '@me show a demo of my API! 2026-11-16', children: [] }],
            },
            {
              id: 'alignment',
              text: '#alignment',
              children: [{ id: 'open', text: '@me show a demo of my API 2026-11-16', children: [] }],
            },
          ],
        },
      ],
    },
    location: { currentParentId: 'standup', selectedNodeId: 'done' },
  })
  const editor = await focusedNode()
  await userEvent.keyboard('i')

  await userEvent.keyboard(toggle)

  expect(editor).toHaveClass('node-input-struck')

  const input = await search()
  await input.fill('@me')

  await expect.poll(() => decoration(title('done'))).toBe('line-through')
  expect(decoration(title('open'))).toBe('none')
  const path = element('[data-result-id="done"] .recent-node-path')
  expect(path).toHaveTextContent('#standup')
  expect(path.querySelector('.node-text-struck')).toBeNull()
})

it('shows completion in breadcrumbs, starred Search entries and searched parent paths', async () => {
  await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        {
          id: 'root',
          text: 'Open project',
          children: [
            {
              id: 'done',
              text: 'Done branch',
              struckThrough: true,
              children: [{ id: 'leaf', text: 'Finished task', struckThrough: true, starred: true, children: [] }],
            },
            { id: 'other', text: 'Unfinished task', starred: true, children: [] },
          ],
        },
      ],
    },
    location: { currentParentId: 'done', selectedNodeId: 'leaf' },
  })
  const editor = await focusedNode()
  await userEvent.keyboard('i')
  const heading = element('.location-current')
  expect(heading).toHaveTextContent('Done branch')

  for (const appearance of ['light', 'dark'] as const) {
    await setAppearance(appearance)
    const muted = color(editor)

    expect(decoration(heading)).toBe('line-through')
    expect(color(heading)).toBe(muted)
    expect(decoration(element('.location-link'))).toBe('none')

    const input = await search()

    await expect.poll(() => decoration(title('leaf'))).toBe('line-through')
    expect(color(title('leaf'))).toBe(muted)
    expect(decoration(title('other'))).toBe('none')

    await input.fill('task')

    await expect
      .poll(() => element('[data-result-id="leaf"] .recent-node-path .node-text-struck'))
      .toHaveTextContent('Done branch')
    expect(decoration(title('leaf'))).toBe('line-through')
    expect(decoration(element('[data-result-id="leaf"] .recent-node-path'))).toBe('none')
    await userEvent.keyboard('{Escape}')
  }
})

it.each([false, true])(
  'retains completion and link styling across headings and Search (Vim %s)',
  async (vimEnabled) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 9, 8, 12))
    const url = 'https://example.com'
    const text = `${url} @me #work &review 2026-10-09 2026-10-11`
    const links = [{ start: 0, end: url.length, url }]
    await renderApp({
      vimEnabled,
      document: {
        roots: [
          {
            id: 'parent',
            text: url,
            links,
            struckThrough: true,
            children: [{ id: 'done', text, links, struckThrough: true, starred: true, children: [] }],
          },
          { id: 'open', text: `${url} 2026-10-09`, links, children: [] },
        ],
      },
      location: { currentParentId: 'parent', selectedNodeId: 'done' },
    })
    const input = await focusedNode()
    if (vimEnabled) await userEvent.keyboard('i')
    const heading = page.getByRole('textbox', { name: 'Current parent', exact: true }).element() as HTMLElement
    const link = () => input.querySelector('a')!

    for (const appearance of appearances) {
      await setAppearance(appearance)

      for (const editor of [input, heading]) {
        expect(decoration(editor)).toBe('line-through')
        expect(color(editor.querySelector('a')!)).toBe(color(editor))
        expect(decoration(editor.querySelector('a')!)).toBe('none')
      }

      input.focus()
      setCaret(input, 3)
      await userEvent.keyboard('{Meta>}a{/Meta}')

      expect(input.className).toMatch(/select-all|node-input-text-selected/)
      expect(decoration(input)).toBe('line-through')

      await userEvent.keyboard('{Escape}')
      setCaret(input, text.length)
    }

    input.focus()
    await userEvent.keyboard(toggle)

    expect(input).not.toHaveClass('node-input-struck')
    expect(heading).toHaveClass('node-input-struck')
    expect(decoration(link())).toBe('underline')

    await userEvent.keyboard(toggle)

    expect(input).toHaveClass('node-input-struck')
    expect(heading).toHaveClass('node-input-struck')

    const query = await search()
    await expect.poll(() => decoration(title('done'))).toBe('line-through')

    for (const appearance of appearances) {
      await query.fill('example')
      await expect.poll(() => decoration(title('open'))).toBe('none')

      await setAppearance(appearance)

      expect(decoration(title('done'))).toBe('line-through')
      expect(decoration(title('open'))).toBe('none')
      expect(color(title('done'))).toBe(color(link()))

      await query.fill('')
      await expect.poll(() => document.querySelector('[data-result-id="open"]')).toBeNull()
      expect(color(title('done'))).toBe(color(link()))
    }
    await userEvent.keyboard('{Escape}')

    expect(decoration(input)).toBe('line-through')
  },
)

it('uses selection colors for completed links in a whole-node selection', async () => {
  const url = 'https://example.com'
  await renderApp({
    vimEnabled: true,
    document: {
      roots: [
        { id: 'done', text: url, links: [{ start: 0, end: url.length, url }], struckThrough: true, children: [] },
        { id: 'open', text: url, links: [{ start: 0, end: url.length, url }], children: [] },
      ],
    },
    location: { currentParentId: null, selectedNodeId: 'done' },
  })
  const input = await focusedNode()
  const neighbor = element('[aria-label="Node 2"]')

  await userEvent.keyboard('{Shift>}V{/Shift}j')

  expect(element('[aria-label="Vim mode"]')).toHaveTextContent('VISUAL NODE')
  for (const appearance of appearances) {
    await setAppearance(appearance)

    for (const editor of [input, neighbor]) expect(color(editor.querySelector('a')!)).toBe(color(editor))
    expect(decoration(input)).toBe('line-through')
    expect(decoration(neighbor)).toBe('none')
  }

  await userEvent.keyboard('{Escape}')

  expect(color(input.querySelector('a')!)).toBe(color(input))
  expect(decoration(input.querySelector('a')!)).toBe('none')
  expect(color(neighbor.querySelector('a')!)).toBe('rgb(40, 72, 169)')
})

// @requirement PRODUCT.md §2.5
// @requirement PRODUCT.md §20.11
it('struck dates inherit text color', async () => {
  await page.viewport(1000, 646)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 9, 8, 12))
  const text = 'Finished 2026-10-08 and 2026-10-09'
  await renderApp({ vimEnabled: false, document: { roots: [{ id: 'a', text, children: [] }] } })
  const input = await focusedNode()

  await userEvent.click(input)
  await userEvent.keyboard(toggle)

  for (const appearance of ['light', 'dark'] as const) {
    await setAppearance(appearance)

    expect(input).toHaveClass('node-input-struck')
    const dates = input.querySelectorAll('.date-text')
    expect(dates).toHaveLength(2)
    for (const date of dates) expect(color(date)).toBe(color(input))
  }

  await userEvent.click(input)
  await userEvent.keyboard(toggle)

  expect(input).not.toHaveClass('node-input-struck')
  expect(color(input.querySelector('.date-text')!)).toBe(color(input))
})
