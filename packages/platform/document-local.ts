// An upload's text read on this machine, with no model: text and web pages as
// they stand, and the text a PDF already holds (PDFium). A format or a scan
// that needs more is left unread, with the reason on the upload.
import { gathered } from '@yaks/blob/stream'
import { parseDocument } from '@yaks/html/parse'
import { converted } from './document-convert.ts'
import { type Converter, UnreadableDocument } from './document-index.ts'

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

let markdown = async (name: string, file: Response) => {
  let mime = file.headers.get('content-type') ?? ''
  if (mime.startsWith('text/html') || /\.html?$/i.test(name)) {
    return { text: read(await file.text()) }
  }
  if (mime.startsWith('text/') || /\.csv$/i.test(name)) {
    return { text: await file.text() }
  }
  return {
    reason: `This host reads text, web pages and PDFs, not ${name || mime}.`,
  }
}

/** The text of each page of a PDF, as the file holds it. */
let pagesOf = async (bytes: Uint8Array): Promise<string[]> => {
  let { PDFiumLibrary } = await import('@hyzyla/pdfium')
  let library = await PDFiumLibrary.init()
  try {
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
  } finally {
    library.destroy()
  }
}

let none = () =>
  Promise.reject(new UnreadableDocument('This host reads no pictures.'))

export let local: Converter = (file) => {
  let { body } = file
  let pages: Promise<string[]> | undefined
  let open = async () => {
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
