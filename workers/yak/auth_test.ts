/// <reference lib="deno.ns" />
// The auth path, end to end over the workerd stand-in (T-33813): three
// credentials verified at the kernel's edge, one vouch across the hop, and one
// `Authenticate` inside the object turning it into the `$actor` every door
// signs with.
//
// What each test pins down:
//
//   the vouch      the kernel's word becomes the actor, and the store writes
//                  down what it was told about them
//   the forgery    a bundle's own `$actor` never survives the door
//   the strip      a visitor's headers cannot ride into an object on a request
//                  the kernel forwards (door.ts `storeOf`, the /ws hop)
//   the grant      an app worker's sealed grant is admitted at the level it
//                  names, and is nothing at all once it has expired
//   the mount      @yaks/mcp over the same graph under the same seam
//
// The half not here is turning a cookie or an OAuth bearer into a person:
// that is identity.ts's `withAuth`, and identity_test.ts walks the whole OAuth
// flow through the kernel to prove a bearer resolves to the same person the cookie
// does. From there on, every credential is a vouch, which is what this file
// starts from.
import { test } from '@yaks/testing'
import { after } from '@yaks/fp'
import { assert, assertEquals } from '@std/assert'
import type { Handler } from '@yaks/api'
import { type Bundle, Refused, signed } from '@yaks/graph'
import { mcp } from '@yaks/mcp'
import { durable } from './testing.ts'
import { seal } from '@yaks/platform/seal'
import { GRANT } from '@yaks/platform/routes'
import { granted, granting, owning } from '@yaks/release/app-worker-grant'
import { Store } from './graph.ts'
import { grantEid, vouchOf } from '@yaks/member/app-authority'
import type { Who } from '@yaks/platform/caller'
import { vouched } from '@yaks/platform/caller'
import { storeOf } from './speaks.ts'

let state = () => ({
  storage: durable(),
  acceptWebSocket: () => {},
  getWebSockets: () => [],
})

let APP = 'a0000000-0000-4000-8000-000000000001'
let ADA = 'b0000000-0000-4000-8000-000000000002'
let CAKE = 'c0000000-0000-4000-8000-000000000003'
let MALLORY = 'd0000000-0000-4000-8000-000000000004'
let SECRET = 'a-probe-secret'
let STORE = 'ada/cookbook'

// The header set the kernel builds for one request to one store: what it holds
// (the app and the mode the directory says it is in) and who is asking.
let vouch = (
  who: Who,
  access?: string,
  extra: Record<string, string> = {},
): Record<string, string> => ({
  'x-store': STORE,
  'x-yak-app': APP,
  ...(access ? { 'x-yak-access': access } : {}),
  ...vouched(who),
  ...extra,
})

let post = (store: Store, path: string, body: unknown, head: HeadersInit) =>
  store.fetch(
    new Request(`http://store${path}`, {
      method: 'POST',
      headers: head,
      body: typeof body == 'string' ? body : JSON.stringify(body),
    }),
  )

let get = (store: Store, path: string, head: HeadersInit) =>
  store.fetch(new Request(`http://store${path}`, { headers: head }))

let ada: Who = { person: ADA, role: 'owner' }

// A store holding one app, deployed the way the kernel deploys one.
let cookbook = async (access?: string) => {
  let store = new Store(state())
  let head = vouch(ada, access, { 'x-yak-title': 'Ada' })
  assertEquals((await post(store, '/vocab', '{}', head)).status, 200)
  return { store, head }
}

// A reference, whichever way the door said it: the eid a write carries, or the
// `{eid, name}` a read speaks it as (graph.ts `#speak`).
let idOf = (v: unknown): string | null =>
  typeof v == 'string' ? v : (v as { eid?: string } | null)?.eid ?? null

let by = (b: Bundle) => idOf((b.created as { by?: unknown } | undefined)?.by)

test('the kernel vouched, so the batch is signed by that person', async () => {
  let { store, head } = await cookbook()
  let wrote = await post(store, '/apply', [{
    entity: { eid: CAKE },
    doc: { title: 'Lemon drizzle' },
  }], head)
  assertEquals(wrote.status, 200)
  assert((await wrote.json() as Bundle[]).some((b) => by(b) == ADA))

  // And the store wrote down what it was told about them: a person to resolve
  // a byline to, and the level the platform vouched, as a grant of its own.
  let [person] = await (await get(store, '/query?q=.person', head)).json()
  assertEquals(person.entity.eid, ADA)
  let [grant] = await (await get(store, '/query?q=.grant', head)).json()
  assertEquals(idOf(grant.grant.person), ADA)
  assertEquals(grant.grant.access, 'owner')
})

