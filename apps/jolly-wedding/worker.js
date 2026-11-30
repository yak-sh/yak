import { cookie, hashed, household, signed } from './session.js'
import { guestFilter, replies } from './rsvp.js'
import { gallery } from './gallery-worker.js'
import { legacyGuests } from './legacy-form.js'

let json = (value, headers = {}, status = 200) =>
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
let bool = (value) => value === 1 ? true : value === 0 ? false : value
let publicGuest = ({ entity, guest, rsvp }) => ({
  entity: { eid: entity.eid },
  guest: {
    first_name: guest.first_name,
    last_name: guest.last_name,
    child: bool(guest.child),
  },
  ...(rsvp &&
    {
      rsvp: {
        attending: bool(rsvp.attending) ?? null,
        dietary: rsvp.dietary,
        kids_meal: rsvp.kids_meal ?? null,
        responded: rsvp.responded,
      },
    }),
})

async function read(env, filter) {
  let answer = await env.APP.fetch('/query?' + filter)
  if (!answer.ok) {
    throw new Error(`Wedding store read failed (${answer.status})`)
  }
  return answer.json()
}

let guests = (env, party) =>
  read(env, guestFilter(party) + '&.order=guest.order&limit=1000')

async function invitation(env, sent) {
  let field = typeof sent.code === 'string' && sent.code ? 'code' : 'email'
  let value = field === 'code'
    ? sent.code
    : String(sent.email || '').trim().toLowerCase()
  if (!value || value.length > 1024) return null
  let found = await read(
    env,
    `.invitation.${field}=${await hashed(value)}&limit=2`,
  )
  return found.length === 1 ? found[0].invitation.party : null
}

async function login(env, sent, location) {
  let party = await invitation(env, sent)
  if (!party) return no()
  let headers = {
    'set-cookie': cookie(await signed(party, env.RSVP_SESSION_KEY)),
  }
  return location
    ? new Response(null, {
      status: 303,
      headers: { ...headers, location, 'cache-control': 'no-store' },
    })
    : json((await guests(env, party)).map(publicGuest), headers)
}

async function save(env, rows, sent) {
  if (
    !Array.isArray(sent.guests) || sent.guests.length !== rows.length ||
    sent.guests.some((item) =>
      !item || typeof item !== 'object' || typeof item.eid !== 'string'
    )
  ) {
    return no()
  }
  let forms = rows.map((row) =>
    sent.guests.find((item) => item.eid === row.entity.eid)
  )
  if (
    forms.some((form) => !form) ||
    new Set(sent.guests.map((item) => item.eid)).size !== rows.length
  ) return no()
  let patches
  try {
    patches = replies(
      rows.map(publicGuest),
      forms.map((values) => {
        let form = new FormData()
        for (let [name, value] of Object.entries(values)) {
          if (value !== null) form.set(name, value)
        }
        return form
      }),
    )
  } catch (error) {
    return json({ error: error.message }, {}, 400)
  }
  let wrote = await env.APP.fetch('/apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ entities: patches }),
  })
  if (!wrote.ok) {
    throw new Error(`Wedding reply write failed (${wrote.status})`)
  }
  return json(rows.map((row, index) =>
    publicGuest({
      ...row,
      guest: { ...row.guest, ...patches[index].guest },
      rsvp: patches[index].rsvp,
    })
  ))
}

let files = new Set([
  '/',
  '/index.html',
  '/app.js',
  '/hero.js',
  '/rsvp.js',
  '/rsvp-client.js',
  '/style.css',
  '/photos/',
  '/photos/index.html',
  '/gallery.js',
  '/gallery-tags.js',
  '/gallery.css',
  '/favicon.ico',
  '/icon.png',
  '/icon.svg',
])
let input = async (req) => {
  try {
    let sent = await req.json()
    return sent && typeof sent === 'object' && !Array.isArray(sent)
      ? sent
      : null
  } catch {
    return null
  }
}

