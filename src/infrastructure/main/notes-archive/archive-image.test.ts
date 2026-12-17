import { deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { onePixelPng, pngIhdr, pngWith } from '../../../shared/png-test-utils'
import { canDecodeImage, validateArchiveImage } from './archive-image'

function image(header: number[], data: number[]) {
  return pngWith([
    ['IHDR', header],
    ['IDAT', data],
    ['IEND', []],
  ])
}

const rgba = pngIhdr(1, 1)
const pixel = [...deflateSync(Uint8Array.of(0, 1, 2, 3, 4))]

// @requirement PRODUCT.md §25.2
// @requirement PRODUCT.md §25.3
describe('desktop archive PNG checks', () => {
  it('checks scanlines across both compressed chunks and output blocks', async () => {
    const data = [...deflateSync(Buffer.alloc(2 * (65536 + 1)))]
    const bytes = pngWith([
      ['IHDR', pngIhdr(16384, 2)],
      ['IDAT', data.slice(0, 1)],
      ['IDAT', data.slice(1)],
      ['IEND', []],
    ])

    await expect(validateArchiveImage(bytes)).resolves.toBeUndefined()
    await expect(canDecodeImage(Buffer.concat([Buffer.of(1), onePixelPng]).subarray(1))).resolves.toBe(true)
  })

  it('reads the seven Adam7 passes including packed pixels and empty passes', async () => {
    const interlaced = (size: number, rows: number) => {
      const header = pngIhdr(size, size, 1, 0)
      header[12] = 1
      return image(header, [...deflateSync(Buffer.alloc(2 * rows))])
    }

    // An 8×8 image contributes 1, 1, 1, 2, 2, 4, 4 rows, each with one packed byte.
    await expect(canDecodeImage(interlaced(8, 15))).resolves.toBe(true)
    await expect(canDecodeImage(interlaced(8, 14))).resolves.toBe(false)
    await expect(canDecodeImage(interlaced(1, 1))).resolves.toBe(true)
  })

  it('requires a palette before the pixels of an indexed image', async () => {
    const header = pngIhdr(1, 1, 1, 3)
    const data = [...deflateSync(Uint8Array.of(0, 0))]
    const indexed = pngWith([
      ['IHDR', header],
      ['PLTE', [100, 120, 140]],
      ['IDAT', data],
      ['IEND', []],
    ])

    await expect(canDecodeImage(indexed)).resolves.toBe(true)
    await expect(canDecodeImage(image(header, data))).resolves.toBe(false)
  })

  it.each([
    ['truncated stream', pixel.slice(0, -1)],
    ['wrong checksum', [...pixel.slice(0, -1), pixel.at(-1)! ^ 1]],
    ['short row', [...deflateSync(Buffer.alloc(4))]],
    ['extra data', [...deflateSync(Buffer.alloc(6))]],
    ['invalid filter', [...deflateSync(Uint8Array.of(5, 0, 0, 0, 0))]],
  ] as const)('omits an image with %s and refuses it on import', async (_label, data) => {
    const bytes = image(rgba, [...data])

    await expect(canDecodeImage(bytes)).resolves.toBe(false)
    await expect(validateArchiveImage(bytes)).rejects.toThrow('Attachment data is not a decodable PNG image.')
  })

  it('keeps a complete PNG with unused bytes after the zlib stream in its final IDAT', async () => {
    await expect(canDecodeImage(image(rgba, [...pixel, ...pixel]))).resolves.toBe(true)
  })

  it('rejects interrupted data and unknown critical chunks', async () => {
    const interrupted = pngWith([
      ['IHDR', rgba],
      ['IDAT', pixel.slice(0, 1)],
      ['tEXt', [65, 0, 66]],
      ['IDAT', pixel.slice(1)],
      ['IEND', []],
    ])
    const unknown = pngWith([
      ['IHDR', rgba],
      ['ABCD', []],
      ['IDAT', pixel],
      ['IEND', []],
    ])

    await expect(canDecodeImage(interrupted)).resolves.toBe(false)
    await expect(canDecodeImage(unknown)).resolves.toBe(false)
  })
})
