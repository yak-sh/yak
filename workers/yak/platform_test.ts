/// <reference lib="deno.ns" />
// The directory on the packages, end to end (T-33814): the meta space's store
// is the same Store class every app runs on, woken at the name `yak/platform`
// and so speaking the platform's own vocabulary — spaces, apps, members,
// hostnames, deploys, sign-ins, meters — instead of an app's `vocab.json`.
//
// Everything here goes through the code that runs in production: the directory
// part's own door (`over`), its typed client, signin.ts's whole code life,
// unseen.ts's `noted`, and erase's tombstone. Nothing is stubbed between the
// caller and the rows — the vocabulary is loaded, the tables and the platform's
// uniques are planted, the batch goes through @yaks/graph's apply(), and the
// answer comes back out of @yaks/sql's compiled read.
//
// What this proves is what the DO export flip turned on (T-33808): every listed
// caller speaks the graph's own wire, `meta` is `metaOf` over the platform's
// door, and the fleet-shaped object they used to reach is gone (T-33807).
import { KIND } from '@yaks/durable-object/kind'
import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import type { Wire } from '@yaks/durable-object'
import { durable } from './testing.ts'
import { ADMIN } from '@yaks/platform/bots'
import { directory, META, over, storeName } from './directory.ts'
import { Store } from './graph.ts'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { minted } from '@yaks/store/page-wire'
import { mint, personOf, spend } from '@yaks/identity/signin'
import { doorOf } from '@yaks/store/door'
import { DIRECTORY, PLATFORM_STORE } from '@yaks/platform/names'

let state = (name = PLATFORM_STORE) => {
  let live: Wire[] = []
  return {
    storage: durable(name),
    live,
    acceptWebSocket: (ws: Wire) => void live.push(ws),
    getWebSockets: () => live,
  }
}

// One directory: a Store object at the platform's own address, the graph wire
// over it, and the part's door and typed client on top of that.
let platform = () => {
  let store = new Store(state())
  let door = doorOf((req) => Promise.resolve(store.fetch(req)), DIRECTORY)
  let at = metaOf(door)
  return { at, dir: directory({ fetch: over(at) }) }
}

let SECRET = 'a probe secret'
let DANA = 'dana@yaks.app'

// The person the kernel vouches for on a write.
let as = (person: string) => ({
  'x-yak-person': person,
  'x-yak-role': 'owner',
})

// A space and an app in it, written the way space_new and app_new write them.
let space = async (
  dir: ReturnType<typeof platform>['dir'],
  person: string,
  slug: string,
) => {
  await dir.apply({
    entities: [
      { entity: { eid: person }, person: {} },
      {
        entity: { eid: '$space' },
        doc: { title: slug },
        space: { slug, store: slug },
      },
      {
        entity: { eid: '$seat' },
        member: { space: '$space', person, role: 'owner' },
      },
    ],
  }, as(person))
  return (await dir.space(slug))!
}

test('a space and an app are seeded, minted, and read back', async () => {
  let { dir } = platform()
  let ada = crypto.randomUUID()
  let s = await space(dir, ada, 'ada')
  assertEquals(s.slug, 'ada')
  assertEquals(s.title, 'ada')
  // The first write seeded the meta space itself, so the directory can
  // describe its own store.
  assert(await dir.space(META.space))

  await dir.apply({
    entities: [{
      entity: { eid: '$app' },
      doc: { title: 'Cookbook' },
      app: {
        slug: 'cookbook',
        space: s.eid,
        version: 0,
        access: 'public',
        store: 'ada/cookbook.aaa111',
      },
      former: { slug: 'cookbook' },
    }],
  }, as(ada))

  let app = (await dir.app(s, 'cookbook'))!
  assertEquals(app.slug, 'cookbook')
  assertEquals(app.space, s.eid)
  assertEquals(app.access, 'public')
  assertEquals(app.title, 'Cookbook')
  // The store is named by the app's own handle, which no rename moves.
  assertEquals(storeName(s, app), 'ada/cookbook.aaa111')
  // And `former` is the address history, in the space's own namespace.
  assertEquals(app.slugs, ['cookbook'])
  assertEquals((await dir.apps(s)).map((a) => a.slug), ['cookbook'])
  // The roster reads back with the platform's own three seats.
  assertEquals(await dir.role(s, ada), 'owner')
  assertEquals(await dir.members(s), [ada])
  assertEquals((await dir.owners(s)).length, 1)
})

