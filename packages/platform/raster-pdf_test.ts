import { createRequire } from 'node:module'
import { PDFiumLibrary } from '@hyzyla/pdfium'
import { decode } from 'fast-png'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { test } from '@yaks/testing'
import { pdf, split } from './raster-pdf.ts'

let wasm = await WebAssembly.compile(
  await Deno.readFile(
    createRequire(import.meta.url).resolve('@hyzyla/pdfium/pdfium.wasm'),
  ),
)
let library = await PDFiumLibrary.init({
  instantiateWasm: (imports, success) => {
    let instance = new WebAssembly.Instance(wasm, imports)
    success(instance, wasm)
    return instance.exports
  },
})

let stream = (body: string, words = '') =>
  `<< /Length ${body.length} ${words}>>\nstream\n${body}\nendstream`

let document = (objects: string[]) => {
  let body = '%PDF-1.4\n'
  let offsets = [0]
  for (let [i, object] of objects.entries()) {
    offsets.push(body.length)
    body += `${i + 1} 0 obj\n${object}\nendobj\n`
  }
  let xref = body.length
  body += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`
  body += offsets.slice(1).map((n) =>
    `${String(n).padStart(10, '0')} 00000 n \n`
  ).join('')
  return new TextEncoder().encode(
    body +
      `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`,
  )
}

let red =
  '<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length 7 >>\nstream\nff0000>\nendstream'

let bytes = document([
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 36] /Resources << /Font << /F 5 0 R >> >> /Contents 6 0 R >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 36] /Rotate 90 /Resources << /Font << /F 5 0 R >> /XObject << /I 8 0 R >> >> /Contents 7 0 R >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  stream('BT /F 10 Tf 5 15 Td (First page) Tj ET'),
  stream('q 72 0 0 36 0 0 cm /I Do Q BT /F 5 Tf 2 2 Td (Label) Tj ET'),
  red,
])

let posted = (query = '', body = bytes) =>
  pdf(
    new Request(`https://raster/pdf${query}`, {
      method: 'POST',
      body,
    }),
    library,
  )
let count = await (await posted()).json()
let first = await (await posted('?page=1')).json()
let second = await (await posted('?page=2')).json()
let image = decode(Uint8Array.from(atob(second.image), (c) => c.charCodeAt(0)))

test('PDF pages expose their native text independently', () => {
  assertEquals(count, { pages: 2 })
  assertEquals(first.pages, 2)
  assertStringIncludes(first.text, 'First page')
  assertEquals(first.image, undefined)
  assertStringIncludes(second.text, 'Label')
})

test('a page containing an image renders the whole rotated page for OCR', () => {
  assertEquals([image.width, image.height], [72, 144])
  let center =
    (Math.floor(image.height / 2) * image.width + Math.floor(image.width / 2)) *
    image.channels
  assertEquals([...image.data.slice(center, center + 3)], [255, 0, 0])
  assertEquals(second.color, true)
})

test('a searchable scan serves its embedded OCR and can still render a preview', async () => {
  let line = 'The newspaper has a searchable text layer under the scan. '
    .repeat(4)
  let scan = (lines: number, mode: number) =>
    document([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F 4 0 R >> /XObject << /I 6 0 R >> >> /Contents 5 0 R >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      stream(
        `q 612 0 0 792 0 0 cm /I Do Q BT /F 5 Tf ${mode} Tr 10 760 Td 10 TL ` +
          `(${line}) Tj T* `.repeat(lines) + 'ET',
      ),
      red,
    ])
  let embedded = scan(55, 3)
  let OCR = await (await posted('?page=1', embedded)).json()
  assertStringIncludes(OCR.text, 'searchable text layer')
  assertEquals(OCR.image, undefined)
  for (
    let [query, pdf] of [
      ['?page=1&render=1', embedded],
      ['?page=1', scan(1, 3)],
      ['?page=1', scan(55, 0)],
    ] as const
  ) {
    let { image } = await (await posted(query, pdf)).json()
    assertEquals(typeof image, 'string')
  }
})

test('a rendered PDF scan splits in reading order and keeps every row', async () => {
  let res = await split(
    new Request('https://raster/pdf/split', {
      method: 'POST',
      body: Uint8Array.fromBase64(second.image),
    }),
  )
  assertEquals(res.status, 200)
  let [top, bottom] = (await res.json() as string[]).map((part) =>
    decode(Uint8Array.fromBase64(part))
  )
  assertEquals([top.width, bottom.width], [image.width, image.width])
  assertEquals(top.height + bottom.height, image.height)
  assertEquals(top.data, image.data.slice(0, top.data.length))
  assertEquals(bottom.data, image.data.slice(top.data.length))
})

test('PDF forms render for OCR when they contain an image', async () => {
  let form = '/Type /XObject /Subtype /Form /BBox [0 0 72 36] '
  let nested = document([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 36] /Resources << /XObject << /F 6 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 36] /Resources << /XObject << /F 8 0 R >> >> /Contents 5 0 R >>',
    stream('/F Do'),
    stream(
      'BT /T 10 Tf 5 15 Td (Native label) Tj ET',
      form +
        '/Resources << /Font << /T 7 0 R >> >> ',
    ),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    stream(
      '/F Do /Vector Do',
      form +
        '/Resources << /XObject << /F 9 0 R /Vector 6 0 R >> >> ',
    ),
    stream(
      'q 72 0 0 36 0 0 cm /Bitmap Do Q',
      form +
        '/Resources << /XObject << /Bitmap 10 0 R >> >> ',
    ),
    red,
  ])

  let vector = await (await posted('?page=1', nested)).json()
  let bitmap = await (await posted('?page=2', nested)).json()
  assertStringIncludes(vector.text, 'Native label')
  assertStringIncludes(bitmap.text, 'Native label')
  assertEquals(vector.image, undefined)
  assertEquals(bitmap.color, true)
})

test('a requested PDF page must exist', async () => {
  assertEquals((await posted('?page=0')).status, 400)
  assertEquals((await posted('?page=3')).status, 422)
})

test('a corrupt upload has a terminal parser reason', async () => {
  let answer = await pdf(
    new Request('https://raster/pdf', {
      method: 'POST',
      body: '%PDF-1.4\nbroken PDF',
    }),
    library,
  )
  assertEquals(answer.status, 422)
  assertStringIncludes(await answer.text(), 'corrupted')
})

test('an explicit page preview renders native text without changing OCR extraction', async () => {
  let shown = await (await posted('?page=1&render=1')).json()
  let image = decode(
    Uint8Array.from(atob(shown.image), (c) => c.charCodeAt(0)),
  )
  assertEquals([image.width, image.height], [144, 72])
  assertStringIncludes(shown.text, 'First page')
  assertEquals(shown.color, false)
  assertEquals(first.image, undefined)
})
