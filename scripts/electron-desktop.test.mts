import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { afterEach, expect, it, vi } from 'vitest'

const { isolateClipboard } = createRequire(import.meta.url)('../e2e/electron/hidden-windows.cjs') as {
  isolateClipboard: (dependencies: object) => void
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, '__treeLocalClipboard')
})

it('keeps text and images off the native clipboard and rejects Chromium edit commands before delivery', async () => {
  const app = new EventEmitter()
  const contents = Object.assign(new EventEmitter(), { paste: vi.fn() })
  const native = vi.fn(() => {
    throw new Error('Unexpected system clipboard access')
  })
  const clipboard = {
    clear: native,
    writeText: native,
    readText: native,
    write: native,
    read: native,
    has: native,
    selection: { read: native },
  } as unknown as Electron.Clipboard
  class ClipboardItem {
    types: string[]
    private readonly data: Record<string, unknown>
    constructor(data: Record<string, unknown>) {
      this.data = data
      this.types = Object.keys(data)
    }
    async getType(type: string) {
      return this.data[type]
    }
  }

  isolateClipboard({ app, clipboard, ClipboardItem })
  app.emit('web-contents-created', {}, contents)
  await clipboard.writeText('private')

  expect(await clipboard.readText()).toBe('private')
  expect(await clipboard.has('text/plain')).toBe(true)
  expect(await clipboard.selection.read()).toHaveLength(1)

  const image = new Blob(['image'], { type: 'image/png' })
  await clipboard.write([new ClipboardItem({ 'public.png': image }) as Electron.ClipboardItem])

  expect(await clipboard.has('image/png')).toBe(true)
  expect(await clipboard.readText()).toBe('')
  expect(await (await clipboard.read())[0]!.getType('image/png')).toBe(image)

  clipboard.clear()

  expect(await clipboard.read()).toEqual([])
  expect(native).not.toHaveBeenCalled()
  expect(() => contents.paste()).toThrow('system test configuration')
  for (const code of ['KeyC', 'KeyX', 'KeyV']) {
    const preventDefault = vi.fn()

    expect(() => contents.emit('before-input-event', { preventDefault }, { code, meta: true, control: true })).toThrow(
      'Native clipboard keys',
    )
    expect(preventDefault).toHaveBeenCalledOnce()
  }
})
