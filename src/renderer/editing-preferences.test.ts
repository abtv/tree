import { expect, it, vi } from 'vitest'
import { BooleanPreference } from './editing-preferences'

it('retains a newer choice even when it equals the default and the initial reply differs', async () => {
  const preference = new BooleanPreference(false)
  const listener = vi.fn()
  const unsubscribe = preference.subscribe(listener)
  let changed!: (value: boolean) => void
  const disposeNative = vi.fn()
  const source = preference.observe(
    async () => true,
    (notify) => {
      changed = notify
      return disposeNative
    },
  )

  changed(false)
  await source.ready

  expect(preference.getSnapshot()).toBe(false)
  expect(listener).not.toHaveBeenCalled()
  changed(true)
  expect(listener).toHaveBeenCalledOnce()
  unsubscribe()
  source.dispose()
  expect(disposeNative).toHaveBeenCalledOnce()
})

it('applies a toggled choice at once and asks the window what a failed write left', async () => {
  const preference = new BooleanPreference(false)
  const error = new Error('unavailable')
  const write = vi.fn<(value: boolean) => Promise<void>>().mockResolvedValue()
  const read = vi.fn<() => Promise<boolean>>().mockResolvedValue(true)

  const saved = preference.toggle(write, read)
  expect(preference.getSnapshot()).toBe(true)
  await saved
  expect(write).toHaveBeenCalledExactlyOnceWith(true)
  expect(read).not.toHaveBeenCalled()

  write.mockRejectedValue(error)
  await expect(preference.toggle(write, read)).rejects.toBe(error)
  expect(write).toHaveBeenLastCalledWith(false)
  expect(preference.getSnapshot()).toBe(true)

  read.mockResolvedValueOnce(false)
  await expect(preference.toggle(write, read)).rejects.toBe(error)
  expect(preference.getSnapshot()).toBe(false)

  // Without an answer from the window the previous choice is the best guess.
  read.mockRejectedValueOnce(new Error('closed'))
  await expect(preference.toggle(write, read)).rejects.toBe(error)
  expect(preference.getSnapshot()).toBe(false)
})

it('keeps a newer choice over the recovery of a failed write', async () => {
  const preference = new BooleanPreference(false)
  const read = vi.fn<() => Promise<boolean>>().mockResolvedValue(false)
  let fail!: (error: Error) => void
  const failed = preference.toggle(
    () =>
      new Promise((_, reject) => {
        fail = reject
      }),
    read,
  )

  preference.set(true)
  fail(new Error('unavailable'))
  await expect(failed).rejects.toThrow('unavailable')
  expect(read).not.toHaveBeenCalled()
  expect(preference.getSnapshot()).toBe(true)

  read.mockImplementationOnce(async () => {
    preference.set(false)
    return true
  })
  await expect(preference.toggle(() => Promise.reject(new Error('unavailable')), read)).rejects.toThrow('unavailable')
  expect(preference.getSnapshot()).toBe(false)
})

it('discards stale reads and errors after disposal or a local change', async () => {
  const preference = new BooleanPreference(false)
  const error = new Error('unavailable')
  const report = vi.fn()
  const stale = preference.observe(async () => true)
  stale.dispose()
  await stale.ready
  expect(preference.getSnapshot()).toBe(false)

  const failed = preference.observe(
    async () => {
      throw error
    },
    undefined,
    report,
  )
  preference.set(true)
  await failed.ready
  expect(report).not.toHaveBeenCalled()

  const current = preference.observe(
    async () => {
      throw error
    },
    undefined,
    report,
  )
  await current.ready
  expect(report).toHaveBeenCalledExactlyOnceWith(error)
  expect(preference.getSnapshot()).toBe(true)
})
