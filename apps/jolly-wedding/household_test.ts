// A household's way in: its invitation link becomes a pass, a typed address is
// mailed that link and told nothing, a pass answers for its own household alone,
// and the cookies the app once signed still work.
import { mint, signed } from '@yaks/graph'
import { graph } from '@yaks/graph'
import { sha256 } from '@yaks/graph/sha256'
import { docs as mailDocs } from '@yaks/mail/vocab'
import { appRoles, memberDoc, memberKeywords } from '@yaks/member'
import { whole } from '@yaks/query'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import doc from './vocab.json' with { type: 'json' }
import worker from './worker.js'

let vocab = loadVocab([
  memberDoc,
  ...mailDocs,
  {
    $defs: {
      doc: {
        component: true,
        type: 'object',
        properties: { title: { type: 'string' }, body: { type: 'string' } },
      },
    },
  },
  doc,
], [memberKeywords])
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
        let status = /has moved since/.test(String(error)) ? 409 : 403
        return Response.json({ error: String(error) }, { status })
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
let behind: Promise<unknown>[] = []
let ask = (
  path: string,
  { pass, cookie, browser, method = 'GET', body }: {
    pass?: string
    cookie?: string
    browser?: string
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
        ...(browser && { 'x-yak-via': browser }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }),
    {
      RSVP_SESSION_KEY: secret,
      APP: door(),
      STORE: door(pass),
      FILES: { fetch: () => new Response('page') },
    },
    { waitUntil: (work: Promise<unknown>) => void behind.push(work) },
  )
let passOf = (link: string) => new URL(link).pathname.split('/')[2]
let party = async (pass: string) =>
  (await g.read(whole(`.entity.eid=${pass} .household`)))[0].household

let invited = await ask('/?invite=aBcD')
let pass = passOf(invited.headers.get('location')!)

// The letters sent so far, once the work behind each answer is done.
let letters = async () => {
  await Promise.all(behind)
  return await g.read(whole('.deliver ?doc'))
}
let type = async (email: string, browser: string = mint()) => {
  let res = await ask('/rsvp', { method: 'POST', body: { email }, browser })
  return [res.status, await res.text(), [...res.headers]]
}

test('an invitation link opens its household', async () => {
  equal(await party(pass), { party: ours })
  equal(new URL(invited.headers.get('location')!).hash, '#rsvp')
  equal((await ask('/?invite=ABCD')).status, 403)
})

test('a typed address is mailed the link, and the page learns nothing', async () => {
  let listed = await type(' Alex@example.test ')
  equal(await type('stranger@example.test'), listed)
  equal(listed[1], '{"sent":true}')
  let [letter, ...more] = await letters()
  equal(more, [])
  let [to] = await g.read(
    whole(`.entity.eid=${(letter.deliver as { to: string }).to} .email`),
  )
  equal((to.email as { address: string }).address, 'alex@example.test')
  let link = /\((https:[^)]+)\)/.exec((letter.doc as { body: string }).body)![1]
  equal(passOf(link), pass)
})

test('an address is mailed three times a day, and answered the same after', async () => {
  let said = await type('alex@example.test')
  for (let i = 0; i < 4; i++) {
    equal(await type('alex@example.test'), said)
    await letters()
  }
  equal((await letters()).length, 3)
})

test('a browser asks ten times a day, whatever it types', async () => {
  let browser = mint()
  for (let i = 0; i < 10; i++) {
    equal((await type(`nobody${i}@example.test`, browser))[0], 200)
  }
  equal((await type('nobody@example.test', browser))[0], 429)
  equal((await type('alex@example.test', browser))[0], 429)
  equal((await type('nobody@example.test'))[0], 200)
})

test('one household keeps one pass, however often it opens its link', async () => {
  let again = await ask('/?invite=aBcD')
  equal(passOf(again.headers.get('location')!), pass)
})

test('a pass reads and answers for its own household, and nobody else', async () => {
  let rows = await (await ask('/rsvp', { pass })).json()
  equal(rows.map((r: { entity: { eid: string } }) => r.entity.eid), [alex])
  let guest = { first_name: 'Alex', attending: 'true' }
  let put = (eid: string) =>
    ask('/rsvp', {
      pass,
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

test('an old invitation cookie is traded for the pass', async () => {
  let cookie = await old('jolly_album')
  equal((await ask('/rsvp', { cookie })).status, 200)
  let traded = await ask('/', { cookie })
  equal(passOf(traded.headers.get('location')!), pass)
  equal(traded.headers.getSetCookie().length, 2)
})

test('an old cookie from a typed address keeps the replies until it ends, and no more', async () => {
  let cookie = await old('jolly_rsvp')
  equal((await ask('/rsvp', { cookie })).status, 200)
  equal((await ask('/', { cookie })).status, 200)
  let photos = await worker.fetch(
    new Request(origin + '/photos/catalog', {
      headers: { cookie, 'x-yak-person': mint() },
    }),
    { RSVP_SESSION_KEY: secret, APP: door(), STORE: door() },
  )
  equal(photos.status, 403)
  let ended = await old('jolly_rsvp', 1)
  equal((await ask('/rsvp', { cookie: ended })).status, 403)
})
