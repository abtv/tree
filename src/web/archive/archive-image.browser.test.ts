import { zlibSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { pngIhdr, pngWith } from '../../shared/png-test-utils'
import { InvalidPngError } from '../../shared/png-validation'
import { validateArchiveImage } from './archive-image'

function png(data: number[]) {
  return pngWith([
    ['IHDR', pngIhdr(1, 1)],
    ['IDAT', data],
    ['IEND', []],
  ])
}

const pixel = [...zlibSync(new Uint8Array(5))]

// @requirement PRODUCT.md §24.3
// @requirement PRODUCT.md §24.4
describe('PNG validation in browser archives', () => {
  it('allows unused bytes in the final IDAT only after a complete stream', async () => {
    await expect(validateArchiveImage(png([...pixel, ...pixel]))).resolves.toBeUndefined()
  })

  it.each([
    ['truncated checksum', pixel.slice(0, -1)],
    ['wrong checksum', [...pixel.slice(0, -1), pixel.at(-1)! ^ 1]],
    ['extra row', [...zlibSync(new Uint8Array(10))]],
    ['invalid filter', [...zlibSync(Uint8Array.of(5, 0, 0, 0, 0))]],
  ] as const)('rejects a valid chunk with %s even if the browser can display it', async (_name, data) => {
    await expect(validateArchiveImage(png([...data]))).rejects.toBeInstanceOf(InvalidPngError)
  })

  it('handles a stream that crosses the input block boundary before trailing bytes', async () => {
    const data = zlibSync(new Uint8Array(4097), { level: 0 })
    const bytes = pngWith([
      ['IHDR', pngIhdr(1024, 1)],
      ['IDAT', [...data, 0, 0]],
      ['IEND', []],
    ])

    await expect(validateArchiveImage(bytes)).resolves.toBeUndefined()
  })
})
