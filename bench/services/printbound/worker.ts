import { submission, urlencoded } from '@yaks/api/body'
import type { Graph } from '@yaks/graph'
import { secretKey } from '@yaks/secrets/signed'
import { type Bindings, caught, within } from '@yaks/workerd/defects'
import { type Limiter, source, within as allowed } from '@yaks/workerd/rate'
import { captureSignup, expireTriage, unsubscribe } from './list.ts'
import { type Mail, sweepGuideEmails } from './mail.ts'
import { joined, left, problem, stillOn } from './page.ts'

type Env = Bindings & Mail & {
  WAITLIST_DB: Graph
  WAITLIST_RATE_LIMITER?: Limiter
  WAITLIST_IP_KEY?: string
}

let report = (message: string) =>
  caught(new Error(message), { service: 'printbound' })

let pseudonym = async (ip: string, secret?: string) => {
  if (!ip) return null
  if (!secret) {
    report('WAITLIST_IP_KEY missing')
    return null
  }
  let key = await secretKey(secret)
  let digest = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(ip),
  )
  return new Uint8Array(digest).toHex()
}

let failure = (error: string, status: number) =>
  Response.json({ ok: false, error }, { status })

let signup = async (req: Request, env: Env) => {
  let form = urlencoded(req)
  let fail = form ? problem : failure
  if (req.method !== 'POST') return fail('method_not_allowed', 405)
  let ip = source(req)
  if (
    !await allowed(
      env.WAITLIST_RATE_LIMITER,
      ip,
      () => report('Waitlist limiter failed'),
    )
  ) {
    return fail('rate_limited', 429)
  }
  let sent = await submission(req, 2048)
  if ('error' in sent) {
    return fail(sent.error, sent.error === 'too_large' ? 413 : 400)
  }
  let body = 'fields' in sent ? Object.fromEntries(sent.fields) : sent.json
  if (typeof body.hp === 'string' && body.hp.trim()) {
    return form ? joined() : Response.json({ ok: true })
  }
  let email = typeof body.email === 'string'
    ? body.email.trim().toLowerCase()
    : ''
  if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return fail('invalid_email', 400)
  }
  let campaign = typeof body.utm === 'string' ? body.utm.trim() : ''
  try {
    let { created } = await captureSignup(env.WAITLIST_DB, {
      email,
      source: 'waitlist-form',
      utm: campaign.slice(0, 512) || null,
      ip_hash: await pseudonym(ip, env.WAITLIST_IP_KEY),
      user_agent: req.headers.get('user-agent')?.slice(0, 256) ?? null,
    })
    return form ? joined() : Response.json({ ok: true, created })
  } catch {
    report('Waitlist capture failed')
    return fail('server_error', 500)
  }
}

let leave = async (method: string, token: string, g: Graph) => {
  if (method !== 'GET' && method !== 'POST') {
    return failure('method_not_allowed', 405)
  }
  try {
    await unsubscribe(g, token)
    return method === 'GET' ? left() : new Response(null)
  } catch {
    report('Waitlist unsubscribe failed')
    return method === 'GET' ? stillOn() : new Response(null, { status: 500 })
  }
}

export default {
  fetch: (req: Request, env: Env) =>
    within(env, { service: 'printbound' }, async () => {
      let url = new URL(req.url)
      if (url.pathname === '/api/waitlist') return await signup(req, env)
      if (url.pathname === '/unsubscribe') {
        return await leave(
          req.method,
          url.searchParams.get('token') ?? '',
          env.WAITLIST_DB,
        )
      }
      return new Response('Not Found\n', { status: 404 })
    }),
  scheduled: ({ cron }: { cron: string }, env: Env) =>
    within(
      env,
      { service: 'printbound' },
      () =>
        cron === '17 4 * * *'
          ? expireTriage(env.WAITLIST_DB)
          : sweepGuideEmails(env.WAITLIST_DB, env),
    ),
}
