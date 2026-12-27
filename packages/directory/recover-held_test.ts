// The held directory copied, put back and reconciled through the one door a held
// Worker answers, over object storage in memory.
import { memoryBucket } from '@yaks/blob/memory'
import { driver } from '@yaks/durable-object/sql'
import type { Bundle } from '@yaks/graph'
import { PLATFORM_OBJECT } from '@yaks/platform/hosted-children'
import { storage } from '@yaks/sqlite'
import { keyed } from '@yaks/sqlite/beside'
import { requirements } from '@yaks/sqlite/meta'
import { open } from '@yaks/sqlite/db'
import { equal, ok, test, throws } from '@yaks/testing'
import { compose, type Deferred } from '@yaks/workerd/compose'
import { type Checkpoint, durable } from '../durable-object/testing.ts'
import { directoryDerived } from './directory-derived.ts'
import { beforeDirectory, restoreHold } from './object-backup.ts'
import { RECOVER_METHOD } from './object-hosts.ts'
import { RESTORE_PATH, restoreDoor } from './restore-door.ts'
import { heldDoor, type Plan, recoverHeld } from './recover-held.ts'
import { stagedStore } from './restore-stores.ts'
import { vocab } from './restore_fixture_test.ts'
import { RECONCILED } from './unreconciled.ts'

