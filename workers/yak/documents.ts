// The Worker's bindings for document extraction: account metering, the app's
// upload bytes, PDF rasterization and conversion through Workers AI.
import { mediaTypeOf } from '@yaks/blob'
import { requestTimedOut } from '@yaks/workers-ai'
import { markdown } from '@yaks/workers-ai/documents'
import { type SplitScan, transcribe } from '@yaks/platform/document-ocr'
import type { Stored } from './graph.ts'
import { directoryOf } from './directory.ts'
import { blobPrefix } from './blob-key.ts'
import { unbase64 } from './bytes.ts'
import { metered } from './metered.ts'
import { keyed } from './platform-keys.ts'
import { type PdfMetadata, plain } from '@yaks/platform/documents'
import {
  type DocumentSource,
  type Extractor,
  UnreadableDocument,
} from '@yaks/platform/document-index'

export let VISION = '@cf/google/gemma-4-26b-a4b-it'
export let ANSWER = '@cf/google/gemma-4-26b-a4b-it'
export let documentSource =
  (at: Stored): DocumentSource => async ({ blob, name, mime }) => {
    let env = at.env
    if (!env.STORE || !env.BLOBS || !at.app) {
      throw new Error('Document extraction has no bound storage')
    }
    let found = await directoryOf(env.STORE).appAt(at.app)
    if (!found) throw new Error('Document extraction has no account')
    let key = blobPrefix(found.space, found.app) + blob
    let head = await env.BLOBS.head(key)
    if (!head) throw new UnreadableDocument('the upload bytes are missing')
    if (head.size > 16 * 1024 * 1024) {
      throw new UnreadableDocument('file exceeds the 16 MiB extraction limit')
    }
    // PDFium lives in the raster Worker. Give it a fresh R2 stream for each
    // page instead of retaining the upload through every OCR call in the Store.
    let body = async () => {
      let bytes = await env.BLOBS!.get(key)
      if (!bytes) throw new UnreadableDocument('the upload bytes are missing')
      return bytes.body
    }
    return extractor(env, found.space, body, name, mime)
  }

export let extractor = (
  env: Stored['env'],
  space: import('@yaks/platform/directory-types').Space,
  body: ArrayBuffer | (() => Promise<ReadableStream<Uint8Array>>),
  name: string,
  mime?: string,
): Extractor => {
  let ask = async (input: unknown) =>
    await metered(await keyed(env), () => Promise.resolve(space))
      .run(VISION, input)
  let opened = () => typeof body == 'function' ? body() : body
  let split: SplitScan = async (image) => {
    if (!env.RASTER) throw new Error('No document rasterizer bound')
    let res = await env.RASTER.fetch(
      new Request('https://raster/pdf/split', {
        method: 'POST',
        body: unbase64(image),
      }),
    )
    if (res.status == 204) return
    if (!res.ok) throw new Error('PDF scan split failed: ' + await res.text())
    return res.json()
  }
  return {
    pdf: async (page) => {
      if (!env.RASTER) throw new Error('No document parser bound')
      let res = await env.RASTER.fetch(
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
        text != null ? { split, text, timedOut: requestTimedOut } : undefined,
      ),
    markdown: async () => {
      let file = new Response(await opened(), {
        headers: mime ? { 'content-type': mime } : undefined,
      })
      if (plain(mime) || /\.(txt|md)$/i.test(name)) {
        return await file.text()
      }
      let converted = await markdown(env.AI, name, file)
      if ('reason' in converted) {
        throw new UnreadableDocument(converted.reason)
      }
      return converted.text
    },
  }
}

export let rasterMetadata =
  (raster: NonNullable<Stored['env']['RASTER']>) =>
  async (body: ReadableStream<Uint8Array>): Promise<PdfMetadata> => {
    let res = await raster.fetch(
      new Request('https://raster/pdf-metadata', {
        method: 'POST',
        body,
      }),
    )
    if (!res.ok) throw new Error('PDF metadata failed: ' + await res.text())
    return await res.json()
  }
