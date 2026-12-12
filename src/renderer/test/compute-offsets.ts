/** Reference layout for checking incremental row heights and list windows. */
export function computeOffsets(heights: readonly number[]) {
  const offsets = new Float64Array(heights.length + 1)
  let total = 0
  for (const [index, height] of heights.entries()) {
    total += height
    offsets[index + 1] = total
  }
  return { offsets, total }
}
