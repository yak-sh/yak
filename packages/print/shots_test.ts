import { equal, test } from '@yaks/testing'
import encodeWebp from '@jsquash/webp/encode.js'
import { geometry, products } from './layout.ts'
import { raster } from './mockup.ts'
import { around, picture, shots } from './shots.ts'

// A front of `width` × `height` px, red on its left half and blue on its right.
let halves = (width: number, height: number) => {
  let data = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    data.set(i % width < width / 2 ? [220, 0, 0, 255] : [0, 0, 220, 255], i * 4)
  }
  return { width, height, data }
}
let at = (
  img: { width: number; data: Uint8Array },
  x: number,
  y: number,
) => [
  ...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3),
]

test('a front alone wraps the spine with its own art, mirrored at its edge', () => {
  let product = products.hardcover, g = geometry(product, 32)
  let wrap = around(halves(900, 700), product, 32)
  let k = 900 / product.width, mid = Math.round(wrap.height / 2)
  equal(wrap.width, Math.round(g.width * k))
  equal(at(wrap, Math.round((g.front + 10) * k), mid), [220, 0, 0])
  equal(at(wrap, Math.round((g.front + product.width - 10) * k), mid), [
    0,
    0,
    220,
  ])
  equal(at(wrap, Math.round((g.front - g.spine / 2) * k), mid), [220, 0, 0])
})

test('a shot of a WebP front is a JPEG of the book at its width', async () => {
  let front = halves(90, 70)
  let webp = new Uint8Array(
    await encodeWebp(
      new ImageData(new Uint8ClampedArray(front.data), 90, 70),
      { lossless: 1 },
    ),
  )
  equal(at(await picture(webp), 5, 5), [220, 0, 0])
  let [made] = await shots([{
    file: 'img/book.jpg',
    product: 'hardcover',
    pages: 32,
    front: 'cover.webp',
    width: 120,
  }])((path) => {
    equal(path, 'cover.webp')
    return Promise.resolve(webp)
  })
  equal(made.path, 'img/book.jpg')
  equal(raster(made.bytes).width, 120)
})