test('the slug a space is taken by is taken once', async () => {
  let { dir } = platform()
  let one = crypto.randomUUID()
  await space(dir, one, 'ada')
  let two = crypto.randomUUID()
  let no = await space(dir, two, 'ada').then(() => null, (e) => e as Error)
  assert(no, 'a second space at the same slug was admitted')
})

test('a hostname resolves to the app it serves and the space it is in', async () => {
  let { at, dir } = platform()
  let ada = crypto.randomUUID()
  let s = await space(dir, ada, 'ada')
  let app = minted(
    await at.apply([{
      entity: { eid: '$app' },
      doc: { title: 'Cookbook' },
      app: {
        slug: 'cookbook',
        space: s.eid,
        version: 0,
        access: 'public',
        store: 'ada/cookbook.aaa111',
      },
      former: { slug: 'cookbook' },
    }], as(ada)),
  ).$app

  assertEquals(await dir.serves('recipes.example.com'), null)
  await dir.apply({
    entities: [{
      entity: { eid: crypto.randomUUID() },
      hostname: {
        name: 'recipes.example.com',
        serves: app,
        stage: 'pending',
        at: new Date().toISOString(),
      },
    }],
  }, as(ada))

  let served = (await dir.serves('recipes.example.com'))!
  assertEquals(served.app!.eid, app)
  assertEquals(served.space.slug, 'ada')
  assertEquals(served.host.stage, 'pending')
  assertEquals((await dir.hosts(s)).map((h) => h.name), [
    'recipes.example.com',
  ])
})

test('a sign-in code is minted, spent once, and gone', async () => {
  let { at } = platform()
  let code = await mint(at, SECRET, DANA)
  assert(code)
  // The row is server-stamped through and through, so the ordinary door would
  // refuse it — only the kernel's writes it, and the store keeps a mac and
  // never the digits.
  let [row] = await at.query(line`.signin.email=${DANA}`)
  assert(row.signin)
  assertEquals((row.signin as { code: string }).code == code, false)

  assertEquals(await spend(at, SECRET, DANA, '000000'), null)
  assertEquals(
    (await spend(at, SECRET, DANA, code))?.person,
    await personOf(at, DANA),
  )
  // Signing in ends the address's whole story.
  assertEquals((await at.query(line`.signin.email=${DANA}`)).length, 0)
})

test('a person is found by their address, or minted at it', async () => {
  let { at } = platform()
  let one = await personOf(at, DANA)
  assertEquals(await personOf(at, DANA), one)
  let named = await personOf(at, 'ana@yaks.app', 'Ana')
  let [row] = await at.query(line`.entity.eid=${named}`)
  assertEquals((row.doc as { title: string }).title, 'Ana')
  assertEquals((row.email as { address: string }).address, 'ana@yaks.app')
})

// A sign-in settles a new person's space behind its answer while the page it
// sent them to asks for it (identity.ts `landed`): one space between them.
test('a person asking for their own space twice at once gets one', async () => {
  let { at, dir } = platform()
  let dana = await personOf(at, DANA)
  let [one, two] = await Promise.all([dir.own(dana), dir.own(dana)])
  assertEquals([one.eid, one.slug], [two.eid, 'dana'])
  assertEquals((await dir.seats(dana)).length, 1)
})

// The platform's own admin (D-35373). It is seeded — a fresh kernel has one
// before anybody signs in — and a store holding half of it is completed rather
// than left: production was seeded long before the admin existed, and on a
// kernel where the admin signs in first, `personOf` mints its person straight
// at the store and never a seat.
let planted = async (before: Bundle[]) => {
  let p = platform()
  // Written around the door, so nothing is seeded by putting them there.
  if (before.length) await p.at.apply(before)
  await p.dir.apply({
    entities: [{
      entity: { eid: '$s' },
      doc: { title: 'x' },
      space: { slug: 'x', store: 'x' },
    }],
  })
  let admin = await p.dir.personAt(ADMIN)
  assert(admin, 'no admin person')
  let yak = (await p.dir.space(META.space))!
  // One of each, however much of it was there before.
  assertEquals((await p.at.query(line`.email.address=${ADMIN}`)).length, 1)
  assertEquals((await p.at.query(line`.member.space=${yak.eid}`)).length, 1)
  assertEquals(await p.dir.role(yak, admin), 'owner')
  return { ...p, admin, yak }
}

