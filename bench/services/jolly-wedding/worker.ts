import { submission } from '@yaks/api/body'
import { type Clock, system } from '@yaks/fp'
import { sha256 } from '@yaks/graph/sha256'
import { line } from '@yaks/query'
import { type Binding, store } from '@yaks/store'
import { mounted, relative } from '@yaks/store/request'
import { legacyGuests } from './legacy-form.ts'
import { type Fields, replies, type Row } from './rsvp.ts'
import { household } from './session.ts'

export type Env = {
  APP: Binding
  FILES: { fetch: (request: Request) => Response | Promise<Response> }
  RSVP_SESSION_KEY?: string
  CLOCK?: Clock
}

let LIMIT = 64 * 1024
let files = new Set([
  '/',
  '/index.html',
  '/app.js',
  '/hero.js',
  '/rsvp.js',
  '/rsvp-client.js',
  '/style.css',
  '/favicon.ico',
  '/icon.png',
  '/icon.svg',
])
let asset = /^\/assets\/[a-zA-Z0-9/_-]+\.(svg|jpg|png)$/

let json = (
  value: unknown,
  headers: Record<string, string> = {},
  status = 200,
) =>
  Response.json(value, {
    status,
    headers: { 'cache-control': 'no-store', ...headers },
  })
let no = () =>
  json(
    { error: 'No invitation found with that email address or link.' },
    {},
    403,
  )
let redirect = (location: string, headers: Record<string, string> = {}) =>
  new Response(null, {
    status: 303,
    headers: { location, 'cache-control': 'no-store', ...headers },
  })
let now = (env: Env) => (env.CLOCK ?? system).now()
let secret = (env: Env) => env.RSVP_SESSION_KEY ?? ''
let sameOrigin = (req: Request) =>
  req.headers.get('origin') === new URL(req.url).origin

let bool = (value: unknown) =>
  value === 1 ? true : value === 0 ? false : value as boolean | undefined
let publicGuest = ({ entity, guest, rsvp }: Row): Row => ({
  entity: { eid: entity.eid },
  guest: {
    first_name: guest.first_name,
    last_name: guest.last_name,
    child: bool(guest.child),
  },
  ...(rsvp && {
    rsvp: {
      attending: bool(rsvp.attending) ?? null,
      dietary: rsvp.dietary,
      kids_meal: rsvp.kids_meal ?? null,
      responded: rsvp.responded,
    },
  }),
})

let guests = (env: Env, party: string) =>
  store(env.APP).query<Row>(
    line`.guest.party=${party}&?rsvp .order=guest.order .limit=1000`,
  )

let invitation = async (env: Env, sent: Fields) => {
  let code = typeof sent.code === 'string' ? sent.code : ''
  let value = code || String(sent.email ?? '').trim().toLowerCase()
  if (!value || value.length > 1024) return null
  let hash = sha256(value)
  let found = await store(env.APP).query<{ invitation: { party: string } }>(
    code
      ? line`.invitation.code=${hash} .limit=2`
      : line`.invitation.email=${hash} .limit=2`,
  )
  return found.length === 1 ? found[0].invitation.party : null
}

let login = async (env: Env, sent: Fields, location?: string) => {
  let party = await invitation(env, sent)
  if (!party) return no()
  let headers = {
    'set-cookie': await household.issue(party, secret(env), now(env)),
  }
  return location
    ? redirect(location, headers)
    : json((await guests(env, party)).map(publicGuest), headers)
}

let save = async (env: Env, rows: Row[], sent: Fields) => {
  let list = sent.guests
  if (
    !Array.isArray(list) || list.length !== rows.length ||
    list.some((item) =>
      !item || typeof item !== 'object' || typeof item.eid !== 'string'
    )
  ) return no()
  let forms = rows.map((row) =>
    list.find((item: Fields) => item.eid === row.entity.eid) as Fields
  )
  if (
    forms.some((form) => !form) ||
    new Set(list.map((item: Fields) => item.eid)).size !== rows.length
  ) return no()
  let patches
  try {
    patches = replies(
      rows.map(publicGuest),
      forms,
      new Date(now(env)).toISOString(),
    )
  } catch (error) {
    return json({ error: (error as Error).message }, {}, 400)
  }
  await store(env.APP).apply(patches)
  return json(rows.map((row, index) =>
    publicGuest({
      ...row,
      guest: { ...row.guest, ...patches[index].guest },
      rsvp: patches[index].rsvp,
    })
  ))
}

let input = async (req: Request) => {
  let sent = await submission(req, LIMIT)
  return 'json' in sent ? sent.json : null
}

export default {
  async fetch(request: Request, env: Env) {
    let req = relative(request)
    let url = new URL(req.url)
    let path = url.pathname
    let party = () => household.read(req, secret(env), now(env))
    if (path === '/' && ['POST', 'PUT'].includes(req.method)) {
      if (!sameOrigin(req)) return no()
      let sent = await submission(req, LIMIT)
      if (!('fields' in sent)) {
        return json({ error: 'Please send the invitation form.' }, {}, 400)
      }
      let location = mounted(request) + '#rsvp'
      if (req.method === 'POST' && sent.fields.get('_method') !== 'put') {
        return login(env, { email: sent.fields.get('login[email]') }, location)
      }
      let signed = await party()
      if (!signed) return no()
      let rows = await guests(env, signed)
      let wrote = await save(env, rows, {
        guests: legacyGuests(sent.fields, rows),
      })
      return wrote.ok ? redirect(location) : wrote
    }
    if (req.method === 'GET' && url.searchParams.has('invite')) {
      let signed = await invitation(env, {
        code: url.searchParams.get('invite'),
      })
      if (!signed) return no()
      let to = new URL(request.url)
      to.searchParams.delete('invite')
      to.hash = 'rsvp'
      return redirect(to.href, {
        'set-cookie': await household.issue(signed, secret(env), now(env)),
        'referrer-policy': 'no-referrer',
      })
    }
    if (path === '/rsvp') {
      if (!['GET', 'POST', 'PUT', 'DELETE'].includes(req.method)) {
        return new Response(null, { status: 405 })
      }
      if (req.method !== 'GET' && !sameOrigin(req)) return no()
      if (req.method === 'POST') {
        let sent = await input(req)
        return sent
          ? login(env, sent)
          : json({ error: 'Please send invitation details as JSON.' }, {}, 400)
      }
      if (req.method === 'DELETE') {
        return json({ ok: true }, { 'set-cookie': household.ended })
      }
      let signed = await party()
      if (!signed) return no()
      let rows = await guests(env, signed)
      if (req.method === 'GET') return json(rows.map(publicGuest))
      let sent = await input(req)
      return sent
        ? save(env, rows, sent)
        : json({ error: 'Please send reply details as JSON.' }, {}, 400)
    }
    if (
      ['GET', 'HEAD'].includes(req.method) &&
      (files.has(path) || asset.test(path))
    ) {
      return env.FILES.fetch(request)
    }
    return new Response('Not found', { status: 404 })
  },
}