test('a delegated writer keeps its author while permission belongs to the caller', async () => {
  let { store, head } = await cookbook('private')
  let actor = crypto.randomUUID(), via = crypto.randomUUID()
  let author = vouch({ ...ada, actor, via }, 'private')
  let wrote = await post(store, '/apply', [{
    entity: { eid: CAKE },
    doc: { title: 'Written by the operator' },
  }], author)
  assertEquals(wrote.status, 200)
  let rows = await wrote.json() as Bundle[]
  let row = rows.find((b) => b.entity.eid == CAKE)!
  assertEquals(by(row), actor)
  assertEquals(idOf((row.created as { via: unknown }).via), via)
  let people = await (await get(store, '/query?q=.person', head)).json()
  assertEquals(people.map((b: Bundle) => b.entity.eid), [ADA])
  let grants = await (await get(store, '/query?q=.grant', head)).json()
  assertEquals(
    grants.map((b: Bundle) => idOf((b.grant as { person: unknown }).person)),
    [ADA],
  )
  let denied = await post(
    store,
    '/apply',
    [{
      entity: { eid: CAKE },
      doc: { title: 'A viewer cannot borrow the author’s authority' },
    }],
    vouch(
      { person: MALLORY, role: 'viewer', actor, via: crypto.randomUUID() },
      'private',
    ),
  )
  assertEquals(denied.status, 403)
  let changed = await post(store, '/apply', [{
    entity: { eid: CAKE },
    doc: { title: 'The authorized writer can continue' },
  }], author)
  assertEquals(changed.status, 200)
})

test('a caller’s x-via supplies neither an instrument nor a person', () => {
  let said = vouchOf(
    new Request('http://store/apply', {
      headers: { 'x-via': MALLORY, 'x-yak-role': 'owner', 'x-yak-title': 'me' },
    }),
  )
  assertEquals(said, { person: null, via: null, level: null, title: null })
})

test('a bundle that signs itself is signed by the door instead', async () => {
  let { store, head } = await cookbook()
  let wrote = await post(store, '/apply', [{
    entity: { eid: CAKE },
    doc: { title: 'Lemon drizzle' },
    $actor: { by: MALLORY },
  }], head)
  assertEquals(wrote.status, 200)
  let applied = await wrote.json() as Bundle[]
  assert(applied.some((b) => by(b) == ADA), 'the door signed it')
  assert(!applied.some((b) => by(b) == MALLORY), 'and the bundle did not')
})

test('a visitor cannot ride their own vouch into a store', async () => {
  let seen: Request[] = []
  let ns = {
    idFromName: (n: string) => n,
    get: () => ({
      fetch: (req: Request) => {
        seen.push(req)
        return Promise.resolve(new Response(null, { status: 204 }))
      },
    }),
  }
  // The /ws hop is the one that forwards the visitor's own request, because
  // the upgrade header rides on it. Everything only the kernel may say is
  // taken off it first.
  let forged = new Request('http://door/ws', {
    headers: {
      upgrade: 'websocket',
      'x-yak-person': MALLORY,
      'x-yak-actor': MALLORY,
      'x-yak-role': 'owner',
      'x-yak-kernel': '1',
      'x-via': MALLORY,
      'x-yak-via': MALLORY,
    },
  })
  await storeOf(ns, STORE, { eid: APP, access: 'open' })('/ws', forged, {})
  let sent = seen[0].headers
  assertEquals(sent.get('upgrade'), 'websocket')
  assertEquals(sent.get('x-yak-person'), null)
  assertEquals(sent.get('x-yak-actor'), null)
  assertEquals(sent.get('x-yak-role'), null)
  assertEquals(sent.get('x-yak-kernel'), null)
  assertEquals(sent.get('x-via'), null)
  assertEquals(sent.get('x-yak-via'), null)
  // And what the kernel itself says is on it: which store, which app, and the
  // mode the directory holds for it.
  assertEquals(sent.get('x-store'), STORE)
  assertEquals(sent.get('x-yak-app'), APP)
  assertEquals(sent.get('x-yak-access'), 'open')
})

