import { bodyOf, BucketUnavailable, holding } from '@yaks/blob'
import { PollUnavailable, queue } from '@yaks/resend/box-queue'
import {
  authorized,
  busy,
  type Completion,
  completionReply,
  completionStream,
  digest,
} from '@yaks/resend/box-wire'
import { decoded } from '@yaks/resend/receive'
import { background, caught, observer } from '@yaks/workerd/defects'
import type { Env } from './env.ts'
import { left, waiting } from '@yaks/workerd/waits'
import { dropMailSender, hasMailSender, setMailSender } from './mail-sender.ts'
import { spaceMail } from './mail-domains.ts'

export let boxMail = (env: Env) => queue(env.BLOBS)

export let box = async (request: Request, env: Env): Promise<Response> => {
  let secret = env.RESEND_BOX_BRIDGE_SECRET
  if (!secret) return new Response(null, { status: 404 })
  if (request.method !== 'GET' && request.method !== 'POST') {
    return new Response(null, { status: 405 })
  }
  let grant = await authorized(secret, request)
  if (!grant) return new Response(null, { status: 401 })
  let held = request.method === 'POST'
    ? await holding(bodyOf(request), 32 * 1024 * 1024)
    : new Uint8Array()
  if (!(held instanceof Uint8Array)) {
    await held.stream.cancel()
    return new Response(null, { status: 413 })
  }
  let raw = new TextDecoder().decode(held)
  if (grant.digest !== await digest(raw)) {
    return new Response(null, { status: 401 })
  }
  let mail = boxMail(env)
  if (request.method === 'GET') {
    let cursor = new URL(request.url).searchParams.get('cursor') ?? undefined
    try {
      return Response.json(
        await mail.work(
          cursor,
          async (name) => !await hasMailSender(env, name),
          env.CLOCK,
        ),
        { headers: { 'cache-control': 'no-store' } },
      )
    } catch (error) {
      if (
        !(error instanceof PollUnavailable ||
          error instanceof BucketUnavailable)
      ) {
        throw error
      }
      caught(error, {})
      return busy()
    }
  }
  let completion = JSON.parse(raw) as Completion
  let work = waiting('resend_box_completion_wait', () =>
    mail.complete(
      completion,
      async (incoming, source) => {
        let text = new TextEncoder()
        let letters = await decoded(incoming, {
          fetch: env.MAIL_FETCH,
          observe: observer(),
        })
        for (let letter of letters) {
          letter.sources = [...letter.sources ?? [], {
            name: 'event.json',
            type: 'application/json',
            bytes: text.encode(source.body),
          }, {
            name: 'event-envelope.json',
            type: 'application/json',
            bytes: text.encode(JSON.stringify({
              url: source.url,
              method: 'POST',
              headers: source.headers,
            })),
          }]
        }
        await (await import('./inbox.ts')).received(letters, env)
      },
      async (name, records, token) => {
        if (!records) return await dropMailSender(env, name)
        await spaceMail(env).publish(name, records)
        await setMailSender(
          env,
          name,
          !!records.length && records.every((r) => r.arrived),
          token,
        )
      },
    )).catch((error) => {
      caught(error, { request: 'Resend box completion' })
      throw error
    })
  background(work.then(() => {}, () => {}))
  let remaining = left()
  return await completionReply(
    work,
    request.headers.get(completionStream) === '1',
    remaining == null ? 3_000 : Math.max(0, Math.min(3_000, remaining - 1_000)),
    env.CLOCK,
  )
}
