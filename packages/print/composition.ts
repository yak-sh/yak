import fontkit from '@pdf-lib/fontkit'
import { marked, type Tokens } from 'marked'
import {
  clip,
  degrees,
  drawObject,
  endPath,
  grayscale,
  PDFDocument,
  type PDFFont,
  PDFHexString,
  type PDFPage,
  PDFRawStream,
  type PDFRef,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  scale,
  translate,
} from 'pdf-lib'
import { deflated, paper, pixels, type Rows, rows } from './artwork.ts'
import { DocumentInputError, supplied } from './document-errors.ts'
import { inspect, measure, opened } from './inspection.ts'
import {
  type Box,
  count,
  fit,
  floor,
  type Geometry,
  geometry,
  placed,
  type Product,
  shown,
  spread,
  wrapFloor,
} from './layout.ts'

export type PageSource = {
  blob?: string
  caption?: string
  /** `page`: a page of a finished book's PDF, its trim laid on the trim. */
  kind?: 'image' | 'puzzle' | 'blank' | 'page'
  /** The 1-based page of a finished book's PDF. */
  page?: number
  bleed?: boolean
  /** One picture across this page, a left-hand one, and the next. */
  spread?: boolean
}
export type Draft = {
  title: string
  author?: string
  markdown?: string
  font?: string
  pages?: PageSource[]
  interior?: string
  cover?: string
  /** A finished book's PDF, laid out as `pages` when preparation begins. */
  pdf?: string
  /** One full-bleed illustration, with the title drawn into its front. */
  wrap?: string
  front?: string
  /** The 1-based page of `front` that is the front cover, when a PDF. */
  frontPage?: number
  /** `front` is a finished cover carrying its own title: it is laid whole
   * on the front board, the spine takes the title and nothing is lettered
   * over it. A complete wraparound of this book's size is used as it is. */
  lettered?: boolean
  frontBleed?: boolean
  back?: string
  backText?: string
  /** The seller's name, set at the bottom-right of a lettered book's back art. */
  colophon?: string
  dedication?: string
  typography?: { size?: number; leading?: number }
}
export type Read = (blob: string) => Promise<Uint8Array>
let fresh = async () => {
  let pdf = await PDFDocument.create()
  pdf.registerFontkit(fontkit)
  pdf.setCreationDate(new Date(0))
  pdf.setModificationDate(new Date(0))
  pdf.setProducer('PrintBound')
  pdf.setCreator('PrintBound')
  return pdf
}
let face = async (pdf: PDFDocument, draft: Draft, read: Read) => {
  if (!draft.font) {
    throw new Error('Choose an embedded font before composing text')
  }
  return pdf.embedFont(await read(draft.font), { subset: true })
}
let sheet = (pdf: PDFDocument, spec: Product) => {
  let page = pdf.addPage([
    spec.width + 2 * spec.bleed,
    spec.height + 2 * spec.bleed,
  ])
  page.setTrimBox(spec.bleed, spec.bleed, spec.width, spec.height)
  page.setBleedBox(0, 0, page.getWidth(), page.getHeight())
  return page
}
let text = (
  page: PDFPage,
  font: PDFFont,
  value: string,
  x: number,
  y: number,
  size: number,
) => page.drawText(value, { font, x, y, size, color: grayscale(0) })

/** Break `value` into lines no wider than `width`, a word that is wider
 * breaking between its characters. Each word is shaped once and a line's
 * width is the sum of its words and spaces: shaping the growing line for
 * every word cost a 16 KB book 4.4 s of CPU, past a command's budget. */
