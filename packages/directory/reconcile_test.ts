import type { Bundle } from '@yaks/graph'
import { purgeEntities } from '@yaks/graph/trash'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { equal, ok, test, throws } from '@yaks/testing'
import { directoryDerived } from './directory-derived.ts'
import { changes, closing, type Copy, replay, tallied } from './reconcile.ts'
import { stagedStore } from './restore-stores.ts'
import { vocab } from './restore_fixture_test.ts'

let AT = '2026-03-01T00:00:00.000Z', LATER = '2026-04-01T00:00:00.000Z'

let copy = (): Copy => {
  let sql = open(':memory:')
  let options = { derived: directoryDerived }
  storage(sql, vocab, options).install()
  return {
    sql,
    graph: stagedStore(sql, () => ({ vocab, options })).graph(),
  }
}
let apply = (c: Copy, rows: Bundle[]) => c.graph.apply(rows, { trusted: true })
let one = async (c: Copy, eid: string) => (await c.graph.get([eid]))[0]
let run = (eid: string, state: string): Bundle => ({
  entity: { eid },
  effect: {
    handler: 'mail_post',
    target: 'space',
    state,
    kind: 'created',
    attempts: 0,
    at: AT,
  },
})

// The rows both copies hold: the directory at its bookmark.
let atBookmark: Bundle[] = [
  { entity: { eid: 'yak' }, space: { slug: 'yak', store: 'yak' } },
  { entity: { eid: 'root' }, person: {} },
  {
    entity: { eid: 'root-seat' },
    member: { space: 'yak', person: 'root', role: 'owner' },
  },
  { entity: { eid: 'space' }, space: { slug: 'team', store: 'team' } },
  ...['ada', 'bo'].map((eid) => ({ entity: { eid }, person: {} })),
  ...['ada', 'bo'].map((person) => ({
    entity: { eid: `${person}-seat` },
    member: { space: 'space', person, role: 'editor' },
  })),
  {
    entity: { eid: 'app' },
    app: { space: 'space', slug: 'page', access: 'public', store: 'team/page' },
    doc: { title: 'Page', body: 'first words' },
  },
  {
    entity: { eid: 'grant' },
    cli_grant: { person: 'bo', id: 'one', until: LATER },
  },
  { entity: { eid: 'note' }, doc: { title: 'Private' } },
  run('letter', 'pending'),
  run('swept', 'done'),
]

let later = async () => {
  let was = copy(), now = copy()
  await apply(was, atBookmark)
  await apply(now, atBookmark)
  await apply(now, [
    { entity: { eid: 'bo-seat' }, $delete: true },
    { entity: { eid: 'ada-seat' }, member: { role: 'viewer' } },
    { entity: { eid: 'app' }, app: { access: 'private' }, doc: { body: null } },
    { entity: { eid: 'grant' }, cancelled: {} },
    { entity: { eid: 'cy' }, person: {} },
    {
      entity: { eid: 'cy-seat' },
      member: { space: 'space', person: 'cy', role: 'viewer' },
    },
    { entity: { eid: 'letter' }, effect: { state: 'done' } },
    { entity: { eid: 'brief' }, doc: { title: 'Made and deleted' } },
    // Stands after the entity it names is gone.
    { entity: { eid: 'names-brief' }, acts_for: { person: 'brief' } },
  ])
  await apply(now, [
    { entity: { eid: 'brief' }, $delete: true },
    { entity: { eid: 'note' }, $delete: true },
  ])
  await purgeEntities(now.graph, ['note'])
  await now.graph.storage.tx((tx) => tx.discard!([{ eid: 'swept' }]))
  return { was, now }
}

test('a directory put back to its bookmark takes every change made since', async () => {
  let { was, now } = await later()
  let found = await changes(was, now)
  equal(found.deleted, ['bo-seat'])
  equal(found.erased, ['note'])
  equal(found.dropped, ['swept'])
  equal(found.passed, ['brief'])
  await replay(was.graph, found)

  // Access removed since stays removed, and nothing done is owed again.
  ok((await one(was, 'bo-seat')).tombstone)
  equal(
    (await one(was, 'ada-seat')).member,
    (await one(now, 'ada-seat')).member,
  )
  equal((await one(was, 'app')).app, (await one(now, 'app')).app)
  ok((await one(was, 'grant')).cancelled)
  equal((await was.graph.read('.effect.state=pending' as never)).length, 0)
  // What was erased leaves no saved copy behind.
  equal(await was.graph.storage.trash!(['note'], { limit: 10 }), [])

  let left = tallied(await changes(was, now))
  equal(left, {
    born: 0,
    put: 0,
    deleted: 0,
    erased: 0,
    dropped: 0,
    passed: 0,
    components: {},
  })
  ok((await one(was, 'brief')).tombstone)
})

test('a replay run again changes nothing', async () => {
  let { was, now } = await later()
  let found = await changes(was, now)
  await replay(was.graph, found)
  await replay(was.graph, found)
  let left = tallied(await changes(was, now))
  equal([left.put, left.deleted, left.erased, left.dropped], [0, 0, 0, 0])
  ok((await one(was, 'bo-seat')).tombstone)
})

test('two copies of one moment differ in nothing', async () => {
  let was = copy(), now = copy()
  await apply(was, atBookmark)
  await apply(now, atBookmark)
  let { put } = await changes(was, now)
  // Each copy was stamped by its own clock.
  equal(
    put.flatMap((b) => Object.keys(b)).filter((k) =>
      !['entity', 'created', 'updated'].includes(k)
    ),
    [],
  )
})

test('a directory whose latest changes cannot be read lets nobody in but the verified', async () => {
  let was = copy()
  await apply(was, atBookmark)
  let { changes: closed, held } = await closing(was, [
    'ada-seat',
    'root-seat',
  ])
  await replay(was.graph, closed)
  ok(!(await one(was, 'ada-seat')).tombstone)
  ok((await one(was, 'bo-seat')).tombstone)
  ok((await one(was, 'grant')).cancelled)
  equal(((await one(was, 'app')).app as { access: string }).access, 'private')
  // Verified later, a seat goes back as it was.
  await was.graph.apply(held.filter((b) => b.entity.eid == 'bo-seat'), {
    trusted: true,
    replica: true,
    stamp: false,
  })
  equal(
    ((await one(was, 'bo-seat')).member as { role: string }).role,
    'editor',
  )
})

test('a closed directory never leaves the platform to whoever signs in next', async () => {
  let was = copy()
  await apply(was, [
    ...atBookmark,
    {
      entity: { eid: 'admin' },
      person: {},
      email: { address: 'admin@bot.yak.sh' },
    },
    {
      entity: { eid: 'admin-seat' },
      member: { space: 'yak', person: 'admin', role: 'owner' },
    },
  ])
  // No seat, one elsewhere, or the admin's alone leaves it unclaimed.
  for (let verified of [[], ['ada-seat'], ['admin-seat']]) {
    await throws(() => closing(was, verified), 'given the platform')
  }
  await closing(was, ['admin-seat', 'root-seat'])
})
