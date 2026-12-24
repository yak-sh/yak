// An app's document doors under its `/api/`: cited search and questions over
// its uploads and rows (`/documents/search`, `/documents/ask`), and a PDF
// page read and drawn for its server code (`/pdf`). The host lends the store,
// the model and the rasterizer.
import { writes } from '@yaks/member'
import { appReader, appReads } from '@yaks/platform/app-authority'
import { cited, type Hit, question } from './document-search.ts'
import type { Rasterizer } from './document-convert.ts'
import type { Role } from '@yaks/platform/directory-types'

/** The model that answers a question from what the search found. */
export let ANSWER = '@cf/google/gemma-4-26b-a4b-it'

type Door = {
  req: Request
  path: string
  who: { role: Role | null }
  refuse: (what?: string) => Promise<Response>
  json: (status: number, code: string, says?: string) => Response
}

export type Documents = Door & {
  app: { access: unknown }
  who: {
    person: string | null
    via?: string | null
    browsers?: string[]
    friend?: boolean
  }
  /** The app store's own search, given `POST /documents/search`'s body. */
  search: (body: Record<string, unknown>) => Promise<Hit[]>
  /** Why the caller may not spend a model call, or null. */
  modelAccess: () => Promise<Response | null>
  /** Put `input` to the {@link ANSWER} model, as the caller. */
  answer: (input: Record<string, unknown>) => Promise<Response | null>
  /** Report a search that broke. */
  failed: (error: unknown) => void
}

let SHAPE = 'Post {words: "your search or question", semantic: true, ' +
  'scope: ".document_page"} (words up to 4000 characters; semantic and ' +
  'scope optional).'

/** `/documents/search` and `/documents/ask`, or null for another path. */
export let documents = async (asked: Documents): Promise<Response | null> => {
  let { path, req, who, app, refuse, json } = asked
  if (path != '/documents/search' && path != '/documents/ask') return null
  if (req.method != 'POST') return json(405, 'method_not_allowed')
  if (!appReads(app.access, who)) return refuse('not_a_reader')
  let body = await req.json().catch(() => null) as {
    words?: unknown
    semantic?: unknown
    scope?: unknown
  } | null
  if (
    typeof body?.words != 'string' || !body.words.trim() ||
    body.words.length > 4000 ||
    (body.scope != null &&
      (typeof body.scope != 'string' || body.scope.length > 1000))
  ) return json(400, 'bad_request', SHAPE)
  let asking = path == '/documents/ask'
  let semantic = asking || body.semantic === true
  if (semantic) {
    let denied = await asked.modelAccess()
    if (denied) return denied
  }
  try {
    let found = await asked.search({
      words: body.words,
      semantic,
      scope: (body.scope as string | undefined) ?? '',
      ...appReader({
        person: who.person,
        level: who.role,
        via: who.via ?? null,
        browsers: who.browsers,
      }),
    })
    let sources = found.map((hit) =>
      'document' in hit
        ? {
          ...hit,
          document: {
            ...hit.document,
            url: new URL(
              '../blob/' + hit.document.url.split('/').at(-1),
              req.url,
            ).href,
          },
        }
        : hit
    )
    if (!asking) return Response.json(sources)
    if (!sources.length) {
      return Response.json({
        answer: 'Nothing matching was found.',
        citations: [],
      })
    }
    let answer = await asked.answer(question(body.words, sources))
    if (!answer?.ok) return answer
    return Response.json(cited(await answer.json(), sources))
  } catch (error) {
    asked.failed(error)
    return json(
      502,
      'document_failed',
      'Search could not finish. Please try again.',
    )
  }
}

/** `/pdf?page=`: one page of the posted PDF, or null for another path. The
 * app's server calls it through `env.APP`; a page's client needs the app's
 * write permission. */
export let pdfDoor = (
  { req, path, who, raster, refuse, json }: Door & { raster?: Rasterizer },
): Promise<Response> | Response | null => {
  if (path != '/pdf') return null
  if (!writes(who.role)) return refuse('not_a_writer')
  if (req.method != 'POST') {
    return json(405, 'method', 'POST a PDF to render its page')
  }
  if (!raster) throw new Error('PDF page renderer is not bound')
  let url = new URL(req.url)
  let page = Number(url.searchParams.get('page'))
  if (!Number.isInteger(page) || page < 1) {
    return json(400, 'page', 'Choose a 1-based PDF page')
  }
  return raster.fetch(
    new Request('https://raster/pdf' + url.search, {
      method: 'POST',
      headers: { 'content-type': 'application/pdf' },
      body: req.body,
    }),
  )
}