export let wrap = (
  value: string,
  font: Pick<PDFFont, 'widthOfTextAtSize'>,
  size: number,
  width: number,
): string[] => {
  let widths = new Map<string, number>()
  let measure = (s: string) => {
    let w = widths.get(s)
    if (w == null) widths.set(s, w = font.widthOfTextAtSize(s, size))
    return w
  }
  let lines: string[] = [], line = '', used = 0
  let push = () => {
    lines.push(line)
    line = ''
    used = 0
  }
  for (let word of value.split(/\s+/).filter(Boolean)) {
    let gap = line ? measure(' ') : 0
    if (line && used + gap + measure(word) > width) push()
    else if (line) {
      line += ' '
      used += gap
    }
    if (used + measure(word) <= width) {
      line += word
      used += measure(word)
      continue
    }
    for (let char of word) {
      if (line && used + measure(char) > width) push()
      line += char
      used += measure(char)
    }
  }
  if (line) lines.push(line)
  return lines
}

let plain = (value: string): string =>
  marked.lexer(value).map((token) => {
    if (token.type == 'html') return ''
    if (token.type == 'space') return '\n'
    if (token.type == 'list') {
      return token.items.map((item: Tokens.ListItem) => plain(item.text)).join(
        '\n',
      )
    }
    if (token.type == 'table') {
      return [token.header, ...token.rows].map((row) =>
        row.map((cell: Tokens.TableCell) => plain(cell.text)).join('   ')
      ).join('\n')
    }
    if ('text' in token && typeof token.text == 'string') {
      return marked.Lexer.lexInline(token.text).map((part) =>
        part.type == 'html' || part.type == 'image'
          ? ''
          : 'text' in part
          ? part.text
          : ''
      ).join('')
    }
    return ''
  }).join('\n')

let paragraph = (
  page: PDFPage,
  font: PDFFont,
  value: string,
  x: number,
  y: number,
  size: number,
  width: number,
  leading = size * 1.4,
) => {
  for (let line of wrap(value, font, size, width)) {
    text(page, font, line, x, y, size)
    y -= leading
  }
  return y
}

let textPages = (
  pdf: PDFDocument,
  spec: Product,
  draft: Draft,
  font: PDFFont,
) => {
  let title = sheet(pdf, spec), edge = spec.bleed + 36
  let y = paragraph(
    title,
    font,
    draft.title,
    edge,
    spec.height * .68,
    24,
    spec.width - 72,
  )
  if (draft.author) {
    paragraph(title, font, draft.author, edge, y - 24, 14, spec.width - 72)
  }
  if (draft.dedication) {
    let page = sheet(pdf, spec)
    paragraph(
      page,
      font,
      draft.dedication,
      edge,
      spec.height * .65,
      12,
      spec.width - 72,
    )
  }
  let size = draft.typography?.size ?? 11
  let leading = draft.typography?.leading ?? size * 1.4
  if (size < 8 || size > 24 || leading < size || leading > 48) {
    throw new DocumentInputError('Invalid book typography')
  }
  let width = spec.width - 86.4, page: PDFPage | undefined
  let top = spec.height + spec.bleed - 54
  y = 0
  for (let block of marked.lexer(draft.markdown ?? '')) {
    let depth = block.type == 'heading' && 'depth' in block ? block.depth : 0
    let heading = !!depth
    let scale = heading ? (depth == 1 ? 1.6 : 1.25) : 1
    let value = plain(block.raw)
    let lines = value.split('\n').flatMap((line) =>
      wrap(line, font, size * scale, width)
    )
    if (heading && depth == 1) y = 0
    for (let line of lines) {
      if (!page || y < spec.bleed + 54 + leading * scale) {
        page = sheet(pdf, spec)
        y = top
        let n = pdf.getPageCount(), left = spec.bleed + (n % 2 ? 50.4 : 36)
        text(page, font, String(n), page.getWidth() / 2, spec.bleed + 20, 9)
        text(page, font, draft.title.slice(0, 60), left, top + 20, 8)
      }
      let left = spec.bleed + (pdf.getPageCount() % 2 ? 50.4 : 36)
      text(page, font, line, left, y, size * scale)
      y -= leading * scale
    }
    y -= leading * .65
  }
}

/** Artwork placed on a page: an embedded image, PDF page or carried PNG. */
type Art = {
  width: number
  height: number
  draw(page: PDFPage, at: Box): void
  embed(): Promise<void>
}

