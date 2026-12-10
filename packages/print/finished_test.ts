import { equal, ok, test } from '@yaks/testing'
import { assertAlmostEquals, assertRejects } from '@std/assert'
import { PDFDocument } from 'pdf-lib'
import { encode } from 'fast-png'
import {
  advance,
  type DocumentIO,
  hash,
  type Manifest,
  type Preparation,
  start,
} from './document.ts'
import { type Draft } from './composition.ts'
import { font } from './font_fixture.ts'
import { geometry, placed, products, shaped } from './layout.ts'
import { inspect } from './inspection.ts'

let LETTER: [number, number] = [612, 792]
let png = (px: number) =>
  encode({
    width: px,
    height: px,
    channels: 3,
    data: new Uint8Array(px * px * 3).fill(90),
  })

// A finished book: one page per size, each with a 7.2pt picture at `dpi` and
// a half-transparent band, as consumer tools export them.
let finished = async (sizes: [number, number][], dpi = 300) => {
  let pdf = await PDFDocument.create()
  let art = await pdf.embedPng(png(dpi / 10))
  for (let size of sizes) {
    let page = pdf.addPage(size)
    page.drawImage(art, { x: 40, y: 40, width: 7.2, height: 7.2 })
    page.drawRectangle({ x: 0, y: 0, width: 100, height: 20, opacity: .5 })
  }
  return pdf.save()
}

let io = (files: Record<string, Uint8Array>) => {
  let blobs = new Map(Object.entries({ font, ...files }))
  let blank = encode({
    width: 1,
    height: 1,
    channels: 3,
    data: new Uint8Array(3),
  })
  let docIO: DocumentIO = {
    read: (id) => Promise.resolve(ok(blobs.get(id)).slice()),
    put: async (bytes) => {
      let id = await hash(bytes)
      blobs.set(id, bytes.slice())
      return id
    },
    preview: () => Promise.resolve({ image: blank, color: false }),
  }
  return { blobs, io: docIO }
}

let book = async (files: Record<string, Uint8Array>, draft: Partial<Draft>) => {
  let f = io(files)
  let state: Preparation | Manifest = start(products.hardcover, {
    title: 'Amelia’s Christmas Ballet',
    font: 'font',
    pdf: 'book',
    front: 'book',
    lettered: true,
    ...draft,
  })
  while (!('revision' in state)) {
    state = await advance(JSON.parse(JSON.stringify(state)), f.io)
  }
  let pages = (blob: string) => inspect(ok(f.blobs.get(blob)), true)
  return {
    doc: state,
    interior: await pages(state.interior.blob),
    cover: await pages(state.cover.blob),
  }
}

test('a finished letter PDF becomes a portrait hardcover whose first page is its cover', async () => {
  let { doc, interior, cover } = await book(
    { book: await finished([LETTER, LETTER, LETTER]) },
    {},
  )
  let spec = products['hardcover-portrait']
  equal(doc.specification.sku, spec.sku)
  equal(interior.length, 32)
  equal(doc.pages.filter((p) => p.role == 'interior' && !p.blank).length, 2)
  ok(interior.every((p) => p.width == 630 && p.height == 810))
  let wrap = geometry(spec, 32)
  equal([cover[0].width, cover[0].height], [wrap.width, wrap.height])
  // Without bleed of its own, a page grows by the bleed to reach the edge.
  assertAlmostEquals(interior[0].images[0].dpi, 300 * 612 / 630, .01)
  equal(cover[0].fonts.length, 1)
})

test('the PDF’s shape chooses the hardcover trim, and other products keep theirs', () => {
  let id = (w: number, h: number, p = products.hardcover) => shaped(p, w, h).id
  equal(id(...LETTER), 'hardcover-portrait')
  equal(id(600, 600), 'hardcover-square')
  equal(id(792, 612), 'hardcover')
  equal(id(612, 612, products.picture), 'picture')
})

test('a page’s trim lands on the trim, its own bleed reaching the edge', () => {
  let trim = { x: 9, y: 9, width: 612, height: 792 }
  let sheet = { x: 0, y: 0, width: 630, height: 810 }
  let r = (n: number) => Math.round(n * 100) / 100
  let bled = placed(trim, sheet, trim, sheet)
  equal([bled.scale, bled.x, bled.y, bled.width].map(r), [1, 0, 0, 630])
  let bare = { x: 0, y: 0, width: 612, height: 792 }
  let grown = placed(bare, bare, trim, sheet)
  ok(r(grown.x) <= 0 && r(grown.y) <= 0)
  ok(r(grown.x + grown.width) >= 630 && r(grown.y + grown.height) >= 810)
  let a4 = { x: 0, y: 0, width: 595, height: 842 }
  let set = placed(a4, a4, trim, sheet)
  equal(set.region, a4)
  equal([set.y, set.y + set.height].map(r), [9, 801])
  ok(set.x > 9 && set.x + set.width < 621)
})

test('a finished book refuses blurry pictures and a wraparound of another size, naming the fix', async () => {
  await assertRejects(
    async () => await book({ book: await finished([LETTER, LETTER], 100) }, {}),
    Error,
    'pictures on page 2 are 97 dpi',
  )
  await assertRejects(
    async () =>
      await book({
        book: await finished([LETTER, LETTER]),
        jacket: await finished([[1400, 850]]),
      }, { front: 'jacket' }),
    Error,
    'Upload the front cover alone',
  )
})

test('a complete wraparound of the book’s size is the cover as it is', async () => {
  let wrap = geometry(products['hardcover-portrait'], 32)
  let { cover, doc } = await book({
    book: await finished([LETTER, LETTER]),
    jacket: await finished([[wrap.width, wrap.height]]),
  }, { front: 'jacket' })
  equal(doc.pages.filter((p) => p.role == 'interior' && !p.blank).length, 2)
  equal(cover[0].fonts, [])
  assertAlmostEquals(cover[0].images[0].dpi, 300, .01)
})

test('an image cover goes on the front and every PDF page stays inside', async () => {
  let { cover, doc } = await book({
    book: await finished([LETTER, LETTER]),
    jacket: png(1300),
  }, { front: 'jacket' })
  equal(doc.pages.filter((p) => p.role == 'interior' && !p.blank).length, 2)
  equal(cover[0].images.length, 9)
})

test('a blank page in a finished PDF prints blank, in its place', async () => {
  let pdf = await PDFDocument.load(await finished([LETTER, LETTER]))
  pdf.insertPage(1, LETTER)
  let { interior, doc } = await book({ book: await pdf.save() }, {})
  equal(doc.pages.filter((p) => p.role == 'interior' && !p.blank).length, 2)
  equal([interior[0].images.length, interior[1].images.length], [0, 1])
})

test('a picture book’s lettered cover is flat ink where its product takes no transparency', async () => {
  let f = io({ art: png(2700) })
  let state: Preparation | Manifest = start(products['hardcover-square'], {
    title: 'Pip',
    font: 'font',
    pages: Array(32).fill({ blob: 'art', bleed: true }),
    front: 'art',
    back: 'art',
    lettered: true,
    colophon: 'PrintBound',
  })
  while (!('revision' in state)) {
    state = await advance(JSON.parse(JSON.stringify(state)), f.io)
  }
  let [cover] = await inspect(ok(f.blobs.get(state.cover.blob)))
  equal(cover.fonts.length, 1)
})
