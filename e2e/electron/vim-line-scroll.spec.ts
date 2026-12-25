// @editing-modes: vim
import {
  configureHiddenParallelTests,
  expect,
  launchTree,
  seedDocument,
  setMainWindowContentSize,
  test,
} from './fixtures'
import { caretGeometry } from './caret-line-geometry'

// The independent walks use fresh windows and separate seeded profiles.
configureHiddenParallelTests()

// @requirement PRODUCT.md §20.2.4
test(
  'paints the Normal block at the width and position of each glyph across a wrap',
  { tag: '@render' },
  async ({ userDataDir }) => {
    seedDocument(userDataDir, {
      document: { roots: [{ id: 'draft', text: 'Wide initials and fine lines. '.repeat(16), children: [] }] },
      location: { currentParentId: null, selectedNodeId: 'draft' },
    })
    const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
    await setMainWindowContentSize(app, { width: 640, height: 520 })
    const editor = window.locator('[data-node-id="draft"] .node-input')
    await expect(editor).toBeFocused()
    await window.keyboard.press('0')
    const caret = async () => {
      const shot = await editor.screenshot({ scale: 'css' })
      return editor.evaluate(async (el, png) => {
        const img = new Image()
        img.src = 'data:image/png;base64,' + png
        await img.decode()
        const canvas = document.createElement('canvas')
        canvas.width = img.width
        canvas.height = img.height
        const ctx = canvas.getContext('2d')!
        ctx.fillStyle = getComputedStyle(el, '::selection').backgroundColor
        ctx.fillRect(0, 0, 1, 1)
        const color = ctx.getImageData(0, 0, 1, 1).data
        ctx.drawImage(img, 0, 0)
        const pixels = ctx.getImageData(0, 0, img.width, img.height).data
        let x = img.width
        let y = img.height
        let right = -1
        for (let row = 0; row < img.height; row++) {
          for (let col = 0; col < img.width; col++) {
            const pixel = (row * img.width + col) * 4
            if ([0, 1, 2].every((c) => pixels[pixel + c] === color[c])) {
              x = Math.min(col, x)
              y = Math.min(row, y)
              right = Math.max(col, right)
            }
          }
        }
        return { text: document.getSelection()?.toString(), x, y, width: right - x + 1 }
      }, shot.toString('base64'))
    }
    const wide = await caret()
    expect(wide.text).toBe('W')
    expect(wide.width).toBeGreaterThan(8)
    await window.keyboard.press('l')
    const narrow = await caret()
    expect(narrow.text).toBe('i')
    expect(narrow.width).toBeLessThan(wide.width / 2)
    expect(Math.abs(narrow.x - wide.x - wide.width)).toBeLessThanOrEqual(1)
    await window.keyboard.press('h')
    await window.keyboard.press('j')
    const wrapped = await caret()
    expect(wrapped.x).toBeCloseTo(wide.x, 0)
    expect(wrapped.y - wide.y).toBeCloseTo(20, 0)
    await window.keyboard.press('k')
    expect(await caret()).toEqual(wide)
  },
)

for (const rich of [false, true]) {
  // @requirement PRODUCT.md §20.2.9
  // @requirement PRODUCT.md §20.8
  test(
    `repeated j/k reveals one text line through wrapped and oversized ${rich ? 'rich' : 'plain'} nodes`,
    {
      tag: '@render',
    },
    async ({ userDataDir }) => {
      seedDocument(userDataDir, {
        document: {
          roots: Array.from({ length: 1000 }, (_, index) => {
            const text =
              index === 12
                ? 'Tall synthetic note with readable words. '.repeat(100)
                : index % 4 === 2
                  ? 'Wrapped synthetic note. '.repeat(12)
                  : `Row ${index}`
            // An address as the first word makes the node a rich editor (PRODUCT §13).
            return {
              id: `n${index}`,
              text: rich ? `https://ab ${text}` : text,
              children: [],
              ...(rich ? { links: [{ start: 0, end: 10, url: 'https://ab' }] } : {}),
            }
          }),
        },
        location: { currentParentId: null, selectedNodeId: 'n0' },
      })
      const { app, window } = await launchTree(userDataDir, { initialMode: 'normal' })
      const first = window.locator('[data-node-id="n0"] .node-input')
      expect(await first.evaluate((element) => element.tagName)).toBe(rich ? 'DIV' : 'TEXTAREA')

      await setMainWindowContentSize(app, { width: 680, height: 520 })
      let previous = await caretGeometry(window)
      let reachedOversizedEnd = false
      for (const key of ['j', 'k']) {
        for (let index = 0; index < 130; index++) {
          await window.keyboard.down(key)
          const current = await caretGeometry(window, 'next-frame')

          expect(current.top >= 24 || current.scroll === 0, JSON.stringify(current)).toBe(true)
          expect(current.bottom >= 24 || current.scroll >= current.max - 1, JSON.stringify(current)).toBe(true)

          const delta = current.scroll - previous.scroll

          expect(key === 'j' ? delta : -delta).toBeGreaterThanOrEqual(-1)
          // One display line or a single-line row; document-edge snapping may add two contexts.
          expect(Math.abs(delta)).toBeLessThanOrEqual(76)

          if (key === 'j' && current.id === 'n12' && current.offset > 2000) reachedOversizedEnd = true
          previous = current
        }
        await window.keyboard.up(key)
      }

      expect(reachedOversizedEnd).toBe(true)
      expect(previous.id).toBe('n0')
      expect(previous.offset).toBe(0)

      await window.keyboard.type('JJJJJJJJ')
      const jumped = await caretGeometry(window, 'next-frame')

      expect(jumped.id).not.toBe('n0')
      expect(jumped.top).toBeGreaterThanOrEqual(24)
      expect(jumped.bottom).toBeGreaterThanOrEqual(24)

      await setMainWindowContentSize(app, { width: 600, height: 460 })

      await expect
        .poll(async () => {
          const resized = await caretGeometry(window)
          return resized.top >= 24 && resized.bottom >= 24
        })
        .toBe(true)

      for (const key of ['J', 'K']) {
        await window.keyboard.press(key)

        await expect
          .poll(async () => {
            const moved = await caretGeometry(window)
            return moved.top >= 24 && moved.bottom >= 24
          })
          .toBe(true)
      }

      await expect(window.getByLabel('Vim mode')).toHaveText('NORMAL')
    },
  )
}