// A PNG's rows as the image's stream, unchanged: PDF reads them with the PNG
// predictors. A coloring page's grays go through the paper table.
let carried = (pdf: PDFDocument, png: Rows, coloring: boolean): Art => {
  let { context } = pdf, { width, height, colors, data } = png
  let space = colors == 3 ? 'DeviceRGB' : coloring
    ? context.obj([
      'Indexed',
      'DeviceGray',
      255,
      PDFHexString.of(
        [...paper].map((n) => n.toString(16).padStart(2, '0')).join(''),
      ),
    ])
    : 'DeviceGray'
  let stream = PDFRawStream.of(
    context.obj({
      Type: 'XObject',
      Subtype: 'Image',
      Width: width,
      Height: height,
      BitsPerComponent: 8,
      ColorSpace: space,
      Filter: 'FlateDecode',
      DecodeParms: {
        Predictor: 15,
        Colors: colors,
        BitsPerComponent: 8,
        Columns: width,
      },
    }),
    data,
  )
  let ref = context.register(stream)
  return drawn(ref, width, height)
}

let drawn = (
  ref: PDFRef,
  width: number,
  height: number,
): Art => ({
  width,
  height,
  draw: (page, at) =>
    page.pushOperators(
      pushGraphicsState(),
      translate(at.x, at.y),
      scale(at.width, at.height),
      drawObject(page.node.newXObject('Image', ref)),
      popGraphicsState(),
    ),
  embed: () => Promise.resolve(),
})

// Artwork is decoded only when it must change: transparency to flatten, or
// color on a coloring page.
let image = async (
  pdf: PDFDocument,
  spec: Product,
  bytes: Uint8Array,
  coloring = spec.coloring,
  box?: { width: number; height: number; dpi: number; bleed: boolean },
): Promise<Art> => {
  let png = bytes[0] == 0x89 ? rows(bytes) : undefined
  if (png && !(coloring && png.colors == 3)) return carried(pdf, png, coloring)
  if (bytes[0] == 0x89) {
    // Already normalized pixels become the PDF's image stream directly;
    // no PNG encoding and second decoding sits between these interfaces.
    let art = await pixels(bytes, coloring, box), context = pdf.context
    let stream = PDFRawStream.of(
      context.obj({
        Type: 'XObject',
        Subtype: 'Image',
        BitsPerComponent: 8,
        Width: art.width,
        Height: art.height,
        ColorSpace: art.channels == 1 ? 'DeviceGray' : 'DeviceRGB',
        Filter: 'FlateDecode',
      }),
      await deflated(art.data),
    )
    return drawn(context.register(stream), art.width, art.height)
  }
  let art = await pdf.embedJpg(bytes)
  return {
    width: art.width,
    height: art.height,
    draw: (page, at) => page.drawImage(art, at),
    embed: () => art.embed(),
  }
}

/** Artwork read into `pdf` once, to draw on as many of its pages as it
 * spans. */
let artwork = async (
  pdf: PDFDocument,
  spec: Product,
  bytes: Uint8Array,
  box: Box,
  bleed: boolean,
  coloring: boolean,
) => {
  let isPdf = new TextDecoder().decode(bytes.subarray(0, 5)) == '%PDF-'
  if (!isPdf) {
    let art = await supplied(() =>
      image(pdf, spec, bytes, coloring, { ...box, dpi: spec.dpi, bleed })
    )
    return { art, images: [{ dpi: 72 }] }
  }
  let [images, input] = await supplied(async () => [
    (await inspect(bytes, spec.transparency))[0].images,
    await opened(bytes),
  ])
  if (input.getPageCount() != 1) {
    throw new DocumentInputError('A page asset PDF must contain one page')
  }
  let [embedded] = await pdf.embedPdf(input)
  let art: Art = {
    width: embedded.width,
    height: embedded.height,
    draw: (page, at) => page.drawPage(embedded, at),
    embed: () => embedded.embed(),
  }
  return { art, images }
}

