// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installAboutDialog } from './about-dialog'

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
    this.querySelector<HTMLButtonElement>('button')!.focus()
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
})
afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

it('preserves a backward input selection across repeated opening and disposal', () => {
  const input = document.createElement('textarea')
  input.value = 'Synthetic selection'
  document.body.append(input)
  input.focus()
  input.setSelectionRange(2, 8, 'backward')
  const changed = vi.fn()
  const about = installAboutDialog('Version 1.0.0', changed)

  about.show()
  about.show()
  about.close()

  expect(document.activeElement).toBe(input)
  expect([input.selectionStart, input.selectionEnd, input.selectionDirection]).toEqual([2, 8, 'backward'])
  expect(changed.mock.calls).toEqual([[true], [false]])
  about.dispose()
  expect(document.querySelector('dialog')).toBeNull()
})

it('dismisses only outside clicks, Close and Escape and ignores stale close events', () => {
  const about = installAboutDialog('Version 1.0.0')
  const dialog = document.querySelector('dialog')!
  vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue({ left: 20, right: 200, top: 20, bottom: 200 } as DOMRect)

  about.show()
  dialog.dispatchEvent(new MouseEvent('click', { clientX: 100, clientY: 100 }))
  expect(dialog.open).toBe(true)
  dialog.dispatchEvent(new MouseEvent('click', { clientX: 10, clientY: 100 }))
  expect(dialog.open).toBe(false)
  about.show()
  dialog.dispatchEvent(new Event('close'))
  expect(dialog.open).toBe(true)
  const cancel = new Event('cancel', { cancelable: true })
  dialog.dispatchEvent(cancel)
  expect(cancel.defaultPrevented).toBe(true)
  expect(dialog.open).toBe(false)
  about.show()
  dialog.querySelector('button')!.click()
  expect(dialog.open).toBe(false)
})

// @requirement PRODUCT.md §9.4
it('takes a click beyond any side, but neither the edges nor a keyboard click inside', () => {
  const about = installAboutDialog('Version 1.0.0')
  const dialog = document.querySelector('dialog')!
  vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue({ left: 20, right: 200, top: 20, bottom: 200 } as DOMRect)
  const behind = vi.fn()
  document.body.addEventListener('click', behind)
  const click = (clientX: number, clientY: number, target: Element = dialog) => {
    about.show()
    const event = new MouseEvent('click', { clientX, clientY, bubbles: true, cancelable: true })
    target.dispatchEvent(event)
    return [dialog.open, event.defaultPrevented, behind.mock.calls.length]
  }

  expect(click(19, 100)).toEqual([false, true, 0])
  expect(click(201, 100)).toEqual([false, true, 0])
  expect(click(100, 19)).toEqual([false, true, 0])
  expect(click(100, 201)).toEqual([false, true, 0])

  expect(click(20, 20)).toEqual([true, false, 1])
  expect(click(200, 200)).toEqual([true, false, 2])
  // The browser reports a keyboard click at 0,0.
  expect(click(0, 0, dialog.querySelector('#about-title')!)).toEqual([true, false, 3])

  document.body.removeEventListener('click', behind)
})

it('reports a close that the browser made and restores focus', () => {
  const button = document.body.appendChild(document.createElement('button'))
  button.focus()
  const changed = vi.fn()
  const about = installAboutDialog('Version 1.0.0', changed)
  const dialog = document.querySelector('dialog')!
  about.show()

  dialog.open = false
  dialog.dispatchEvent(new Event('close'))

  expect(changed.mock.calls).toEqual([[true], [false]])
  expect(document.activeElement).toBe(button)

  about.show()
  button.focus()
  about.show()
  expect(document.activeElement).toBe(dialog.querySelector('#about-close'))

  about.dispose()
  expect(changed).toHaveBeenLastCalledWith(false)
})

it('stays closed while another surface blocks the window', () => {
  const root = document.body.appendChild(document.createElement('div'))
  root.id = 'root'
  root.inert = true
  const about = installAboutDialog('Version 1.0.0')
  const dialog = document.querySelector('dialog')!

  about.show()
  expect(dialog.open).toBe(false)

  root.inert = false
  const alert = document.body.appendChild(document.createElement('dialog'))
  alert.setAttribute('role', 'alertdialog')
  alert.open = true
  about.show()
  expect(dialog.open).toBe(false)

  alert.open = false
  about.show()
  expect(dialog.open).toBe(true)
})
