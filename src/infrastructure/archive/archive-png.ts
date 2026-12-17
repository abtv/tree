import { InvalidPngError, validateAttachmentBytes } from '../../shared/png-validation'

export function invalidImage(): never {
  throw new InvalidPngError('Attachment data is not a decodable PNG image.')
}

/** After shared header, length and CRC checks, collect consecutive IDAT chunks in one bounded buffer. */
function imageData(bytes: Uint8Array, header: DataView) {
  const compressed = new Uint8Array(bytes.length)
  const color = header.getUint8(25)
  let size = 0
  let palette = false
  let ended = false

  // The 8-byte signature and 25-byte IHDR have already been validated.
  for (let offset = 33; offset < bytes.length;) {
    const length = header.getUint32(offset)
    const type = header.getUint32(offset + 4)
    const start = offset + 8
    offset += length + 12
    if (type === 0x49444154) {
      // IDAT
      if (ended || (color === 3 && !palette)) invalidImage()
      compressed.set(bytes.subarray(start, start + length), size)
      size += length
      continue
    }
    if (size > 0) ended = true
    if (type === 0x49454e44) break // IEND
    if (type === 0x504c5445) {
      // PLTE
      if (palette || ended || color === 0 || color === 4 || length === 0 || length % 3 !== 0 || length > 768)
        invalidImage()
      if (color === 3 && length / 3 > 2 ** header.getUint8(24)) invalidImage()
      palette = true
    } else if ((type & 0x20000000) === 0) {
      // Decoders must understand every critical chunk.
      invalidImage()
    }
  }
  return compressed.subarray(0, size)
}

// Each Adam7 pass starts at (x,y) and samples pixels at intervals (dx,dy).
const adam7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const
const plain = [[0, 0, 1, 1]] as const

function* scanlines(header: DataView) {
  const width = header.getUint32(16)
  const height = header.getUint32(20)
  const channels = [1, 0, 3, 1, 2, 0, 4][header.getUint8(25)]!
  const bits = channels * header.getUint8(24)
  const passes = header.getUint8(28) === 0 ? plain : adam7

  for (const [x, y, dx, dy] of passes) {
    if (x >= width) continue
    const pixels = Math.ceil((width - x) / dx)
    const rowBytes = 1 + Math.ceil((pixels * bits) / 8) // One filter byte before each packed row.
    for (let row = y; row < height; row += dy) yield rowBytes
  }
}

/** Validate compressed data separately from its PNG chunks. The inflater supplies bounded output blocks. */
export function archivePng(bytes: Uint8Array) {
  validateAttachmentBytes(bytes, () => true)
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return { compressed: imageData(bytes, header), start: () => checkRows(header) }
}

function checkRows(header: DataView) {
  const rows = scanlines(header)
  let remaining = 0
  return {
    write(chunk: Uint8Array) {
      let offset = 0
      while (offset < chunk.length) {
        if (remaining === 0) {
          const row = rows.next()
          if (row.done || chunk[offset]! > 4) invalidImage()
          remaining = row.value
        }
        const count = Math.min(remaining, chunk.length - offset)
        offset += count
        remaining -= count
      }
    },
    finish() {
      if (remaining !== 0 || !rows.next().done) invalidImage()
    },
  }
}