export default {
  async fetch(req, env) {
    let url = new URL(req.url)
    let mount = req.headers.get('x-yak-mount') ||
      (req.headers.get('x-yak-app')
        ? '/' + req.headers.get('x-yak-app') + '/'
        : '/')
    let path = url.pathname.startsWith(mount)
      ? '/' + url.pathname.slice(mount.length)
      : url.pathname
    if (path === '/photos') {
      return new Response(null, {
        status: 308,
        headers: { location: mount + 'photos/' + url.search },
      })
    }
    if (
      ['GET', 'HEAD'].includes(req.method) &&
      /^\/photos\/(?:mine|view\/[0-9a-f-]{36})\/?$/.test(path)
    ) {
      return env.FILES.fetch(new Request(new URL(mount + 'photos/', url), req))
    }
    let album = await gallery(req, env, path)
    if (album) return album
    if (path === '/' && ['POST', 'PUT'].includes(req.method)) {
      if (req.headers.get('origin') !== url.origin) return no()
      let fields
      try {
        fields = await req.formData()
      } catch {
        return json({ error: 'Please send the invitation form.' }, {}, 400)
      }
      let location = mount + '#rsvp'
      if (req.method === 'POST' && fields.get('_method') !== 'put') {
        return login(env, { email: fields.get('login[email]') }, location)
      }
      let party = await household(
        req.headers.get('cookie'),
        env.RSVP_SESSION_KEY,
      )
      if (!party) return no()
      let rows = await guests(env, party)
      let wrote = await save(env, rows, { guests: legacyGuests(fields, rows) })
      return wrote.ok
        ? new Response(null, {
          status: 303,
          headers: { location, 'cache-control': 'no-store' },
        })
        : wrote
    }
    if (req.method === 'GET' && url.searchParams.has('invite')) {
      let party = await invitation(env, {
        code: url.searchParams.get('invite'),
      })
      if (!party) return no()
      url.searchParams.delete('invite')
      url.hash = 'rsvp'
      let headers = new Headers({
        location: url.href,
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
      })
      headers.append(
        'set-cookie',
        cookie(await signed(party, env.RSVP_SESSION_KEY)),
      )
      let album = await signed(
        party,
        env.RSVP_SESSION_KEY,
        Date.now(),
        'jolly_album',
      )
      headers.append('set-cookie', cookie(album, 'jolly_album'))
      return new Response(null, { status: 303, headers })
    }
    if (path === '/rsvp') {
      if (!['GET', 'POST', 'PUT', 'DELETE'].includes(req.method)) {
        return new Response(null, { status: 405 })
      }
      if (req.method !== 'GET' && req.headers.get('origin') !== url.origin) {
        return no()
      }
      if (req.method === 'POST') {
        let sent = await input(req)
        return sent
          ? login(env, sent)
          : json({ error: 'Please send invitation details as JSON.' }, {}, 400)
      }
      if (req.method === 'DELETE') {
        let headers = new Headers({ 'cache-control': 'no-store' })
        headers.append('set-cookie', cookie(''))
        headers.append('set-cookie', cookie('', 'jolly_album'))
        return Response.json({ ok: true }, { headers })
      }
      let party = await household(
        req.headers.get('cookie'),
        env.RSVP_SESSION_KEY,
      )
      if (!party) return no()
      let rows = await guests(env, party)
      if (req.method === 'GET') return json(rows.map(publicGuest))
      let sent = await input(req)
      return sent
        ? save(env, rows, sent)
        : json({ error: 'Please send reply details as JSON.' }, {}, 400)
    }
    if (
      ['GET', 'HEAD'].includes(req.method) &&
      (files.has(path) ||
        /^\/assets\/[a-zA-Z0-9/_-]+\.(svg|jpg|png)$/.test(path))
    ) {
      return env.FILES.fetch(req)
    }
    return new Response('Not found', { status: 404 })
  },
}
