import { lasting, seededState } from './testing.ts'
// The in-memory runtime keeps a store's native storage alive for background
// work, just as a Durable Object retains its waitUntil context.
import { assertEquals, assertThrows } from '@std/assert'
import { clock, test, until } from '@yaks/testing'
import { appStore, storeName } from './directory.ts'
import { DIM } from './embedding.ts'
import { ADA_OWNS, seeded } from './serving-probe.ts'
import { memoryBucket } from '@yaks/blob/memory'
import { platform } from './testing.ts'
import { digest } from '@yaks/graph/sha256'

test('a seeded Store fixture resets rows, values and alarms between callers', async () => {
  let seeds = 0
  let fixture = seededState(async ({ storage }) => {
    seeds++
    storage.sql.exec('create table fixture (n integer)')
    storage.sql.exec('insert into fixture values (1)')
    await storage.put('marker', { n: 1 })
    await storage.setAlarm(100)
  })
  let { storage: first } = await fixture()
  first.sql.exec('update fixture set n = 2')
  await first.put('marker', { n: 2 })
  await first.deleteAlarm()

  let { storage: second } = await fixture()
  assertEquals(second.sql.exec('select n from fixture').toArray(), [{ n: 1 }])
  assertEquals(await second.get('marker'), { n: 1 })
  assertEquals(await second.getAlarm(), 100)
  assertEquals(first.sql.exec('select n from fixture').toArray(), [{ n: 2 }])
  assertEquals(seeds, 1)
})

test('platform disposal waits for store work before releasing storage', async () => {
  let release!: () => void
  let gate = new Promise<void>((done) => release = done)
  let asked = 0
  let p = platform('probe', {
    AI: {
      gateway: () => ({ getUrl: () => Promise.resolve('') }),
      run: async (_model: string, input: unknown) => {
        asked++
        await gate
        return {
          data: (input as { text: string[] }).text.map(() =>
            Array.from({ length: DIM }, (_, i) => i == 0 ? 1 : 0)
          ),
        }
      },
    },
  })
  try {
    // An app the directory knows, since yak-steps embeds for no other.
    let { space, app } = await seeded(p.env, 'private')
    let name = storeName(space, app)
    let store = appStore(p.env.STORE, space, app, p.env)
    let post = (path: string, body: unknown) =>
      store(path, { method: 'POST', body: JSON.stringify(body) }, ADA_OWNS)
    assertEquals((await post('/vocab', {})).status, 200)
    // A text the model is owed: an app's store holds none until it writes one.
    let note = [{ entity: { eid: 'note' }, doc: { title: 'A note' } }]
    assertEquals((await post('/apply', note)).status, 200)
    await until(() => asked > 0)
    let { storage } = p.states.get(name)!
    let closing = p[Symbol.asyncDispose]()
    // The request ended, but its deferred vector must still be able to land.
    assertEquals(storage.sql.exec('select 1 as alive').toArray(), [{
      alive: 1,
    }])
    release()
    await closing
    assertThrows(
      () => storage.sql.exec('select 1'),
      Error,
      'storage is disposed',
    )
  } finally {
    release()
    await p[Symbol.asyncDispose]()
  }
})

test('platform disposal drains active work without starting a scheduled alarm', async () => {
  let time = clock()
  let p = lasting('probe', { CLOCK: { now: time.now, after: time.after } })
  let name = 'ada/closing'
  let object = p.object(name)
  let delivered = false
  object.alarm = () => {
    delivered = true
    return Promise.resolve()
  }
  let { storage, waitUntil } = p.states.get(name)!
  await storage.setAlarm(10)
  let active = Promise.withResolvers<void>()
  waitUntil(active.promise)
  let closing = p[Symbol.asyncDispose]()
  try {
    await time.advance(10)
  } finally {
    active.resolve()
    await closing
  }
  assertEquals(delivered, false)
})

test('disposal sees a clock installed by setup and a wait scheduled during teardown', async () => {
  let p = lasting('probe')
  let time = clock()
  let checked = false
  let observed = {
    ...time,
    pending: () => {
      checked = true
      return time.pending()
    },
  }
  p.env.CLOCK = observed
  let name = 'ada/lifetime'
  p.object(name)
  let { storage, waitUntil } = p.states.get(name)!
  let entered = Promise.withResolvers<void>()
  let finished = false
  let work = entered.promise.then(() =>
    new Promise<void>((done) => time.after(100, done))
  ).then(() => finished = true)
  waitUntil(work)
  let closed = false
  let closing = p[Symbol.asyncDispose]().then(() => closed = true)

  try {
    await until(() => checked, { label: 'a teardown check before the timer' })
    entered.resolve()
    await until(() => closed, { label: 'the runtime to close' })
    assertEquals(finished, false)
    assertThrows(
      () => storage.sql.exec('select 1'),
      Error,
      'storage is disposed',
    )
  } finally {
    entered.resolve()
    await time.advance(100)
    await closing
  }
})