/** Art drawn into `box`, filling it when `bleed`, else whole inside it. Given
 * `outer`, art shaped for `box` fills it and is reflected across each of its
 * edges out to `outer`, as a wrap drawn for what the book shows continues
 * over the folds; art shaped for `outer` fills that instead. */
let lie = (
  page: PDFPage,
  spec: Product,
  { art, images }: Awaited<ReturnType<typeof artwork>>,
  box: Box,
  bleed: boolean,
  outer?: Box,
) => {
  let shape = (b: Box) =>
    Math.abs(Math.log(art.width / art.height * b.height / b.width))
  let reflected = !!outer && shape(box) < shape(outer)
  if (outer && !reflected) box = outer
  let clipped = reflected ? outer! : box
  page.pushOperators(
    pushGraphicsState(),
    rectangle(clipped.x, clipped.y, clipped.width, clipped.height),
    clip(),
    endPath(),
  )
  let size = fit(art.width, art.height, box, bleed)
  let dpi = Math.min(art.width / size.width, art.height / size.height)
  if (images.some((image) => image.dpi * dpi + .1 < floor(spec))) {
    throw new DocumentInputError(
      'A picture is below ' + floor(spec) +
        ' dpi at its printed size, too low to print sharply',
    )
  }
  art.draw(page, size)
  if (reflected) {
    for (let i of [-1, 0, 1]) {
      for (let j of [-1, 0, 1]) {
        if (!i && !j) continue
        // A negative extent reflects the art across the edge it starts at.
        art.draw(page, {
          x: i > 0 ? size.x + 2 * size.width : size.x,
          y: j > 0 ? size.y + 2 * size.height : size.y,
          width: i ? -size.width : size.width,
          height: j ? -size.height : size.height,
        })
      }
    }
  }
  page.pushOperators(popGraphicsState())
}

let picture = async (
  page: PDFPage,
  spec: Product,
  bytes: Uint8Array,
  box: Box,
  bleed = false,
  coloring = spec.coloring,
  outer?: Box,
) => {
  let made = await artwork(page.doc, spec, bytes, box, bleed, coloring)
  lie(page, spec, made, box, bleed, outer)
  await made.art.embed()
}

/** One picture across two facing pages, each drawing its own side of it and a
 * bleed's width past the fold. */
let across = async (
  [left, right]: [PDFPage, PDFPage],
  spec: Product,
  bytes: Uint8Array,
) => {
  let box = spread(spec)
  let made = await artwork(left.doc, spec, bytes, box, true, spec.coloring)
  lie(left, spec, made, box, true)
  lie(right, spec, made, { ...box, x: -spec.width }, true)
  await made.art.embed()
}

let corners = (b: Box) => ({
  left: b.x,
  bottom: b.y,
  right: b.x + b.width,
  top: b.y + b.height,
})
let boxed = (b: Box): Box => ({
  x: b.x,
  y: b.y,
  width: b.width,
  height: b.height,
})

// An image, as a one-page PDF the size its pixels print at `spec.dpi`.
let paged = async (spec: Product, bytes: Uint8Array) => {
  if (new TextDecoder().decode(bytes.subarray(0, 5)) == '%PDF-') return bytes
  let pdf = await fresh(), art = await image(pdf, spec, bytes, false)
  let page = pdf.addPage([
    art.width * 72 / spec.dpi,
    art.height * 72 / spec.dpi,
  ])
  art.draw(page, whole(page))
  await art.embed()
  return pdf.save()
}

/** Page `number` of a finished book's PDF: where its trim and its bleed lie,
 * and the resolution of its artwork in its own space. */
