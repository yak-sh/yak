// A failed embedding pass must honor its retry interval, not an earlier
// crash-recovery alarm it armed before the provider answered.
import { assert, assertEquals } from '@std/assert'
import { driver } from '@yaks/durable-object'
import { retries, TABLE } from '@yaks/embedding'
import { col, eq, join, select, table } from '@yaks/sql'
import { clock, test, until } from '@yaks/testing'
import { runningBells } from '../../packages/effects/testing.ts'
import { bells } from './config.ts'
import { embedding } from './embedding-work.ts'
import type { Env } from './env.ts'
import { Store } from './graph.ts'
import { DIM } from './embedding.ts'
import { INSTALLS, state } from './testing.ts'

const headers = {
  'x-store': 'ada/embedding-alarm',
  'x-yak-role': 'owner',
  'x-yak-person': 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',
  'x-yak-app': 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb',
}
test('an embedding failure honors the store retry interval across reboot', async () => {
  let ctx = state()
  using _db = ctx.storage
  let failures = 0, up = false
  let time = clock(Date.now())
  let attempts = 1 + retries.waits.length
  let failFrom = async (count: number) => {
    await until(() => failures > count, {
      label: 'the first embedding attempt',
    })
    for (let [i, pause] of retries.waits.entries()) {
      await time.advance(pause)
      await until(() => failures > count + i + 1, {
        label: 'the next embedding attempt',
      })
    }
  }
  // A run ends in its worker, not in the alarm, by putting itself off. A store
  // that starts during one owes another, whose pauses are on this clock too.
  let ended = async () => {
    while (ctx.pending.size) await time.advance(time.pending() ? 500 : 0)
  }
  let bind = {
    CLOCK: time,
    AI: {
      gateway: () => ({
        getUrl: () => Promise.resolve('http://unused.invalid'),
      }),
      run: (_: string, input: unknown) => {
        if (up) {
          let { text } = input as { text: string[] }
          let one = Array.from({ length: DIM }, (_, i) => i == 0 ? 1 : 0)
          return Promise.resolve({ data: text.map(() => one) })
        }
        failures++
        return Promise.reject(Error('provider unavailable'))
      },
    },
  }
  // This fixture isolates embedding retry from schema movers, which may
  // legitimately own an earlier alarm after a platform deployment.
  let staffed = {
    ...bind,
    ...runningBells(Object.values(bells), () => store, (go, name) => ({
      ...embedding(bind as unknown as Env, { go, space: null, store: name }),
      ...Object.fromEntries(INSTALLS.map((e) => [e, () => {}])),
    })),
  }
  let store: Store = new Store(ctx, staffed, [])
  let post = (path: string, body: unknown) =>
    store.fetch(
      new Request(`http://store${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      }),
    )
  assertEquals((await post('/vocab', {})).status, 200)
  let began = time.now()
  // The alarm the retry waits on. One already due is delivered first, as the
  // runtime would.
  let retryAt = () =>
    until(async () => {
      let at = await ctx.storage.getAlarm()
      if (at != null && at >= began + Store.RETRY) return at
      if (at != null && at <= time.now()) {
        await ctx.storage.deleteAlarm()
        await store.alarm()
      }
      return null
    })
  // Schema setup, and the wake's work behind its answer (planner statistics
  // among it), can leave an earlier continuation alarm. Delivering that alarm
  // is outside this fixture: isolate the failed write's retry below.
  await ctx.settled()
  await ctx.storage.deleteAlarm()
  began = time.now()
  // A text the model is owed: an app's store holds none until it writes one.
  let note = [{ entity: { eid: 'note' }, doc: { title: 'A note' } }]
  assertEquals((await post('/apply', note)).status, 200)
  await store.alarm()
  await failFrom(0)
  await ended()
  // The provider rejects before the drain catches it and rearms the alarm.
  // Wait for that durable outcome, not just the attempted provider call.
  let alarm = await retryAt()
  assert(alarm >= began + Store.RETRY, `${alarm - began}ms`)
  // The embedder asked again before it gave up, and gave up once: a write
  // before the retry is due queues its text and leaves the model alone.
  assertEquals(failures, attempts)
  let more = [{ entity: { eid: 'more' }, doc: { title: 'Another note' } }]
  assertEquals((await post('/apply', more)).status, 200)
  await store.alarm()
  await ctx.settled()
  assertEquals(failures, attempts)
  await ctx.storage.deleteAlarm()
  await time.advance(Store.RETRY)
  began = time.now()
  let count = failures
  store = new Store(ctx, staffed, [])
  await store.alarm()
  await failFrom(count)
  await ended()
  alarm = await retryAt()
  assert(alarm >= began + Store.RETRY, `${alarm - began}ms`)
  // However long it was down, the texts waited: the model answering again
  // embeds every one of them.
  up = true
  await time.advance(Store.RETRY)
  await ctx.storage.deleteAlarm()
  store = new Store(ctx, staffed, [])
  await store.alarm()
  let o = (c: string) => col(c, 'o')
  let held = () =>
    driver(ctx.storage).query(select({
      cols: [o('eid')],
      from: table(TABLE, 'e'),
      joins: [join(table('entity', 'o'), eq(o('id'), col('owner', 'e')))],
    })).map((r) => r.eid)
  await until(() => ['note', 'more'].every((eid) => held().includes(eid)))
  await ctx.settled()
})