let AT = '2026-03-01T00:00:00.000Z', LATER = '2036-04-01T00:00:00.000Z'
let words = () => ({ vocab, options: { derived: directoryDerived } })
let effect = (eid: string, state: string): Bundle => ({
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
let seat = (person: string, role: string): Bundle => ({
  entity: { eid: `${person}-seat` },
  member: { space: 'space', person, role },
})

let held = async () => {
  let store = durable(), next: Checkpoint | undefined
  let points = new Map<string, Checkpoint>(), damaged = false
  let bucket = memoryBucket()
  let point = (name: string) => points.set(name, store.checkpoint())
  let ctx = () => {
    let mine = Object.assign(store, {
      getCurrentBookmark: () => {
        if (damaged) return Promise.reject(new Error('disk image is malformed'))
        point('from')
        return Promise.resolve('from')
      },
      getBookmarkForTime: () => Promise.resolve('point'),
      onNextSessionRestoreBookmark: (name: string) => {
        next = points.get(name)
        return Promise.resolve('undo')
      },
    })
    return {
      storage: mine,
      abort(this: { storage?: unknown } | undefined) {
        // The runtime refuses its own method called unbound.
        if (this?.storage != mine) throw new TypeError('Illegal invocation')
        if (!next) return
        store = next()
        next = undefined
        damaged = false
        state = ctx()
      },
    }
  }
  let state = ctx()
  let started = 0
  let Store: Deferred = {
    base: Object,
    before: beforeDirectory(() => Promise.resolve(words)),
    methods: ['fetch', RECOVER_METHOD],
    load: () => {
      started++
      return Promise.reject(new Error('the graph will not start'))
    },
  }
  let yak = compose({ plugins: ['yak'] }, {
    yak: { hold: restoreHold, classes: { Store } },
  })
  let env: Record<string, unknown> = {
    RESTORE: 'on',
    RESTORE_KEY: 'key',
    BLOBS: bucket.bucket,
    MODEL_RECEIPTS: bucket.bucket,
  }
  env.STORE = {
    idFromName: (name: string) => name,
    get: (name: unknown) => {
      equal(name, PLATFORM_OBJECT)
      return new yak.classes.Store(state, env)
    },
  }
  let go =
    ((url: URL, init?: RequestInit) =>
      yak.default.fetch(new Request(url, init), env)) as typeof fetch
  storage(driver(store), vocab, words().options).install()
  keyed(driver(store), 'yak_kv').raise()
  keyed(driver(store), 'yak_kv').set(
    'regional-route-leases',
    JSON.stringify({ epoch: 3, until: { weur: 5 } }),
  )
  let graph = () => stagedStore(driver(store), words).graph()
  let apply = (rows: Bundle[]) => graph().apply(rows, { trusted: true })
  await apply([
    { entity: { eid: 'space' }, space: { slug: 'team', store: 'team' } },
    { entity: { eid: 'yak' }, space: { slug: 'yak', store: 'yak' } },
    { entity: { eid: 'root' }, person: {} },
    {
      entity: { eid: 'root-seat' },
      member: { space: 'yak', person: 'root', role: 'owner' },
    },
    ...['ada', 'bo'].map((eid) => ({ entity: { eid }, person: {} })),
    seat('ada', 'owner'),
    seat('bo', 'editor'),
    {
      entity: { eid: 'app' },
      app: { space: 'space', slug: 'page', access: 'public', store: 't/p' },
    },
    {
      entity: { eid: 'grant' },
      cli_grant: { person: 'bo', id: 'one', until: LATER },
    },
    effect('letter', 'pending'),
  ])
  keyed(driver(store), 'yak_kv').set('fitted', 'an older build')
  point('point')
  await apply([
    { entity: { eid: 'bo-seat' }, $delete: true },
    { entity: { eid: 'grant' }, cancelled: {} },
    { entity: { eid: 'letter' }, effect: { state: 'done' } },
    { entity: { eid: 'cy' }, person: {} },
    seat('cy', 'viewer'),
  ])
  return {
    go,
    apply,
    point,
    bucket,
    started: () => started,
    pointer: () =>
      JSON.parse(
        new TextDecoder().decode(
          bucket.held.get('.store-rewinds/yak/platform')!,
        ),
      ),
    damage: () => void (damaged = true),
    one: async (eid: string) => (await graph().get([eid]))[0],
    marked: () => requirements(driver(store)).includes(RECONCILED),
    kv: (key: string) => keyed(driver(store), 'yak_kv').get(key),
    recover: (more: {
      key?: string
      agree?: boolean
      seen?: Plan[]
      later?: string
      unread?: Parameters<typeof recoverHeld>[0]['unread']
    } = {}) =>
      recoverHeld({
        door: heldDoor({
          origin: 'https://held.test',
          key: more.key ?? 'key',
          fetch: go,
        }),
        words,
        open: () => open(':memory:'),
        bookmark: 'point',
        later: more.later,
        unread: more.unread,
        agree: (plan) => {
          more.seen?.push(plan)
          return Promise.resolve(more.agree ?? true)
        },
        // The restart is asked for a moment after the answer.
        wait: () => new Promise((turn) => setTimeout(turn, 110)),
      }),
  }
}

test('a held directory goes back to its bookmark and keeps every change since', async () => {
  let h = await held()
  await throws(() => h.recover({ key: 'another' }), '403')
  let done = (await h.recover())!
  equal(done.from, 'from')
  equal([done.changes.deleted, done.held, done.owed], [1, [], []])
  ok((await h.one('bo-seat')).tombstone)
  ok((await h.one('grant')).cancelled)
  equal(((await h.one('letter')).effect as { state: string }).state, 'done')
  ok((await h.one('cy-seat')).member)
  // Its graph was never started, and copies fill at an epoch past any given.
  equal(h.started(), 0)
  ok(JSON.parse(h.kv('regional-route-leases')!).epoch > 1_000_000)
  // The next start takes a fence above every revision given out.
  equal(h.pointer().closed, undefined)
  equal(h.marked(), false)
})

test('a directory that cannot be read lets nobody in on what it last said', async () => {
  let h = await held()
  h.point('readable')
  // Written after the last readable moment, so nothing can tell of it.
  await h.apply([{ entity: { eid: 'cy-seat' }, $delete: true }])
  await h.apply([effect('invoice', 'pending')])
  h.point('readable-late')
  h.damage()
  let done = (await h.recover({
    unread: { readable: 'readable-late', verified: ['ada-seat', 'root-seat'] },
  }))!
  ok((await h.one('ada-seat')).member)
  // A seat made since the bookmark never comes back, so it has no tombstone.
  for (let eid of ['bo-seat', 'cy-seat']) ok(!(await h.one(eid))?.member)
  equal(((await h.one('app')).app as { access: string }).access, 'private')
  // What was owed is left for a person to check, not run again.
  equal(done.owed.map(({ eid }) => eid), ['invoice'])
  equal(((await h.one('invoice')).effect as { state: string }).state, 'failed')
  equal(h.started(), 0)
})

test('a seat removed after the last readable moment stays closed', async () => {
  let h = await held()
  h.point('readable')
  await h.apply([{ entity: { eid: 'cy-seat' }, $delete: true }])
  h.damage()
  let done = (await h.recover({
    unread: { readable: 'readable', verified: ['root-seat'] },
  }))!
  ok(!(await h.one('cy-seat'))?.member)
  ok(done.held.some((b) => b.entity.eid == 'cy-seat'))
})

test('declining leaves the directory at its bookmark', async () => {
  let h = await held(), seen: Plan[] = []
  equal(await h.recover({ agree: false, seen }), undefined)
  equal(seen[0].changes.deleted, 1)
  ok(!(await h.one('bo-seat')).tombstone)
  // Bo's seat stands again, so lifting the hold now must open nothing.
  equal(h.pointer().closed, true)
  // The file says so too, for a start that never reads the bucket, and an older
  // build's own fit is gone, so it asks what the file requires.
  equal([h.marked(), h.kv('fitted')], [true, null])
})

test('a run after one cut off takes the later file by its bookmark, never the file as it stands', async () => {
  let h = await held()
  h.point('later')
  equal(await h.recover({ agree: false }), undefined)
  await throws(() => h.recover(), 'already put back')
  ok(!(await h.one('bo-seat')).tombstone)
  equal((await h.recover({ later: 'later' }))!.from, 'later')
  ok((await h.one('bo-seat')).tombstone)
  ok((await h.one('cy-seat')).member)
})

test('a deploy that resets the held directory costs its reads a resend, and is told of a rewind', async () => {
  for (let op of ['bookmark', 'copy', 'rewind', 'land', 'finish']) {
    let calls = 0
    let env = {
      RESTORE_KEY: 'key',
      STORE: {
        idFromName: (name: string) => name,
        get: () => ({
          [RECOVER_METHOD]: () =>
            ++calls > 1
              ? Promise.resolve(Response.json({ op }))
              : Promise.reject(
                Object.assign(
                  new Error(
                    'Durable Object reset because its code was updated.',
                  ),
                  { retryable: true, durableObjectReset: true },
                ),
              ),
        }),
      },
    }
    let ask = () =>
      restoreDoor(
        env,
        new Request(`https://held.test${RESTORE_PATH}directory`, {
          method: 'POST',
          headers: { authorization: 'Bearer key' },
          body: JSON.stringify({ op }),
        }),
      )
    let reads = op == 'bookmark' || op == 'copy'
    if (reads) equal(await (await ask()).json(), { op })
    else await throws(ask, 'code was updated')
    equal(calls, reads ? 2 : 1)
  }
})