let leaf = (spec: Product, bytes: Uint8Array, number: number) =>
  supplied(async () => {
    let pdf = await opened(await paged(spec, bytes))
    if (!(number >= 1 && number <= pdf.getPageCount())) {
      throw new DocumentInputError('The PDF has no page ' + number)
    }
    let page = pdf.getPage(number - 1)
    if (page.getRotation().angle % 360) {
      throw new DocumentInputError(
        'Page ' + number + ' is rotated; save the PDF with its pages upright',
      )
    }
    let images
    try {
      images = measure(page, number - 1, spec.transparency).images
    } catch (error) {
      throw new DocumentInputError(
        'Page ' + number + ': ' + (error as Error).message,
      )
    }
    return {
      page,
      number,
      trim: boxed(page.getTrimBox()),
      region: boxed(page.getBleedBox()),
      images,
    }
  })
type Leaf = Awaited<ReturnType<typeof leaf>>

/** Draw `source` where `placed` put it, if its artwork keeps the product's
 * resolution floor at that size; `what` names it in a refusal. */
let lay = async (
  sheet: PDFPage,
  spec: Product,
  source: Leaf,
  at: ReturnType<typeof placed>,
  what = 'page ' + source.number,
) => {
  let dpi = Math.min(...source.images.map((image) => image.dpi)) / at.scale
  if (dpi + .1 < floor(spec)) {
    throw new DocumentInputError(
      'The pictures on ' + what + ' are ' + Math.floor(dpi) +
        ' dpi at their printed size; printing needs at least ' + floor(spec),
    )
  }
  let embedded = await sheet.doc.embedPage(source.page, corners(at.region))
  let draw = (x: number, y: number, width: number, height: number) =>
    sheet.drawPage(embedded, { x, y, width, height })
  draw(at.x, at.y, at.width, at.height)
  return draw
}

let trimOf = (spec: Product): Box => ({
  x: spec.bleed,
  y: spec.bleed,
  width: spec.width,
  height: spec.height,
})
let whole = (page: PDFPage): Box => ({
  x: 0,
  y: 0,
  width: page.getWidth(),
  height: page.getHeight(),
})

/** A finished book's page on a sheet: its trim on the sheet's trim, reaching
 * the sheet's edge. */
let bookPage = async (
  sheet: PDFPage,
  spec: Product,
  bytes: Uint8Array,
  number: number,
) => {
  let source = await leaf(spec, bytes, number)
  await lay(
    sheet,
    spec,
    source,
    placed(source.trim, source.region, trimOf(spec), whole(sheet)),
  )
}

let inches = (pt: number) => (pt / 72).toFixed(2).replace(/\.?0+$/, '')

/** A finished front cover on the wraparound: whole on the front board, and
 * reflected across each of its edges over the board's turn-ins and the spine,
 * so its edge continues around the fold at its own resolution. A complete
 * wraparound of this cover's size covers the sheet as it is. Answers whether
 * the cover was complete. */
let jacket = async (
  sheet: PDFPage,
  spec: Product,
  box: ReturnType<typeof geometry>,
  bytes: Uint8Array,
  number: number,
) => {
  let source = await leaf(spec, bytes, number), r = source.region
  let wide = r.width / r.height > 1.6 * spec.width / spec.height
  if (wide) {
    if (
      Math.abs(r.width - box.width) > 2 || Math.abs(r.height - box.height) > 2
    ) {
      throw new DocumentInputError(
        'Your cover is a wraparound ' + inches(r.width) + ' × ' +
          inches(r.height) + ' in; this book needs ' + inches(box.width) +
          ' × ' + inches(box.height) +
          ' in. Upload the front cover alone, or a wraparound of that size.',
      )
    }
    await lay(
      sheet,
      spec,
      source,
      placed(r, r, whole(sheet), whole(sheet), true),
      'the cover',
    )
    return true
  }
  // The front's art wraps the spine and runs a little onto the back, so the
  // one seam is where the spine meets the back (M-12527).
  let around = box.front - box.spine - 18
  await board(sheet, spec, box, source, 'the front cover', box.front, [
    around,
    sheet.getWidth(),
  ])
  return false
}

/** A board's picture on the wraparound: its trim on the board at `left`,
 * and reflected across each of its edges, kept between `from` and `to`. */