let receipt = '{"call":"original"}'
let receiptTag = await digest(receipt)
let viewTag = await digest(new Uint8Array([1, 2]))
test('the runtime bucket stores strings and the bytes selected by a view', async () => {
  let { bucket } = memoryBucket()
  await bucket.put('receipt', receipt)
  let stored = (await bucket.get('receipt'))!
  assertEquals(stored.etag, receiptTag)
  assertEquals(
    new TextDecoder().decode(await stored.arrayBuffer()),
    receipt,
  )
  let bytes = new Uint8Array([9, 1, 2, 8])
  await bucket.put('view', new DataView(bytes.buffer, 1, 2))
  let view = (await bucket.get('view'))!
  assertEquals(view.etag, viewTag)
  assertEquals(
    new Uint8Array(await view.arrayBuffer()),
    new Uint8Array([1, 2]),
  )
})

// Open stores before timing delivery: the runtime's task is choosing due
// alarms, not rebuilding each object's schema on every tick.
let alarms = lasting('alarm-index-probe')
let dormant = alarms.object('alarm-index/dormant')
let due = alarms.object('alarm-index/due')
let later = alarms.object('alarm-index/later')
let stuck = alarms.object('alarm-index/stuck')
let idleReads = 0
let idleAlarm = alarms.states.get('alarm-index/dormant')!.storage.getAlarm
alarms.states.get('alarm-index/dormant')!.storage.getAlarm = () => {
  idleReads++
  return idleAlarm()
}
let delivered: string[] = []
dormant.alarm = () => {
  delivered.push('dormant')
  return Promise.resolve()
}
due.alarm = async () => {
  delivered.push('due')
  // Re-arming the same object is for the next delivery, even when due now.
  await alarms.states.get('alarm-index/due')!.storage.setAlarm(0)
}
later.alarm = () => {
  delivered.push('later')
  return Promise.resolve()
}
let unstick = Promise.withResolvers<void>()
stuck.alarm = async () => {
  delivered.push('stuck')
  await unstick.promise
}
// Observe real deliveries once as the runtime fixture is built; timed checks
// inspect the independent outcomes rather than schema shutdown scheduling.
let alarmDeliveries: string[][] = []
let stuckDeliveries: string[] = []
try {
  let dueStorage = alarms.states.get('alarm-index/due')!.storage
  let laterStorage = alarms.states.get('alarm-index/later')!.storage
  await dueStorage.setAlarm(0)
  await laterStorage.setAlarm(Date.now() + 60_000)
  await alarms.ring()
  alarmDeliveries.push([...delivered])
  await dueStorage.deleteAlarm()
  await laterStorage.deleteAlarm()
  await alarms.ring()
  alarmDeliveries.push([...delivered])
  await dueStorage.setAlarm(0)
  await alarms.ring()
  alarmDeliveries.push([...delivered])
  await dueStorage.deleteAlarm()
  // One object's alarm still running, and another's comes due.
  delivered.length = 0
  await alarms.states.get('alarm-index/stuck')!.storage.setAlarm(0)
  let stuckRing = alarms.ring()
  await dueStorage.setAlarm(0)
  await alarms.ring()
  stuckDeliveries = [...delivered]
  unstick.resolve()
  await stuckRing
} finally {
  await alarms[Symbol.asyncDispose]()
}
test('alarm delivery skips idle objects and delivers a rearm on the next tick', () => {
  assertEquals(alarmDeliveries, [['due'], ['due'], ['due', 'due']])
  assertEquals(idleReads, 0)
})
test("an object's alarm still running holds back no other object's", () =>
  assertEquals(stuckDeliveries, ['stuck', 'due']))

test('settling includes due alarm events rearmed by the preceding delivery', async () => {
  await using p = lasting('alarm-chain-probe', { CLOCK: clock() })
  let object = p.object('alarm-chain/due')
  let { storage } = p.states.get('alarm-chain/due')!
  let delivered = 0
  object.alarm = async () => {
    if (++delivered < 3) await storage.setAlarm(0)
  }
  await storage.setAlarm(0)
  await p.settled()
  assertEquals(delivered, 3)
})

test('settling keeps a future alarm timer until its scheduled delivery', async () => {
  let time = clock(), scheduled = 0
  await using p = lasting('alarm-future-probe', {
    CLOCK: {
      ...time,
      after: (ms, callback) => {
        scheduled++
        return time.after(ms, callback)
      },
    },
  })
  let object = p.object('alarm-future/later')
  let { storage } = p.states.get('alarm-future/later')!
  let delivered = 0
  object.alarm = () => {
    delivered++
    return Promise.resolve()
  }
  await storage.setAlarm(1000)
  await Promise.all([p.settled(), p.settled()])
  assertEquals(delivered, 0)
  assertEquals(scheduled, 1)
  assertEquals(await storage.getAlarm(), 1000)
  await time.advance(1000)
  await p.settled()
  assertEquals(delivered, 1)
})