test('a private app answers a stranger nothing, and its owner everything', async () => {
  let { store, head } = await cookbook('private')
  await post(
    store,
    '/apply',
    [{ entity: { eid: CAKE }, doc: { title: 'x' } }],
    head,
  )

  let no = await get(
    store,
    '/query?q=.doc.title=x',
    vouch({ person: null, role: null }),
  )
  assertEquals(no.status, 401)
  assertEquals((await no.json()).error, 'Unauthorized')

  // Signed in and holding nothing is a different sentence and a different
  // status: the app is somebody's, and they are the one who may grant it.
  let stranger = await get(
    store,
    '/query?q=.doc.title=x',
    vouch({ person: MALLORY, role: null }),
  )
  assertEquals(stranger.status, 403)
  assertEquals((await stranger.json()).error, 'Denied')

  assertEquals(
    (await (await get(store, '/query?q=.doc.title=x', head)).json()).length,
    1,
  )
})

test('a socket onto a private app passes the same door', async () => {
  let { store } = await cookbook('private')
  let upgrade = { upgrade: 'websocket' }
  let no = await get(
    store,
    '/ws',
    vouch({ person: null, role: null }, undefined, upgrade),
  )
  assertEquals(no.status, 401)
})

// ── The sealed grant (dispatch.ts): an app's own worker, acting as the
// visitor it is answering, for one minute.

test('a sealed grant is admitted at the level it names', async () => {
  let { store, head } = await cookbook('private')
  await post(
    store,
    '/apply',
    [{ entity: { eid: CAKE }, doc: { title: 'x' } }],
    head,
  )

  // The kernel seals who is looking; the app's worker sends it back and the
  // kernel opens it. What comes out is a `Who` like any other, so the vouch
  // the store sees is the vouch a page's own request would have made.
  let sealed = await granting(SECRET, STORE, ada)
  let who = await granted(
    new Request('http://app/api/query', { headers: { [GRANT]: sealed } }),
    SECRET,
    STORE,
  )
  assertEquals(who?.person, ADA)
  assertEquals(who?.role, 'owner')
  assert(who?.via)
  assertEquals(
    await granted(
      new Request('http://app/api/query', { headers: { [GRANT]: sealed } }),
      SECRET,
      STORE,
    ),
    who,
  )
  let read = await get(store, '/query?q=.doc.title=x', vouch(who!, 'private'))
  assertEquals(read.status, 200)
  assertEquals((await read.json()).length, 1)
})

test("the app's own grant names its visitor's browser and how it first came", async () => {
  let app = { eid: APP, slug: 'cookbook' } as Parameters<typeof owning>[2]
  let via = crypto.randomUUID()
  let arrived = 'at=2026-12-09T14%3A42%3A14.000Z&landing=%2F'
  let back = async (sealed: string) =>
    await granted(
      new Request('http://app/api/pay/checkout', {
        headers: { [GRANT]: sealed },
      }),
      SECRET,
      STORE,
    )
  let who = await back(
    await owning(SECRET, STORE, app, { person: null, via, arrived }),
  )
  assertEquals([who?.person, who?.via, who?.arrived], [APP, via, arrived])
  // A visitor whose browser said nothing yet is handed on without one.
  assertEquals(
    'arrived' in (await back(
      await owning(SECRET, STORE, app, {
        person: null,
        via,
      }),
    ) ?? {}),
    false,
  )
})

test('an expired grant is nobody, and nobody reads a private app', async () => {
  let { store, head } = await cookbook('private')
  await post(
    store,
    '/apply',
    [{ entity: { eid: CAKE }, doc: { title: 'x' } }],
    head,
  )

  // A minute ago, said in the grant's own shape (dispatch.ts `granting`).
  let stale = await seal('visit', {
    store: STORE,
    person: ADA,
    role: 'owner',
    exp: Math.floor(Date.now() / 1000) - 1,
  }, SECRET)
  let who = await granted(
    new Request('http://app/api/query', { headers: { [GRANT]: stale } }),
    SECRET,
    STORE,
  )
  assertEquals(who, null)
  // A grant for another store is the same nothing, however fresh it is.
  let elsewhere = await granting(SECRET, 'ada/notes', ada)
  assertEquals(
    await granted(
      new Request('http://app/api/query', { headers: { [GRANT]: elsewhere } }),
      SECRET,
      STORE,
    ),
    null,
  )
  // So the request the app's worker makes is an anonymous one, and a private
  // app answers it the way it answers any stranger.
  let no = await get(
    store,
    '/query?q=.doc.title=x',
    vouch({ person: null, role: null }),
  )
  assertEquals(no.status, 401)
})

// ── The app as its own actor (dispatch.ts `owning`, `env.APP`, T-34303): the
// one caller a `private` app admits without a person behind it, because on
// that path the app's own worker is the gatekeeper.

