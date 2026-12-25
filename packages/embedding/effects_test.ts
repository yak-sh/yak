// A store's owed texts embedded by a host that reaches them over its door.
import type { Attempt } from '@yaks/effects'
import { clock, equal, test } from '@yaks/testing'
import { queueDoor, queueOver } from './door.ts'
import { effects } from './effects.ts'
import { type Embedder, Refused, Unanswered, Withheld } from './embedder.ts'
import { fields } from './fields.ts'
import { type Outage, OVERDUE, Overdue } from './outage.ts'
import { left, watch } from './owed.ts'
import { queueOf } from './queue.ts'
import { RETRY } from './sleeper.ts'
import { embedder, shelf, shop } from './testing.ts'

let rig = async (embed: Embedder['embed']) => {
  let db = shelf(), text = fields(shop), time = clock()
  await watch(db, text)
  let outage: Outage | null = null
  let queue = queueOf({
    texts: () => ({ statements: db, fields: text }),
    outage: { get: () => outage, set: (o) => outage = o },
  })
  let door = queueDoor(() => queue)
  let reports: unknown[] = [], waits: number[] = []
  let { embed_texts: run } = effects(null, {
    queue: queueOver((path, init) =>
      door[path](new Request(`http://store${path}`, init))
    ),
    model: () => ({ ...embedder, embed }),
    report: (error) => reports.push(error),
    log: () => {},
    clock: time,
  })
  let attempt = {
    defer: (ms: number) => Promise.resolve(void waits.push(ms)),
  } as unknown as Attempt
  return {
    db,
    time,
    reports,
    waits,
    outage: () => outage,
    run: () => run({} as never, {} as never, (b) => b, attempt),
  }
}

test('a run embeds every owed text once, and one refused keeps no vector', async () => {
  let asks = 0
  let r = await rig((text) => {
    if (!asks++) throw new Refused('too odd')
    return embedder.embed(text)
  })
  let owed = left(r.db)
  await r.run()
  equal([asks, left(r.db), r.waits], [owed, 0, []])
  await r.run()
  equal(asks, owed)
})

test('a spent budget puts the run off until it renews', async () => {
  let r = await rig(() => {
    throw new Withheld('the budget is spent', { until: r.time.now() + 5_000 })
  })
  let owed = left(r.db)
  await r.run()
  equal([left(r.db), r.waits, r.reports], [owed, [5_000], []])
})

test('a silent model is asked again until it answers, and reported once', async () => {
  let up = false
  let r = await rig((text) => {
    if (up) return embedder.embed(text)
    throw new Unanswered('ai', { model: 'm', texts: '1', tries: '4' }, 'down')
  })
  await r.run()
  await r.time.advance(OVERDUE)
  await r.run()
  await r.run()
  equal(r.waits, [RETRY, RETRY, RETRY])
  equal(r.reports.map((e) => e instanceof Overdue), [true])
  up = true
  await r.run()
  equal([left(r.db), r.outage(), r.waits.length], [0, null, 3])
})
