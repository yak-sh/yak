// What a store owes when its alarm is lost. No live object or store is contacted.
import { assertEquals } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { line } from '@yaks/query'
import { clock, test } from '@yaks/testing'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { within } from '@yaks/workerd/defects'
import { takingBells } from '../../packages/effects/testing.ts'
import { bells } from './config.ts'
import { Store } from './graph.ts'
import { meta, storeOf } from './speaks.ts'
import { INSTALLS, platform, state } from './testing.ts'

const headers = {
  'x-store': 'ada/lost',
  'x-yak-access': 'private',
  'x-yak-role': 'owner',
  'x-yak-person': 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',
  'x-yak-app': 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb',
  'x-yak-kernel': '1',
}

let open = (ctx: ReturnType<typeof state>, now: () => number) => {
  let store: Store = new Store(
    ctx,
    takingBells(Object.values(bells), () => store, INSTALLS),
    [],
    { now },
  )
  return store
}

let send = (store: Store, body: unknown) =>
  store.fetch(
    new Request('http://store/apply', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    }),
  )

// The runtime commits what a turn wrote as the next turn begins (workerd
// actor-sqlite.c++ `startImplicitTxnImpl`), the alarm with it.
test('a write that owes work sets the alarm in the turn it commits', async () => {
  let ctx = state(), now = Date.now()
  let store = open(ctx, () => now)
  assertEquals((await send(store, [])).status, 200)
  await ctx.settled()
  for (
    let row of [
      { wake: { at: new Date(now + 60_000).toISOString() } },
      {
        effect: {
          handler: 'call_ready',
          kind: 'matched',
          comp: 'call',
          state: 'pending',
        },
      },
    ]
  ) {
    await ctx.storage.deleteAlarm()
    let word = Object.keys(row)[0]
    let seen: (number | null)[] = []
    let turned: Promise<void>[] = []
    let run = ctx.storage.transactionSync
    let count = () =>
      Number([...ctx.storage.sql.exec('select count(*) n from entity')][0].n)
    let had = count()
    ctx.storage.transactionSync = ((body: () => unknown) => {
      let out = run.call(ctx.storage, body)
      if (count() > had && !turned.length) {
        turned.push(
          new Promise((done) =>
            setTimeout(async () => {
              seen.push(await ctx.storage.getAlarm())
              done()
            }, 0)
          ),
        )
      }
      return out
    }) as typeof run
    assertEquals(
      (await send(store, [{ entity: { eid: crypto.randomUUID() }, ...row }]))
        .status,
      200,
    )
    await Promise.all(turned)
    ctx.storage.transactionSync = run
    assertEquals([word, seen.length, seen[0] != null], [word, 1, true])
    await ctx.settled()
  }
})

test('a store opened with a wake overdue and no alarm fires it', async () => {
  let ctx = state(), now = Date.now(), eid = crypto.randomUUID()
  let store = open(ctx, () => now)
  let at = new Date(now + 60_000).toISOString()
  assertEquals(
    (await send(store, [{ entity: { eid }, wake: { at } }])).status,
    200,
  )
  await ctx.settled()
  await ctx.storage.deleteAlarm()
  now += 120_000
  store = open(ctx, () => now)
  await store.fetch(new Request('http://store/query?q=.wake', { headers }))
  await ctx.settled()
  assertEquals(await ctx.storage.getAlarm() != null, true)
})

test('a store nobody opens does the work it owes after losing its alarm, and says so', async () => {
  let start = Date.parse('2026-09-07T09:10:00Z'), time = clock(start)
  let reports: Bundle[] = []
  let ERRORS = {
    send: (sample: Bundle[]) => (reports.push(...sample), Promise.resolve()),
  }
  // The runtime enters every object inside an invocation, which is what a
  // report is filed through; the platform keeps the one it is made in.
  let p = within(
    { ERRORS },
    {},
    () => platform('lost alarm', { CLOCK: time, ERRORS }),
  )
  let space = crypto.randomUUID(), app = crypto.randomUUID()
  await meta(p.env).apply([
    {
      entity: { eid: space },
      doc: { title: 'ada' },
      space: { slug: 'ada', store: 'ada' },
    },
    {
      entity: { eid: app },
      doc: { title: 'lost' },
      app: { slug: 'lost', space, store: 'ada/lost' },
    },
  ], KERNEL)
  let door = metaOf(storeOf(p.env.STORE, 'ada/lost'))
  let kernel = { ...KERNEL, 'x-yak-app': app, 'x-yak-access': 'private' }
  let wake = crypto.randomUUID(), run = crypto.randomUUID()
  let at = new Date(start + 60_000).toISOString()
  await door.apply([
    { entity: { eid: wake }, wake: { at } },
    {
      entity: { eid: run },
      effect: {
        handler: 'call_ready',
        kind: 'matched',
        comp: 'call',
        target: crypto.randomUUID(),
        state: 'pending',
        next: at,
      },
    },
  ], kernel)
  await p.settled()
  let said = async () =>
    ((await meta(p.env).query(line`.entity.eid=${app}&?store_alarm`))[0]
      .store_alarm as { at?: string } | undefined)?.at
  // The first write armed it at once, and a time told stands until it is asked.
  let told = await said()
  assertEquals(told != null && told <= at, true)
  // The seeded schedule stands by the wall clock; this one by the test's.
  let [check] = await meta(p.env).query(line`.sweep.kind=${'alarms'}&.wake`)
  await meta(p.env).apply([{
    entity: { eid: check.entity.eid },
    wake: { at: new Date(start + 50 * 60_000).toISOString() },
  }], KERNEL)
  let ctx = p.states.get('ada/lost')!
  await ctx.storage.deleteAlarm()
  p.evict('ada/lost')
  // Past the hour: only the directory's own alarm rings.
  await time.advance(55 * 60_000)
  await p.settled()
  let lost = reports.filter((r) =>
    (r.error as { tags?: { request?: string } } | undefined)?.tags?.request ==
      'lost alarm'
  )
  assertEquals(lost.length, 1)
  let rows = await door.query(line`.entity.eid=${[wake, run]}&?fired&?effect`, {
    trusted: true,
  })
  assertEquals(rows.map((r) => [r.entity.eid, !!r.fired, !!r.effect]), [
    [wake, true, false],
  ])
})
