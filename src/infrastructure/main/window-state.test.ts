import { describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  createDebouncedWindowBoundsSaver,
  createAppearancePreferenceStore,
  createBooleanPreferenceStore,
  createNoteSizePreferenceStore,
  createWindowBoundsStore,
  isValidWindowBounds,
  type WindowBounds,
} from './window-state'

function createPath(): string {
  return join(mkdtempSync(join(tmpdir(), 'tree-window-state-')), 'data', 'preferences', 'window-bounds.json')
}

const bounds: WindowBounds = { x: 120, y: 140, width: 900, height: 600 }

describe('isValidWindowBounds', () => {
  it.each(['x', 'y', 'width', 'height'] as const)('rejects a nonnumeric or nonfinite %s', (field) => {
    for (const value of [undefined, null, '800', true, NaN, Infinity, -Infinity]) {
      expect(isValidWindowBounds({ ...bounds, [field]: value })).toBe(false)
    }
  })

  it('accepts finite bounds at the application minimum size', () => {
    expect(isValidWindowBounds({ x: -10, y: 20, width: 320, height: 320 })).toBe(true)
  })

  it('rejects malformed and undersized bounds', () => {
    expect(isValidWindowBounds(undefined)).toBe(false)
    expect(isValidWindowBounds(null)).toBe(false)
    expect(isValidWindowBounds({ ...bounds, width: 319 })).toBe(false)
    expect(isValidWindowBounds({ ...bounds, height: 319 })).toBe(false)
    expect(isValidWindowBounds({ ...bounds, x: Number.NaN })).toBe(false)
  })
})

describe('createWindowBoundsStore', () => {
  it('does not overwrite saved geometry with invalid bounds', () => {
    const path = createPath()
    const store = createWindowBoundsStore(path)
    store.save(bounds)

    store.save({ ...bounds, width: 319 })

    expect(store.load()).toEqual(bounds)
  })

  it('tolerates an unwritable preference path without damaging the blocking file', () => {
    const path = createPath()
    mkdirSync(dirname(dirname(path)), { recursive: true })
    writeFileSync(dirname(path), 'blocking file')

    expect(() => createWindowBoundsStore(path).save(bounds)).not.toThrow()
    expect(() => createBooleanPreferenceStore(path).save(true)).not.toThrow()
    expect(() => createAppearancePreferenceStore(path).save('dark')).not.toThrow()

    expect(readFileSync(dirname(path), 'utf8')).toBe('blocking file')
  })

  it('saves and loads bounds, creating the data directory', () => {
    const path = createPath()
    const store = createWindowBoundsStore(path)

    store.save(bounds)

    expect(store.load()).toEqual(bounds)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(bounds)
  })

  it('ignores missing, malformed, and invalid persisted bounds', () => {
    const path = createPath()
    const store = createWindowBoundsStore(path)

    expect(store.load()).toBeNull()

    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, '{broken')

    expect(store.load()).toBeNull()

    writeFileSync(path, JSON.stringify({ ...bounds, height: 100 }))

    expect(store.load()).toBeNull()
  })
})

describe('createBooleanPreferenceStore', () => {
  it('saves and loads the setting', () => {
    const path = createPath().replace('window-bounds.json', 'window-always-on-top.json')
    const store = createBooleanPreferenceStore(path)

    expect(store.load()).toBe(false)

    store.save(true)

    expect(store.load()).toBe(true)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toBe(true)
  })

  it('defaults malformed settings to false', () => {
    const path = createPath().replace('window-bounds.json', 'vim-enabled.json')
    const store = createBooleanPreferenceStore(path)

    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify('yes'))

    expect(store.load()).toBe(false)
  })
})

describe('createNoteSizePreferenceStore', () => {
  it('restores only whole pixel sizes in range and ignores invalid writes', () => {
    const path = createPath().replace('window-bounds.json', 'note-size.json')
    const store = createNoteSizePreferenceStore(path)

    expect(store.load()).toBe(15)
    for (const size of [10, 21, 24]) {
      store.save(size)
      store.save(25)
      store.save(32)
      store.save(33)

      expect(createNoteSizePreferenceStore(path).load()).toBe(size)
    }

    for (const content of ['9', '25', '32', '33', '15.5', '"20"', 'null', 'not json']) {
      writeFileSync(path, content)

      expect(store.load()).toBe(15)
    }
  })

  it('does not interrupt editing when the preference path is unavailable', () => {
    const path = createPath()
    mkdirSync(path, { recursive: true })
    const store = createNoteSizePreferenceStore(path)

    expect(() => store.save(20)).not.toThrow()
    expect(store.load()).toBe(15)
  })
})

