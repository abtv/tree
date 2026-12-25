/** Distances of a box from the top and bottom of the scrolling content area; negative when outside. */
export interface ViewportEdges {
  top: number
  bottom: number
}

function edges(rect: { top: number; bottom: number }): ViewportEdges {
  const bounds = document.querySelector('.scroll-viewport')!.getBoundingClientRect()
  return { top: Math.round(rect.top - bounds.top), bottom: Math.round(bounds.bottom - rect.bottom) }
}

export function elementEdges(element: Element): ViewportEdges {
  return edges(element.getBoundingClientRect())
}

/** One character of a plain editor, measured in a mirror independently of the production reveal policy. */
export function characterEdges(input: HTMLTextAreaElement, offset: number): ViewportEdges {
  const mirror = document.createElement('div')
  const style = getComputedStyle(input)
  for (const property of [
    'font-family',
    'font-size',
    'font-weight',
    'font-kerning',
    'font-variant-ligatures',
    'font-feature-settings',
    'line-height',
    'letter-spacing',
    'padding',
    'border',
    'box-sizing',
    'word-break',
    'overflow-wrap',
  ])
    mirror.style.setProperty(property, style.getPropertyValue(property))
  const box = input.getBoundingClientRect()
  Object.assign(mirror.style, {
    position: 'fixed',
    visibility: 'hidden',
    whiteSpace: 'pre-wrap',
    width: `${box.width}px`,
    left: '0',
    top: '0',
  })
  mirror.textContent = input.value
  document.body.append(mirror)
  const range = document.createRange()
  const start = Math.max(0, Math.min(offset, input.value.length - 1))
  range.setStart(mirror.firstChild!, start)
  range.setEnd(mirror.firstChild!, start + 1)
  const measured = range.getBoundingClientRect()
  mirror.remove()
  return edges({ top: box.top + measured.top, bottom: box.top + measured.bottom })
}
