import { describe, expect, it, vi } from 'vitest'
import { PersistenceCoordinator } from './persistence-coordinator'

const state = {
  document: { roots: [{ id: 'root', text: '', children: [] }] },
  location: { currentParentId: null, selectedNodeId: 'root' },
}

describe('PersistenceCoordinator', () => {
  // @requirement PRODUCT.md §16.1.2
  it('retains a cleanup requested while an earlier cleanup is failing', async () => {
    let reject!: (error: Error) => void
    const cleanupAttachments = vi
      .fn(async (): Promise<void> => undefined)
      .mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, fail) => {
            reject = fail
          }),
      )
    const save = vi.fn(async () => undefined)
    const onResult = vi.fn()
    const coordinator = new PersistenceCoordinator(
      { save, cleanupAttachments },
      {
        currentState: () => state,
        referencedAttachmentIds: () => ['retained'],
        hasPendingDocumentChanges: () => false,
        onSaveCaptured: vi.fn(),
        onDocumentSaved: vi.fn(),
        onResult,
      },
    )
    coordinator.requestAttachmentCleanup()
    await vi.waitFor(() => expect(cleanupAttachments).toHaveBeenCalledOnce())
    const error = new Error('First cleanup failed')

    coordinator.requestAttachmentCleanup()
    reject(error)
    await coordinator.flush()

    expect(cleanupAttachments).toHaveBeenCalledTimes(2)
    expect(cleanupAttachments).toHaveBeenLastCalledWith(['retained'])
    expect(save).not.toHaveBeenCalled()
    expect(onResult.mock.calls).toEqual([[error, 'cleanup'], [undefined]])
  })

  it('waits for a save queued as the preceding persistence batch finishes', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const save = vi
      .fn(async (): Promise<void> => undefined)
      .mockImplementationOnce(async () => undefined)
      .mockImplementationOnce(async () => gate)
    let requestedAgain = false
    const coordinator = new PersistenceCoordinator(
      { save, cleanupAttachments: async () => undefined },
      {
        currentState: () => state,
        referencedAttachmentIds: () => [],
        hasPendingDocumentChanges: () => false,
        onSaveCaptured: vi.fn(),
        onDocumentSaved: vi.fn(),
        onResult: () => {
          if (requestedAgain) return
          requestedAgain = true
          queueMicrotask(() => coordinator.requestSave())
        },
      },
    )
    coordinator.requestSave()
    let flushed = false
    const flush = coordinator.flush().then(() => {
      flushed = true
    })
    try {
      await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2))

      expect(flushed).toBe(false)
    } finally {
      release()
      await flush
    }
  })

  it('serializes saves and coalesces a cleanup request received during a save', async () => {
    let releaseSave: (() => void) | undefined
    const save = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releaseSave = resolve
        }),
    )
    const cleanupAttachments = vi.fn(async () => undefined)
    const coordinator = new PersistenceCoordinator(
      { save, cleanupAttachments },
      {
        currentState: () => state,
        referencedAttachmentIds: () => ['attachment'],
        hasPendingDocumentChanges: () => false,
        onSaveCaptured: vi.fn(),
        onDocumentSaved: vi.fn(),
        onResult: vi.fn(),
      },
    )

    coordinator.requestSave()
    await vi.waitFor(() => expect(releaseSave).toBeDefined())

    coordinator.requestAttachmentCleanup()
    releaseSave?.()
    await coordinator.flush()

    expect(save).toHaveBeenCalledTimes(1)
    expect(cleanupAttachments).toHaveBeenCalledTimes(1)
    expect(cleanupAttachments).toHaveBeenLastCalledWith(['attachment'])
  })

  it('runs cleanup after the save that persists the new references', async () => {
    const order: string[] = []
    const save = vi.fn(async () => {
      order.push('save')
    })
    const cleanupAttachments = vi.fn(async () => {
      order.push('cleanup')
    })
    const coordinator = new PersistenceCoordinator(
      { save, cleanupAttachments },
      {
        currentState: () => state,
        referencedAttachmentIds: () => [],
        hasPendingDocumentChanges: () => false,
        onSaveCaptured: vi.fn(),
        onDocumentSaved: vi.fn(),
        onResult: vi.fn(),
      },
    )

    coordinator.requestSave()
    coordinator.requestAttachmentCleanup()
    await coordinator.flush()

    expect(order).toEqual(['save', 'cleanup'])
  })

  it('defers cleanup while document changes are pending until a save runs', async () => {
    const save = vi.fn(async () => undefined)
    const cleanupAttachments = vi.fn(async () => undefined)
    let pending = true
    const coordinator = new PersistenceCoordinator(
      { save, cleanupAttachments },
      {
        currentState: () => state,
        referencedAttachmentIds: () => [],
        hasPendingDocumentChanges: () => pending,
        onSaveCaptured: vi.fn(),
        onDocumentSaved: vi.fn(),
        onResult: vi.fn(),
      },
    )

    coordinator.requestAttachmentCleanup()
    await coordinator.flush()

    expect(cleanupAttachments).not.toHaveBeenCalled()

    pending = false

    coordinator.requestSave()
    await coordinator.flush()

    expect(cleanupAttachments).toHaveBeenCalledOnce()
  })

  it('retains a failed save through cleanup until a document save succeeds', async () => {
    const failure = new Error('disk full')
    const onResult = vi.fn()
    const save = vi.fn(async (): Promise<void> => Promise.reject(failure))
    const cleanupAttachments = vi.fn(async () => undefined)
    const coordinator = new PersistenceCoordinator(
      { save, cleanupAttachments },
      {
        currentState: () => state,
        referencedAttachmentIds: () => [],
        hasPendingDocumentChanges: () => false,
        onSaveCaptured: vi.fn(),
        onDocumentSaved: vi.fn(),
        onResult,
      },
    )

    coordinator.requestSave()

    await expect(coordinator.flush()).rejects.toThrow('disk full')
    expect(onResult).toHaveBeenLastCalledWith(failure, 'save')
    expect(cleanupAttachments).not.toHaveBeenCalled()

    coordinator.requestAttachmentCleanup()

    await expect(coordinator.flush()).rejects.toThrow('disk full')
    expect(onResult).toHaveBeenLastCalledWith(failure)
    expect(save).toHaveBeenCalledOnce()

    save.mockResolvedValue(undefined)

    coordinator.requestSave()

    await expect(coordinator.flush()).resolves.toBeUndefined()
    expect(onResult).toHaveBeenLastCalledWith(undefined)
  })

  it('retains cleanup after a save failure so it runs after the next successful save', async () => {
    const failure = new Error('disk full')
    const save = vi.fn(async (): Promise<void> => Promise.reject(failure))
    const cleanupAttachments = vi.fn(async () => undefined)
    const coordinator = new PersistenceCoordinator(
      { save, cleanupAttachments },
      {
        currentState: () => state,
        referencedAttachmentIds: () => [],
        hasPendingDocumentChanges: () => false,
        onSaveCaptured: vi.fn(),
        onDocumentSaved: vi.fn(),
        onResult: vi.fn(),
      },
    )

    coordinator.requestSave()
    coordinator.requestAttachmentCleanup()

    await expect(coordinator.flush()).rejects.toThrow('disk full')
    expect(cleanupAttachments).not.toHaveBeenCalled()

    save.mockResolvedValue(undefined)

    coordinator.requestSave()

    await expect(coordinator.flush()).resolves.toBeUndefined()
    expect(cleanupAttachments).toHaveBeenCalledOnce()
  })

  it.each(['save', 'cleanup'] as const)(
    'merges deferred cleanup with a save requested during a %s failure',
    async (failingOperation) => {
      let reject!: (error: Error) => void
      const pending = new Promise<void>((_, fail) => {
        reject = fail
      })
      const save = vi.fn(async (): Promise<void> => undefined)
      const cleanupAttachments = vi.fn(async (): Promise<void> => undefined)
      const failingService = failingOperation === 'save' ? save : cleanupAttachments
      failingService.mockImplementationOnce(() => pending)
      const onResult = vi.fn()
      const coordinator = new PersistenceCoordinator(
        { save, cleanupAttachments },
        {
          currentState: () => state,
          referencedAttachmentIds: () => ['retained'],
          hasPendingDocumentChanges: () => false,
          onSaveCaptured: vi.fn(),
          onDocumentSaved: vi.fn(),
          onResult,
        },
      )
      coordinator.requestSave()
      coordinator.requestAttachmentCleanup()
      await vi.waitFor(() => expect(failingService).toHaveBeenCalledOnce())

      coordinator.requestSave()
      const failure = new Error('interrupted operation')
      reject(failure)
      await coordinator.flush()

      expect(save).toHaveBeenCalledTimes(2)
      expect(cleanupAttachments).toHaveBeenCalledTimes(failingOperation === 'save' ? 1 : 2)
      expect(cleanupAttachments).toHaveBeenLastCalledWith(['retained'])
      expect(onResult.mock.calls).toEqual([[failure, failingOperation], [undefined]])
    },
  )

  it('does not acknowledge a document save for cleanup-only work', async () => {
    const save = vi.fn(async () => undefined)
    const cleanupAttachments = vi.fn(async () => undefined)
    const onSaveCaptured = vi.fn()
    const onDocumentSaved = vi.fn()
    const coordinator = new PersistenceCoordinator(
      { save, cleanupAttachments },
      {
        currentState: () => state,
        referencedAttachmentIds: () => [],
        hasPendingDocumentChanges: () => false,
        onSaveCaptured,
        onDocumentSaved,
        onResult: vi.fn(),
      },
    )

    coordinator.requestAttachmentCleanup()
    await coordinator.flush()

    expect(cleanupAttachments).toHaveBeenCalledOnce()
    expect(save).not.toHaveBeenCalled()
    expect(onSaveCaptured).not.toHaveBeenCalled()
    expect(onDocumentSaved).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §16.1.2
  it('acknowledges the document save and resolves the flush when the following cleanup fails', async () => {
    const save = vi.fn(async () => undefined)
    const cleanupAttachments = vi.fn(async () => {
      throw new Error('cleanup failed')
    })
    const onSaveCaptured = vi.fn()
    const onDocumentSaved = vi.fn()
    const onResult = vi.fn()
    const coordinator = new PersistenceCoordinator(
      { save, cleanupAttachments },
      {
        currentState: () => state,
        referencedAttachmentIds: () => [],
        hasPendingDocumentChanges: () => false,
        onSaveCaptured,
        onDocumentSaved,
        onResult,
      },
    )

    coordinator.requestSave()
    coordinator.requestAttachmentCleanup()

    await expect(coordinator.flush()).resolves.toBeUndefined()

    expect(onSaveCaptured).toHaveBeenCalledOnce()
    expect(onDocumentSaved).toHaveBeenCalledOnce()
    expect(onResult).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'cleanup failed' }), 'cleanup')
  })

  // @requirement PRODUCT.md §16.1.2
  it('keeps failing the flush with the save error when a later cleanup also fails', async () => {
    const failure = new Error('disk full')
    const save = vi.fn(async (): Promise<void> => Promise.reject(failure))
    const cleanupAttachments = vi.fn(async (): Promise<void> => Promise.reject(new Error('cleanup failed')))
    const onResult = vi.fn()
    const coordinator = new PersistenceCoordinator(
      { save, cleanupAttachments },
      {
        currentState: () => state,
        referencedAttachmentIds: () => [],
        hasPendingDocumentChanges: () => false,
        onSaveCaptured: vi.fn(),
        onDocumentSaved: vi.fn(),
        onResult,
      },
    )
    coordinator.requestSave()
    await expect(coordinator.flush()).rejects.toThrow('disk full')

    coordinator.requestAttachmentCleanup()

    await expect(coordinator.flush()).rejects.toThrow('disk full')
    expect(cleanupAttachments).toHaveBeenCalledOnce()
    expect(onResult).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'cleanup failed' }), 'cleanup')
  })

  // @requirement PRODUCT.md §16.1.2
  it('fails the flush when the state to save cannot be captured', async () => {
    const save = vi.fn(async () => undefined)
    const onResult = vi.fn()
    const coordinator = new PersistenceCoordinator(
      { save, cleanupAttachments: vi.fn(async () => undefined) },
      {
        currentState: () => {
          throw new Error('capture failed')
        },
        referencedAttachmentIds: () => [],
        hasPendingDocumentChanges: () => false,
        onSaveCaptured: vi.fn(),
        onDocumentSaved: vi.fn(),
        onResult,
      },
    )
    coordinator.requestSave()

    await expect(coordinator.flush()).rejects.toThrow('capture failed')

    expect(save).not.toHaveBeenCalled()
    expect(onResult).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'capture failed' }), undefined)
  })

  it('waits for queued work without retrying a failed cleanup when drained', async () => {
    const save = vi.fn(async () => undefined)
    const cleanupAttachments = vi.fn(async (): Promise<void> => Promise.reject(new Error('cleanup failed')))
    const coordinator = new PersistenceCoordinator(
      { save, cleanupAttachments },
      {
        currentState: () => state,
        referencedAttachmentIds: () => [],
        hasPendingDocumentChanges: () => false,
        onSaveCaptured: vi.fn(),
        onDocumentSaved: vi.fn(),
        onResult: vi.fn(),
      },
    )
    coordinator.requestAttachmentCleanup()
    await coordinator.flush()
    coordinator.requestSave()

    await expect(coordinator.drain()).resolves.toBeUndefined()

    expect(save).toHaveBeenCalledOnce()
    expect(cleanupAttachments).toHaveBeenCalledTimes(2)

    await coordinator.drain()

    expect(cleanupAttachments).toHaveBeenCalledTimes(2)
  })

  it('clears a cleanup failure after cleanup succeeds without an unnecessary save', async () => {
    const save = vi.fn(async () => undefined)
    const cleanupAttachments = vi.fn(async () => undefined).mockRejectedValueOnce(new Error('cleanup failed'))
    const onResult = vi.fn()
    const coordinator = new PersistenceCoordinator(
      { save, cleanupAttachments },
      {
        currentState: () => state,
        referencedAttachmentIds: () => [],
        hasPendingDocumentChanges: () => false,
        onSaveCaptured: vi.fn(),
        onDocumentSaved: vi.fn(),
        onResult,
      },
    )

    coordinator.requestAttachmentCleanup()
    await coordinator.flush()

    expect(onResult).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'cleanup failed' }), 'cleanup')

    coordinator.requestAttachmentCleanup()

    await expect(coordinator.flush()).resolves.toBeUndefined()
    expect(save).not.toHaveBeenCalled()
    expect(onResult).toHaveBeenLastCalledWith(undefined)
  })

  it('discards a queued save without dropping a queued cleanup', async () => {
    let resolveSave!: () => void
    const save = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve
        }),
    )
    const cleanupAttachments = vi.fn(async () => undefined)
    const coordinator = new PersistenceCoordinator(
      { save, cleanupAttachments },
      {
        currentState: () => state,
        referencedAttachmentIds: () => [],
        hasPendingDocumentChanges: () => false,
        onSaveCaptured: vi.fn(),
        onDocumentSaved: vi.fn(),
        onResult: vi.fn(),
      },
    )

    coordinator.requestSave()
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce())

    coordinator.requestSave()
    coordinator.requestAttachmentCleanup()
    coordinator.discardPendingSaves()
    resolveSave()
    await coordinator.flush()

    expect(save).toHaveBeenCalledOnce()
    expect(cleanupAttachments).toHaveBeenCalledOnce()
  })

  it('drops a queued save when no cleanup is pending', async () => {
    let resolveSave!: () => void
    const save = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve
        }),
    )
    const cleanupAttachments = vi.fn(async () => undefined)
    const onResult = vi.fn()
    const coordinator = new PersistenceCoordinator(
      { save, cleanupAttachments },
      {
        currentState: () => state,
        referencedAttachmentIds: () => [],
        hasPendingDocumentChanges: () => false,
        onSaveCaptured: vi.fn(),
        onDocumentSaved: vi.fn(),
        onResult,
      },
    )

    coordinator.requestSave()
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce())

    coordinator.requestSave()
    coordinator.discardPendingSaves()
    resolveSave()
    await coordinator.flush()

    expect(save).toHaveBeenCalledOnce()
    expect(cleanupAttachments).not.toHaveBeenCalled()
    expect(onResult).toHaveBeenCalledOnce()
  })

  it('does no work and reports no result when flushed while idle', async () => {
    const save = vi.fn(async () => undefined)
    const cleanupAttachments = vi.fn(async () => undefined)
    const currentState = vi.fn(() => state)
    const onResult = vi.fn()
    const coordinator = new PersistenceCoordinator(
      { save, cleanupAttachments },
      {
        currentState,
        referencedAttachmentIds: () => [],
        hasPendingDocumentChanges: () => false,
        onSaveCaptured: vi.fn(),
        onDocumentSaved: vi.fn(),
        onResult,
      },
    )

    await expect(coordinator.flush()).resolves.toBeUndefined()

    expect(currentState).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
    expect(cleanupAttachments).not.toHaveBeenCalled()
    expect(onResult).not.toHaveBeenCalled()
  })

  // @requirement PRODUCT.md §16.1.2
  it('reports a cleanup failure without failing an overlapping flush and retries only when idle', async () => {
    const save = vi.fn(async () => undefined)
    const cleanupAttachments = vi.fn(async () => undefined).mockRejectedValueOnce(new Error('cleanup failed'))
    let overlapping: Promise<void> | undefined
    const onResult = vi.fn().mockImplementationOnce(() => {
      overlapping = coordinator.flush()
    })
    const coordinator = new PersistenceCoordinator(
      { save, cleanupAttachments },
      {
        currentState: () => state,
        referencedAttachmentIds: () => [],
        hasPendingDocumentChanges: () => false,
        onSaveCaptured: vi.fn(),
        onDocumentSaved: vi.fn(),
        onResult,
      },
    )

    coordinator.requestAttachmentCleanup()

    await expect(coordinator.flush()).resolves.toBeUndefined()
    await expect(overlapping).resolves.toBeUndefined()
    expect(cleanupAttachments).toHaveBeenCalledOnce()
    expect(onResult).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'cleanup failed' }), 'cleanup')

    await expect(coordinator.flush()).resolves.toBeUndefined()

    expect(cleanupAttachments).toHaveBeenCalledTimes(2)
    expect(save).not.toHaveBeenCalled()
    expect(onResult).toHaveBeenLastCalledWith(undefined)
  })

  it('runs a cleanup deferred by pending document changes on the next flush once they are saved', async () => {
    const save = vi.fn(async () => undefined)
    const cleanupAttachments = vi.fn(async () => undefined)
    let pending = true
    const coordinator = new PersistenceCoordinator(
      { save, cleanupAttachments },
      {
        currentState: () => state,
        referencedAttachmentIds: () => [],
        hasPendingDocumentChanges: () => pending,
        onSaveCaptured: vi.fn(),
        onDocumentSaved: vi.fn(),
        onResult: vi.fn(),
      },
    )

    coordinator.requestAttachmentCleanup()
    await coordinator.flush()

    expect(cleanupAttachments).not.toHaveBeenCalled()

    pending = false
    await coordinator.flush()

    expect(cleanupAttachments).toHaveBeenCalledOnce()
    expect(save).not.toHaveBeenCalled()
  })

  it('skips the work, and reports nothing, while there is no state to persist', async () => {
    const save = vi.fn(async () => undefined)
    const cleanupAttachments = vi.fn(async () => undefined)
    const onSaveCaptured = vi.fn()
    const onResult = vi.fn()
    let available = false
    const coordinator = new PersistenceCoordinator(
      { save, cleanupAttachments },
      {
        currentState: () => (available ? state : undefined),
        referencedAttachmentIds: () => [],
        hasPendingDocumentChanges: () => false,
        onSaveCaptured,
        onDocumentSaved: vi.fn(),
        onResult,
      },
    )

    coordinator.requestSave()
    coordinator.requestAttachmentCleanup()

    await expect(coordinator.flush()).resolves.toBeUndefined()

    expect(save).not.toHaveBeenCalled()
    expect(cleanupAttachments).not.toHaveBeenCalled()
    expect(onSaveCaptured).not.toHaveBeenCalled()
    expect(onResult).not.toHaveBeenCalled()

    available = true

    coordinator.requestSave()
    await coordinator.flush()

    expect(save).toHaveBeenCalledOnce()
    expect(onResult).toHaveBeenLastCalledWith(undefined)
  })
})
