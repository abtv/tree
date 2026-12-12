/** A synthetic gray 200 × 150 PNG, encoded by the browser. */
export async function syntheticImage(): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(200, 150)
  const context = canvas.getContext('2d')!
  context.fillStyle = '#808080'
  context.fillRect(0, 0, canvas.width, canvas.height)
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
}
