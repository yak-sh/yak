import { archetypeDoc, archetypes } from '@yaks/archetype'
import { type Bundle, graph, mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { storage } from '@yaks/sqlite'
import { seed, stepping } from '@yaks/sqlite/testing'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab, pick } from '@yaks/vocab'
import { directoryIndex } from './directory-index.ts'
import { directoryHoldsMove } from './directory-index-move.ts'
import { directoryDoc, referralDoc } from './directory-vocab.ts'
import { platformDoc } from '@yaks/platform/vocab'
import { pageLine } from '@yaks/platform/directory-route'
import { ADMIN, DEMO, NUMBERS } from '@yaks/platform/bots'

let words = loadVocab([
  archetypeDoc,
  {
    $defs: {
      person: { component: true, type: 'object' },
      entity: { component: true, properties: { num: { type: 'number' } } },
      phone: { component: true, properties: { number: { type: 'string' } } },
    },
  },
  pick(platformDoc, ['app', 'space']),
  pick(referralDoc, ['referral']),
  pick(directoryDoc, [
    'directory_order',
    'email',
    'former',
    'holds',
    'member',
    'newcomer',
    'test',
  ]),
  {
    $defs: {
      used: { component: true, properties: { at: { type: 'string' } } },
      trashed: { component: true, type: 'object' },
      signed_in: { component: true, properties: { at: { type: 'string' } } },
    },
  },
])

let fixture = () => {
  let { driver, steps } = stepping()
  let store = storage(driver, words, { number: true, counts: 'eager' })
  store.install()
  let g = graph({
    vocab: words,
    storage: store,
    plugins: [archetypes(), directoryIndex()],
  })
  return { g, store, steps }
}
let { g } = fixture()
let [space, app, seat, guest, owner, otherSeat] = Array.from(
  { length: 6 },
  mint,
)
let at = '2026-11-27T00:00:00Z'
await g.apply([
  { entity: { eid: space }, space: { slug: 'lab' } },
  { entity: { eid: guest }, person: {}, newcomer: { client: 'agent' } },
  { entity: { eid: owner }, person: {}, email: { address: ADMIN } },
  { entity: { eid: app }, app: { space, slug: 'notes' }, used: { at } },
  { entity: { eid: seat }, member: { space, person: guest, role: 'owner' } },
  {
    entity: { eid: otherSeat },
    member: { space, person: owner, role: 'viewer' },
  },
], { trusted: true })

test('a space and app follow its seats; a browser sign-in clears an inferred test mark', async () => {
  let marked = async () =>
    new Set(
      (await g.read(line`.entity.eid=${[space, app, guest, owner]}&.test`)).map(
        (r) => r.entity.eid,
      ),
    )
  equal(await marked(), new Set([guest]))
  await g.apply([{ entity: { eid: otherSeat }, $delete: true }], {
    trusted: true,
  })
  equal(await marked(), new Set([guest, space, app]))
  await g.apply([{
    entity: { eid: guest },
    newcomer: null,
    email: { address: 'guest@example.com' },
  }], { trusted: true })
  equal(await marked(), new Set())
  await g.apply([{ entity: { eid: seat }, $delete: true }], { trusted: true })
  equal(await marked(), new Set())
  let [row] = await g.get([guest], ['directory_order'])
  equal(row.directory_order, { kind: 'person', visible_kind: 'person' })
})

test('a space keeps how many apps it has outside the trash', async () => {
  let other = mint(), more = mint()
  let apps = async () =>
    (await g.get([space, other], ['holds'])).map((r) => r.holds)
  let write = (...rows: Bundle[]) => g.apply(rows, { trusted: true })
  await write({ entity: { eid: other }, space: { slug: 'shop' } })
  equal(await apps(), [{ apps: 1 }, { apps: 0 }])
  await write({ entity: { eid: more }, app: { space, slug: 'cart' } })
  equal(await apps(), [{ apps: 2 }, { apps: 0 }])
  await write({ entity: { eid: more }, trashed: {} })
  equal(await apps(), [{ apps: 1 }, { apps: 0 }])
  await write({ entity: { eid: more }, trashed: null })
  equal(await apps(), [{ apps: 2 }, { apps: 0 }])
  await write({ entity: { eid: more }, app: { space: other } })
  equal(await apps(), [{ apps: 1 }, { apps: 1 }])
  await write({ entity: { eid: more }, $delete: true })
  equal(await apps(), [{ apps: 1 }, { apps: 0 }])
})

test('the mover counts a space the index kept before it kept holds', async () => {
  let old = fixture()
  let [lab, notes, cart] = Array.from({ length: 3 }, mint)
  seed(old.store, [
    { entity: { eid: lab }, space: { slug: 'lab' } },
    { entity: { eid: notes }, app: { space: lab, slug: 'notes' } },
    { entity: { eid: cart }, app: { space: lab, slug: 'cart' }, trashed: {} },
  ])
  let found = await old.g.read(directoryHoldsMove.find)
  equal(found.map((r) => r.entity.eid), [lab])
  await old.g.apply(found.flatMap(directoryHoldsMove.move), { trusted: true })
  equal((await old.g.get([lab], ['holds']))[0].holds, { apps: 1 })
  equal(await old.g.read(directoryHoldsMove.find), [])
})

