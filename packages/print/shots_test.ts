import { equal, test } from '@yaks/testing'
import { geometry, products } from './layout.ts'
import { png, raster } from './mockup.ts'
import { around, shots } from './shots.ts'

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

let shoot = (shot: { file: string; backdrop?: [number, number, number] }) =>
  shots([{
    product: 'hardcover',
    pages: 32,
    front: 'cover.png',
    width: 120,
    ...shot,
  }])(
    (path) => {
      equal(path, 'cover.png')
      return Promise.resolve(png(halves(90, 70)))
    },
  )

test('a shot of a front is a transparent PNG of the book at its width', async () => {
  let [made] = await shoot({ file: 'img/book.png' })
  equal(made.path, 'img/book.png')
  equal(
    [...made.bytes.subarray(1, 4)].map((c) => String.fromCharCode(c)).join(''),
    'PNG',
  )
  let img = await raster(made.bytes)
  equal([img.width, img.data[3]], [120, 0])
})

test('a shot on a backdrop is a JPEG', async () => {
  let [made] = await shoot({ file: 'img/book.jpg', backdrop: [255, 255, 255] })
  equal([made.bytes[0], made.bytes[1]], [0xff, 0xd8])
  equal((await raster(made.bytes)).width, 120)
})
