// Stored documents become ordinary searched rows, one per cited page. The
// effect's receipt and each completed page survive a retry or object restart;
// each page read gives the run its tries back, and a run out of tries leaves
// its error on the document as `failed{reason}`.
import { line } from '@yaks/query'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { Attempt } from '@yaks/effects'
import { derivedEid } from '@yaks/graph/identity'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { mediaTypeOf } from '@yaks/blob'
import { requestTimedOut } from '@yaks/workers-ai'
import { type SplitScan, transcribe } from '@yaks/platform/document-ocr'
import type { Stored } from './graph.ts'
import { directoryOf } from './directory.ts'
import { blobPrefix } from './blob-key.ts'
import { unbase64 } from './bytes.ts'
import { metered } from './metered.ts'
import { keyed } from './platform-keys.ts'
import {
  isPdf,
  type PdfMetadata,
  plain,
  supported,
} from '@yaks/platform/documents'

export let VISION = '@cf/google/gemma-4-26b-a4b-it'
export let ANSWER = '@cf/google/gemma-4-26b-a4b-it'
export type Page = { page: number; location: string; text: string }
export type PdfPage = { pages: number; text: string; image?: string }
export type Conversion = { format: string; data?: string; error?: string }
export type Markdown = (
  file: { name: string; blob: Blob },
) => Promise<Conversion>
// Cloudflare Images' code for a format it can't read.
let UNSUPPORTED = 9520

/**
 * A picture as bytes the vision model reads: PNG, JPEG, GIF and WebP as they
 * are, anything Cloudflare Images reads (an iPhone's HEIC photo, say)
 * converted to JPEG, and undefined for what neither reads.
 */
export let legible = async (
  env: Pick<Stored['env'], 'IMAGES'>,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; mime: string } | undefined> => {
  let mime = mediaTypeOf(bytes)
  if (mime) return { bytes, mime }
  if (!env.IMAGES) return
  try {
    let out = await env.IMAGES.input(new Blob([bytes]).stream())
      .output({ format: 'image/jpeg' })
    return {
      bytes: new Uint8Array(await out.response().arrayBuffer()),
      mime: 'image/jpeg',
    }
  } catch (e) {
    if ((e as { code?: number }).code == UNSUPPORTED) return
    throw e
  }
}

export type Extractor = {
  pdf(page?: number): Promise<PdfPage>
  ocr(image: string, nativeText?: string): Promise<string>
  markdown(): Promise<string>
}

export let pageText = (source: Extractor, page: PdfPage): Promise<string> =>
  page.image ? source.ocr(page.image, page.text) : Promise.resolve(page.text)

// A parser's refusal belongs to this upload and is recorded without replaying
// the same bytes. Transport and provider failures still use the effect retry.
export class UnreadableDocument extends Error {}

// What a document that could not be read carries; extracting its bytes later
// clears it.
let UNREAD = 'Document extraction '
let unread = (why: string) => UNREAD + why + '; the original upload is kept.'
let message = (e: unknown) => e instanceof Error ? e.message : String(e)

export let pageId = (document: string, blob: string, page: number) =>
  derivedEid('document-page|' + document + '|' + blob + '|' + page)
export let pageBundle = (
  document: string,
  blob: string,
  page: Page,
): Bundle => ({
  entity: { eid: pageId(document, blob, page.page) },
  document_page: { document, blob, ...page },
})

export let extraction = async (
  at: Stored,
  document: string,
  attempt?: Attempt,
) => {
  let [row] = await at.graph.get([document], ['attachment', 'document_text'])
  let file = row?.attachment as
    | { blob?: string; name?: string; mime?: string }
    | undefined
  if (!file?.blob || !supported(file.name ?? '', file.mime ?? '')) return
  let blob = file.blob
  if ((row.document_text as Comp | undefined)?.blob == blob) return
  try {
    await extract(at, document, blob, file.name ?? '', file.mime, attempt)
  } catch (e) {
    let unreadable = e instanceof UnreadableDocument
    if (unreadable || attempt?.last()) {
      let reason = unread('failed: ' + message(e))
      try {
        await at.graph.apply([{
          entity: { eid: document },
          failed: { reason },
          $was: { attachment: { blob: token(blob) } },
        }], { trusted: true })
      } catch (error) {
        if (error instanceof Stale) return
        throw error
      }
    }
    if (!unreadable) throw e
  }
}

let extract = async (
  at: Stored,
  document: string,
  blob: string,
  name: string,
  mime = '',
  attempt?: Attempt,
) => {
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
  let pdf = isPdf(name, mime)
  // PDFium lives in the raster Worker. Give it a fresh R2 stream for each
  // page instead of retaining the upload through every OCR call in the Store.
  let body = async () => {
    let bytes = await env.BLOBS!.get(key)
    if (!bytes) throw new UnreadableDocument('the upload bytes are missing')
    return bytes.body
  }
  let source = extractor(env, found.space, body, name, mime)
  await indexDocument(
    at.graph,
    document,
    blob,
    pdf,
    source,
    attempt?.progressed,
  )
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
      if (!env.AI?.toMarkdown) throw new Error('No document converter bound')
      let converted = await env.AI.toMarkdown({
        name: name || 'document',
        blob: await file.blob(),
      })
      if (converted.format == 'error' || converted.data == null) {
        throw new UnreadableDocument(
          'Document conversion failed: ' + converted.error,
        )
      }
      return converted.data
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

export let indexDocument = async (
  graph: Pick<Graph, 'read' | 'get' | 'apply'>,
  document: string,
  blob: string,
  pdf: boolean,
  source: Extractor,
  progressed?: () => Promise<void>,
) => {
  let [row] = await graph.get([document])
  if ((row?.document_text as Comp | undefined)?.blob == blob) return
  let old = await graph.read(
    line`.document_page.document=${document}&.document_page.blob=${blob}&.fields=document_page.page&*`,
  )
  let count = 0
  // Pages already committed are read without calling OCR again.
  let completed = new Set(
    old.map((b) => Number((b.document_page as Comp).page)),
  )
  let save = async (page: Page) => {
    let [current] = await graph.get([document])
    if ((current?.attachment as Comp | undefined)?.blob != blob) return false
    await graph.apply([pageBundle(document, blob, page)], { trusted: true })
    await progressed?.()
    return true
  }
  if (pdf) {
    let { pages } = await source.pdf()
    for (let page = 1; page <= pages; page++) {
      count = page
      if (completed.has(page)) continue
      let text = await pageText(source, await source.pdf(page))
      if (!await save({ page, location: 'Page ' + page, text })) return
    }
  } else {
    count = 1
    if (
      !completed.has(1) &&
      !await save({
        page: 1,
        location: 'Document',
        text: await source.markdown(),
      })
    ) return
  }
  let [current] = await graph.get([document])
  if ((current?.attachment as Comp | undefined)?.blob != blob) return
  await graph.apply([{
    entity: { eid: document },
    document_text: { blob, pages: count },
    ...(String((current?.failed as Comp | undefined)?.reason)
        .startsWith(UNREAD)
      ? { failed: null }
      : {}),
  }], { trusted: true })
}