test("a use marks a space's apps and owners in the pass that marks the space", async () => {
  let { g, store } = fixture()
  let [lab, notes, probe, chair] = Array.from({ length: 4 }, mint)
  let at = '2026-11-27T12:00:00Z'
  seed(store, [
    { entity: { eid: lab }, space: { slug: 'lab' } },
    { entity: { eid: notes }, app: { space: lab, slug: 'notes' } },
    { entity: { eid: probe }, person: {}, test: {} },
    {
      entity: { eid: chair },
      member: { space: lab, person: probe, role: 'owner' },
    },
  ])
  await g.apply([{ entity: { eid: notes }, used: { at } }], { trusted: true })
  let rows = await g.get([lab, notes, probe], ['test', 'directory_order'])
  equal(rows.map((r) => [r.test, r.directory_order]), [
    [{ inferred: true }, { kind: 'space', at }],
    [{ inferred: true }, { kind: 'app', at }],
    [{}, { kind: 'person', at }],
  ])
})

let activity = (size: number) => {
  let { g, store, steps } = fixture()
  let [lab, shop, notes, chair, probe] = Array.from({ length: 5 }, mint)
  let first = '2026-11-27T12:00:00Z', earlier = '2026-11-26T00:00:00Z'
  let order = (kind: string, at: string) => ({ kind, visible_kind: kind, at })
  seed(store, [
    {
      entity: { eid: lab },
      space: { slug: 'lab' },
      holds: { apps: size + 1 },
      directory_order: order('space', first),
    },
    {
      entity: { eid: shop },
      space: { slug: 'shop' },
      holds: { apps: 0 },
      used: { at: earlier },
      directory_order: order('space', earlier),
    },
    {
      entity: { eid: notes },
      app: { space: lab, slug: 'notes' },
      used: { at: first },
      directory_order: order('app', first),
    },
    {
      entity: { eid: chair },
      member: { space: lab, person: probe, role: 'owner' },
    },
    {
      entity: { eid: probe },
      person: {},
      directory_order: order('person', first),
    },
    ...Array.from({ length: size }, (_, i) => ({
      entity: { eid: mint() },
      app: { space: lab, slug: `sibling-${i}` },
      used: { at: earlier },
      directory_order: order('app', earlier),
    })),
  ])
  let write = (...rows: Bundle[]) => g.apply(rows, { trusted: true })
  let listing = () => g.get([lab, notes, probe], ['directory_order', 'holds'])
  return { g, shop, notes, probe, write, listing, steps, earlier, order }
}

let emailLookup = (size: number) => {
  let { store, steps } = fixture()
  let account = mint()
  seed(store, [
    { entity: { eid: account }, person: {}, email: { address: ADMIN } },
    { entity: { eid: mint() }, email: { address: ADMIN } },
    ...Array.from({ length: size }, (_, i) => ({
      entity: { eid: mint() },
      person: {},
      email: { address: `test-${i}@example.invalid` },
    })),
  ])
  let q = line`.person&.email.address=${ADMIN}`
  store.rows(q)
  return () => {
    let before = steps()
    let rows = store.rows(q)
    equal(rows.map((r) => r.eid), [account])
    return steps() - before
  }
}

let fewPeople = emailLookup(20), manyPeople = emailLookup(500)

test('directory email lookup costs the matching address as people grow', () => {
  let few = fewPeople(), many = manyPeople()
  ok(many < few * 2, `${few} -> ${many} steps`)
})

let small = activity(1), large = activity(160)
let newer = '2026-11-28T12:00:00Z'
test('app activity advances its space and owner without reading sibling apps', async () => {
  let use = async (f: typeof small) => {
    let start = f.steps()
    await f.write(
      { entity: { eid: f.notes }, used: { at: newer } },
      { entity: { eid: f.probe }, signed_in: { at: f.earlier } },
    )
    return f.steps() - start
  }
  let few = await use(small), many = await use(large)
  ok(many < few + 500, `${few} steps with one sibling, ${many} with 160`)
  let rows = await large.listing()
  equal(rows.map((r) => r.directory_order), [
    large.order('space', newer),
    large.order('app', newer),
    large.order('person', newer),
  ])
  equal(rows[0].holds, { apps: 161 })
})

let correction = activity(1)
test('retracting the latest app use restores the maximum of the remaining sources', async () => {
  let { write, notes, listing, earlier, order } = correction
  await write({ entity: { eid: notes }, used: null })
  equal((await listing()).map((r) => r.directory_order), [
    order('space', earlier),
    { kind: 'app', visible_kind: 'app' },
    order('person', earlier),
  ])
})

