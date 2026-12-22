import { expect, it, vi } from 'vitest'
import { MenuCommands } from '../application/menu-commands'
import type { TreeApi, UpdateCommandsState } from '../shared/ipc'
import { installUpdateCommands } from './update-commands'

// @requirement PRODUCT.md §26
it('publishes the initial read and names each action without a known version', async () => {
  let notify!: (state: UpdateCommandsState) => void
  const run = vi.fn(async () => undefined)
  const api = {
    getUpdateCommands: async () => ({ 'check-for-updates': true, 'update-app': false, 'download-update': true }),
    runUpdateCommand: run,
    onUpdateCommandsChanged: (listener: typeof notify) => {
      notify = listener
      return vi.fn()
    },
  } as unknown as TreeApi
  const source = installUpdateCommands(api, new MenuCommands(), vi.fn())
  const changed = vi.fn()
  const unsubscribe = source.subscribe(changed)
  const entries = () => source.getSnapshot().map(({ description, enabled }) => [description, enabled])

  expect(entries()).toEqual([
    ['Check for Updates…', false],
    ['Restart and Install Update', false],
  ])
  await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce())
  expect(entries()).toEqual([
    ['Check for Updates…', true],
    ['Download Update', true],
  ])
  await source.getSnapshot()[0]!.run({} as never, {} as never)
  expect(run.mock.calls).toEqual([['check-for-updates']])

  unsubscribe()
  notify({ 'check-for-updates': false, 'update-app': false, status: 'failed' })
  expect(changed).toHaveBeenCalledOnce()
  expect(source.feedback.getSnapshot()).toMatchObject({ error: true })

  source.dispose()
  expect(source.feedback.getSnapshot()).toBeNull()
  notify({ 'check-for-updates': false, 'update-app': false, status: 'ready' })
  expect(source.feedback.getSnapshot()).toBeNull()
})

it('reports a failed initial read', async () => {
  const error = new Error('unavailable')
  const report = vi.fn()
  const api = {
    getUpdateCommands: () => Promise.reject(error),
    onUpdateCommandsChanged: () => vi.fn(),
  } as unknown as TreeApi

  installUpdateCommands(api, new MenuCommands(), report)

  await vi.waitFor(() => expect(report).toHaveBeenCalledExactlyOnceWith(error))
})

it('keeps live menu availability ahead of a stale initial read and disposes subscriptions', async () => {
  let notify!: (state: UpdateCommandsState) => void
  let resolve!: (state: UpdateCommandsState) => void
  const stop = vi.fn()
  const api = {
    getUpdateCommands: () =>
      new Promise<UpdateCommandsState>((done) => {
        resolve = done
      }),
    runUpdateCommand: vi.fn(async () => undefined),
    onUpdateCommandsChanged: (listener: typeof notify) => {
      notify = listener
      return stop
    },
  } as unknown as TreeApi
  const data = new MenuCommands()
  const source = installUpdateCommands(api, data, vi.fn())
  const changed = vi.fn()
  source.subscribe(changed)

  expect(source.getSnapshot().map((entry) => entry.enabled)).toEqual([false, false])
  notify({ 'check-for-updates': true, 'update-app': true })
  resolve({ 'check-for-updates': false, 'update-app': false })
  await Promise.resolve()

  expect(source.getSnapshot().map((entry) => entry.enabled)).toEqual([true, true])
  notify({
    'check-for-updates': true,
    'update-app': false,
    'download-update': true,
    status: 'available',
    version: '1.2.4',
  })
  const download = source.getSnapshot().find((entry) => entry.name === 'download-update')!
  expect(download.description).toBe('Download Update 1.2.4')
  await download.run({} as never, {} as never)
  expect(api.runUpdateCommand).toHaveBeenCalledWith('download-update', '1.2.4')
  notify({ 'check-for-updates': true, 'update-app': true, version: '1.2.4' })
  expect(source.getSnapshot().find((entry) => entry.name === 'update-app')?.description).toBe(
    'Restart and Install 1.2.4',
  )
  notify({ 'check-for-updates': true, 'update-app': true, version: '1.2.5' })
  expect(source.getSnapshot().find((entry) => entry.name === 'update-app')?.description).toBe(
    'Restart and Install 1.2.5',
  )
  data.update([{ name: 'import-notes', enabled: true, run: vi.fn() }])
  expect(source.getSnapshot().map((entry) => entry.name)).toEqual(['import-notes', 'check-for-updates', 'update-app'])
  source.dispose()
  expect(stop).toHaveBeenCalledOnce()
  changed.mockClear()
  notify({ 'check-for-updates': false, 'update-app': false })
  expect(changed).not.toHaveBeenCalled()
})
