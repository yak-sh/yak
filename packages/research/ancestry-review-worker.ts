import { line } from '@yaks/query'
import {
  eidOf,
  originalsOf,
  originalsQuery,
  type Ref,
  type Task,
} from '@yaks/workflow/work'
import { reviewInstructions } from './ancestry-review.ts'

type Fetch = { fetch(path: string, init?: RequestInit): Promise<Response> }
type Env = { STORE: Fetch; APP: Fetch }

let read = async <T>(store: Fetch, query: string): Promise<T[]> => {
  let res = await store.fetch('query?' + query)
  if (!res.ok) throw new Error('Lookup could not be read: ' + res.status)
  return await res.json()
}

let review = async (env: Env, request: Request, event: string) => {
  let [attempt] = await read<{
    work_attempt: { task: Ref; scope: string; query: string; outcome: string }
    doc?: { body?: string }
  }>(env.STORE, line`.eid=${event}&.work_attempt&?doc`)
  let item = eidOf(attempt?.work_attempt.task)
  if (!attempt || !item) return Response.json({ skipped: true })
  let [lead] = await read<Task>(
    env.STORE,
    line`.eid=${item}&.task&?doc&?work_lookup&?work_review&?research_lookup`,
  )
  if (eidOf(lead?.work_review?.attempt) !== event) {
    return Response.json({ skipped: true })
  }
  let evidence = eidOf(lead?.work_review?.evidence)
  let attachments = evidence
    ? originalsOf(await read(env.STORE, originalsQuery(evidence)))
      .map(({ attachment }) => attachment)
    : []
  if (evidence && !attachments.length) {
    throw new Error('The lookup no longer names its saved originals.')
  }
  let say = attachments.length
    ? 'Read the uploaded files together as one record for this Ancestry lead.'
    : 'Review the reported negative search for this Ancestry lead.'
  let address = new URL(request.url)
  let mount = request.headers.get('x-yak-mount') ??
    address.pathname.slice(0, -'research/review-lookup'.length)
  let leadUrl = new URL(`${mount}research?id=${item}`, address).href
  return env.APP.fetch('operator/record', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      item,
      event,
      attachments,
      say,
      context: {
        lead: lead?.doc?.title,
        attempt: event,
        evidence,
        leadUrl,
        review: reviewInstructions,
      },
    }),
  })
}

export default {
  fetch(request: Request, env: Env) {
    if (!new URL(request.url).pathname.endsWith('/research/review-lookup')) {
      return new Response(null, { status: 404 })
    }
    let event = request.headers.get('x-yak-command-source')
    if (!request.headers.get('x-yak-command-call') || !event) {
      return new Response(null, { status: 403 })
    }
    return review(env, request, event)
  },
}
