import { afterEach, expect, it } from 'vitest'
import { cdp, page, userEvent } from 'vitest/browser'
import { applyNoteSize } from './note-size'
import { editorAt, renderApp } from './test/browser-harness'
import './test/desktop-layout'

// Screenshot baselines ignore differences between pale fills, so these cases compare painted pixels.

const setColorScheme = (value: string) =>
  cdp().send('Emulation.setEmulatedMedia', { features: value ? [{ name: 'prefers-color-scheme', value }] : [] })

afterEach(async () => {
  await setColorScheme('')
  for (const name of ['--note-size', '--note-row-height', '--workspace-row-gap']) {
    document.documentElement.style.removeProperty(name)
  }
})

type Pixel = [red: number, green: number, blue: number]

async function paintedPixels(): Promise<(x: number, y: number) => Pixel> {
  const image = new Image()
  image.src = `data:image/png;base64,${await page.screenshot({ save: false })}`
  await image.decode()
  const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d')!
  canvas.drawImage(image, 0, 0)
  return (x, y) => [...canvas.getImageData(x, y, 1, 1).data].slice(0, 3) as Pixel
}

const difference = (a: Pixel, b: Pixel) => Math.max(...a.map((channel, index) => Math.abs(channel - b[index]!)))
const leaf = (id: string, text = id) => ({ id, text, children: [] })
const rowOf = (id: string) => document.querySelector<HTMLElement>(`[data-node-id="${id}"]`)!
const middleOf = (row: HTMLElement) => {
  const ring = row.querySelector('.node-enter-control')!.getBoundingClientRect()
  return Math.floor(ring.top + ring.height / 2)
}

// @requirement PRODUCT.md §2.1
// @requirement PRODUCT.md §20.3
it.each([640, 340])('runs a guide from the ring past wrapped text at every size (%i px window)', async (width) => {
  await page.viewport(width, 700)
  const { container } = await renderApp({
    vimEnabled: false,
    // Leave enough text to wrap at 10 px even with the narrower Linux font metrics.
    document: { roots: [{ id: 'walk', text: 'river '.repeat(30).trim(), children: [leaf('map')] }, leaf('last')] },
    expandedIds: ['walk'],
  })
  // Keep the active-line tint off the measured row.
  await userEvent.click(await editorAt(container, 3))
  await expect.poll(() => rowOf('last').hasAttribute('data-active-line')).toBe(true)

  for (let size = 10; size <= 24; size++) {
    applyNoteSize(size)
    const row = rowOf('walk')
    const box = row.getBoundingClientRect()
    const ring = row.querySelector('.node-enter-control')!.getBoundingClientRect()
    const pixel = await paintedPixels()
    const x = box.left + 10
    const blank = pixel(x - 4, Math.floor(box.bottom) - 4)

    expect(box.height, `wrapped text at ${size} px`).toBeGreaterThan(ring.height * 2)
    expect(pixel(x, Math.ceil(ring.bottom)), `space below the ring at ${size} px`).toEqual(blank)
    const childMiddle = middleOf(rowOf('map'))
    for (let y = Math.ceil(ring.bottom) + 3; y < childMiddle; y++) {
      expect(difference(pixel(x, y), blank), `guide at ${size} px, y ${y}`).toBeGreaterThan(5)
    }
  }
})

// @requirement PRODUCT.md §2.8
// @requirement PRODUCT.md §20.2.23
it.each([
  { scheme: 'light', width: 640 },
  { scheme: 'dark', width: 640 },
  { scheme: 'light', width: 340 },
])('paints a whole-node selection and its line across a $width px window ($scheme)', async ({ scheme, width }) => {
  await page.viewport(width, 480)
  await setColorScheme(scheme)
  const { container } = await renderApp({
    vimEnabled: true,
    document: { roots: [{ id: 'trip', text: 'Trip', children: [leaf('map'), leaf('rule', '---')] }, leaf('last')] },
    expandedIds: ['trip'],
  })
  await editorAt(container, 1)
  const lineContrast = (pixel: (x: number, y: number) => Pixel) => {
    const line = rowOf('rule').querySelector('.node-rule-tail')!.getBoundingClientRect()
    const [x, y] = [Math.floor(line.right) - 20, Math.floor(line.top + line.height / 2)]
    return difference(pixel(x, y), pixel(x, y - 4))
  }

  await userEvent.keyboard('{Shift>}V{/Shift}')

  await expect.poll(() => document.querySelectorAll('.node-row-visual-selected').length).toBe(3)
  const pixel = await paintedPixels()
  const fill = pixel(1, middleOf(rowOf('trip')))
  expect(difference(fill, pixel(1, middleOf(rowOf('last')))), 'selection contrast').toBeGreaterThan(5)
  for (const id of ['trip', 'map', 'rule']) {
    const { top, bottom } = rowOf(id).getBoundingClientRect()
    for (const x of [1, width - 2]) {
      expect(pixel(x, Math.ceil(top)), `${id} top at ${x}`).toEqual(fill)
      expect(pixel(x, Math.floor(bottom) - 1), `${id} bottom at ${x}`).toEqual(fill)
    }
  }
  expect(lineContrast(pixel), 'line on the selection').toBeGreaterThan(15)

  await userEvent.keyboard('{Escape}jj')

  await expect.poll(() => rowOf('rule').classList.contains('node-row-rule-active')).toBe(true)
  await expect.poll(() => rowOf('rule').hasAttribute('data-active-line')).toBe(true)
  expect(lineContrast(await paintedPixels()), 'line on the current row').toBeGreaterThan(15)
})

// @requirement PRODUCT.md §20.14
it.each(['light', 'dark'])('draws the clear button of Search in a neutral color (%s)', async (scheme) => {
  await page.viewport(640, 480)
  await setColorScheme(scheme)
  const { container } = await renderApp({ vimEnabled: false, document: { roots: [leaf('last')] } })
  await editorAt(container, 1)
  await userEvent.keyboard('{Meta>}f{/Meta}')
  const field = page.getByRole('searchbox')

  await field.fill('last')

  const pixel = await paintedPixels()
  const box = field.element().getBoundingClientRect()
  const inside: Pixel[] = []
  for (let x = Math.floor(box.right) - 40; x < box.right - 6; x++) {
    for (let y = Math.floor(box.top) + 6; y < box.bottom - 6; y++) inside.push(pixel(x, y))
  }
  const blank = inside[0]!
  expect(Math.max(...inside.map((color) => difference(color, blank))), 'cross contrast').toBeGreaterThan(60)
  for (const [red, , blue] of inside) expect(blue - red).toBeLessThan(20)
})
