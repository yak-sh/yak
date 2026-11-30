// PDF page geometry and native text come from the same renderer that draws the
// scan for OCR. Rendering the page preserves clipping, rotation and masks.
import type { PDFiumLibrary, PDFiumPage } from '@hyzyla/pdfium'
import { decode, encode } from 'fast-png'
import { holding } from '@yaks/blob/stream'
import { SCAN_BYTES, splitRows } from '@yaks/platform/document-ocr'
import { base64 } from '../bytes.ts'

type PageObject = ReturnType<PDFiumPage['getObject']>

// Forms can hold native text, vectors, or bitmaps. Inspect their objects
// without drawing the page. At excessive nesting keep the rendered path.
let images = (objects: Iterable<PageObject>, depth = 0): boolean => {
  for (let object of objects) {
    if (object.type == 'image') return true
    if (
      object.type == 'form' &&
      (depth >= 32 || !object.objects || images(object.objects(), depth + 1))
    ) return true
  }
  return false
}

let picture = (page: PDFiumPage, text: string) =>
  !text.trim() || images(page.objects())

/** Whether any drawn pixel's channels differ by more than 2: colored ink. */
export let tinted = (rgba: Uint8Array) => {
  for (let i = 0; i < rgba.length; i += 4) {
    let r = rgba[i], g = rgba[i + 1], b = rgba[i + 2]
    if (Math.max(r, g, b) - Math.min(r, g, b) > 2) return true
  }
  return false
}

// The drawn page, and whether it carries colored ink: the pixels are here, so
// a caller never decodes the PNG again to ask.
let png = async (page: PDFiumPage, preview: boolean) => {
  let { originalWidth, originalHeight } = page.getOriginalSize()
  let color = false
  let draw = (size: number) =>
    page.render({
      scale: Math.min(2, size / Math.max(originalWidth, originalHeight)),
      render: ({ data, width, height }) => {
        color = tinted(data)
        return Promise.resolve(encode({ data, width, height, channels: 4 }))
      },
    })
  let image = await draw(2400)
  // A dense scan can yield a large PNG even at the usual dimensions. Keep
  // the OCR request bounded while leaving page previews at full resolution.
  if (!preview && image.data.byteLength > SCAN_BYTES) {
    image = await draw(960)
  }
  return { image: base64(image.data), color }
}

export let split = async (req: Request): Promise<Response> => {
  if (req.method != 'POST' || !req.body) {
    return new Response('POST a rendered PDF scan', { status: 400 })
  }
  let bytes = await holding({ stream: req.body }, SCAN_BYTES)
  if (!(bytes instanceof Uint8Array)) {
    await bytes.stream.cancel()
    return new Response('Rendered PDF scan exceeds the byte limit', {
      status: 413,
    })
  }
  let image = decode(bytes)
  if (image.channels != 4 || !(image.data instanceof Uint8Array)) {
    return new Response('Expected an RGBA scan', { status: 400 })
  }
  let halves = splitRows({ ...image, data: image.data })
  return halves
    ? Response.json(
      halves.map((part) => base64(encode({ ...part, channels: 4 }))),
    )
    : new Response(null, { status: 204 })
}

export let pdf = async (
  req: Request,
  library: PDFiumLibrary,
): Promise<Response> => {
  let params = new URL(req.url).searchParams
  let asked = params.get('page')
  let number = Number(asked)
  if (
    req.method != 'POST' ||
    asked != null && (!Number.isInteger(number) || number < 1)
  ) {
    return new Response(
      'POST a PDF, optionally ?page= with a 1-based page number',
      { status: 400 },
    )
  }
  let bytes = new Uint8Array(await req.arrayBuffer())
  if (!bytes.length) return new Response('empty PDF', { status: 422 })
  let doc
  try {
    doc = await library.loadDocument(bytes)
  } catch (error) {
    if (
      error instanceof Error &&
      /^(File not |Password required|Unsupported security scheme|Page not found)/
        .test(
          error.message,
        )
    ) return new Response(error.message, { status: 422 })
    throw error
  }
  try {
    let pages = doc.getPageCount()
    if (asked == null) return Response.json({ pages })
    if (number > pages) {
      return new Response('page is outside the document', { status: 422 })
    }
    let page = doc.getPage(number - 1)
    let text = page.getText()
    return Response.json({
      pages,
      text,
      ...(params.get('render') == '1' || picture(page, text))
        ? await png(page, params.get('render') == '1')
        : {},
    })
  } finally {
    doc.destroy()
  }
}
