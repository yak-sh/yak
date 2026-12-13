import { encode } from 'fast-png'
import { equal, ok, test } from '@yaks/testing'
import { geometry, products, shown } from './layout.ts'
import {
  cuts,
  jpg,
  mockup,
  panels,
  raster,
  sheet,
  type View,
} from './mockup.ts'

// A wrap painted by panel at 1 px per pt: back green, spine blue, front red.
let painted = (id: string, pages: number) => {
  let g = geometry(products[id], pages)
  let width = Math.round(g.width), height = Math.round(g.height)
  let row = new Uint8Array(width * 4), data = new Uint8Array(width * height * 4)
  for (let x = 0; x < width; x++) {
    let at = x < g.back + products[id].width ? 1 : x < g.front ? 2 : 0
    row.set([0, 0, 0, 255], x * 4)
    row[x * 4 + at] = 220
  }
  for (let y = 0; y < height; y++) data.set(row, y * width * 4)
  return { width, height, data }
}

let count = (
  img: { data: Uint8Array },
  hue: (r: number, g: number, b: number) => boolean,
) => {
  let n = 0
  for (let i = 0; i < img.data.length; i += 4) {
    if (hue(img.data[i], img.data[i + 1], img.data[i + 2])) n++
  }
  return n
}
// A colour where one channel is well above the other two.
let only = (k: number) => (...c: number[]) =>
  c[k] > 50 && c.every((v, j) => j == k || c[k] > 2 * v)
let [red, green, blue] = [0, 1, 2].map(only)

for (let id of ['hardcover', 'picture', 'booklet']) {
  for (let view of ['standing', 'lying'] as View[]) {
    test(`a ${id} ${view} shows its front, never its back`, () => {
      let wrap = painted(id, 32)
      let shot = {
        product: products[id],
        pages: 32,
        view,
        frame: 'portrait' as const,
        width: 120,
        backdrop: [238, 233, 224] as [number, number, number],
      }
      let img = mockup(wrap, shot)
      equal([img.width, img.height], [120, 150])
      ok(count(img, red) > 120 * 150 / 8)
      equal(count(img, green), 0)
      if (view == 'standing' && products[id].binding != 'saddle') {
        ok(count(img, blue) > 0)
      }
      equal(mockup(wrap, shot).data, img.data)
    })
  }
}

let alphas = (img: { data: Uint8Array }) =>
  img.data.filter((_, i) => i % 4 == 3)

for (let view of ['standing', 'lying'] as View[]) {
  test(`a ${view} mockup is the book and its shadow on nothing`, () => {
    let img = mockup(painted('hardcover', 32), {
      product: products.hardcover,
      pages: 32,
      view,
      width: 120,
    })
    let a = alphas(img)
    equal([a[0], a[a.length - 1]], [0, 0])
    ok(a.filter((v) => v == 255).length > 120 * 120 / 8)
    // The shadow: soft, so partly see-through, and shading, never a colour.
    let soft = [...a.keys()].filter((i) => a[i] > 0 && a[i] < 255)
    ok(soft.length > 120 * 2)
    ok(soft.some((i) => img.data[i * 4] + img.data[i * 4 + 2] == 0))
  })
}

test('a mockup on a backdrop has no transparent pixel', () => {
  let img = mockup(painted('hardcover', 32), {
    product: products.hardcover,
    pages: 32,
    width: 64,
    backdrop: [238, 233, 224],
  })
  ok(alphas(img).every((v) => v == 255))
})

test('a mockup round-trips through JPEG', async () => {
  let img = mockup(painted('hardcover', 32), {
    product: products.hardcover,
    pages: 32,
    width: 64,
    backdrop: [238, 233, 224],
  })
  let back = await raster(jpg(img))
  equal([back.width, back.height], [64, 64])
})

for (let id of ['hardcover', 'picture', 'booklet']) {
  test(`a ${id}'s cuts outline its front and the front's safe area`, () => {
    let product = products[id], g = geometry(product, 32)
    let wrap = painted(id, 32), marked = cuts(wrap, product, 32)
    let at = (x: number, y: number) => {
      let i = (Math.round(y) * wrap.width + Math.round(x)) * 4
      return [...marked.data.subarray(i, i + 3)]
    }
    let [x0, y0, x1] = panels(product, 32).front,
      mid = g.edge + product.height / 2
    equal(at(x0 + 1, mid), [230, 20, 20])
    equal(at(x1 - 1, mid), [230, 20, 20])
    equal(at((x0 + x1) / 2, y0 + 1), [230, 20, 20])
    equal(at(g.front + g.safe, mid), [0, 150, 255])
    equal(at(g.front + product.width / 2, mid), [220, 0, 0])
    equal(
      wrap.data[(Math.round(mid) * wrap.width + Math.round(x0 + 1)) * 4],
      220,
    )
  })
}

test('a wrap drawn for what a hardcover shows is reflected over its turn-ins', () => {
  let product = products.hardcover, g = geometry(product, 32)
  let area = shown(product, 32), whole = painted('hardcover', 32)
  equal(sheet(whole, product, 32), whole)
  // The whole wrap's shown part: back green, spine blue, front red.
  let width = Math.round(area.width), height = Math.round(area.height)
  let data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    let at = ((y + Math.round(area.y)) * whole.width + Math.round(area.x)) * 4
    data.set(whole.data.subarray(at, at + width * 4), y * width * 4)
  }
  let made = sheet({ width, height, data }, product, 32)
  equal([made.width, made.height], [Math.round(g.width), Math.round(g.height)])
  // The turn-ins mirror the boards beside them: green left, red right.
  ok(green(...made.data.subarray(0, 3)))
  ok(red(...made.data.subarray(made.data.length - 4, made.data.length - 1)))
})

test('a PNG whose pixels inflate past 16 MiB in one chunk reads whole', async () => {
  let width = 2400, height = 2400
  let data = new Uint8Array(width * height * 3).fill(90)
  let read = await raster(encode({ width, height, channels: 3, data }))
  equal([read.width, read.height], [width, height])
  equal([...read.data.subarray(read.data.length - 4)], [90, 90, 90, 255])
})
