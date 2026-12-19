import { graph } from '@yaks/graph'
import { mint } from '@yaks/graph/mint'
import { sha256 } from '@yaks/graph/sha256'
import { ram } from '@yaks/ram'
import { whole } from '@yaks/query'
import { equal, match, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import doc from './vocab.json' with { type: 'json' }
import type { Row } from './rsvp.ts'
import { household } from './session.ts'
import worker, { type Env } from './worker.ts'

let vocab = loadVocab(doc)
let origin = 'https://jeff.yaks.app'
let key = 'only-for-the-test-fixture'
let code = 'aBcD1234'

let fixture = async () => {
  let g = graph({ vocab, storage: ram(vocab) })
  let first = mint()
  let second = mint()
  let eids = [0, 1].map(() => [mint(), mint(), mint()])
  await g.apply([
    ...[first, second].flatMap((party, i) =>
      [false, true, false].map((child, j) => ({
        entity: { eid: eids[i][j] },
        guest: {
          first_name: ['Alex', 'Sam', 'Casey'][j],
          last_name: 'Guest',
          child,
          party,
          order: i * 10 + j,
        },
        rsvp: {
          ...(j < 2 && { attending: j === 0 }),
          dietary: 'No peanuts',
          ...(child && { kids_meal: 'Pasta' }),
        },
        legacy: { table: 'people', id: i * 10 + j, data: 'never returned' },
      }))
    ),
    {
      entity: { eid: mint() },
      invitation: {
        email: sha256('alex@example.test'),
        code: sha256(code),
        party: first,
      },
    },
  ])
  let writes = 0
  let reads = 0
  let env: Env = {
    RSVP_SESSION_KEY: key,
    FILES: { fetch: () => new Response('wedding page') },
    APP: {
      fetch: async (path, init) => {
        if (path === '/apply') {
          writes++
          await g.apply(JSON.parse(String(init?.body)).entities)
          return Response.json({ bundles: [] })
        }
        reads++
        let q = new URL('https://app.test' + path).searchParams.get('q')!
        return Response.json(await g.read(whole(q)))
      },
    },
  }
  let ask = (
    path = '/rsvp',
    method = 'GET',
    body?: unknown,
    cookie?: string | null,
    extra: Record<string, string> = {},
  ) =>
    worker.fetch(
      new Request(origin + '/jolly-wedding' + path, {
        method,
        headers: {
          origin,
          'x-yak-app': 'jolly-wedding',
          ...(body instanceof URLSearchParams
            ? {}
            : { 'content-type': 'application/json' }),
          ...(cookie && { cookie }),
          ...extra,
        },
        ...(body !== undefined && {
          body: typeof body === 'string' || body instanceof URLSearchParams
            ? body
            : JSON.stringify(body),
        }),
      }),
      env,
    )
  let login = () => ask('/rsvp', 'POST', { email: '  Alex@EXAMPLE.TEST ' })
  let party = async (eid: string) =>
    (await g.read('.guest&?rsvp .order=guest.order') as unknown as Row[])
      .filter((r) => eids[eid === first ? 0 : 1].includes(r.entity.eid))
  return {
    g,
    env,
    first,
    second,
    eids,
    ask,
    login,
    party,
    writes: () => writes,
    reads: () => reads,
  }
}

test('email and original case-sensitive invite keys establish one private household', async () => {
  let f = await fixture()
  let response = await f.login()
  equal(response.status, 200)
  let set = response.headers.get('set-cookie')!
  match(set, /HttpOnly; Secure; SameSite=Lax; Max-Age=2592000/)
  equal(
    await household.read(
      new Request(origin, { headers: { cookie: set } }),
      key,
    ),
    f.first,
  )
  let guests = await response.json()
  equal(guests.length, 3)
  equal(guests.map((r: Row) => r.rsvp!.attending), [true, false, null])
  equal(guests[1].rsvp!.kids_meal, 'Pasta')
  ok(
    guests.every((r: Row) =>
      !(r as Record<string, unknown>).legacy && !r.guest.party && !r.guest.order
    ),
  )
  let linked = await f.ask('/?invite=' + code)
  equal(linked.status, 303)
  equal(linked.headers.get('location'), origin + '/jolly-wedding/#rsvp')
  equal(linked.headers.get('referrer-policy'), 'no-referrer')
  equal((await f.ask('/?invite=' + code.toUpperCase())).status, 403)
  equal(
    (await f.ask('/rsvp', 'POST', { email: 'unknown@example.test' })).status,
    403,
  )
})

test('missing, forged and expired sessions read no household; raw files stay private', async () => {
  let f = await fixture()
  let token = async (header: Promise<string>) => (await header).split(';')[0]
  let forged = await token(household.issue(f.second, 'wrong-key'))
  let expired = await token(household.issue(f.first, key, 0))
  for (
    let cookie of [
      undefined,
      'jolly_rsvp=broken',
      forged,
      expired,
    ]
  ) {
    let answer = await f.ask('/rsvp', 'GET', undefined, cookie)
    equal(answer.status, 403)
    equal(answer.headers.get('cache-control'), 'no-store')
  }
  equal(f.reads(), 0)
  for (
    let path of [
      '/worker.js',
      '/session.js',
      '/vocab.json',
      '/legacy-form.js',
      '/backup.json',
      '/api/query?.guest',
    ]
  ) equal((await f.ask(path)).status, 404)
  for (
    let path of [
      '/',
      '/app.js',
      '/rsvp-client.js',
      '/style.css',
      '/assets/save-the-date.jpg',
    ]
  ) equal((await f.ask(path)).status, 200)
})

test('signing out clears the cookie', async () => {
  let f = await fixture()
  let out = await f.ask('/rsvp', 'DELETE')
  equal(await out.json(), { ok: true })
  match(out.headers.get('set-cookie'), /^jolly_rsvp=; .*Max-Age=0$/)
  equal((await f.ask('/rsvp', 'PATCH')).status, 405)
})

test('saving writes only members of the authenticated household with nullable replies', async () => {
  let f = await fixture()
  let login = await f.login()
  let cookie = login.headers.get('set-cookie')
  let guests = await login.json()
  let sent = guests.map((r: Row) => ({
    eid: r.entity.eid,
    first_name: r.guest.first_name,
    last_name: 'Updated',
    attending: r.rsvp!.attending === null ? null : String(r.rsvp!.attending),
    kids_meal: 'Pasta',
    dietary_restrictions: 'No nuts',
  }))
  let saved = await f.ask('/rsvp', 'PUT', { guests: sent }, cookie)
  equal(saved.status, 200)
  equal((await saved.json()).map((r: Row) => r.rsvp!.attending), [
    true,
    false,
    null,
  ])
  let mine = await f.party(f.first)
  equal(mine.map((r) => r.guest.last_name), [
    'Updated',
    'Updated',
    'Updated',
  ])
  equal(mine.map((r) => r.rsvp!.kids_meal ?? null), [
    null,
    'Pasta',
    null,
  ])
  ok(
    (await f.party(f.second)).every((r) => r.guest.last_name === 'Guest'),
  )
  let cross = structuredClone(sent)
  cross[0].eid = f.eids[1][0]
  equal((await f.ask('/rsvp', 'PUT', { guests: cross }, cookie)).status, 403)
  cross = structuredClone(sent)
  cross[1].eid = cross[0].eid
  equal((await f.ask('/rsvp', 'PUT', { guests: cross }, cookie)).status, 403)
  equal(f.writes(), 1)
  equal(
    (await f.ask('/rsvp', 'PUT', { guests: sent }, cookie, {
      origin: 'https://elsewhere.test',
    })).status,
    403,
  )
})

test('legacy root login and nested Rails reply forms keep working', async () => {
  let f = await fixture()
  let login = await f.ask(
    '/',
    'POST',
    new URLSearchParams({ 'login[email]': 'Alex@example.test' }),
  )
  equal(login.status, 303)
  equal(login.headers.get('location'), '/jolly-wedding/#rsvp')
  let fields = new URLSearchParams({ _method: 'put' })
  for (let j of [0, 1, 2]) {
    for (
      let [name, value] of Object.entries({
        id: String(j),
        first_name: 'Alex',
        last_name: 'Changed',
        'reply_attributes][id': '99',
        'reply_attributes][attending': j === 2 ? '' : String(j === 0),
        'reply_attributes][kids_meal': 'Pasta',
      })
    ) {
      if (value !== '') {
        fields.set(`account[related_attributes][${j}][${name}]`, value)
      }
    }
  }
  let saved = await f.ask('/', 'POST', fields, login.headers.get('set-cookie'))
  equal(saved.status, 303)
  let mine = await f.party(f.first)
  equal(mine.map((r) => r.rsvp!.attending ?? null), [
    true,
    false,
    null,
  ])
  ok(mine.every((r) => r.guest.last_name === 'Changed'))
})

test('invalid JSON and invalid editable values produce input errors without a write', async () => {
  let f = await fixture()
  equal((await f.ask('/rsvp', 'POST', '{')).status, 400)
  equal((await f.ask('/', 'POST', '{}')).status, 400)
  let login = await f.login()
  let cookie = login.headers.get('set-cookie')
  let guests = (await login.json()).map((r: Row) => ({
    eid: r.entity.eid,
    first_name: '',
    last_name: '',
  }))
  equal(
    (await f.ask('/rsvp', 'PUT', { guests: [null, null, null] }, cookie))
      .status,
    403,
  )
  let refused = await f.ask('/rsvp', 'PUT', { guests }, cookie)
  equal(refused.status, 400)
  match(await refused.json(), { error: /first name/ })
  equal(f.writes(), 0)
})
