// The app gateway binds cited search to its authorized store and model doors.
import { appReader, appReads } from '@yaks/platform/app-authority'
import { cited, type Hit, question } from '@yaks/platform/document-search'
import { ANSWER } from './documents.ts'
import type { Answer, Asked } from './apps.ts'
import { appStore } from './directory.ts'
import { KERNEL } from '@yaks/platform/meta'
import { modelAccess, modelRun } from './models.ts'
import { caught } from '@yaks/workerd/defects'

let retrieve = (
  asked: Asked,
  words: string,
  semantic: boolean,
  scope: string,
) =>
  appStore(asked.env.STORE, asked.space, asked.app, asked.env).consume(
    '/documents/search',
    async (res) => {
      if (!res.ok) {
        throw new Error(
          'Search failed: ' + res.status + ' ' + await res.text(),
        )
      }
      return res.json() as Promise<Hit[]>
    },
    {
      method: 'POST',
      body: JSON.stringify({
        words,
        semantic,
        scope,
        ...appReader({
          person: asked.who.person,
          level: asked.who.role,
          via: asked.who.via ?? null,
          browsers: asked.who.browsers,
        }),
      }),
    },
    KERNEL,
  )

export let documents: Answer = async (asked) => {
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
  ) {
    return json(
      400,
      'bad_request',
      'Post {words: "your search or question", semantic: true, scope: ".document_page"} (words up to 4000 characters; semantic and scope optional).',
    )
  }
  if (path == '/documents/ask' || body.semantic === true) {
    let denied = await modelAccess(asked)
    if (denied) return denied
  }
  try {
    let sources = await retrieve(
      asked,
      body.words,
      path == '/documents/ask' || body.semantic === true,
      (body.scope as string | undefined) ?? '',
    )
    sources = sources.map((hit) =>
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
    if (path == '/documents/search') return Response.json(sources)
    if (!sources.length) {
      return Response.json({
        answer: 'Nothing matching was found.',
        citations: [],
      })
    }
    let answer = await modelRun({
      ...asked,
      path: '/ai/run',
      req: new Request(req.url, {
        method: 'POST',
        headers: req.headers,
        body: JSON.stringify({
          model: ANSWER,
          input: question(body.words, sources),
        }),
      }),
    })
    if (!answer?.ok) return answer
    return Response.json(cited(await answer.json(), sources))
  } catch (error) {
    caught(error, { request: path, app: app.slug })
    return json(
      502,
      'document_failed',
      'Search could not finish. Please try again.',
    )
  }
}
