import { assertAlmostEquals, assertRejects } from '@std/assert'
import { equal, ok, test, throws } from '@yaks/testing'
import { decode, encode } from 'fast-png'
import { cover, lettering } from './composition.ts'
import { start } from './document.ts'
import { fixture } from './document_fixture.ts'
import { references, wrapPrompt, wrapSize } from './illustration.ts'
import { inspect, preflight } from './inspection.ts'
import { geometry, products, shown } from './layout.ts'
import { renewal } from './preparation-renewal.ts'

let { hardcover, coloring } = products
let title = 'ABC'
test('the wrap request locates the folds for the padded book and paper', () => {
  let hard = wrapPrompt(hardcover, 85, title)
  for (
    let detail of [
      '1350 × 522 pt',
      '88 pages',
      '9 × 7 inches',
      '63 pt inside',
      '36 pt spine',
      '657 to 693',
      references,
      '"ABC"',
    ]
  ) ok(hard.includes(detail))
  let soft = wrapPrompt({ ...coloring, ppi: 400 }, 100, title)
  for (
    let detail of [
      '1264 × 810 pt',
      '22 pt spine',
      '621 to 643',
      '8.5 × 11 inches',
      '45 pt inside',
    ]
  ) ok(soft.includes(detail))
  for (let spec of [hardcover, coloring, products.picture]) {
    for (let pages of [32, 85, spec.maximum]) {
      let [w, h] = wrapSize(spec, pages).split('x').map(Number)
      ok(
        w <= 3840 && h <= 3840 && w % 16 == 0 && h % 16 == 0 &&
          w * h <= 8294400,
      )
    }
  }
})

test('the generated wrap carries a title inside even the narrow coloring spine', () => {
  let box = geometry(coloring, 32)
  let [spine, imprint] = lettering(
    coloring,
    box,
    title,
    {
      widthOfTextAtSize: (text, size) => text.length * size,
    },
    'PrintBound',
    0,
  )
  equal([spine.text, spine.rotate], [title, -90])
  ok(spine.x > box.front - box.spine && spine.x + spine.size < box.front)
  ok(imprint.x < box.front - box.spine && imprint.y > box.edge)
})

// A white field with 20px black edges. At 2pt per pixel the 238pt sheet
// trims 40.5px off each side. A stretched or off-center image shows black.
let f = fixture()
let data = new Uint8Array(200 * 90 * 3)
for (let y = 0; y < 90; y++) {
  data.fill(255, (y * 200 + 20) * 3, (y * 200 + 180) * 3)
}
f.blobs.set('wrap', encode({ width: 200, height: 90, channels: 3, data }))
let draft = { title, font: 'font', wrap: 'wrap', pages: [{ blob: 'page' }] }
let spec = { ...coloring, width: 105, height: 162, dpi: 36 }
let pdf = await cover(spec, draft, 32, f.io.read)
let [sheet] = await inspect(pdf)
let preview = decode((await f.io.preview(pdf, 1)).image)
test('one color illustration fills the exact sheet at a uniform scale', () => {
  equal([sheet.width, sheet.height], [238, 180])
  equal(sheet.images.length, 1)
  let [image] = sheet.images
  equal([image.width, image.height, image.color], [200, 90, '/DeviceRGB'])
  assertAlmostEquals(image.dpi, 36)
  equal(sheet.fonts.length, 1)
  ok(
    preview.data.slice(0, preview.width * preview.channels).every((v) =>
      v == 255
    ),
  )
})

test('an undersized cover cannot be enlarged to pass as a full wrap', async () => {
  await assertRejects(() => cover(coloring, draft, 32, f.io.read), Error, 'dpi')
})

test('the image model’s native wrap resolution applies only to the generated sheet', () => {
  let image = { width: 3840, height: 1504, dpi: 207, color: '/DeviceRGB' }
  let page = {
    number: 1,
    width: 666,
    height: 522,
    fonts: [],
    images: [{ ...image, dpi: 300 }],
  }
  let pages = Array(32).fill(page)
  let sheet = { ...page, width: 1440, height: 630, images: [image] }
  preflight(hardcover, pages, [sheet], true)
  throws(() => preflight(hardcover, pages, [sheet]))
  pages[1] = { ...page, images: [image] }
  throws(() => preflight(hardcover, pages, [sheet], true))
})

test('a resumed preparation renews access to the same wrap only', () => {
  let wrap = 'https://example.org/bell.jpg?ticket=old'
  let state = start(hardcover, { ...draft, wrap })
  let next = wrap.replace('old', 'new')
  equal(renewal(state, { wrap: next }).draft.wrap, next)
  throws(() => renewal(state, { wrap: next.replace('bell', 'flower') }))
  throws(() => start(hardcover, { ...draft, front: 'another' }))
})

test('a hardcover wrap drawn for what the book shows is reflected over its turn-ins', async () => {
  // Red left, blue right, over what the 36 dpi book shows.
  let spec = { ...hardcover, width: 105, height: 81, dpi: 36 }
  let area = shown(spec, 32), box = geometry(spec, 32)
  let width = Math.ceil(area.width / 2), height = Math.ceil(area.height / 2)
  let art = new Uint8Array(width * height * 3)
  for (let i = 0; i < width * height; i++) {
    art.set(i % width < width / 2 ? [255, 0, 0] : [0, 0, 255], i * 3)
  }
  f.blobs.set('shown', encode({ width, height, channels: 3, data: art }))
  let pdf = await cover(spec, { ...draft, wrap: 'shown' }, 32, f.io.read)
  let shot = decode((await f.io.preview(pdf, 1)).image)
  let k = shot.width / box.width
  let at = (x: number, y: number) => {
    let i = (Math.round(y * k) * shot.width + Math.round(x * k)) * shot.channels
    return [...shot.data.subarray(i, i + 3)]
  }
  for (
    let [x, y] of [[4, 4], [area.x / 2, box.height / 2], [box.width / 4, 2]]
  ) {
    equal(at(x, y), [255, 0, 0])
  }
  equal(at(box.width - 4, box.height - 4), [0, 0, 255])
})