test('the platform seeds an admin person, and completes a half-seeded store', async () => {
  // Nothing yet: the space, its app, the admin and the seat all arrive at once.
  await planted([])
  // The store as production has it: seeded before the admin existed.
  await planted([
    {
      entity: { eid: '$space' },
      doc: { title: META.space },
      space: { slug: META.space, store: META.space },
    },
  ])
  // And the admin's own sign-in, ahead of the first directory write.
  let { at } = await planted([
    { entity: { eid: '$who' }, person: {}, email: { address: ADMIN } },
  ])
  // The sign-in door asks for the person at that address and is answered the
  // seeded row, so a session at the admin's address is the admin.
  assertEquals(
    await personOf(at, ADMIN),
    ((await at.query(line`.email.address=${ADMIN}`))[0].entity as {
      eid: string
    })
      .eid,
  )
})

// Why the seat is worth having: a write made by the admin's session carries
// the admin in `created.by`, so an agent's platform act reads as the admin and
// never as the owner (M-31958).
test('a write the admin makes is the admin’s', async () => {
  let { at, admin } = await planted([])
  await at.apply([{ entity: { eid: '$e' }, doc: { title: 'note' } }], {
    'x-yak-person': admin,
    'x-yak-role': 'owner',
  })
  let [row] = await at.query('.doc.title=note&.created')
  assertEquals((row.created as { by: string }).by, admin)
})

// The seat the seed writes is the platform's own, so it is not somebody
// holding the platform: the first person to sign in still owns the meta space
// (identity.ts), and after them it is theirs.
test('the admin’s seat does not make the meta space somebody’s', async () => {
  let { dir, yak } = await planted([])
  assertEquals(await dir.memberless(yak), true)
  let ada = crypto.randomUUID()
  await dir.apply({
    entities: [
      { entity: { eid: ada }, person: {} },
      {
        entity: { eid: '$seat' },
        member: { space: yak.eid, person: ada, role: 'owner' },
      },
    ],
  })
  assertEquals(await dir.memberless(yak), false)
})

test('first-member admission sees a seat written around the directory cache', async () => {
  let { at, yak } = await planted([])
  let dir = directory({ fetch: over(at) })
  assertEquals(await dir.memberless(yak), true)
  // Sign-in writes the first owner's seat straight to the meta store. That
  // does not invalidate the directory cache, but the next sign-in must see it.
  let person = crypto.randomUUID()
  await at.apply([
    { entity: { eid: person }, person: {} },
    {
      entity: { eid: '$seat' },
      member: { space: yak.eid, person, role: 'owner' },
    },
  ], KERNEL)
  assertEquals(await dir.memberless(yak), false)
})

test("the meter and the plan are the platform's word, not a person's", async () => {
  let { at, dir } = platform()
  let ada = crypto.randomUUID()
  let s = await space(dir, ada, 'ada')
  let month = '2026-09'
  await at.apply([{
    entity: { eid: s.eid },
    meter: {
      month,
      requests: 12,
      rows_read: 3,
      rows_written: 4,
      bytes: 900,
      at: new Date().toISOString(),
    },
    plan: { tier: 'free' },
  }], KERNEL)
  let seen = (await dir.space('ada'))!
  assertEquals(seen.meter?.month, month)
  assertEquals(seen.meter?.requests, 12)
  assertEquals(seen.tier, 'free')
  // A person cannot lift their own ceiling: naming a server-owned property
  // refuses the entire patch.
  await assertRejects(
    () =>
      at.apply([{
        entity: { eid: s.eid },
        doc: { title: 'Forged upgrade' },
        plan: { tier: 'plus' },
      }], as(ada)),
    Error,
    'plan.tier is server-owned',
  )
  assertEquals((await dir.space('ada'))!.tier, 'free')
  assertEquals((await dir.space('ada'))!.title, seen.title)
  // And the space that pays as a customer is found by it.
  await at.apply([{
    entity: { eid: s.eid },
    plan: { customer: 'cus_1', subscription: 'sub_1', status: 'active' },
  }], KERNEL)
  assertEquals((await dir.payer('cus_1'))!.slug, 'ada')
})

