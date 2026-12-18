import { deflateSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { onePixelPng, pngIhdr, pngWith } from '../../../shared/png-test-utils'
import { canDecodeImage, validateArchiveImage } from './archive-image'

const inflaterFailure = vi.hoisted(() => ({ error: undefined as Error | undefined }))

vi.mock('node:zlib', async (importOriginal) => {
  const zlib = await importOriginal<typeof import('node:zlib')>()
  return {
    ...zlib,
    createInflate: (options?: import('node:zlib').ZlibOptions) => {
      const inflater = zlib.createInflate(options)
      const error = inflaterFailure.error
      if (error !== undefined) inflater.end = () => inflater.destroy(error)
      return inflater
    },
  }
})

afterEach(() => {
  inflaterFailure.error = undefined
})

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

  it('keeps palettes, ancillary chunks and filters that a decoder accepts', async () => {
    const rgb = pngIhdr(1, 1, 8, 2)
    const rgbPixel = [...deflateSync(Uint8Array.of(0, 1, 2, 3))]
    const indexed = pngIhdr(1, 1, 1, 3)
    const suggested = pngWith([
      ['IHDR', rgb],
      ['tEXt', [65, 0]],
      ['PLTE', Array.from({ length: 768 }, (_, index) => index % 256)],
      ['IDAT', rgbPixel],
      ['IEND', []],
    ])
    const twoColors = pngWith([
      ['IHDR', indexed],
      ['PLTE', [0, 0, 0, 255, 255, 255]],
      ['IDAT', [...deflateSync(Uint8Array.of(0, 0x80))]],
      ['IEND', []],
    ])
    const paeth = image(rgba, [...deflateSync(Uint8Array.of(4, 1, 2, 3, 4))])

    await expect(canDecodeImage(suggested)).resolves.toBe(true)
    await expect(canDecodeImage(twoColors)).resolves.toBe(true)
    await expect(canDecodeImage(paeth)).resolves.toBe(true)
  })

  it('sizes each Adam7 pass from the pixels left after its starting column', async () => {
    const header = pngIhdr(8, 8, 8, 0)
    header[12] = 1

    // Passes of an 8-bit 8×8 image hold 2, 2, 3, 2×3, 2×5, 4×5 and 4×9 bytes.
    await expect(canDecodeImage(image(header, [...deflateSync(Buffer.alloc(79))]))).resolves.toBe(true)
    await expect(canDecodeImage(image(header, [...deflateSync(Buffer.alloc(80))]))).resolves.toBe(false)
  })

  it.each([
    [
      'a second palette',
      2,
      [
        [1, 2, 3],
        [1, 2, 3],
      ],
      'before',
    ],
    ['a palette after the pixels', 2, [[1, 2, 3]], 'after'],
    ['a palette in a grayscale image', 0, [[1, 2, 3]], 'before'],
    ['a palette in a grayscale image with alpha', 4, [[1, 2, 3]], 'before'],
    ['an empty palette', 2, [[]], 'before'],
    ['a partial palette entry', 2, [[1, 2, 3, 4]], 'before'],
    ['more than 256 palette entries', 2, [Array.from({ length: 771 }, () => 0)], 'before'],
    ['more palette entries than its pixels can address', 3, [[0, 0, 0, 1, 1, 1, 2, 2, 2]], 'before'],
  ] as const)('omits an image with %s', async (_label, colorType, palettes, placement) => {
    const header = pngIhdr(1, 1, colorType === 3 ? 1 : 8, colorType)
    const rowBytes = { 0: 2, 2: 4, 3: 2, 4: 3 }[colorType]
    const data: [string, number[]] = ['IDAT', [...deflateSync(Buffer.alloc(rowBytes))]]
    const plte = palettes.map((entries): [string, number[]] => ['PLTE', [...entries]])
    const middle = placement === 'before' ? [...plte, data] : [data, ...plte]

    await expect(canDecodeImage(pngWith([['IHDR', header], ...middle, ['IEND', []]]))).resolves.toBe(false)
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

  it('omits an image whose compressed data needs a preset dictionary', async () => {
    const data = [...deflateSync(Uint8Array.of(0, 1, 2, 3, 4), { dictionary: Buffer.from('tree') })]

    await expect(canDecodeImage(image(rgba, data))).resolves.toBe(false)
  })

  it('reports a failure of the inflater itself instead of omitting the image', async () => {
    const failure = Object.assign(new Error('zlib memory exhausted'), { code: 'Z_MEM_ERROR' })
    inflaterFailure.error = failure

    await expect(validateArchiveImage(image(rgba, pixel))).rejects.toBe(failure)
    await expect(canDecodeImage(image(rgba, pixel))).rejects.toBe(failure)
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