let mixed = activity(1)
test('a move and use in one write refresh both spaces and the former owner', async () => {
  let { g, write, notes, shop, listing, earlier, order } = mixed
  await write(
    { entity: { eid: notes }, app: { space: shop }, used: { at: newer } },
  )
  let rows = await listing()
  equal(rows.map((r) => r.directory_order), [
    order('space', earlier),
    order('app', newer),
    order('person', earlier),
  ])
  let [destination] = await g.get([shop], ['holds', 'directory_order'])
  equal([rows[0].holds, destination.holds], [{ apps: 1 }, { apps: 1 }])
  equal(destination.directory_order, order('space', newer))
})

let users: Bundle[] = [
  ADMIN,
  DEMO,
  'test@bot.yak.sh',
  'fixture@nowhere.invalid',
]
  .map((address) => ({
    entity: { eid: mint() },
    person: {},
    email: { address },
  }))
let phone = {
  entity: { eid: mint() },
  person: {},
  phone: { number: [...NUMBERS][0] },
}
let explicit = { entity: { eid: mint() }, person: {}, test: {} }
let browser = {
  entity: { eid: mint() },
  person: {},
  newcomer: { client: 'browser' },
}
let old = { entity: { eid: mint() }, person: {}, newcomer: {} }
let accounts = [...users, phone, explicit, browser, old]
await g.apply(accounts, { trusted: true })

test('fleet addresses and numbers get the mark, with admin, demo and browsers excluded', async () => {
  let found = await g.read(
    line`.entity.eid=${accounts.map((b) => b.entity.eid)}&.test`,
  )
  equal(
    new Set(found.map((r) => r.entity.eid)),
    new Set(
      [...users.slice(2), phone, explicit].map((r) => r.entity.eid),
    ),
  )
})

let sparse = fixture()
let rows: Bundle[] = Array.from({ length: 2400 }, (_, i) => {
  let visible = i < 70
  return {
    entity: { eid: mint(), num: i + 1 },
    app: { slug: `app-${i}` },
    directory_order: {
      kind: 'app',
      visible_kind: visible ? 'app' : null,
      at: visible && i < 10 ? null : new Date(100000 * i).toISOString(),
    },
    ...visible ? {} : { test: {} },
  }
})
seed(sparse.store, rows)
let newest = rows.slice(0, 70).toReversed()

test('unfiltered counts and sparse listings read their buckets and indexed pages', () => {
  let start = sparse.steps()
  let count = sparse.store.rows('.app&!test&.count')
  equal(count, [{ value: '', n: 70 }])
  ok(sparse.steps() - start < 250)
  let listing = (after?: string) =>
    sparse.store.rows(
      after
        ? line`.directory_order.visible_kind=app&.order=-directory_order.at&.limit=51&.after=${after}`
        : line`.directory_order.visible_kind=app&.order=-directory_order.at&.limit=51`,
    )
  start = sparse.steps()
  let first = listing()
  equal(first.map((r) => r.eid), newest.slice(0, 51).map((r) => r.entity.eid))
  let next = listing(String(first[49].eid))
  equal(next.map((r) => r.eid), newest.slice(50).map((r) => r.entity.eid))
  ok(sparse.steps() - start < 5000, `${sparse.steps() - start} VM steps`)
})

// A space of three apps, and `binned` more in the trash, each of which left
// its address for `former.slug` (erase.ts `trash`).
let trashOf = (binned: number) => {
  let { store, steps } = fixture()
  let lab = mint(), slugs = new Map<string, string>()
  let app = (slug: string, trashed = false) => {
    let eid = mint()
    slugs.set(eid, slug)
    return {
      entity: { eid },
      app: { space: lab, slug: trashed ? null : slug },
      ...trashed ? { trashed: {}, former: { slug } } : {},
    }
  }
  seed(store, [
    { entity: { eid: lab }, space: { slug: 'lab' } },
    ...['notes', 'cart', 'shop'].map((slug) => app(slug)),
    app('old', true),
    ...Array.from({ length: binned }, (_, i) => app(`gone-${i}`, true)),
  ])
  return (app: string | null, every: boolean | 'live') => {
    let q = String(pageLine('lab', app, every))
    store.rows(q)
    let before = steps()
    let rows = store.rows(q).flatMap((r) => slugs.get(String(r.eid)) ?? [])
    return { rows: rows.toSorted(), steps: steps() - before }
  }
}
let fewBinned = trashOf(10), manyBinned = trashOf(400)

test("a page of a space's apps out of the trash, or of one beside them, reads none of its trash", () => {
  for (
    let [app, every, rows] of [
      [null, 'live', ['cart', 'notes', 'shop']],
      ['notes', true, ['cart', 'notes', 'shop']],
      ['old', true, ['cart', 'notes', 'old', 'shop']],
    ] as const
  ) {
    let few = fewBinned(app, every), many = manyBinned(app, every)
    equal([few.rows, many.rows], [[...rows], [...rows]])
    ok(many.steps < few.steps + 200, `${few.steps} -> ${many.steps} steps`)
  }
})
