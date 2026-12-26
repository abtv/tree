import { expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { editorAt, renderApp } from './test/browser-harness'

const painted = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

// @requirement PRODUCT.md §20.2.9
it.each([false, true])('scrolls to the first row with gg after wheel scrolling away (nested %s)', async (nested) => {
  await page.viewport(900, 600)
  const children = Array.from({ length: 90 }, (_, index) => ({ id: `c${index}`, text: `Child ${index}`, children: [] }))
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: nested ? [{ id: 'p', text: 'Parent', children }] : children },
    location: { currentParentId: nested ? 'p' : null, selectedNodeId: 'c60' },
  })
  await editorAt(container, 1)
  await expect.poll(() => document.activeElement?.getAttribute('aria-label')).toBe('Node 61')
  const viewport = container.querySelector<HTMLElement>('.scroll-viewport')!
  let stopped = false
  viewport.addEventListener(
    'wheel',
    () => {
      const start = viewport.scrollTop
      function finished() {
        if (viewport.scrollTop - start <= 100) return
        stopped = true
        viewport.removeEventListener('scrollend', finished)
      }
      viewport.addEventListener('scrollend', finished)
    },
    { once: true },
  )

  await userEvent.wheel(viewport, { delta: { y: 3000 } })

  await expect.poll(() => stopped).toBe(true)
  expect(viewport.scrollTop).toBeGreaterThan(1000)

  await userEvent.keyboard('gg')

  await expect.poll(() => document.activeElement?.getAttribute('aria-label')).toBe(nested ? 'Current parent' : 'Node 1')
  await expect
    .poll(() => {
      const bounds = document.activeElement!.getBoundingClientRect()
      const area = viewport.getBoundingClientRect()
      return bounds.top >= area.top && bounds.bottom <= area.bottom
    })
    .toBe(true)
})

async function mountNested(expanded = true) {
  await page.viewport(1000, 640)
  const wrapped = 'The quick brown fox jumps over the lazy dog. '.repeat(7).trim()
  const children = Array.from({ length: 40 }, (_, index) => ({
    id: `c${index}`,
    text: index % 3 === 0 ? `C${index} ${wrapped}` : `Child ${index}`,
    children: [0, 1].map((child) => ({
      id: `g${index}_${child}`,
      text: (index + child) % 4 === 0 ? `G${index}.${child} ${wrapped}` : `Grand ${index}.${child}`,
      children: [],
    })),
  }))

  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'p', text: 'Parent', children }] },
    location: { currentParentId: 'p', selectedNodeId: 'c0' },
    expandedIds: expanded ? children.map((child) => child.id) : [],
  })
  await editorAt(container, 1)
  await expect.poll(() => document.activeElement?.getAttribute('aria-label')).toBe('Node 1')
  expect(container.querySelector('[data-node-id="g0_0"]') !== null).toBe(expanded)
  const viewport = container.querySelector<HTMLElement>('.scroll-viewport')!
  function geometry() {
    const view = viewport.getBoundingClientRect()
    const active = document.activeElement as HTMLElement
    const row = active.closest<HTMLElement>('.node-row') ?? active.parentElement!
    const rect = row.getBoundingClientRect()
    return {
      id: row.dataset['nodeId'],
      top: Math.round(rect.top - view.top),
      gap: Math.round(view.bottom - rect.bottom),
      scrollTop: Math.round(viewport.scrollTop),
      max: Math.round(viewport.scrollHeight - viewport.clientHeight),
    }
  }
  const rowIds = children.flatMap((row) => (expanded ? [row.id, ...row.children.map((child) => child.id)] : [row.id]))
  return { geometry, viewport, rowIds }
}

// @requirement PRODUCT.md §20.8
it('H and L select fully visible rows without scrolling the clipped ones into view', async () => {
  await page.viewport(720, 500)
  const roots = Array.from({ length: 100 }, (_, index) => ({ id: `n${index}`, text: `Row ${index}`, children: [] }))
  const { container } = await renderApp({ vimEnabled: true, document: { roots } })
  const first = await editorAt(container, 1)
  first.focus()
  const viewport = container.querySelector('.scroll-viewport')!
  const rect = container.querySelector('.node-row')!.getBoundingClientRect()
  viewport.scrollTop += rect.top - viewport.getBoundingClientRect().top + rect.height / 2
  const top = viewport.scrollTop
  const fit = () => {
    const view = viewport.getBoundingClientRect()
    const row = document.activeElement!.closest('.node-row')!.getBoundingClientRect()
    return { fits: row.top >= view.top && row.bottom <= view.bottom, top: viewport.scrollTop }
  }

  // The first row is clipped. The second is within the 25 px edge context.
  await userEvent.keyboard('H')

  expect(document.activeElement).toBe(await editorAt(container, 3))
  expect(fit()).toEqual({ fits: true, top })

  await userEvent.keyboard('L')

  expect(fit()).toEqual({ fits: true, top })
})

