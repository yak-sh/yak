// An upload's text read on this machine: text and web pages as they stand,
// Word, OpenDocument and spreadsheet files (./document-office.ts), and the text
// a PDF already holds (PDFium). `local` asks no model, so it leaves a scan
// unread, with the reason on the upload; `seeing` reads scans and pictures
// through the vision model a host lends it.
import { createRequire } from 'node:module'
import { gathered } from '@yaks/blob/stream'
import * as disk from '@yaks/file/io'
import { parseDocument } from '@yaks/html/parse'
import type { PDFiumLibrary } from '@hyzyla/pdfium'
import {
  converted,
  type Lending,
  type Rasterizer,
  type Upload,
} from './document-convert.ts'
import { type Converter, UnreadableDocument } from './document-index.ts'
import { docx, odt, sheets } from './document-office.ts'
import { pdf, split } from './raster-pdf.ts'

type Node = ReturnType<typeof parseDocument>['children'][number]

let SKIPPED = new Set(['script', 'style', 'noscript', 'template', 'head'])
let BLOCK = /^(p|div|br|li|tr|h[1-6]|section|article|pre|blockquote|table)$/

let textOf = (node: Node): string => {
  if (node.type == 'text') return node.data
  if (!('children' in node)) return ''
  let tag = 'name' in node ? node.name : ''
  if (SKIPPED.has(tag)) return ''
  let inner = node.children.map(textOf).join('')
  return BLOCK.test(tag) ? `\n${inner}\n` : inner
}

/// read('<head><title>T</title></head><p>Hi <b>there</b></p><p>Bye</p>') -> 'Hi there\n\nBye'
/** The words of a web page, a line to each block. */
export let read = (html: string): string =>
  parseDocument(html).children.map(textOf).join('')
    .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*\n\s*/g, '\n\n').trim()

// The reader of a packed format, by its extension.
let packed: [RegExp, () => Promise<(bytes: Uint8Array) => string>][] = [
  [/\.docx$/i, () => Promise.resolve(docx)],
  [/\.odt$/i, () => Promise.resolve(odt)],
  [/\.(xlsx|xlsm|xlsb|xls|ods|numbers)$/i, sheets],
]

let markdown = async (name: string, file: Response) => {
  let reader = packed.find(([named]) => named.test(name))?.[1]
  if (reader) {
    let read = await reader()
    let bytes = new Uint8Array(await file.arrayBuffer())
    try {
      return { text: read(bytes) }
    } catch (e) {
      return { reason: `${name} could not be read: ${(e as Error).message}` }
    }
  }
  let mime = file.headers.get('content-type') ?? ''
  if (mime.startsWith('text/html') || /\.html?$/i.test(name)) {
    return { text: read(await file.text()) }
  }
  if (mime.startsWith('text/') || /\.csv$/i.test(name)) {
    return { text: await file.text() }
  }
  return { reason: `This host has no reader for ${name || mime}.` }
}

// PDFium, handed its WebAssembly from disk: left to find its own, it takes a
// process with a `window` global for a browser and refuses to start. One
// engine serves every file, started on the first PDF.
let started: Promise<PDFiumLibrary> | undefined
let engine = () =>
  started ??= (async () => {
    let { PDFiumLibrary } = await import('@hyzyla/pdfium')
    let at = createRequire(import.meta.url)
      .resolve('@hyzyla/pdfium/pdfium.wasm')
    let wasmBinary = new Uint8Array(await disk.readFile(at)).buffer
    return await PDFiumLibrary.init({ wasmBinary })
  })()

/** The text of each page of a PDF, as the file holds it. */
let pagesOf = async (bytes: Uint8Array): Promise<string[]> => {
  let library = await engine()
  let doc = await library.loadDocument(bytes).catch((e) => {
    throw new UnreadableDocument('PDF extraction failed: ' + e.message)
  })
  try {
    return Array.from(
      { length: doc.getPageCount() },
      (_, i) => doc.getPage(i).getText(),
    )
  } finally {
    doc.destroy()
  }
}

let none = () =>
  Promise.reject(new UnreadableDocument('This host reads no pictures.'))

export let local: Converter = (file) => {
  let pages: Promise<string[]> | undefined
  let open = async () => {
    let { body } = file
    let found = await pagesOf(
      typeof body == 'function'
        ? await gathered({ stream: await body() })
        : new Uint8Array(body),
    )
    if (found.every((text) => !text.trim())) {
      throw new UnreadableDocument(
        'This PDF holds no text of its own, and this host reads no pictures.',
      )
    }
    return found
  }
  return {
    ...converted({ ask: none, markdown }, file),
    ocr: none,
    pdf: async (page) => {
      let found = await (pages ??= open())
      return { pages: found.length, text: page ? found[page - 1] : '' }
    },
  }
}

/** A PDF's pages read and drawn in this process (./raster-pdf.ts). */
export let raster: Rasterizer = {
  fetch: async (req) =>
    new URL(req.url).pathname == '/pdf/split'
      ? split(req)
      : pdf(req, await engine()),
}

/** What `local` reads, and scans and pictures too, through `ask`: a vision
 * model taking a Chat Completions request. A scanned page is read in
 * quarters. */
export let seeing = (ask: Lending['ask']): Converter =>
  Object.assign(
    (file: Upload) => converted({ raster, ask, markdown, halvings: 2 }, file),
    { pictures: true },
  )
