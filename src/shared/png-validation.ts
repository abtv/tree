import { MAX_ATTACHMENT_BYTES } from './attachment-limits'
import {
  isValidAttachmentDimensions,
  MAX_ATTACHMENT_DIMENSION,
  MAX_ATTACHMENT_PIXELS,
  type AttachmentDimensions,
} from '../domain/attachment-dimensions'

export { MAX_ATTACHMENT_DIMENSION, MAX_ATTACHMENT_PIXELS }

/** The bytes `readPngDimensions` needs: the signature, the IHDR length and type, width and height. */
export const PNG_DIMENSIONS_HEADER_BYTES = 24

export type PngDecoder = (bytes: Uint8Array) => boolean

/**
 * Reads the image size from the IHDR chunk that must follow the PNG signature, without validating the
 * rest of the file. Returns undefined for anything that is not such a header or whose size is outside
 * the attachment limits. Reads only the first `PNG_DIMENSIONS_HEADER_BYTES` bytes.
 */
export function readPngDimensions(bytes: Uint8Array): AttachmentDimensions | undefined {
  if (bytes.length < PNG_DIMENSIONS_HEADER_BYTES) return undefined
  if (!PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) return undefined
  if (readUint32(bytes, 8) !== 13 || !IHDR.every((byte, index) => bytes[12 + index] === byte)) return undefined
  const width = readUint32(bytes, 16)
  const height = readUint32(bytes, 20)
  return isValidAttachmentDimensions(width, height) ? { width, height } : undefined
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]
const IHDR = [73, 72, 68, 82]
const SRGB_CHROMATICITIES = [31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000]

/** Describes rendering metadata before the first image-data chunk without reading pixel data. */
export function pngPresentation(bytes: Uint8Array): 'plain' | 'profiled' | 'original' {
  if (readPngDimensions(bytes) === undefined) return 'original'

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = PNG_SIGNATURE.length
  let profiled = false
  let srgb = false
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset)
    const type = view.getUint32(offset + 4)
    const next = offset + 12 + length
    if (next > bytes.length) return 'original'
    if (type === 0x49444154) return profiled && !srgb ? 'profiled' : 'plain' // IDAT
    if (type === 0x6163544c || type === 0x63494350) return 'original' // acTL, cICP
    if (type === 0x73524742) srgb = true // sRGB
    if (
      type === 0x69434350 || // iCCP
      (type === 0x6348524d && // cHRM
        length === SRGB_CHROMATICITIES.length * 4 &&
        SRGB_CHROMATICITIES.some((value, index) => view.getUint32(offset + 8 + index * 4) !== value))
    ) {
      profiled = true
    }
    offset = next
  }
  return 'original'
}

/** A rejected image is skippable on export. Failures of the decoder itself are not. */
export class InvalidPngError extends Error {}

export function validateAttachmentBytes(value: unknown, decode: PngDecoder): Uint8Array {
  const bytes = toUint8Array(value)
  if (bytes === undefined) throw new InvalidPngError('Attachment data is invalid.')
  if (bytes.byteLength > MAX_ATTACHMENT_BYTES) throw new InvalidPngError('Attachment is too large.')
  if (bytes.byteLength === 0) throw new InvalidPngError('Attachment data is empty.')
  if (!isPng(bytes)) throw new InvalidPngError('Attachment data is not a valid PNG image.')
  if (exceedsDecodeBudget(bytes)) throw new InvalidPngError('Attachment image is too large.')
  if (!decode(bytes)) throw new InvalidPngError('Attachment data is not a decodable PNG image.')
  return bytes
}

function exceedsDecodeBudget(bytes: Uint8Array): boolean {
  const width = readUint32(bytes, 16)
  const height = readUint32(bytes, 20)
  return width > MAX_ATTACHMENT_DIMENSION || height > MAX_ATTACHMENT_DIMENSION || width * height > MAX_ATTACHMENT_PIXELS
}

export function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_SIGNATURE.length || !PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) return false

  let offset = PNG_SIGNATURE.length
  let sawHeader = false
  let sawData = false
  let sawEnd = false
  while (offset + 12 <= bytes.length) {
    const length = readUint32(bytes, offset)
    const typeStart = offset + 4
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    const chunkEnd = dataEnd + 4
    if (dataEnd > bytes.length || chunkEnd > bytes.length) return false
    if (readUint32(bytes, dataEnd) !== crc32(bytes, typeStart, dataEnd)) return false
    const type = String.fromCharCode(
      bytes[typeStart]!,
      bytes[typeStart + 1]!,
      bytes[typeStart + 2]!,
      bytes[typeStart + 3]!,
    )
    if (!sawHeader) {
      if (type !== 'IHDR' || length !== 13 || !isValidHeader(bytes, dataStart)) return false
      sawHeader = true
    } else if (sawEnd) {
      return false
    }
    if (type === 'IDAT') {
      if (length === 0) return false
      sawData = true
    }
    offset = chunkEnd
    if (type === 'IEND') {
      if (length !== 0) return false
      sawEnd = true
      break
    }
  }
  return sawHeader && sawData && sawEnd && offset === bytes.length
}

function isValidHeader(bytes: Uint8Array, dataStart: number): boolean {
  if (readUint32(bytes, dataStart) === 0 || readUint32(bytes, dataStart + 4) === 0) return false
  const bitDepth = bytes[dataStart + 8]
  const colorType = bytes[dataStart + 9]
  if (bytes[dataStart + 10] !== 0 || bytes[dataStart + 11] !== 0) return false
  const interlace = bytes[dataStart + 12]
  if (interlace !== 0 && interlace !== 1) return false
  const allowedDepths: Record<number, number[]> = {
    0: [1, 2, 4, 8, 16],
    2: [8, 16],
    3: [1, 2, 4, 8],
    4: [8, 16],
    6: [8, 16],
  }
  return bitDepth !== undefined && allowedDepths[colorType!]?.includes(bitDepth) === true
}

const crcTable = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    table[index] = value >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff
  for (let index = start; index < end; index += 1) crc = crcTable[(crc ^ bytes[index]!) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! * 2 ** 24 + bytes[offset + 1]! * 2 ** 16 + bytes[offset + 2]! * 2 ** 8 + bytes[offset + 3]!
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toUint8Array(value: unknown): Uint8Array | undefined {
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  if (Array.isArray(value) && value.length <= MAX_ATTACHMENT_BYTES && value.every(isByte)) return Uint8Array.from(value)
  if (
    isRecord(value) &&
    value.type === 'Buffer' &&
    Array.isArray(value.data) &&
    value.data.length <= MAX_ATTACHMENT_BYTES &&
    value.data.every(isByte)
  ) {
    return Uint8Array.from(value.data)
  }
  return undefined
}

function isByte(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 255
}
