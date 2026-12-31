// A household's way in: its invitation link or an email address becomes a pass,
// a pass answers for its own household alone, and a cookie the app once signed
// is traded for a pass.
import { mint, signed } from '@yaks/graph'
import { graph } from '@yaks/graph'
import { sha256 } from '@yaks/graph/sha256'
import { appRoles, memberDoc, memberKeywords } from '@yaks/member'
import { whole } from '@yaks/query'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import doc from './vocab.json' with { type: 'json' }
import worker from './worker.js'

let vocab = loadVocab([memberDoc, doc], [memberKeywords])
let origin = 'https://wedding.example'
let secret = 'only-for-this-test'
let [app, ours, theirs, alex, sam] = Array.from({ length: 5 }, mint)

let g = graph({
  vocab,
  storage: ram(vocab),
  plugins: [appRoles({
    app,
    vocab,
    holder: ({ via }) =>
      via ? { person: null, roles: [], passes: [via] } : undefined,
  })],
})
await g.apply([
  { entity: { eid: app }, access: { mode: 'private' } },
  { entity: { eid: alex }, guest: { first_name: 'Alex', party: ours } },
  { entity: { eid: sam }, guest: { first_name: 'Sam', party: theirs } },
  {
    entity: { eid: mint() },
    invitation: {
      email: sha256('alex@example.test'),
      code: sha256('aBcD'),
      party: ours,
    },
  },
])

// The app's own door, or its visitor's, as the platform answers each.
let door = (pass?: string) => ({
  fetch: async (path: string, init?: RequestInit) => {
    let url = new URL(path, origin)
    if (url.pathname.startsWith('/pass/')) {
      let page = url.searchParams.get('page')
      return Response.json({
        link: `${origin}/_pass/${url.pathname.slice(6)}/${page}`,
      })
    }
    if (url.pathname == '/apply') {
      let { entities } = JSON.parse(String(init?.body))
      try {
        await g.apply(pass ? signed(entities, { via: pass }) : entities)
      } catch (error) {
        return Response.json({ error: String(error) }, { status: 403 })
      }
      return Response.json({ ok: true })
    }
    return Response.json(
      await g.read(
        whole(url.searchParams.get('q')!),
        pass ? { level: 'viewer', passes: [pass] } : {},
      ),
    )
  },
})
let ask = (
  path: string,
  { pass, cookie, method = 'GET', body }: {
    pass?: string
    cookie?: string
    method?: string
    body?: unknown
  } = {},
) =>
  worker.fetch(
    new Request(origin + path, {
      method,
      headers: {
        origin,
        ...(pass && { 'x-yak-passes': pass }),
        ...(cookie && { cookie }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }),
    {
      RSVP_SESSION_KEY: secret,
      APP: door(),
      STORE: door(pass),
      FILES: { fetch: () => new Response('page') },
    },
  )
let passOf = (link: string) => new URL(link).pathname.split('/')[2]
let opens = async (pass: string) =>
  (await g.read(whole(`.entity.eid=${pass} .household`)))[0].household

let invited = await ask('/?invite=aBcD')
let album = passOf(invited.headers.get('location')!)
let found = await ask('/rsvp', {
  method: 'POST',
  body: { email: ' Alex@example.test ' },
})
let replies = passOf((await found.json()).link)

test('an invitation link opens the album, and an email address the replies alone', async () => {
  equal(await opens(album), { party: ours, opens: 'album' })
  equal(await opens(replies), { party: ours, opens: 'replies' })
  equal(new URL(invited.headers.get('location')!).hash, '#rsvp')
  equal((await ask('/?invite=ABCD')).status, 403)
})

test('one household keeps one pass, however often it opens its link', async () => {
  let again = await ask('/?invite=aBcD')
  equal(passOf(again.headers.get('location')!), album)
})

test('a pass reads and answers for its own household, and nobody else', async () => {
  let rows = await (await ask('/rsvp', { pass: replies })).json()
  equal(rows.map((r: { entity: { eid: string } }) => r.entity.eid), [alex])
  let guest = { first_name: 'Alex', attending: 'true' }
  let put = (eid: string) =>
    ask('/rsvp', {
      pass: replies,
      method: 'PUT',
      body: { guests: [{ ...guest, eid }] },
    })
  equal((await put(alex)).status, 200)
  equal((await put(sam)).status, 403)
  equal((await ask('/rsvp')).status, 403)
})

let old = async (purpose: string, expires = Date.now() + 60_000) => {
  let enc = new TextEncoder()
  let safe = (s: string) =>
    btoa(s).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
  let payload = safe(JSON.stringify({
    party: ours,
    expires,
    ...(purpose != 'jolly_rsvp' && { purpose }),
  }))
  let key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  let mark = await crypto.subtle.sign('HMAC', key, enc.encode(payload))
  return `${purpose}=${payload}.${
    safe(String.fromCharCode(...new Uint8Array(mark)))
  }`
}

test('an old cookie still answers, and a page trades it for the same pass', async () => {
  for (let [name, pass] of [['jolly_album', album], ['jolly_rsvp', replies]]) {
    let cookie = await old(name)
    equal((await ask('/rsvp', { cookie })).status, 200)
    let traded = await ask('/', { cookie })
    equal(passOf(traded.headers.get('location')!), pass)
    equal(traded.headers.getSetCookie().length, 2)
  }
  let ended = await old('jolly_rsvp', 1)
  equal((await ask('/rsvp', { cookie: ended })).status, 403)
  equal((await ask('/', { cookie: ended })).status, 200)
})
