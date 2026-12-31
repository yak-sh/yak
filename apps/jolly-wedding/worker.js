import { household, invitation, linkFor, read, write } from './household.js'
import { mailLink, mayAsk } from './link-mail.js'
import { dropOld } from './old-cookie.js'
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
    { error: 'Open your invitation link to see your RSVP.' },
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

let guests = (door, party) =>
  read(door, guestFilter(party) + ' .order=guest.order .limit=1000')

let moved = (location) =>
  new Response(null, {
    status: 303,
    headers: {
      location,
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    },
  })

// The same answer for every address (link-mail.js).
async function askLink(req, env, ctx, email) {
  if (!await mayAsk(req, env)) {
    return json(
      {
        error: 'You’ve asked for a link many times today. Try again tomorrow.',
      },
      {},
      429,
    )
  }
  ctx.waitUntil(mailLink(env, email.trim().toLowerCase()))
  return json({ sent: true })
}

async function save(door, rows, sent) {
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
  let wrote = await write(door, patches)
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
  async fetch(req, env, ctx) {
    let url = new URL(req.url)
    let mount = req.headers.get('x-yak-mount') ||
      (req.headers.get('x-yak-app')
        ? '/' + req.headers.get('x-yak-app') + '/'
        : '/')
    let path = url.pathname.startsWith(mount)
      ? '/' + url.pathname.slice(mount.length)
      : url.pathname
    let page = path === '/' || path === '/index.html' ||
      /^\/photos\/(?:mine\/?|view\/[0-9a-f-]{36}\/?)?$/.test(path)
    if (
      page && req.method === 'GET' && !url.searchParams.has('invite') &&
      /\bjolly_(?:rsvp|album)=/.test(req.headers.get('cookie') || '')
    ) {
      let who = await household(req, env)
      // A cookie from an address typed before links were mailed is never traded:
      // it answers for the replies until it expires.
      if (who?.old && who.album) {
        let link = await linkFor(env, who.album, path.slice(1))
        link.search = url.search
        let answer = moved(link.href)
        dropOld(answer.headers)
        return answer
      }
    }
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
        let email = fields.get('login[email]')
        if (typeof email !== 'string') return no()
        let asked = await askLink(req, env, ctx, email)
        return asked.ok ? moved(mount + '?asked#rsvp') : asked
      }
      let who = await household(req, env)
      if (!who) return no()
      let rows = await guests(who.door, who.party)
      let wrote = await save(who.door, rows, {
        guests: legacyGuests(fields, rows),
      })
      return wrote.ok
        ? new Response(null, {
          status: 303,
          headers: { location, 'cache-control': 'no-store' },
        })
        : wrote
    }
    if (req.method === 'GET' && url.searchParams.has('invite')) {
      let found = await invitation(env, 'code', url.searchParams.get('invite'))
      if (!found) return no()
      url.searchParams.delete('invite')
      let link = await linkFor(env, found.invitation.party)
      link.search = url.search
      link.hash = 'rsvp'
      return moved(link.href)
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
        if (typeof sent?.email !== 'string') {
          return json(
            { error: 'Please send invitation details as JSON.' },
            {},
            400,
          )
        }
        return askLink(req, env, ctx, sent.email)
      }
      if (req.method === 'DELETE') {
        let headers = new Headers({ 'cache-control': 'no-store' })
        dropOld(headers)
        // The page lets go of each pass at the platform's own door.
        let passes = (req.headers.get('x-yak-passes') || '').split(',')
          .filter(Boolean)
        return Response.json({ passes }, { headers })
      }
      let who = await household(req, env)
      if (!who) return no()
      let rows = await guests(who.door, who.party)
      if (req.method === 'GET') return json(rows.map(publicGuest))
      let sent = await input(req)
      return sent
        ? save(who.door, rows, sent)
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
