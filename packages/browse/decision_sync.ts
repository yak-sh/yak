import type { Bundle, Comp } from '@yaks/graph'
import { draftEid } from '@yaks/draft'
import { line } from '@yaks/query'
import { DECISION_SETTLED } from '@yaks/task'
import { answerPlace } from '@yaks/task/form'

/** The form sends an answer alone or alongside a spend of its own draft. */
export let decisionWrite = ([answer, spend, ...rest]: Bundle[]) => {
  let eid = answer?.entity.eid
  let decided = answer?.decided as Comp | undefined
  let choice = decided?.choice
  if (!eid || typeof choice != 'string' || rest.length) return
  if (Object.keys(decided!).length != 1) return
  if (Object.keys(answer).some((k) => k != 'entity' && k != 'decided')) return
  if (!spend) return { eid }
  let draft = spend.draft as Comp | undefined
  let over = (spend.typed as Comp | undefined)?.over
  let place = answerPlace(eid)
  if (
    draft?.place != place || draft.text !== '' || typeof draft.by != 'string' ||
    spend.entity.eid != draftEid(draft.by, place) ||
    Object.keys(spend).some((k) => !['entity', 'draft', 'typed'].includes(k))
  ) return
  // Older pages trimmed the answer in the write. Its saved base can still
  // carry the original whitespace.
  let text = typeof over == 'string' && over.trim() == choice ? over : choice
  return {
    eid,
    recovery: {
      entity: spend.entity,
      draft: { ...draft, text },
      typed: { over: '' },
    },
  }
}

type Send = (request: Request) => Promise<Response>

/** Reconcile a stale answer with the server's decision. The original batch
 * was atomic, so the draft clear never ran. Save the attempted text via the
 * ordinary draft merge, under a stable key for retries after a lost receipt. */
export let deliverAnswer = async (
  request: Request,
  answer: NonNullable<ReturnType<typeof decisionWrite>>,
  send: Send,
  refused: boolean,
): Promise<Response> => {
  if (!refused) {
    let response = await send(request)
    if (response.status != 400) return response
    let why = await response.clone().json().catch(() => null)
    if (
      why?.error != 'Refused' || why.message != DECISION_SETTLED ||
      (why.eid != null && why.eid != answer.eid)
    ) return response
  }
  let url = new URL(request.url)
  url.pathname = url.pathname.replace(/\/apply$/, '/query')
  url.searchParams.set(
    'q',
    line`.entity.eid=${answer.eid} .fields=decided,cancelled,completed`,
  )
  let current = await send(new Request(url))
  if (!current.ok) return current
  let [row] = await current.json() as Bundle[]
  if (!row?.decided && !row?.cancelled) {
    return Response.json({
      error: 'NotFound',
      message: 'The settled decision could not be read.',
    }, { status: 404 })
  }
  let saved: Bundle[] = []
  if (answer.recovery) {
    let headers = new Headers(request.headers)
    let key = headers.get('idempotency-key')
    if (key) headers.set('idempotency-key', `${key}:draft`)
    let result = await send(
      new Request(request.url, {
        method: 'POST',
        headers,
        body: JSON.stringify([answer.recovery]),
      }),
    )
    if (!result.ok || result.status == 202) return result
    saved = await result.json()
  }
  return Response.json([{
    entity: row.entity,
    decided: row.decided ?? null,
    cancelled: row.cancelled ?? null,
    completed: row.completed ?? null,
  }, ...saved])
}
