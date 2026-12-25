// An upload's text through what a host lends: a rasterizer for a PDF's pages,
// a vision model for a page that is a picture, and a converter for every other
// format.
import { mediaTypeOf } from '@yaks/blob'
import { fromBase64, toBase64 } from '@yaks/fp'
import { type SplitScan, transcribe } from './document-ocr.ts'
import { type Extractor, UnreadableDocument } from './document-index.ts'
import { picture, plain } from './documents.ts'

/** The model that reads a page's picture. */
export let VISION = '@cf/google/gemma-4-26b-a4b-it'

/** A service that reads and draws PDF pages: `POST /pdf` counts them,
 * `?page=` reads one, `/pdf/split` halves a scan and `/pdf-metadata` reads the
 * info dictionary. */
export type Rasterizer = { fetch(request: Request): Promise<Response> }

/** What a host lends to read an upload. */
export type Lending = {
  raster?: Rasterizer
  /** Put a page's picture to the {@link VISION} model. */
  ask: (input: unknown) => Promise<unknown>
  /** A file's text by the host's own converter, or why it can't be read. */
  markdown: (
    name: string,
    file: Response,
  ) => Promise<{ text: string } | { reason: string }>
  /** Whether a failed `ask` ran out of time, so the scan is read in smaller
   * parts. */
  timedOut?: (error: unknown) => boolean
  /** How many times a page's picture is halved before it is read: a small model
   * reads a dense page's figures in quarters and not whole. */
  halvings?: number
}

/** A file to read: its bytes in hand, or a fresh stream of them each call. */
export type Upload = {
  name: string
  mime?: string
  body: ArrayBuffer | (() => Promise<ReadableStream<Uint8Array>>)
}

/** An upload's {@link Extractor} through what the host lends. */
export let converted = (
  { raster, ask, markdown, timedOut, halvings }: Lending,
  { name, mime, body }: Upload,
): Extractor => {
  let opened = () => typeof body == 'function' ? body() : body
  let split: SplitScan = async (image) => {
    if (!raster) throw new Error('No document rasterizer bound')
    let res = await raster.fetch(
      new Request('https://raster/pdf/split', {
        method: 'POST',
        body: fromBase64(image),
      }),
    )
    if (res.status == 204) return
    if (!res.ok) throw new Error('PDF scan split failed: ' + await res.text())
    return res.json()
  }
  return {
    pdf: async (page) => {
      if (!raster) throw new Error('No document parser bound')
      let res = await raster.fetch(
        new Request('https://raster/pdf' + (page ? '?page=' + page : ''), {
          method: 'POST',
          body: await opened(),
        }),
      )
      if (!res.ok) {
        let reason = 'PDF extraction failed: ' + await res.text()
        if (res.status == 422) throw new UnreadableDocument(reason)
        throw new Error(reason)
      }
      return res.json()
    },
    ocr: (image, text) =>
      transcribe(
        ask,
        image,
        text == null && mime?.startsWith('image/')
          ? (typeof body == 'function'
            ? mime
            : mediaTypeOf(new Uint8Array(body)) ?? mime)
          : undefined,
        text != null ? { split, text, timedOut, halvings } : undefined,
      ),
    markdown: async () => {
      let file = new Response(await opened(), {
        headers: mime ? { 'content-type': mime } : undefined,
      })
      if (mime && picture(mime)) {
        let bytes = new Uint8Array(await file.arrayBuffer())
        // Named by what its bytes are, not by the type it was sent with.
        let type = mediaTypeOf(bytes)
        if (!type) {
          throw new UnreadableDocument(`${name} is no picture this reads.`)
        }
        return await transcribe(ask, toBase64(bytes), type)
      }
      if (plain(mime) || /\.(txt|md)$/i.test(name)) return await file.text()
      let out = await markdown(name, file)
      if ('reason' in out) throw new UnreadableDocument(out.reason)
      return out.text
    },
  }
}