let board = async (
  sheet: PDFPage,
  spec: Product,
  box: Geometry,
  source: Leaf,
  what: string,
  left: number,
  [from, to]: [number, number],
) => {
  sheet.pushOperators(
    pushGraphicsState(),
    rectangle(from, 0, to - from, box.height),
    clip(),
    endPath(),
  )
  let at = placed(source.trim, source.trim, {
    x: left,
    y: box.edge,
    width: spec.width,
    height: spec.height,
  })
  let draw = await lay(sheet, spec, source, at, what)
  for (let i of [-1, 0, 1]) {
    for (let j of [-1, 0, 1]) {
      if (!i && !j) continue
      // A negative extent reflects the page across the edge it starts at.
      let x = i > 0 ? at.x + 2 * at.width : at.x
      let y = j > 0 ? at.y + 2 * at.height : at.y
      draw(x, y, i ? -at.width : at.width, j ? -at.height : at.height)
    }
  }
  sheet.pushOperators(popGraphicsState())
}

let imagePages = async (
  pdf: PDFDocument,
  spec: Product,
  draft: Draft,
  read: Read,
  font?: PDFFont,
) => {
  for (let source of draft.pages ?? []) {
    let page = sheet(pdf, spec)
    if (source.kind == 'blank') continue
    if (!source.blob) throw new DocumentInputError('Page artwork is missing')
    if (source.spread) {
      await across([page, sheet(pdf, spec)], spec, await read(source.blob))
      continue
    }
    if (source.kind == 'page') {
      await bookPage(page, spec, await read(source.blob), source.page ?? 1)
      continue
    }
    let margin = source.bleed ? 0 : spec.bleed + 36
    let band = source.caption ? 54 : 0
    let box = {
      x: margin,
      y: margin + band,
      width: page.getWidth() - 2 * margin,
      height: page.getHeight() - 2 * margin - band,
    }
    await picture(page, spec, await read(source.blob), box, !!source.bleed)
    if (source.caption) {
      if (!font) throw new Error('Captions need an embedded font')
      let lines = wrap(source.caption, font, 11, spec.width - 72)
      if (lines.length > 3) {
        throw new DocumentInputError(
          'Page caption does not fit its print band',
        )
      }
      paragraph(
        page,
        font,
        source.caption,
        spec.bleed + 36,
        spec.bleed + 45,
        11,
        spec.width - 72,
      )
    }
  }
}

/** A line of type on a cover, in pt; `rotate` in degrees. */
export type Run = {
  text: string
  x: number
  y: number
  size: number
  rotate?: number
}

/** The type on a cover whose art carries its own words (M-12527): the title
 * alone on the spine, reading top to bottom, and the colophon at the back's
 * bottom-right. No byline, and nothing lettered over the front or the back's
 * art. A generated wrap fits the title even to a narrow paperback spine. */
export let lettering = (
  spec: Product,
  box: Geometry,
  title: string,
  font: Pick<PDFFont, 'widthOfTextAtSize'>,
  colophon?: string,
  minimum = 9,
): Run[] => {
  let runs: Run[] = []
  let requested = Math.min(16, box.spine * .5)
  let size = Math.min(
    requested,
    Math.floor(
      requested * (spec.height - 72) /
        font.widthOfTextAtSize(title, requested) * 10,
    ) / 10,
  )
  if (box.spine > 0 && size >= minimum) {
    // Turned a quarter clockwise, the letters stand to the right of the
    // baseline, about seven tenths of the size tall.
    runs.push({
      text: title,
      size,
      x: box.back + spec.width + box.spine / 2 - size * .35,
      y: box.height / 2 + font.widthOfTextAtSize(title, size) / 2,
      rotate: -90,
    })
  }
  if (colophon) {
    let size = 11
    runs.push({
      text: colophon,
      size,
      x: box.back + spec.width - box.safe -
        font.widthOfTextAtSize(colophon, size),
      y: box.edge + box.safe,
    })
  }
  return runs
}

