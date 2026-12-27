// @editing-modes: independent
import { writeFileSync } from 'node:fs'
import { test, expect, launchTree, closeApp, seedDocument, setMainWindowContentSize } from './fixtures'

// Every case observes the native window or its startup, reload and close lifecycle (PRODUCT.md §20.5).
for (const appearance of ['dark', 'light'] as const) {
  test(
    `uses the ${appearance} document background from window creation through close`,
    { tag: '@render' },
    async ({ userDataDir }) => {
      const { app, window } = await launchTree(userDataDir, { appearance })
      const color = appearance === 'dark' ? '#3f3f3f' : '#fbf8f1'
      const created = await app.evaluate(() => {
        return (globalThis as unknown as { __treeWindowBackgrounds: Array<{ phase: string; color: string }> })
          .__treeWindowBackgrounds
      })

      expect(created).toEqual([{ phase: 'created', color }])

      // Playwright's browser context defaults to light media independently of nativeTheme.
      await window.emulateMedia({ colorScheme: appearance })

      await expect(window.locator('html')).toHaveCSS(
        'background-color',
        appearance === 'dark' ? 'rgb(63, 63, 63)' : 'rgb(251, 248, 241)',
      )

      const gridImage = await window
        .locator('.scroll-viewport')
        .evaluate((element) => getComputedStyle(element).backgroundImage)

      expect(gridImage).not.toContain('rgb(230, 223, 208)')

      const opposite = appearance === 'dark' ? 'light' : 'dark'

      await app.evaluate(({ nativeTheme }, value) => {
        nativeTheme.themeSource = value as 'light' | 'dark'
      }, opposite)

      await expect
        .poll(() =>
          app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBackgroundColor().toLowerCase()),
        )
        .toBe(opposite === 'dark' ? '#3f3f3f' : '#fbf8f1')

      let output = ''

      app.process().stdout!.on('data', (chunk: Buffer) => {
        output += chunk.toString()
      })
      await closeApp(app)

      expect(output).toContain(`[tree-test-close-background] ${opposite === 'dark' ? '#3f3f3f' : '#fbf8f1'}`)
    },
  )

  // @requirement PRODUCT.md §20.5
  test(
    `keeps the ${appearance} surface in sampled frames during a delayed renderer reload`,
    {
      tag: '@render',
    },
    async ({ userDataDir }, info) => {
      seedDocument(userDataDir, {
        document: { roots: [{ id: 'note', text: 'Synthetic note survives reload', children: [] }] },
        location: { currentParentId: null, selectedNodeId: 'note' },
      })
      const { app, window } = await launchTree(userDataDir, { appearance })
      // The Playwright page's color-scheme default is independent of Electron's nativeTheme.
      await window.emulateMedia({ colorScheme: appearance })
      const editor = window.locator('[data-node-id="note"] .node-input')
      const expected = appearance === 'dark' ? 'rgb(63, 63, 63)' : 'rgb(251, 248, 241)'
      await expect(editor).toBeFocused()
      await expect(window.locator('html')).toHaveCSS('background-color', expected)
      await app.evaluate(() => {
        globalThis.__treeIpc.wrap('tree:load', async (forward, ...args) => {
          await new Promise((resolve) => setTimeout(resolve, 140))
          return forward(...args)
        })
      })
      const cdp = await window.context().newCDPSession(window)
      const expectedTone = appearance === 'dark' ? 63 : 248
      const readTones = (data: string[]) =>
        app.evaluate(
          ({ nativeImage }, frames) =>
            frames.map((frame) => {
              const image = nativeImage.createFromBuffer(Buffer.from(frame, 'base64'))
              const { width } = image.getSize()
              // The right side of the title strip has no glyphs or controls. Sample the green channel.
              return image.toBitmap()[(12 * width + width - 20) * 4 + 1]
            }),
          data,
        )
      const frames: string[] = []
      const acknowledgements: Promise<unknown>[] = []
      let overflow = false
      cdp.on('Page.screencastFrame', (event: { data: string; sessionId: number }) => {
        if (frames.length < 32) frames.push(event.data)
        else overflow = true
        acknowledgements.push(cdp.send('Page.screencastFrameAck', { sessionId: event.sessionId }))
      })
      try {
        await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 })
        let baseline = -1
        // Computed CSS can change before the compositor presents the new appearance.
        await expect
          .poll(async () => {
            baseline = frames.length - 1
            const frame = frames[baseline]
            return frame === undefined ? undefined : (await readTones([frame]))[0]
          })
          .toBe(expectedTone)
        const before = frames.length

        await window.reload()

        await expect(editor).toBeFocused()
        await expect(editor).toHaveValue('Synthetic note survives reload')
        await expect.poll(() => frames.length).toBeGreaterThan(before)
        await cdp.send('Page.stopScreencast')
        await Promise.all(acknowledgements)
        expect(overflow).toBe(false)
        const tones = await readTones(frames)
        for (const [index, frame] of frames.entries()) {
          writeFileSync(info.outputPath(`reload-${index}.png`), Buffer.from(frame, 'base64'))
        }
        writeFileSync(info.outputPath('reload-tones.json'), JSON.stringify({ baseline, before, tones }))
        const reloadTones = tones.slice(baseline)
        expect(reloadTones).toEqual(reloadTones.map(() => expectedTone))
      } finally {
        await cdp.detach()
      }
    },
  )
}

