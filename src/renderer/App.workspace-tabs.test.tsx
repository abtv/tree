// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { createAppHarness, settleApp } from './test/app-harness'

// @requirement PRODUCT.md §27.2
it.each(['shortcut', 'pointer', 'view menu'] as const)(
  'finishes Vim Insert before changing tabs through the %s',
  async (path) => {
    const f = await createAppHarness({
      vimEnabled: true,
      document: { roots: [{ id: 'a', text: 'Alpha', children: [] }] },
    })
    const activeInput = () => document.activeElement as HTMLElement
    await f.press(activeInput(), 't', { metaKey: true, code: 'KeyT' })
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