for (const { expanded, key } of [
  { expanded: false, key: 'j' },
  { expanded: false, key: 'k' },
  { expanded: true, key: 'j' },
  { expanded: true, key: 'k' },
]) {
  // @requirement PRODUCT.md §20.8
  it(`reaches the same scroll position at the document edges by walking, gg, and G (expanded ${expanded}, ${key})`, async ({
    signal,
    onTestFinished,
  }) => {
    const { geometry, viewport, rowIds } = await mountNested(expanded)
    const lastId = rowIds.at(-1)!
    const down = key === 'j'
    const destination = down ? 'G' : 'gg'

    // Playwright can keep delivering input after Vitest times out. Finish the current batch
    // before the next editor mounts and stop sending commands on cancellation.
    let pending: Promise<void> | undefined
    onTestFinished(() => pending)

    async function press(keys: string) {
      signal.throwIfAborted()
      pending = userEvent.keyboard(keys)
      await pending
      signal.throwIfAborted()
    }

    async function readEdge(command: 'gg' | 'G') {
      await painted()
      const edge = geometry()
      if (command === 'G') {
        expect(edge.id).toBe(lastId)
        expect(edge.scrollTop).toBe(edge.max)
      } else {
        expect(document.activeElement).toHaveAccessibleName('Current parent')
        expect(edge.scrollTop).toBe(0)
      }
      return edge
    }

    async function jump(command: 'gg' | 'G') {
      await press(command)
      return readEdge(command)
    }

    // The cold jump uses estimated heights. Compare absolute positions only after the walk
    // has measured the intervening rows. Each direction starts with its own document.
    await jump('G')
    if (down) await jump('gg')
    else await press('jjjj') // Start on the final visual line of the wrapped last row.

    const visited = new Set<string>(down ? [] : [lastId])
    function recordRow(event: FocusEvent) {
      const id = (event.target as Element).closest<HTMLElement>('.node-row')?.dataset['nodeId']
      if (id) visited.add(id)
    }
    viewport.addEventListener('focusin', recordRow)

    const batchSize = 20
    for (let remaining = expanded ? 260 : 125; remaining > 0; remaining -= batchSize) {
      await press(key.repeat(Math.min(batchSize, remaining)))
      const atParent = document.activeElement?.getAttribute('aria-label') === 'Current parent'
      if (down ? geometry().id === lastId : atParent) break
    }
    // Finish the wrapped row and exercise clamping at the boundary.
    await press(key.repeat(4))
    viewport.removeEventListener('focusin', recordRow)

    const walked = await readEdge(destination)
    expect([...visited]).toEqual(down ? rowIds : rowIds.toReversed())

    await jump(down ? 'gg' : 'G')
    expect(await jump(destination)).toEqual(walked)
  })
}

it('H and L choose rows clear of the edge context and do not scroll', async () => {
  const { geometry } = await mountNested()
  await userEvent.keyboard('{Shift>}JJJ{/Shift}')
  await expect.poll(() => geometry().scrollTop).toBeGreaterThan(0)
  const resting = geometry()

  await userEvent.keyboard('H')

  await expect.poll(() => geometry().top).toBeLessThan(resting.top)
  const afterH = geometry()
  expect(afterH.top).toBeGreaterThanOrEqual(25)
  expect(afterH.scrollTop).toBe(resting.scrollTop)

  await userEvent.keyboard('L')

  await expect.poll(() => geometry().top).toBeGreaterThan(afterH.top)
  const afterL = geometry()
  expect(afterL.gap).toBeGreaterThanOrEqual(25)
  expect(afterL.scrollTop).toBe(resting.scrollTop)
})

it.each(['left', 'right'] as const)('keeps the Archive keys after a %s press on empty space', async (button) => {
  await page.viewport(720, 500)
  const trash = ['first', 'second', 'third'].map((id) => ({ id, text: 'Archived ' + id, children: [] }))
  // A linked note is a rich editor, whose text selection stays in the page while Archive is open.
  const url = 'https://example.com'
  const root = { id: 'root', text: url, children: [] }
  const { store, container } = await renderApp({ vimEnabled: true, document: { roots: [root], trash } })
  await expect.element(await editorAt(container, 1)).toHaveFocus()
  store.openArchive(0)
  const row = () => document.activeElement?.getAttribute('data-read-only-node')
  await expect.poll(row).toBe('first')
  await userEvent.keyboard('j')
  await expect.poll(row).toBe('second')
  const shell = container.querySelector<HTMLElement>('.editor-shell')!
  const box = shell.getBoundingClientRect()

  await userEvent.click(shell, { button, position: { x: box.width / 2, y: box.height - 60 } })

  expect(row()).toBe('second')

  await userEvent.keyboard('j')

  await expect.poll(row).toBe('third')
})