describe('createAppearancePreferenceStore', () => {
  it('reads as system until a choice is saved, then restores each choice', () => {
    const path = createPath().replace('window-bounds.json', 'appearance.json')
    const store = createAppearancePreferenceStore(path)

    expect(store.load()).toBe('system')

    for (const value of ['dark', 'light', 'gray', 'white', 'system'] as const) {
      store.save(value)

      expect(createAppearancePreferenceStore(path).load()).toBe(value)
      expect(JSON.parse(readFileSync(path, 'utf8'))).toBe(value)
    }
  })

  it('reads malformed or unknown values as system', () => {
    const path = createPath().replace('window-bounds.json', 'appearance.json')
    const store = createAppearancePreferenceStore(path)
    mkdirSync(dirname(path), { recursive: true })

    for (const content of ['"sepia"', 'true', 'not json']) {
      writeFileSync(path, content)

      expect(store.load()).toBe('system')
    }
  })
})

describe('createDebouncedWindowBoundsSaver', () => {
  it('waits for a full quiet period after the latest resize', () => {
    vi.useFakeTimers()
    try {
      const saved: WindowBounds[] = []
      const saver = createDebouncedWindowBoundsSaver({ load: () => null, save: (value) => saved.push(value) }, 300)

      saver.save(bounds)
      vi.advanceTimersByTime(200)
      saver.save({ ...bounds, width: 1000 })
      vi.advanceTimersByTime(100)

      expect(saved).toEqual([])

      vi.advanceTimersByTime(199)

      expect(saved).toEqual([])

      vi.advanceTimersByTime(1)

      expect(saved).toEqual([{ ...bounds, width: 1000 }])
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('coalesces rapid saves into one write and keeps the latest bounds', () => {
    vi.useFakeTimers()
    try {
      const saved: WindowBounds[] = []
      const saver = createDebouncedWindowBoundsSaver({ load: () => null, save: (value) => saved.push(value) }, 300)

      saver.save({ ...bounds, x: 1 })
      saver.save({ ...bounds, x: 2 })
      saver.save({ ...bounds, x: 3 })

      expect(saved).toEqual([])

      vi.advanceTimersByTime(299)

      expect(saved).toEqual([])

      vi.advanceTimersByTime(1)

      expect(saved).toEqual([{ ...bounds, x: 3 }])
    } finally {
      vi.useRealTimers()
    }
  })

  it('flushes pending bounds immediately and cancels the pending timer', () => {
    vi.useFakeTimers()
    try {
      const saved: WindowBounds[] = []
      const saver = createDebouncedWindowBoundsSaver({ load: () => null, save: (value) => saved.push(value) }, 300)

      saver.save({ ...bounds, y: 7 })
      saver.flush()

      expect(saved).toEqual([{ ...bounds, y: 7 }])
      expect(vi.getTimerCount()).toBe(0)

      vi.advanceTimersByTime(300)

      expect(saved).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('cancels only a timer that is armed, through the timers it was given', () => {
    const timers = {
      setTimeout: vi.fn<(callback: () => void, milliseconds: number) => unknown>(),
      clearTimeout: vi.fn<(handle: unknown) => void>(),
    }
    timers.setTimeout.mockReturnValueOnce('first').mockReturnValueOnce('second')
    const saved: WindowBounds[] = []
    const saver = createDebouncedWindowBoundsSaver(
      { load: () => null, save: (value) => saved.push(value) },
      300,
      timers,
    )

    saver.flush()
    saver.save(bounds)

    expect(timers.clearTimeout).not.toHaveBeenCalled()

    saver.save({ ...bounds, x: 3 })
    saver.flush()
    saver.flush()

    expect(timers.clearTimeout.mock.calls).toEqual([['first'], ['second']])
    expect(timers.setTimeout.mock.calls).toEqual([
      [expect.any(Function), 300],
      [expect.any(Function), 300],
    ])
    expect(saved).toEqual([{ ...bounds, x: 3 }])
  })

  it('does nothing when flushed with no pending bounds', () => {
    const saved: WindowBounds[] = []
    const saver = createDebouncedWindowBoundsSaver({ load: () => null, save: (value) => saved.push(value) })

    saver.flush()

    expect(saved).toEqual([])
  })
})
