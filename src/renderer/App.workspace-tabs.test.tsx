// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { createAppHarness, settleApp } from './test/app-harness'
import { createRendererInputLock } from './renderer-input-lock'

// @requirement PRODUCT.md §27.2
it.each(['shortcut', 'pointer', 'view menu'] as const)(
  'finishes Vim Insert before changing tabs through the %s',
  async (path) => {
    const f = await createAppHarness({
      vimEnabled: true,
      document: { roots: [{ id: 'a', text: 'Alpha', children: [] }] },
    })
    const activeInput = () => document.activeElement as HTMLElement
    f.store.openWorkspaceTab(0)
    await settleApp()
    const mode = screen.getByLabelText('Vim mode')
    await f.press(activeInput(), 'i')
    await f.input(activeInput(), 'XAlpha', 1)

    expect(mode).toHaveTextContent('INSERT')

    if (path === 'shortcut') await f.press(activeInput(), '1', { metaKey: true, code: 'Digit1' })
    else if (path === 'pointer') {
      // jsdom does not implement pointer capture; the tab strip captures the pointer after selecting.
      screen.getByRole('tablist').setPointerCapture = () => undefined
      fireEvent.pointerDown(screen.getAllByRole('tab')[0]!, { button: 0, pointerId: 1 })
      await settleApp()
    } else await f.toggleAgenda()

    expect(f.store.getWorkspaceTabs().active).toBe(path === 'view menu' ? 2 : 0)
    expect(mode).toHaveTextContent('NORMAL')
    expect(f.node('a').text).toBe('XAlpha')
  },
)

// @requirement PRODUCT.md §16
// @requirement PRODUCT.md §26
it('keeps the active tab while quit or an update holds the input lock', async () => {
  // As in main.tsx, the lock exists before App renders, and App's own listeners register after it.
  const lockInput = createRendererInputLock(document.createElement('div'))
  const f = await createAppHarness({
    vimEnabled: false,
    document: { roots: [{ id: 'a', text: 'Alpha', children: [] }] },
  })
  f.store.openWorkspaceTab(0)
  await settleApp()
  const input = document.activeElement as HTMLElement
  const release = lockInput()

  for (const shortcut of [
    { key: '1', metaKey: true, code: 'Digit1' },
    { key: 'Tab', ctrlKey: true, code: 'Tab' },
    { key: 'w', metaKey: true, code: 'KeyW' },
  ])
    await f.press(input, shortcut.key, shortcut)

  expect(f.store.getWorkspaceTabs()).toMatchObject({ active: 1 })
  expect(f.store.getWorkspaceTabs().tabs).toHaveLength(2)

  release()
  await f.press(input, '1', { metaKey: true, code: 'Digit1' })

  expect(f.store.getWorkspaceTabs().active).toBe(0)
})