test('an app writing as itself is signed by the app, and is not a person', async () => {
  let { store, head } = await cookbook('private')
  // What the kernel vouches for an `env.APP` call: the app entity, at editor.
  let mine = vouch({ person: APP, role: 'editor' }, 'private')
  let wrote = await post(store, '/apply', [{
    entity: { eid: CAKE },
    doc: { title: 'The Okonkwos' },
  }], mine)
  assertEquals(wrote.status, 200)
  assert((await wrote.json() as Bundle[]).some((b) => by(b) == APP))

  // A private app, and the app reads it back through the same door.
  let read = await get(store, '/query?q=.doc.title="The Okonkwos"', mine)
  assertEquals(read.status, 200)
  assertEquals((await read.json()).length, 1)

  // The grant is written down — it is what @yaks/member's guard reads — and
  // the app is not called a person for it.
  let [grant] = await (await get(store, '/query?q=.grant', head)).json()
  assertEquals(idOf(grant.grant.person), APP)
  assertEquals(grant.grant.access, 'editor')
  assertEquals(
    (await (await get(store, '/query?q=.person', head)).json())
      .length,
    0,
  )
})

test('an app acting as itself still may not touch the roster', async () => {
  let { store } = await cookbook('private')
  let mine = vouch({ person: APP, role: 'editor' }, 'private')
  // An editor writes the data and never hands out keys — the app included,
  // which is what keeps `env.APP` from being a way to make the app public.
  let no = await post(store, '/apply', [{
    entity: { eid: APP },
    access: { mode: 'open' },
  }], mine)
  assertEquals(no.status, 403)
  assertEquals((await no.json()).error, 'Denied')
})

// ── The agent door: @yaks/mcp over the same graph, under the same seam.

