// The Operator's store: its drain works a slice an alarm and keeps its
// vocabulary's cache expiry without aging out records, and a wake fits its file once a schema.
import { among, col, eq, select, table, val } from '@yaks/sql'
import { whole } from '@yaks/query'
import { identityEid } from '@yaks/graph'
import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { toolEid } from '@yaks/tools'
import { drain } from '@yaks/operator/operator-drain'
import { FITTED } from '@yaks/operator/operator-durable'
import { operatorStore } from './operator-store.ts'
import { type OperatorStore } from '@yaks/operator/operator-store'
import { asked, durable } from '../../packages/durable-object/testing.ts'
import { driver } from '@yaks/durable-object/sql'
import { meta } from '@yaks/sqlite'
import { operatorMemory } from './operator-testing.ts'
import { seenBy } from '@yaks/operator/operator-access'

// A store whose every step owes another (forks forking) is worked a slice per
// alarm: past `until` nothing more starts, and drain answers now so the next
// alarm takes it up.
test('a drain past its slice starts nothing and answers now; the next works on', async () => {
  let ran: string[] = []
  let ask = (n: number) => ({
    entity: { eid: crypto.randomUUID() },
    operator_arrival: { channel: String(n) },
  })
  let store = operatorMemory()
  store.fx.handle({
    operator_arrive: async (e) => {
      let n = Number(e.comp?.channel)
      ran.push(String(n))
      if (n < 3) await store.g.apply([ask(n + 1)], { trusted: true })
    },
  })
  await store.g.apply([ask(1)], { trusted: true })
  let before = Date.now()
  let next = await drain(store, before - 1)
  assertEquals([ran, next! >= before && next! <= Date.now()], [[], true])
  assertEquals(await drain(store), null)
  assertEquals(ran, ['1', '2', '3'])
})

// The phases run over the object's own SQLite, which does no I/O: each
// starts on a tick of its own, so a request waiting on the object runs
// between them rather than after the whole drain (bug c02ee7b4).
test('a drain hands the object back between its phases', async () => {
  let seen: string[] = []
  await drain(operatorMemory(), undefined, undefined, async (phase, run) => {
    seen.push(phase)
    if (seen.length == 1) setTimeout(() => seen.push('request'), 0)
    return await run()
  })
  assertEquals(seen.slice(0, 3), ['phone texts', 'request', 'channels'])
})

// Its tally names every person's conversations, so no person reads it.
let spending = operatorMemory()
test("a drain tallies the day of the Operator's requests, and only the admin reads it", async () => {
  let at = new Date(Date.now() - 2 * 3_600_000).toISOString()
  await spending.g.apply([{
    entity: { eid: crypto.randomUUID() },
    ask: {},
    usage: { input_tokens: 10, output_tokens: 1 },
    cost: { dollars: 0.5 },
  }], { trusted: true, now: at })
  await drain(spending)
  let [row] = await spending.g.read('.spend')
  assertEquals((row.spend as { dollars: number }).dollars, 0.5)
  let member = seenBy(spending, { person: crypto.randomUUID(), member: true })
  assertEquals(await member.read('.spend'), [])
})

// A hook's call pairing can outlive a day before its result is reported.
// Working the daily cache pass must retain it alongside recent pairings.
let retained = operatorMemory()
let paired = (at: string) => {
  let call = crypto.randomUUID()
  return {
    entity: { eid: identityEid('announced', [call]) },
    announced: { call },
    created: { at },
  }
}
let old = paired(new Date(Date.now() - 2 * 86_400_000).toISOString())
let fresh = paired(new Date().toISOString())
await retained.g.apply([old, fresh], { trusted: true, stamp: false })

test('a drain retains aged and recent hook call pairings', async () => {
  await drain(retained)
  let left = await retained.g.read('.announced')
  assertEquals(left.map((b) => b.announced), [old.announced, fresh.announced])
})

// What a wake asks of its file beyond reading it: the schema's DDL and every
// write, any of which holds the object's answer until storage confirms it.
let fitted = durable()
await operatorStore(fitted, { version: 'v1' })
let written = async (version: string) => {
  let said: string[] = []
  let exec = fitted.sql.exec
  fitted.sql.exec = (query, ...bindings) => (
    said.push(query), exec(query, ...bindings)
  )
  try {
    await operatorStore(fitted, { version })
  } finally {
    fitted.sql.exec = exec
  }
  return said.filter((q) => !/^\s*(select|pragma|savepoint|release)\b/i.test(q))
}

