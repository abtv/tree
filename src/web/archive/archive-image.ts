import { archivePng, invalidImage } from '../../infrastructure/archive/archive-png'
import { InvalidPngError } from '../../shared/png-validation'
import { decodePngAttachment } from '../attachment-validation'

// Limit the amount of output the browser can enqueue during one write.
const INPUT_BLOCK = 4096

/** A failed write returns its starting offset. Closing still verifies the checksum and all scanlines. */
async function checkStream(
  image: ReturnType<typeof archivePng>,
  end: number,
  splitAt = end,
): Promise<number | undefined> {
  const stream = new DecompressionStream('deflate')
  const writer = stream.writable.getWriter()
  const rows = image.start()
  const reading = stream.readable.pipeTo(new WritableStream({ write: rows.write })).catch((error: unknown) => error)
  let offset = 0
  try {
    while (offset < end) {
      const next = Math.min(end, offset + (offset >= splitAt && offset < splitAt + INPUT_BLOCK ? 1 : INPUT_BLOCK))
      await writer.write(image.compressed.subarray(offset, next))
      offset = next
    }
    await writer.close()
  } catch (error) {
    const cause = await reading
    if (cause instanceof InvalidPngError) throw cause
    if (!(error instanceof TypeError)) throw error
    if (offset === end) invalidImage()
    return offset
  }

  const failure = await reading
  if (failure !== undefined) throw failure
  rows.finish()
  return undefined
}

/** Browser bitmap decoders may stop at the last pixel, before the zlib checksum. */
export async function validateArchiveImage(bytes: Uint8Array): Promise<void> {
  const image = archivePng(bytes)
  const end = image.compressed.length
  const failed = await checkStream(image, end)
  if (failed !== undefined) {
    // PNG §11.2.3 allows unused trailing bytes but DecompressionStream rejects them.
    // Locate the first rejected byte inside the failed block. Only a complete prefix may pass.
    const prefix = await checkStream(image, end, failed)
    if (prefix === undefined || prefix === 0 || (await checkStream(image, prefix)) !== undefined) invalidImage()
  }
  await decodePngAttachment(bytes)
}