/** White type over a gray shadow, readable over any art. The shadow is opaque
 * ink: a printer takes no live transparency the product hasn't allowed. */
let shadowed = (page: PDFPage, font: PDFFont, run: Run) => {
  let off = run.size * .06, rotate = degrees(run.rotate ?? 0)
  page.drawText(run.text, {
    font,
    size: run.size,
    x: run.x + off,
    y: run.y - off,
    rotate,
    color: grayscale(.5),
  })
  page.drawText(run.text, {
    font,
    size: run.size,
    x: run.x,
    y: run.y,
    rotate,
    color: grayscale(1),
  })
}

export let cover = async (
  spec: Product,
  draft: Draft,
  pages: number,
  read: Read,
): Promise<Uint8Array> => {
  let pdf = await fresh(), box = geometry(spec, pages)
  let page = pdf.addPage([box.width, box.height])
  if (draft.wrap) {
    let area = shown(spec, pages)
    await picture(
      page,
      { ...spec, floor: wrapFloor(spec, pages) },
      await read(draft.wrap),
      { ...area, y: box.height - area.y - area.height },
      true,
      false,
      whole(page),
    )
    let font = await face(pdf, draft, read)
    for (let run of lettering(spec, box, draft.title, font, 'PrintBound', 0)) {
      shadowed(page, font, run)
    }
    return pdf.save()
  }
  if (draft.lettered) {
    // The back's motif on its board up to the seam, then the front's art
    // over the spine and a little past it; the colophon rides only on back
    // art, never on a bare back.
    if (draft.back) {
      let motif = await leaf(spec, await read(draft.back), 1)
      await board(page, spec, box, motif, 'the back cover', box.back, [
        0,
        box.back + spec.width,
      ])
    }
    let complete = draft.front &&
      await jacket(
        page,
        spec,
        box,
        await read(draft.front),
        draft.frontPage ?? 1,
      )
    if (complete) return pdf.save()
    let font = await face(pdf, draft, read)
    let colophon = draft.back ? draft.colophon : undefined
    for (let run of lettering(spec, box, draft.title, font, colophon)) {
      shadowed(page, font, run)
    }
    return pdf.save()
  }
  let font = await face(pdf, draft, read)
  let panel = (x: number, width: number) => ({
    x,
    y: 0,
    width,
    height: box.height,
  })
  if (draft.back) {
    await picture(
      page,
      spec,
      await read(draft.back),
      panel(0, box.back + spec.width),
      true,
      false,
    )
  }
  if (draft.front) {
    let bleed = draft.frontBleed !== false
    let title = Math.max(
      72,
      wrap(draft.title, font, 24, spec.width - 2 * box.safe).length * 32 + 24,
    )
    let footer = draft.author ? 48 : 24
    let inset = {
      x: box.front + box.safe,
      y: box.edge + box.safe + footer,
      width: spec.width - 2 * box.safe,
      height: spec.height - 2 * box.safe - title - footer,
    }
    if (!bleed && inset.height <= 0) {
      throw new DocumentInputError(
        'Cover title leaves no room for its illustration',
      )
    }
    await picture(
      page,
      spec,
      await read(draft.front),
      bleed
        ? panel(
          box.front - box.spine - 18,
          box.width - box.front + box.spine + 18,
        )
        : inset,
      bleed,
      false,
    )
  }
  let safe = box.safe, titleY = box.height - box.edge - safe - 24
  paragraph(
    page,
    font,
    draft.title,
    box.front + safe,
    titleY,
    24,
    spec.width - 2 * safe,
  )
  if (draft.author) {
    paragraph(
      page,
      font,
      draft.author,
      box.front + safe,
      box.edge + safe,
      13,
      spec.width - 2 * safe,
    )
  }
  if (draft.backText) {
    let lines = wrap(draft.backText, font, 11, spec.width - 2 * safe)
    if (lines.length * 16 > spec.height - 2 * safe) {
      throw new DocumentInputError('Back cover text does not fit')
    }
    paragraph(
      page,
      font,
      draft.backText,
      box.back + safe,
      titleY,
      11,
      spec.width - 2 * safe,
      16,
    )
  }
  let run = draft.title + (draft.author ? ' · ' + draft.author : '')
  let requested = 10, length = font.widthOfTextAtSize(run, requested)
  let size = Math.min(
    requested,
    Math.floor(requested * (spec.height - 72) / length * 10) / 10,
  )
  if (box.text && size >= 9) {
    page.drawText(run, {
      font,
      size,
      color: grayscale(0),
      x: box.back + spec.width + box.spine / 2 - size / 3,
      y: box.height / 2 - font.widthOfTextAtSize(run, size) / 2,
      rotate: degrees(90),
    })
  }
  return pdf.save()
}

