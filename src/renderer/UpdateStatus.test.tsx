// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { UpdateStatus } from './UpdateStatus'
import { UpdateFeedback } from './update-feedback'
import { installUpdateCommands } from './update-commands'
import { emptyMenuCommands } from '../application/menu-commands'
import type { AppUpdateStatus, TreeApi, UpdateCommandsState } from '../shared/ipc'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

// @requirement PRODUCT.md §26
it.each(['failed', 'download-failed'] as const)('expires %s once despite menu refreshes', (status) => {
  vi.useFakeTimers()
  const feedback = new UpdateFeedback()
  feedback.update(status)
  render(<UpdateStatus feedback={feedback} hidden={false} />)

  act(() => vi.advanceTimersByTime(14_999))
  act(() => feedback.update(status))
  expect(screen.getByText(/failed/)).toBeTruthy()

  act(() => vi.advanceTimersByTime(1))
  act(() => feedback.update(status))
  expect(screen.queryByText(/failed/)).toBeNull()
})

// @requirement PRODUCT.md §26
it.each([
  ['available', 'Update available. Choose Download Update.'],
  [42, 'Downloading update… 42%'],
  ['download-failed', 'Download failed. Try Download Update again.'],
  ['ready', 'Update ready'],
  ['failed', 'Update failed. Check for Updates to retry.'],
  ['installing', 'Preparing to restart…'],
  [null, null],
] satisfies Array<[AppUpdateStatus, string | null]>)('shows the %s status as %j', (status, text) => {
  vi.useFakeTimers()
  const feedback = new UpdateFeedback()
  feedback.update(status)

  const view = render(<UpdateStatus feedback={feedback} hidden={false} />)

  expect(view.container.querySelector('.update-status')?.textContent ?? null).toBe(text)
  expect(screen.queryByRole('button')).toBeNull()
})

it('discards replaced errors and gives each new failure its own deadline', () => {
  vi.useFakeTimers()
  const feedback = new UpdateFeedback()
  const show = (status: AppUpdateStatus) => act(() => feedback.update(status))
  const view = render(<UpdateStatus feedback={feedback} hidden={false} />)

  show('failed')
  act(() => vi.advanceTimersByTime(10_000))
  show('download-failed')
  act(() => vi.advanceTimersByTime(5_000))
  expect(screen.getByRole('alert').textContent).toContain('Download failed')

  view.rerender(<UpdateStatus feedback={feedback} hidden />)
  view.rerender(<UpdateStatus feedback={feedback} hidden={false} />)
  show('download-failed')
  expect(screen.queryByRole('alert')).toBeNull()

  show('failed')
  show('available')
  act(() => vi.advanceTimersByTime(15_000))
  expect(screen.getByText('Update available. Choose Download Update.')).toBeTruthy()
})

it('keeps newer events over a late snapshot and restores progress after feedback', async () => {
  let listener!: (state: UpdateCommandsState) => void
  let resolve!: (state: UpdateCommandsState) => void
  const stop = vi.fn()
  window.treeApi = {
    getUpdateCommands: () =>
      new Promise((done) => {
        resolve = done
      }),
    onUpdateCommandsChanged: (changed: (state: UpdateCommandsState) => void) => {
      listener = changed
      return stop
    },
  } as unknown as TreeApi
  const state = { 'check-for-updates': false, 'update-app': false }
  const commands = installUpdateCommands(window.treeApi, emptyMenuCommands, vi.fn())
  const view = render(<UpdateStatus feedback={commands.feedback} hidden={false} />)

  await act(async () => {
    listener({ ...state, status: 42 })
    resolve({ ...state, status: null })
  })
  expect(screen.getByText('Downloading update… 42%')).toBeTruthy()

  view.rerender(<UpdateStatus feedback={commands.feedback} hidden />)
  expect(screen.queryByText('Downloading update… 42%')).toBeNull()
  act(() => listener({ ...state, status: 'ready' }))
  view.rerender(<UpdateStatus feedback={commands.feedback} hidden={false} />)
  expect(screen.getByText('Update ready')).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()

  view.unmount()
  commands.dispose()
  expect(stop).toHaveBeenCalledOnce()
})

// @requirement PRODUCT.md §26
it('restores the latest update after notes activity without replaying errors in either order', () => {
  const feedback = new UpdateFeedback()
  feedback.update(42)
  render(<UpdateStatus feedback={feedback} hidden={false} />)

  act(() => feedback.setNotesActivity(true))
  expect(screen.queryByRole('status')).toBeNull()

  act(() => feedback.update('ready'))
  expect(screen.queryByRole('status')).toBeNull()

  act(() => feedback.setNotesActivity(false))
  expect(screen.getByRole('status').textContent).toBe('Update ready')

  act(() => feedback.update('failed'))
  act(() => feedback.setNotesActivity(true))
  act(() => feedback.setNotesActivity(false))
  expect(screen.queryByRole('alert')).toBeNull()

  act(() => feedback.setNotesActivity(true))
  act(() => feedback.update('download-failed'))
  act(() => feedback.setNotesActivity(false))
  expect(screen.queryByRole('alert')).toBeNull()
})

// @requirement PRODUCT.md §26
it('clears the message without an update and publishes only real changes', () => {
  vi.useFakeTimers()
  const feedback = new UpdateFeedback()
  const listener = vi.fn()
  const unsubscribe = feedback.subscribe(listener)

  feedback.update('installing')
  expect(feedback.getSnapshot()).toEqual({ text: 'Preparing to restart…', error: false })
  feedback.update(null)
  expect(feedback.getSnapshot()).toBeNull()

  feedback.setNotesActivity(false)
  expect(listener).toHaveBeenCalledTimes(2)
  unsubscribe()
  feedback.update('ready')
  expect(listener).toHaveBeenCalledTimes(2)
})

it('keeps an installation error through rollback and expires it while the package stays ready', () => {
  vi.useFakeTimers()
  const feedback = new UpdateFeedback()
  feedback.update('installing')
  feedback.installationFailed('Installation failed.')
  feedback.update('ready')
  render(<UpdateStatus feedback={feedback} hidden={false} />)
  expect(screen.getByRole('alert').textContent).toBe('Installation failed.')

  act(() => vi.advanceTimersByTime(15_000))
  expect(screen.queryByRole('alert')).toBeNull()
})