// The scheme and the choice reach the renderer in separate messages, so a frame can be painted between them.
// @requirement PRODUCT.md §20.5
test(
  'shows no Light frame when Gray or White replaces Dark',
  {
    tag: '@render',
  },
  async ({ userDataDir }) => {
    const { app, window } = await launchTree(userDataDir, { appearance: 'dark' })
    // Follow Electron's nativeTheme instead of the light scheme that Playwright emulates by default.
    await window.emulateMedia({ colorScheme: null })
    const cdp = await window.context().newCDPSession(window)
    const frames: string[] = []
    cdp.on('Page.screencastFrame', (event: { data: string; sessionId: number }) => {
      frames.push(event.data)
      void cdp.send('Page.screencastFrameAck', { sessionId: event.sessionId }).catch(() => undefined)
    })
    // The right side of the title strip has no glyphs or controls. Sample the green channel.
    const readTones = (data: string[]) =>
      app.evaluate(
        ({ nativeImage }, images) =>
          images.map((frame) => {
            const image = nativeImage.createFromBuffer(Buffer.from(frame, 'base64'))
            const { width } = image.getSize()
            return image.toBitmap()[(12 * width + width - 20) * 4 + 1]
          }),
        data,
      )
    const choose = async (value: 'dark' | 'gray' | 'white', tone: number) => {
      await window.evaluate((next) => globalThis.window.treeApi.setAppearance(next), value)
      await expect.poll(() => readTones(frames.slice(-1))).toEqual([tone])
    }
    try {
      await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 })
      for (const [value, tone] of [
        ['gray', 221],
        ['white', 255],
      ] as const) {
        await choose('dark', 63)
        const before = frames.length - 1

        await choose(value, tone)

        expect([...new Set(await readTones(frames.slice(before)))]).toEqual([63, tone])
        // The frame between the two messages still has the dark scheme. Its text must be the final one too.
        await window.emulateMedia({ colorScheme: 'dark' })
        await expect(window.locator('.node-row').first()).toHaveCSS('color', 'rgb(61, 43, 90)')
        await window.emulateMedia({ colorScheme: null })
      }
    } finally {
      await cdp.detach()
    }
  },
)

// Two renderer reloads in one launch: the first holds the bundled font request, the second fails it.
// @requirement PRODUCT.md §20.5
test(
  'does not show the desktop outline before its bundled font can paint and stays usable when it fails',
  {
    tag: '@render',
  },
  async ({ userDataDir }, info) => {
    seedDocument(userDataDir, {
      document: {
        roots: [
          { id: 'note', text: 'Synthetic text in the first editor', children: [] },
          { id: 'wrapped', text: 'Wiiiiiiiiii wide narrow '.repeat(8), children: [] },
          { id: 'neighbor', text: 'Neighbor after the wrapped line', children: [] },
        ],
      },
      location: { currentParentId: null, selectedNodeId: 'note' },
    })
    const { app, window } = await launchTree(userDataDir, { appearance: 'light' })
    await setMainWindowContentSize(app, { width: 640, height: 560 })
    const editor = window.locator('[data-node-id="note"] .node-input')
    const neighbor = window.locator('[data-node-id="neighbor"]')
    await window.evaluate(() => document.fonts.ready)
    const originalTop = (await neighbor.boundingBox())!.y
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let requested = false
    await window.route('**/*JetBrainsMono*.ttf', async (route) => {
      requested = true
      await gate
      await route.continue()
    })
    const cdp = await window.context().newCDPSession(window)
    try {
      await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })

      await window.reload({ waitUntil: 'domcontentloaded' })

      await expect.poll(() => requested).toBe(true)
      await window.evaluate(
        () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      )
      const before = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true })
      writeFileSync(info.outputPath('loading-font.png'), Buffer.from(before.data, 'base64'))
      expect.soft(await editor.count()).toBe(0)

      release()

      await expect(editor).toBeFocused()
      await expect(editor).toHaveValue('Synthetic text in the first editor')
      expect(await window.evaluate(() => document.fonts.check('15px "JetBrains Mono"'))).toBe(true)
      expect((await neighbor.boundingBox())!.y).toBe(originalTop)

      // A failed font request still opens a usable desktop with the fallback font. The cache stays disabled.
      await window.unroute('**/*JetBrainsMono*.ttf')
      let failed = false
      await window.route('**/*JetBrainsMono*.ttf', (route) => {
        failed = true
        return route.abort('failed')
      })

      await window.reload()

      await expect(editor).toBeFocused()
      await expect(editor).toHaveValue('Synthetic text in the first editor')
      expect(failed).toBe(true)
      expect(
        await window.evaluate(async () => {
          await document.fonts.ready
          return [...document.fonts].map((font) => font.status)
        }),
      ).toContain('error')
    } finally {
      release()
      await cdp.detach()
    }
  },
)