test('erasing a space buries everything that named it', async () => {
  let { at, dir } = platform()
  let ada = crypto.randomUUID()
  let s = await space(dir, ada, 'ada')
  let app = minted(
    await at.apply([{
      entity: { eid: '$app' },
      doc: { title: 'Cookbook' },
      app: {
        slug: 'cookbook',
        space: s.eid,
        version: 0,
        access: 'public',
        store: 'ada/cookbook.aaa111',
      },
      former: { slug: 'cookbook' },
    }], as(ada)),
  ).$app
  await at.apply([
    {
      entity: { eid: '$host' },
      hostname: {
        name: 'recipes.example.com',
        space: s.eid,
        serves: app,
        stage: 'active',
        at: new Date().toISOString(),
      },
    },
    {
      entity: { eid: '$deploy' },
      deploy: { app, version: 1, files: '{}', worker: '' },
    },
  ], as(ada))
  assertEquals((await at.query('.app')).length, 2) // ada's, and the platform's

  // The space's tombstone erase.ts writes. Death cascades in the store to
  // every app, deploy, hostname and membership the space holds.
  await dir.apply({
    entities: [{ entity: { eid: s.eid }, tombstone: {} }],
  }, as(ada))

  assertEquals(await dir.space('ada'), null)
  assertEquals((await at.query(line`.app.space=${s.eid}`)).length, 0)
  assertEquals((await at.query(line`.deploy.app=${app}`)).length, 0)
  assertEquals((await at.query('.hostname')).length, 0)
  assertEquals((await at.query(line`.member.space=${s.eid}`)).length, 0)
  // The slug is free for somebody else to take.
  let other = crypto.randomUUID()
  assertEquals((await space(dir, other, 'ada')).slug, 'ada')
})

test('the directory speaks the platform, and not one app word', async () => {
  let store = new Store(state())
  let asked = (q: string) =>
    store.fetch(
      new Request(`http://store/query?q=${encodeURIComponent(q)}`, {
        headers: { 'x-store': PLATFORM_STORE, [KIND]: 'directory', ...KERNEL },
      }),
    )
  // @yaks/member's document is not loaded here: the platform declares the two
  // rungs of its own ladder — `member`, with three seats instead of two, and
  // `grant`, one app rather than a space (T-37615) — and the kernel is the
  // directory's guard. An app's own mode is a word on its `app` row, so
  // `access` is a word the directory has no use for.
  let access = await asked('.access')
  assertEquals(access.status, 400, await access.text())
  for (
    let name of [
      'space',
      'app',
      'former',
      'member',
      'grant',
      'email',
      'hostname',
      'deploy',
      'published',
      'installed',
      'plan',
      'meter',
      'notified',
      'signin',
      'report',
      'exception',
    ]
  ) {
    let read = await asked(`.${name}`)
    assertEquals([name, read.status], [name, 200], await read.text())
  }
  // And the uniques the directory's races are decided by.
  let { dir } = platform()
  let ada = crypto.randomUUID(), bo = crypto.randomUUID()
  await space(dir, ada, 'ada')
  await assertRejects(() => space(dir, bo, 'ada'))
})

// The one bundle the app half writes to its own store today, proving the
// header that picks a vocabulary picks the other one when the name is an app's.
test('a store that is not the directory is still an app', async () => {
  let store = new Store(state('ada/cookbook'))
  let eid = crypto.randomUUID()
  let no = await store.fetch(
    new Request('http://store/apply', {
      method: 'POST',
      headers: { 'x-store': 'ada/cookbook' },
      body: JSON.stringify(
        [{ entity: { eid }, space: { slug: 'ada', store: 'ada' } }],
      ),
    }),
  )
  // `space` is not a word an app's store has, and an app's store says where a
  // word of its own would come from rather than dropping it (graph.ts
  // `teach`).
  assertEquals(no.status, 400)
  let why = (await no.json()).message as string
  assertEquals(why.startsWith('unknown component: space'), true)
  assertEquals(why.includes('vocab.json'), true)
  let read = await (await store.fetch(
    new Request(`http://store/query?q=.entity.eid=${eid}`, {
      headers: { 'x-store': 'ada/cookbook' },
    }),
  )).json() as Bundle[]
  assertEquals(read.length, 0)
})
