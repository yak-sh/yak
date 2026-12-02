// yak-raster through its one door, with resvg's own WebAssembly: what an
// author's SVG comes back as, and what it is refused for.
import { createRequire } from 'node:module'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { initWasm } from '@resvg/resvg-wasm'
import { framedIcon } from '@yaks/platform/install-icons'
import { decode, encode } from 'fast-png'
import { broken, sizeOf } from '@yaks/blob'
import { test } from '@yaks/testing'
import { draw } from './draw.ts'

// Once a runtime, as index.ts starts it: resvg refuses a second start, and
// this file may be loaded twice in one (--twice, packages/testing/main.ts).
let g = globalThis as { resvg?: Promise<void> }
await (g.resvg ??= Deno.readFile(
  createRequire(import.meta.url).resolve('@resvg/resvg-wasm/index_bg.wasm'),
).then(initWasm))

let posted = (svg: string, query = '') =>
  draw(new Request(`https://raster/${query}`, { method: 'POST', body: svg }))

test('a rectangular SVG remains visible inside the maskable safe area', async () => {
  let bytes = new TextEncoder().encode(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 20">' +
      '<rect width="80" height="20" fill="red"/></svg>',
  )
  let svg = framedIcon({ type: 'image/svg+xml', bytes }, 32, true)
  let image = decode(await (await posted(svg, '?width=32&height=32')).bytes())
  let pixel = (x: number, y: number) => {
    let at = (y * image.width + x) * image.channels
    return [...image.data.slice(at, at + 3)]
  }
  assertEquals([image.width, image.height], [32, 32])
  assertEquals(pixel(16, 16), [255, 0, 0])
  assertEquals(pixel(2, 16), [255, 255, 255])
})

test('framing a resized palette PNG keeps its colors in truecolor', async () => {
  let blue = [28, 105, 182], red = [213, 58, 27]
  let bytes = new Uint8Array(encode({
    width: 2,
    height: 2,
    data: Uint8Array.of(0, 1, 1, 0),
    palette: [blue, red],
    channels: 1,
  }))
  let svg = framedIcon({ type: 'image/png', bytes }, 2, false)
  let png = await (await posted(svg, '?width=2&height=2')).bytes()
  let image = decode(png)
  assertEquals(png[25], 6)
  assertEquals([...image.data], [
    ...blue,
    255,
    ...red,
    255,
    ...red,
    255,
    ...blue,
    255,
  ])
})

let icon = (inner: string, box = '0 0 24 24') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">${inner}</svg>`

// Small, so the drawing is cheap: the size asked is what comes back.
let tiny = (query = '?size=16') =>
  posted(icon('<circle cx="12" cy="12" r="9" fill="teal"/>'), query)

// Draw through the real HTTP door once; the contract checks the returned
// headers and decoded dimensions, not scheduling resvg and body consumption.
let square = await tiny('?size=20')
let squareType = square.headers.get('content-type')
let squareSize = sizeOf(new Uint8Array(await square.arrayBuffer()))
test('a square SVG comes back a PNG of the size asked', () => {
  assertEquals(squareType, 'image/png')
  assertEquals(squareSize, { w: 20, h: 20 })
})

let decodedPNG = await broken(
  new Uint8Array(await (await tiny()).arrayBuffer()),
  'image/png',
)
test('the PNG decodes', () => {
  assertEquals(decodedPNG, undefined)
})

test('an SVG that cannot be drawn as an icon is refused with the reason', async () => {
  let cases: [string, string][] = [
    [icon('<rect>'), "expected 'rect' tag"],
    ['<svg viewBox="0 0 24 24"/>', 'no xmlns'],
    [icon('<text x="4" y="18">R</text>'), 'no fonts'],
  ]
  for (let [svg, why] of cases) {
    let r = await posted(svg)
    assertEquals(r.status, 422)
    assertStringIncludes(await r.text(), why)
  }
  assertEquals((await posted(icon(''), '?size=0')).status, 400)
})

test('a rectangular SVG can be used as the release icon', async () => {
  let response = await posted(
    icon('<rect width="40" height="20"/>', '0 0 40 20'),
    '?size=32',
  )
  assertEquals(sizeOf(await response.bytes()), { w: 32, h: 32 })
})

test('a picture comes back the size asked, with the PNG it embeds drawn', async () => {
  let png = new Uint8Array(await (await tiny()).arrayBuffer())
  let mark = 'data:image/png;base64,' + btoa(String.fromCharCode(...png))
  let svg = (h: number) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="${h}">` +
    `<rect width="30" height="${h}" fill="#fbf4e4"/>` +
    `<image x="7" y="7" width="16" height="16" href="${mark}"/></svg>`
  let r = await posted(svg(60), '?width=30&height=60')
  assertEquals(sizeOf(new Uint8Array(await r.arrayBuffer())), { w: 30, h: 60 })
  let wrong = await posted(svg(50), '?width=30&height=60')
  assertEquals(wrong.status, 422)
  assertStringIncludes(await wrong.text(), 'not 30×60')
})