test('a wake whose schema its store was fitted to runs no DDL and writes nothing, under any Worker version, and one fitted to another schema fits it again', async () => {
  assertEquals(await written('v1'), [])
  assertEquals(await written('v2'), [])
  // What a release that fitted once a Worker version recorded.
  meta(driver(fitted)).set(FITTED, 'v1')
  assertEquals((await written('v2')).length > 0, true)
  assertEquals(await written('v3'), [])
})

// The Operator's `search` tool reads a bare word through the search indexes.
// A store fitted before any entry was written holds no `entry` table then; the
// first entry's write makes the index over it, and a file whose fitting made
// none heals on its next wake.
let said = (body: string) => {
  let session = crypto.randomUUID()
  return [{ entity: { eid: session }, session: { id: session } }, {
    entity: { eid: crypto.randomUUID() },
    entry: { session, seq: 1 },
    content: { body },
  }]
}
let found = async (g: OperatorStore['g'], word: string) =>
  (await g.read(whole(word))).map((b) => (b.content as { body: string }).body)

test('a word is found in an entry written after its store was fitted', async () => {
  let { g } = await operatorStore(durable())
  await g.apply(said('the wyrmling hatched'), { trusted: true })
  assertEquals(await found(g, 'wyrmling'), ['the wyrmling hatched'])
})

test('a file fitted with no index over its entries makes and fills one on its next wake', async () => {
  let file = durable()
  let { g } = await operatorStore(file)
  await g.apply(said('the wyrmling hatched'), { trusted: true })
  let held = asked(
    file,
    select({
      cols: [col('type'), col('name')],
      from: table('sqlite_schema'),
      where: among(col('type'), [val('trigger'), val('view'), val('table')]),
    }),
  )
  for (let { type, name } of held) {
    let n = String(name)
    if (n.startsWith('entry_') && !n.startsWith('entry_fts_')) {
      let kind = type as 'trigger' | 'view' | 'table'
      asked(file, { t: 'drop', kind, name: n, ifExists: true })
    }
  }
  asked(file, {
    t: 'update',
    table: 'server_meta',
    set: { v: val('before') },
    where: eq(col('k'), val(FITTED)),
  })
  assertEquals(await found((await operatorStore(file)).g, 'wyrmling'), [
    'the wyrmling hatched',
  ])
})

// A wake set for a person is `wake_run`'s alone to run, as them: the store
// handling @yaks/tools' `call_woken` too ran its call a second time, as a
// copy through the store's own tools (T-165854).
test("a person's scheduled call is owed to wake_run alone", async () => {
  let store = operatorMemory()
  let fired = 0
  store.fx.handle({ wake_run: () => void fired++ })
  let person = crypto.randomUUID(), eid = crypto.randomUUID()
  let at = '2026-01-01T00:00:00.000Z'
  await store.g.apply([
    { entity: { eid: person }, person: {} },
    {
      entity: { eid },
      call: {
        to: toolEid('memory_save'),
        args: { title: 'Kept once', said: 'Kept once' },
      },
      wake: { at, every: '1d', for: person },
    },
  ], { trusted: true })
  await drain(store)
  assertEquals(fired, 1)
  assertEquals(await store.g.read('.call&!wake'), [])
  assertEquals(await store.g.read('.memory'), [])
})

// A tool call of 75 s in one conversation held a line in another 71 s
// (T-10783): the drain waited for every step going before it answered.
test('a drain leaves a slow step going, and the next starts what is owed beside it', async () => {
  let slow = Promise.withResolvers<void>()
  let ran: string[] = [], held: Promise<unknown>[] = []
  let ask = (channel: string) => ({
    entity: { eid: crypto.randomUUID() },
    operator_arrival: { channel },
  })
  let store = operatorMemory()
  store.fx.handle({
    operator_arrive: async (e) => {
      let channel = String(e.comp?.channel)
      ran.push(channel)
      if (channel == 'slow') await slow.promise
    },
  })
  let work = () =>
    drain(store, undefined, undefined, undefined, (run) => void held.push(run))
  try {
    await store.g.apply([ask('slow')], { trusted: true })
    let next = await work()
    assertEquals(ran, ['slow'])
    // Rung again while it goes, so an object cut off meanwhile takes it up.
    assertEquals(next != null && next > Date.now(), true)
    await store.g.apply([ask('quick')], { trusted: true })
    await work()
    await held[1]
    assertEquals(ran, ['slow', 'quick'])
  } finally {
    slow.resolve()
    await Promise.all(held)
  }
  assertEquals(await store.g.read('.effect.handler=operator_arrive'), [])
})