// @requirement PRODUCT.md §20.8
it('chooses Archive H and L destinations outside the edge context without scrolling', async () => {
  await page.viewport(720, 500)
  const trash = Array.from({ length: 70 }, (_, i) => ({ id: 'a' + i, text: 'Archived ' + i, children: [] }))
  const { store, container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'root', text: 'Notes', children: [] }], trash },
  })
  await editorAt(container, 1)
  store.openArchive(0)
  await expect.poll(() => document.activeElement?.getAttribute('data-read-only-node')).toBe('a0')
  const list = container.querySelector<HTMLElement>('.read-only-outline')!
  const rows = [...list.querySelectorAll<HTMLElement>('.node-row')]
  const view = list.getBoundingClientRect()
  const context = rows[0]!.getBoundingClientRect().height
  list.scrollTop = rows[10]!.getBoundingClientRect().top - view.top - 5
  await painted()
  const before = list.scrollTop
  const inner = rows.filter((row) => {
    const box = row.getBoundingClientRect()
    return box.top >= view.top + context && box.bottom <= view.bottom - context
  })

  for (const [key, row] of [
    ['H', inner[0]],
    ['L', inner.at(-1)],
  ] as const) {
    await userEvent.keyboard(key)
    await painted()

    expect(list.scrollTop).toBe(before)
    expect(document.activeElement?.closest('.node-row')).toBe(row)
  }
})

// @requirement PRODUCT.md §20.8
it.each([
  ['the arrows of standard editing', false, '{ArrowDown}'],
  ['whole-node Visual mode', true, 'j'],
  ['Normal mode', true, 'j'],
] as const)('keeps one context below the Archive row reached with %s', async (motion, vimEnabled, key) => {
  await page.viewport(720, 500)
  const trash = Array.from({ length: 70 }, (_, i) => ({ id: 'a' + i, text: 'Archived ' + i, children: [] }))
  const { store, container } = await renderApp({
    vimEnabled,
    document: { roots: [{ id: 'root', text: 'Notes', children: [] }], trash },
  })
  await editorAt(container, 1)
  store.openArchive(0)
  const row = () => document.activeElement?.getAttribute('data-read-only-node')
  await expect.poll(row).toBe('a0')
  const list = container.querySelector<HTMLElement>('.read-only-outline')!
  const context = list.querySelector<HTMLElement>('.node-row')!.getBoundingClientRect().height
  // The context is kept below the selected line of text, which ends above the bottom of its row.
  const below = () =>
    Math.round(list.getBoundingClientRect().bottom - document.activeElement!.getBoundingClientRect().bottom)
  if (motion === 'whole-node Visual mode') await userEvent.keyboard('{Shift>}V{/Shift}')

  await userEvent.keyboard(key.repeat(30))

  await expect.poll(row).toBe('a30')
  expect(list.scrollTop).toBeGreaterThan(0)
  await expect.poll(below).toBeGreaterThanOrEqual(context)
})

it('a click on a fully visible row near the edge does not move the content', async () => {
  const { geometry, viewport } = await mountNested()
  await userEvent.keyboard('{Shift>}JJJJJJJ{/Shift}')
  await painted()
  await expect.poll(() => geometry().scrollTop).toBeGreaterThan(0)

  const view = viewport.getBoundingClientRect()
  const row = [...document.querySelectorAll<HTMLElement>('.node-row')].find((candidate) => {
    const rect = candidate.getBoundingClientRect()
    return rect.height <= 30 && rect.top > view.top + 100
  })!
  const align = () => {
    viewport.scrollTop += 10 - Math.round(view.bottom - row.getBoundingClientRect().bottom)
  }
  align()
  await painted()
  // Correct any change in estimated row heights after the new window mounts.
  align()
  await painted()
  expect(Math.round(view.bottom - row.getBoundingClientRect().bottom)).toBe(10)
  const before = viewport.scrollTop
  const input = row.querySelector<HTMLElement>('.node-input')!

  await userEvent.click(input)
  await painted()

  expect(document.activeElement).toBe(input)
  expect(viewport.scrollTop).toBe(before)
})