let call = (
  door: Handler,
  name: string,
  args: unknown,
  head: HeadersInit,
) =>
  door(
    new Request('http://store/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...Object.fromEntries(new Headers(head)),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    }),
  )

test('the agent door signs with the same actor the page door does', async () => {
  let { store, head } = await cookbook()
  let door = mcp(await store.door)

  let out = await call(door, 'graph_apply', {
    bundles: [{ entity: { eid: CAKE }, doc: { title: 'Lemon drizzle' } }],
  }, { ...head, authorization: 'Bearer what-the-edge-already-checked' })
  assertEquals(out.status, 200)
  let reply = await out.json() as { result: { isError?: boolean } }
  assert(!reply.result.isError, JSON.stringify(reply))

  // The write landed under the person the kernel vouched, through a door that
  // was handed no identity of its own — only the seam.
  let [cake] = await (await get(store, `/query?q=.entity.eid=${CAKE}`, head))
    .json()
  assertEquals(by(cake), ADA)
})

test('the agent door refuses what the page door refuses', async () => {
  let { store } = await cookbook('private')
  let out = await call(
    mcp(await store.door),
    'graph_query',
    { q: '.doc' },
    vouch({ person: null, role: null }),
  )
  assertEquals(out.status, 401)
  assertEquals((await out.json()).error, 'Unauthorized')
})

test('admission learns current standing without keeping a person or grant', async () => {
  let { store, head } = await cookbook()
  let actor = await (await store.door).authenticate(
    new Request('http://store/ws', { headers: head }),
  )
  let patch = [{ entity: { eid: CAKE }, doc: { title: 'Checked cake' } }]
  let checked = await (await store.door).graph.admit(signed(patch, actor))
  assertEquals(checked.find((b) => b.entity.eid == CAKE)?.doc, patch[0].doc)
  assertEquals(await (await store.door).graph.get([CAKE, ADA]), [])
  assertEquals(await (await get(store, '/query?q=.grant', head)).json(), [])
  // The rehearsal must not leave the vouch cache believing it kept these rows.
  assertEquals((await post(store, '/apply', patch, head)).status, 200)
  assertEquals((await (await store.door).graph.get([ADA]))[0].person, {})
  assertEquals(
    (await (await get(store, '/query?q=.grant', head)).json()).length,
    1,
  )
})

test(
  'a revoked kernel standing cannot regain its stored grant through a write',
  async () => {
    let { store, head } = await cookbook('public')
    assertEquals(
      (await post(store, '/apply', [{
        entity: { eid: CAKE },
        doc: { title: 'Before revocation' },
      }], head)).status,
      200,
    )
    let revoked = vouch({ person: ADA, role: null }, 'public')
    let out = await post(store, '/apply', [{
      entity: { eid: CAKE },
      doc: { title: 'After revocation' },
    }], revoked)
    assertEquals(out.status, 403)
    let cake = (await (await store.door).graph.get([CAKE]))[0]
    assertEquals((cake.doc as { title: string }).title, 'Before revocation')
    assertEquals(
      (await (await get(store, '/query?q=.grant', head)).json())[0].grant
        .access,
      'owner',
    )
  },
  { tags: ['revoked-standing'] },
)

test(
  'admission mirrors new vouch rows for rules in both temporary and fallback transactions',
  async () => {
    for (let query of [false, true]) {
      let { store } = await cookbook('private')
      let head = vouch({ person: MALLORY, role: 'editor' }, 'private')
      let actor = await (await store.door).authenticate(
        new Request('http://store/ws', { headers: head }),
      )
      let grant = grantEid(APP, MALLORY)
      let graph = (await store.door).graph
      graph.use({
        name: 'fixture/vouched-rule',
        admission: () => true,
        hooks: {
          rules: (bundles, tx) =>
            after(
              query
                ? after(tx.read('.person'), (people) =>
                  after(tx.read('.grant'), (grants) => [...people, ...grants]))
                : tx.get([MALLORY, grant]),
              (rows) => {
                let person = rows.find((b) =>
                  b.entity.eid == MALLORY
                )
                let standing = rows.find((b) => b.entity.eid == grant)
                if (
                  !person?.person ||
                  (standing?.grant as { access?: string })?.access != 'editor'
                ) {
                  throw new Refused(
                    'the rule requires the writer’s mirrored person and grant',
                  )
                }
                return bundles
              },
            ),
        },
      })
      let patch = [{ entity: { eid: CAKE }, doc: { title: 'Vouched cake' } }]
      await graph.admit(signed(patch, actor))
      assertEquals(await graph.get([MALLORY, grant, CAKE]), [])
      assertEquals(
        (await post(store, '/apply?check=1', patch, head)).status,
        200,
      )
      assertEquals(await graph.get([MALLORY, grant, CAKE]), [])
      assertEquals((await post(store, '/apply', patch, head)).status, 200)
      assertEquals((await graph.get([MALLORY]))[0].person, {})
      assertEquals(
        ((await graph.get([grant]))[0].grant as { access: string }).access,
        'editor',
      )
    }
  },
  { tags: ['vouch-parity'] },
)

test('an app-local editor grant still admits a writer with no kernel role', async () => {
  let { store, head } = await cookbook('private')
  let local = 'e0000000-0000-4000-8000-000000000005'
  assertEquals(
    (await post(store, '/apply', [{
      entity: { eid: CAKE },
      doc: { title: 'Owner’s cake' },
    }, {
      entity: { eid: local },
      grant: { app: APP, person: MALLORY, access: 'editor' },
    }], head)).status,
    200,
  )
  let editor = vouch({ person: MALLORY, role: null }, 'private')
  assertEquals((await get(store, '/query?q=.doc', editor)).status, 200)
  assertEquals(
    (await post(store, '/apply', [{
      entity: { eid: CAKE },
      doc: { title: 'Edited cake' },
    }], editor)).status,
    200,
  )
  assertEquals(
    ((await (await store.door).graph.get([CAKE]))[0].doc as { title: string })
      .title,
    'Edited cake',
  )
})

test('a revoked kernel mirror cannot grant a private read or write', async () => {
  let { store, head } = await cookbook('private')
  assertEquals(
    (await post(store, '/apply', [{
      entity: { eid: CAKE },
      doc: { title: 'Private cake' },
    }], head)).status,
    200,
  )
  let revoked = vouch({ person: ADA, role: null }, 'private')
  assertEquals((await get(store, '/query?q=.doc', revoked)).status, 403)
  assertEquals(
    (await post(store, '/apply', [{
      entity: { eid: CAKE },
      doc: { title: 'Revoked edit' },
    }], revoked)).status,
    403,
  )
})

test('the hosted apply shortcut refuses unknown options before writes', async () => {
  let { store, head } = await cookbook()
  let extras: Record<string, string>[] = [{}, { 'x-yak-kernel': '1' }]
  for (let extra of extras) {
    let response = await post(store, '/apply?dry=1', [{
      entity: { eid: '$new' },
      doc: { title: 'Must not land' },
    }], { ...head, ...extra })
    assertEquals(response.status, 400)
    let answer = await response.json() as { message: string }
    assertEquals(answer.message, 'unknown option "dry"; options: check, stamp')
  }
  let rows = await get(store, '/query?q=.doc.title="Must not land"', head)
  assertEquals(await rows.json(), [])
})
