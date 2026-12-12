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
  return { geometry, viewport }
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

it.each([false, true])(
  'reaches the same scroll position at the document edges by walking, gg, and G (expanded %s)',
  async (expanded) => {
    const { geometry } = await mountNested(expanded)
    const steps = expanded ? 260 : 125

    // A cold jump to the last row uses estimated heights for unmounted rows.
    // Check the edge before and after measuring the entire expanded tree.
    if (expanded) {
      await userEvent.keyboard('G')
      await painted()

      expect(geometry().id).toBe('g39_1')
      expect(geometry().scrollTop).toBe(geometry().max)

      await userEvent.keyboard('gg')
      await userEvent.keyboard('j'.repeat(steps))

      expect(geometry().id).toBe('g39_1')
      expect(geometry().scrollTop).toBe(geometry().max)

      await userEvent.keyboard('gg')

      expect(geometry().scrollTop).toBe(0)
    }

    await userEvent.keyboard('G')

    await expect.poll(() => geometry().scrollTop - geometry().max).toBe(0)
    await painted()
    const last = geometry()
    expect(last.id).toBe(expanded ? 'g39_1' : 'c39')

    await userEvent.keyboard('gg')

    await expect.poll(() => geometry().scrollTop).toBe(0)
    await painted()
    const first = geometry()
    expect(document.activeElement).toHaveAccessibleName('Current parent')

    await userEvent.keyboard('j'.repeat(steps))

    await expect.poll(geometry).toEqual(last)

    await userEvent.keyboard('k'.repeat(steps))

    await expect.poll(geometry).toEqual(first)
  },
)

it('H and L choose rows clear of the edge context and do not scroll', async () => {
  const { geometry } = await mountNested()
  await userEvent.keyboard('30j')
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

it('a click on a fully visible row near the edge does not move the content', async () => {
  const { geometry, viewport } = await mountNested()
  await userEvent.keyboard('70j')
  await painted()
  await expect.poll(() => geometry().scrollTop).toBeGreaterThan(0)

  const view = viewport.getBoundingClientRect()
  const row = [...document.querySelectorAll<HTMLElement>('.node-row')].find((candidate) => {
    const rect = candidate.getBoundingClientRect()
    return rect.height <= 30 && rect.top > view.top + 100
  })!
  viewport.scrollTop += row.getBoundingClientRect().bottom - (view.bottom - 10)
  await painted()
  expect(Math.round(view.bottom - row.getBoundingClientRect().bottom)).toBe(10)
  const before = viewport.scrollTop
  const input = row.querySelector<HTMLElement>('.node-input')!

  await userEvent.click(input)
  await painted()

  expect(document.activeElement).toBe(input)
  expect(viewport.scrollTop).toBe(before)
})
