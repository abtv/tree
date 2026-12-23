import { expect } from 'vitest'
import { userEvent } from 'vitest/browser'

// Use frame-relative coordinates for trusted input even after Chromium captures the pointer.
export function center(element: Element, dx: number) {
  const box = element.getBoundingClientRect()
  return { x: box.left + dx, y: box.top + box.height / 2 }
}

export function path(from: { x: number; y: number }, to: { x: number; y: number }, steps: number) {
  return Array.from({ length: steps }, (_, index) => ({
    coords: {
      x: from.x + ((to.x - from.x) * (index + 1)) / steps,
      y: from.y + ((to.y - from.y) * (index + 1)) / steps,
    },
  }))
}

/**
 * Measure the pointer target independently of the hit test without moving the selection.
 * A textarea needs a mirror. Inheriting body kerning can move a word to the wrong line.
 */
export function characterPoint(element: HTMLElement) {
  let measured = element
  let mirror: HTMLElement | undefined
  if (element instanceof HTMLTextAreaElement) {
    mirror = document.createElement('div')
    const style = getComputedStyle(element)
    for (const property of [
      'font-family',
      'font-size',
      'font-weight',
      'font-style',
      'font-kerning',
      'text-rendering',
      'line-height',
      'letter-spacing',
      'padding',
      'border',
      'box-sizing',
      'word-break',
      'overflow-wrap',
      'tab-size',
    ])
      mirror.style.setProperty(property, style.getPropertyValue(property))
    const bounds = element.getBoundingClientRect()
    Object.assign(mirror.style, {
      position: 'fixed',
      visibility: 'hidden',
      whiteSpace: 'pre-wrap',
      width: `${bounds.width}px`,
      left: `${bounds.left}px`,
      top: `${bounds.top - element.scrollTop}px`,
    })
    mirror.textContent = element.value
    document.body.append(mirror)
    measured = mirror
  }
  const boxes: DOMRect[] = []
  const walker = document.createTreeWalker(measured, NodeFilter.SHOW_TEXT)
  for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
    for (let index = 0; index < (text.textContent?.length ?? 0); index += 1) {
      const range = document.createRange()
      range.setStart(text, index)
      range.setEnd(text, index + 1)
      boxes.push(range.getBoundingClientRect())
    }
  }
  mirror?.remove()
  return (offset: number, fraction = 0.2) => {
    const box = boxes[offset]!
    return { x: box.left + box.width * fraction, y: box.top + box.height / 2 }
  }
}

export async function hold(element: Element, target: number | { x: number; y: number } = 8) {
  const coords = typeof target === 'number' ? center(element, target) : target
  await userEvent.pointer({ coords, keys: '[MouseLeft>]' })
  await expect.poll(() => element.closest('.node-row')?.classList.contains('node-row-dragging')).toBe(true)
  return coords
}
