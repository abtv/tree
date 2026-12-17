import { createInflate } from 'node:zlib'
import { InvalidPngError } from '../../../shared/png-validation'
import { archivePng, invalidImage } from '../../archive/archive-png'

/** ADR 0024 D1. Check the entire image in the worker without allocating the decoded bitmap. */
export async function validateArchiveImage(bytes: Uint8Array): Promise<void> {
  const image = archivePng(bytes)
  const rows = image.start()
  const inflater = createInflate({ chunkSize: 64 * 1024 })

  try {
    // zlib stops at the checksum, ignoring unused bytes in the final IDAT (PNG §11.2.3).
    inflater.end(image.compressed)
    for await (const chunk of inflater) rows.write(chunk)
    rows.finish()
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : undefined
    if (code === 'Z_DATA_ERROR' || code === 'Z_BUF_ERROR' || code === 'Z_NEED_DICT') invalidImage()
    throw error
  } finally {
    inflater.destroy()
  }
}

export async function canDecodeImage(bytes: Uint8Array): Promise<boolean> {
  try {
    await validateArchiveImage(bytes)
    return true
  } catch (error) {
    if (error instanceof InvalidPngError) return false
    throw error
  }
}
