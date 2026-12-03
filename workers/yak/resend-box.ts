import { bodyOf, holding } from '@yaks/blob'
import { queue } from '@yaks/resend/box-queue'
import { authorized, type Completion, digest } from '@yaks/resend/box-wire'
import { decoded } from '@yaks/resend/receive'
import type { Env } from './env.ts'
import { dropMailSender, hasMailSender, setMailSender } from './mail-sender.ts'
import { publishSubdomainMail } from './space-mail.ts'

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
    return Response.json(
      await mail.work(cursor, async (name) => !await hasMailSender(env, name)),
      {
        headers: { 'cache-control': 'no-store' },
      },
    )
  }
  let completion = JSON.parse(raw) as Completion
  await mail.complete(
    completion,
    async (incoming, source) => {
      let text = new TextEncoder()
      let letters = await decoded(incoming, env.MAIL_FETCH)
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
      await publishSubdomainMail(env, name, records)
      await setMailSender(
        env,
        name,
        !!records.length && records.every((r) => r.arrived),
        token,
      )
    },
  )
  return Response.json({ ok: true })
}
