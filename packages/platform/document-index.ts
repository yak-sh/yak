// A document's cited pages and the receipt that finishes their extraction.
import { line } from '@yaks/query'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { Handler } from '@yaks/effects'
import { derivedEid } from '@yaks/graph/identity'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { isPdf, supported } from './documents.ts'

export type Page = { page: number; location: string; text: string }
export type PdfPage = { pages: number; text: string; image?: string }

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

export let pageId = (document: string, blob: string, page: number): string =>
  derivedEid('document-page|' + document + '|' + blob + '|' + page)
export let pageBundle = (
  document: string,
  blob: string,
  page: Page,
): Bundle => ({
  entity: { eid: pageId(document, blob, page.page) },
  document_page: { document, blob, ...page },
})

type Store = Pick<Graph, 'read' | 'get' | 'apply'>

/** An app host opens the current upload and lends a converter for its bytes. */
export type DocumentSource = (
  file: { blob: string; name: string; mime: string },
) => Promise<Extractor>

/** Extract the current attachment through the host's converter. An unreadable
 * upload keeps its original bytes and a reason. Transient failures are retried
 * by the effect pool, starting after the last page written. */
export let extraction = (
  graph: Store,
  source: DocumentSource,
): Handler =>
async ({ entity }, _tx, _write, attempt) => {
  let document = entity.eid
  let [row] = await graph.get([document], ['attachment', 'document_text'])
  let file = row?.attachment as
    | { blob?: string; name?: string; mime?: string }
    | undefined
  let blob = file?.blob
  let name = file?.name ?? '', mime = file?.mime ?? ''
  if (!blob || !supported(name, mime)) return
  if ((row.document_text as Comp | undefined)?.blob == blob) return
  try {
    await indexDocument(
      graph,
      document,
      blob,
      isPdf(name, mime),
      await source({ blob, name, mime }),
      attempt?.progressed,
    )
  } catch (e) {
    let unreadable = e instanceof UnreadableDocument
    if (unreadable || attempt?.last()) {
      let reason = unread('failed: ' + message(e))
      try {
        await graph.apply([{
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

export let indexDocument = async (
  graph: Store,
  document: string,
  blob: string,
  pdf: boolean,
  source: Extractor,
  progressed?: () => Promise<void>,
): Promise<void> => {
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
