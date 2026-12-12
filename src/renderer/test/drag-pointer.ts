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

export async function hold(element: Element, dx = 8) {
  const coords = center(element, dx)
  await userEvent.pointer({ coords, keys: '[MouseLeft>]' })
  await expect.poll(() => element.closest('.node-row')?.classList.contains('node-row-dragging')).toBe(true)
  return coords
}