/** An ordered input chunk is complete before another source is read. */
export let fragment = async (
  spec: Product,
  draft: Draft,
  read: Read,
): Promise<Uint8Array> => {
  let pdf = await fresh()
  let font = draft.pages?.some((p) => p.caption)
    ? await face(pdf, draft, read)
    : undefined
  await imagePages(pdf, spec, draft, read, font)
  return pdf.save()
}

/** Pages `number` and the next of an interior side by side as the open book
 * shows them, for a preview of the picture across them. */
export let facing = async (
  spec: Product,
  interior: Uint8Array,
  number: number,
): Promise<Uint8Array> => {
  let pdf = await fresh(), { width, height } = spread(spec)
  let source = await PDFDocument.load(interior, { updateMetadata: false })
  let sides = [source.getPage(number - 1), source.getPage(number)]
  let [left, right] = await pdf.embedPages(sides, [
    { left: 0, bottom: 0, right: width / 2, top: height },
    { left: spec.bleed, bottom: 0, right: width / 2 + spec.bleed, top: height },
  ])
  let page = pdf.addPage([width, height])
  page.drawPage(left, { x: 0, y: 0 })
  page.drawPage(right, { x: width / 2, y: 0 })
  return pdf.save()
}

/** Merge adjacent immutable fragments without reading their source artwork. */
export let merge = async (
  spec: Product,
  parts: Uint8Array[],
  pad = false,
): Promise<Uint8Array> => {
  let pdf = await fresh()
  for (let bytes of parts) {
    let part = await PDFDocument.load(bytes, { updateMetadata: false })
    for (let page of await pdf.copyPages(part, part.getPageIndices())) {
      pdf.addPage(page)
    }
  }
  if (pad) {
    let pages = count(spec, pdf.getPageCount())
    while (pdf.getPageCount() < pages) sheet(pdf, spec)
  }
  return pdf.save()
}

/** The interior and cover PDFs, and the content pages when composed here. */
export type Composed = {
  interior: Uint8Array
  cover: Uint8Array
  content?: number
}

export let compose = async (
  spec: Product,
  draft: Draft,
  read: Read,
): Promise<Composed> => {
  if (!!draft.interior != !!draft.cover) {
    throw new DocumentInputError('Upload both interior and cover PDFs')
  }
  if (draft.interior && draft.cover) {
    return {
      interior: await read(draft.interior),
      cover: await read(draft.cover),
    }
  }
  if (!!draft.markdown == !!draft.pages?.length) {
    throw new DocumentInputError('Choose Markdown or ordered page artwork')
  }
  let pdf = await fresh()
  let font = draft.markdown || draft.pages?.some((p) => p.caption)
    ? await face(pdf, draft, read)
    : undefined
  if (draft.markdown && font) textPages(pdf, spec, draft, font)
  else await imagePages(pdf, spec, draft, read, font)
  let content = pdf.getPageCount(), pages = count(spec, content)
  while (pdf.getPageCount() < pages) sheet(pdf, spec)
  return {
    interior: await pdf.save(),
    cover: await cover(spec, draft, pages, read),
    content,
  }
}
