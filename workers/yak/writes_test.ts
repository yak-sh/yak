// The write log (@yaks/api/log) over one store's storage, woken as new
// incarnations the way a deploy wakes it: writes kept while the store refuses
// to start, then replayed in order, once, by the alarm alone.
import { writeLog } from '@yaks/sqlite/writes'
import { clock, test, until } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { type Bundle, sha256 } from '@yaks/graph'
import { parse, whole } from '@yaks/query'
import { doorOf } from '@yaks/store/door'
import { storeOf } from './speaks.ts'
import { IDEMPOTENCY, type Namespace } from '@yaks/durable-object/door'
import { queryMemory } from '@yaks/durable-object'
import type { Time } from '@yaks/durable-object/object-state'
import { Store } from './graph.ts'
import { by, lit, scan, tally } from '@yaks/sql'
import { db, keep, named, state, titling } from './testing.ts'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { minted } from '@yaks/store/page-wire'
import { BINARY, binary } from '@yaks/vocab/wire'
import {
  fingerprinted,
  first,
  keep as keepWrite,
  landed,
  Pending,
  receiptKey,
  received,
  remembered,
  ROOM,
} from '@yaks/api/log'
import { keyed } from '@yaks/store/write-log'

let NAME = 'ada/notes'

// The SQL adapter still passes the refusal to Store, but need not log an
// unexplained engine error for a failure the fixture deliberately injects.
let injected = (message: string) => new Error(message, { cause: 'injected' })

// One object's storage, and a way to wake it again over the same rows, on
// `time` when the case moves its own.
let object = (time?: Time) => {
  let ctx = state()
  let store = new Store(ctx, {}, undefined, time)
  let wake = () => store = new Store(ctx, {}, undefined, time)
  let fetch = (r: Request) => store.fetch(r)
  let door = () => metaOf(doorOf(fetch, NAME))
  let apply = (b: unknown[]) => door().apply(b as never, KERNEL)
  let writes = (state?: string) =>
    tally(db(ctx), 'yak_writes', state ? by({ state }) : undefined)
  let query = (q: string) => door().query(whole(q))
  let title = async (eid: string) =>
    ((await query(`.entity.eid=${eid}`))[0]?.doc as { title?: string })?.title
  return {
    ctx,
    wake,
    fetch,
    apply,
    writes,
    query,
    title,
    boot: () => store.door,
    alarm: () => store.alarm(),
  }
}

// The object as the kernel reaches it (door.ts `storeOf`), where the runtime
// resets it once, after the first batch commits and before its answer leaves:
// what a platform deploy does to a write in flight.
let resetting = (o: ReturnType<typeof object>): Namespace => {
  let reset = true
  return {
    idFromName: (name) => name,
    get: () => ({
      fetch: async (req) => {
        let r = await o.fetch(req)
        if (!reset) return r
        reset = false
        o.wake()
        throw new Error(
          'Durable Object storage operation exceeded timeout which caused object to be reset.',
        )
      },
    }),
  }
}

// What breaking a deploy looks like from inside: the vocabulary the object
// boots from no longer loads, so it refuses to start.
let broken = async (o: ReturnType<typeof object>) => {
  // Boot the isolated fixture explicitly before installing a broken deploy.
  // Runtime entry points now defer SQL until their dormancy gate has passed.
  await o.boot()
  keep(o.ctx, 'vocab', 'not json')
  o.wake()
}
let mended = (o: ReturnType<typeof object>) => {
  keep(o.ctx, 'vocab', '{}')
  o.wake()
}

// A failure only one write meets, the way any bug under a write throws: the
// object's SQLite failing on the doc row titled `word`, and where it `stays`
// down, on every statement after. The cure takes it away.
let poisoned = (o: ReturnType<typeof object>, word: string, stays = false) => {
  let sql = o.ctx.storage.sql
  let exec = sql.exec, down = false
  sql.exec = (query, ...bindings) => {
    let hit = titling(query, bindings, word)
    down ||= stays && hit
    if (hit || down) {
      throw injected('SQLITE_IOERR: disk I/O error')
    }
    return exec.call(sql, query, ...bindings)
  }
  return () => void (sql.exec = exec)
}

let titled = (eid: string, title: string, was?: string | null) => ({
  entity: { eid },
  doc: { title },
  ...(was === undefined ? {} : { $was: { doc: { title: was } } }),
})

test('inspection dry-runs a held write without changing it or the graph', async () => {
  let o = object()
  await broken(o)
  await assertRejects(() => o.apply([titled('n1', 'once')]), Pending)
  db(o.ctx).query({
    t: 'update',
    table: 'yak_writes',
    set: { state: lit('running') },
  })
  mended(o)
  assertEquals(await o.title('n1'), undefined)
  let path = 'http://store/inspect?seq=1'
  assertEquals((await o.fetch(new Request(path))).status, 404)
  let r = await o.fetch(new Request(path, { headers: KERNEL }))
  assertEquals(r.status, 200)
  let result = await r.json()
  assertEquals(result.dryRun.seq, 1)
  assertEquals(result.dryRun.status, 200)
  assertEquals(result.dryRun.bundles, 1)
  assert(Number.isFinite(result.dryRun.ms) && result.dryRun.ms >= 0)
  assertEquals(Object.keys(result.dryRun).sort(), [
    'bundles',
    'ms',
    'phases',
    'seq',
    'status',
  ])
  assertEquals(Object.keys(result.dryRun.phases).sort(), [
    'admit',
    'cascade',
    'commit',
    'compose',
    'flush',
    'gather',
    'journal',
    'mint',
    'mutate',
    'normalize',
    'precondition',
    'prepare',
    'rules',
    'stamp',
    'transaction',
  ])
  assert(
    Object.values(result.dryRun.phases).every((ms) =>
      typeof ms == 'number' && Number.isFinite(ms) && ms >= 0
    ),
  )
  assert(
    result.physical.shown.some((t: { name: string }) => t.name == 'yak_writes'),
  )
  assertEquals(await o.title('n1'), undefined)
  assertEquals(o.writes('interrupted'), 1)

  // A refused apply still supplies its completed phase spans to inspection.
  let restore = poisoned(o, 'once')
  try {
    let refused = await o.fetch(new Request(path, { headers: KERNEL }))
    assertEquals(refused.status, 200)
    let failed = (await refused.json()).dryRun
    assertEquals(failed.status, 500)
    assertEquals(failed.bundles, null)
    assert(failed.phases.mutate >= 0)
    assert(failed.phases.transaction >= 0)
    assertEquals(failed.phases.audit, undefined)
    assertEquals(failed.phases.effect, undefined)
  } finally {
    restore()
  }
  assertEquals(await o.title('n1'), undefined)
  assertEquals(o.writes('interrupted'), 1)
})

test('inspection refuses a streaming write without applying it', async () => {
  let o = object()
  assertEquals(await o.title('n1'), undefined)
  let body = JSON.stringify([titled('n1', 'must stay absent')])
  let request = new Request('http://store/apply', {
    method: 'POST',
    headers: { ...KERNEL, 'content-type': 'application/x-ndjson' },
    body,
  })
  let d = db(o.ctx)
  let seq = keepWrite(writeLog(d), request, body)
  d.query({
    t: 'update',
    table: 'yak_writes',
    set: { state: lit('interrupted') },
  })
  let r = await o.fetch(
    new Request(`http://store/inspect?seq=${seq}`, {
      headers: KERNEL,
    }),
  )
  assertEquals(r.status, 400)
  assertEquals(await o.title('n1'), undefined)
  assertEquals(o.writes('interrupted'), 1)
})

test('writes a refusing store was sent apply in order, once, when it is mended', async () => {
  let o = object()
  await o.apply([titled('n1', 'zero')])
  await broken(o)
  let kept = [
    titled('n1', 'one', sha256('zero')),
    titled('n1', 'two', sha256('one')),
    titled('n2', 'other'),
  ]
  for (let b of kept) await assertRejects(() => o.apply([b]), Pending)
  assertEquals(o.writes('pending'), 3)
  // The alarm that brings the object back for them is set.
  assert(await o.ctx.storage.getAlarm())
  mended(o)
  await o.alarm()
  assertEquals(await o.title('n1'), 'two')
  assertEquals(await o.title('n2'), 'other')
  assertEquals(o.writes(), 0)
  // Woken again, it has nothing left to replay.
  o.wake()
  await o.alarm()
  assertEquals(await o.title('n1'), 'two')
})

// An app whose photos are bytes, which only its words say: a store that
// can't start can't decode them, and keeps them as they came.
let PHOTOS = JSON.stringify({
  $defs: {
    photo: {
      component: true,
      type: 'object',
      properties: { bytes: { type: 'string', contentEncoding: 'base64' } },
    },
  },
})
let photographed = object()
await photographed.apply([titled('n0', 'zero')])
await broken(photographed)
test('a binary write a refusing store was sent is kept, and lands with its bytes when it is mended', async () => {
  let o = photographed
  let r = await o.fetch(
    new Request('http://store/apply', {
      method: 'POST',
      headers: { ...KERNEL, 'x-store': NAME, 'content-type': BINARY },
      body: binary([{
        entity: { eid: 'p1' },
        photo: { bytes: Uint8Array.of(0, 255, 128) },
      }]),
    }),
  )
  assertEquals([r.status, o.writes('pending')], [202, 1])
  keep(o.ctx, 'vocab', PHOTOS)
  o.wake()
  await o.alarm()
  assertEquals((await o.query('.entity.eid=p1'))[0]?.photo, {
    bytes: { $bytes: 'AP+A', encoding: 'base64' },
  })
})

test('a write the store fails on is set aside, and the writes behind it go through', async () => {
  let o = object()
  let cure = poisoned(o, 'poison')
  await assertRejects(() => o.apply([titled('n1', 'poison')]), Pending)
  await o.apply([titled('n2', 'good')])
  assertEquals(await o.title('n2'), 'good')
  assertEquals(o.writes('failed'), 1)
  // Fixed code arrives as a new incarnation, which applies what was set aside.
  cure()
  o.wake()
  assertEquals(await o.title('n1'), 'poison')
  assertEquals(o.writes(), 0)
})

test('a write whose storage goes down and stays down is answered, and waits for review', async () => {
  let o = object()
  await o.boot()
  let cure = poisoned(o, 'poison', true)
  await assertRejects(() => o.apply([titled('n1', 'poison')]), Pending)
  cure()
  o.wake()
  assertEquals(await o.title('n1'), undefined)
  assertEquals(o.writes('interrupted'), 1)
})

test('an alarm replay during async readiness answers the waiting writer', async () => {
  let o = object()
  await o.query('.doc')
  let getAlarm = o.ctx.storage.getAlarm
  let replay: Promise<void> | undefined
  o.ctx.storage.getAlarm = async () => {
    replay ??= o.alarm()
    await until(() => o.writes() == 0, { label: 'alarm replayed the write' })
    return getAlarm.call(o.ctx.storage)
  }
  o.wake()
  let applied = await o.apply([titled('n1', 'once')])
  await replay
  assertEquals(applied[0].doc, { title: 'once' })
  assertEquals(await o.title('n1'), 'once')
  assertEquals(o.writes(), 0)
})

// These cases check eviction/replay, not randomized wall-clock backoff: a
// door to a store that resets, whose resends wait out no pause.
let resent = (o: ReturnType<typeof object>) =>
  storeOf(resetting(o), NAME, undefined, () => Promise.resolve())

test('a batch sent again after a reset lost its answer is applied once', async () => {
  let o = object()
  let applied = await metaOf(resent(o)).apply(
    [{ entity: { eid: '$n' }, doc: { title: 'once' } }],
    KERNEL,
  )
  let rows = await o.query('.doc.title=once')
  assertEquals(rows.map((b) => b.entity.eid), [minted(applied).$n])
})

test('an interrupted write keeps its body while reads recover and explicit retry applies once', async () => {
  let o = object()
  await broken(o)
  await assertRejects(() => o.apply([titled('n1', 'once')]), Pending)
  // The earlier attempt marker survives the graph transaction's reset.
  db(o.ctx).query({
    t: 'update',
    table: 'yak_writes',
    set: { state: lit('running') },
  })
  mended(o)
  assertEquals(await o.title('n1'), undefined)
  assertEquals(o.writes('interrupted'), 1)
  let inspect = () =>
    o.fetch(
      new Request('http://store/writes?seq=1', {
        headers: KERNEL,
      }),
    )
  let denied = await o.fetch(new Request('http://store/writes?seq=1'))
  assertEquals(denied.status, 404)
  let [write] = await (await inspect()).json()
  assertEquals(write.state, 'interrupted')
  assertEquals(JSON.parse(write.body), [titled('n1', 'once')])
  let body = write.body
  let at = write.at
  let retried = await o.fetch(
    new Request('http://store/writes?seq=1', {
      method: 'POST',
      headers: KERNEL,
    }),
  )
  assertEquals(retried.status, 200)
  assertEquals(await o.title('n1'), 'once')
  assertEquals(o.writes('interrupted'), 0)
  let [landed] = await (await inspect()).json()
  assertEquals([landed.state, landed.body, landed.at, landed.status], [
    'applied',
    body,
    at,
    200,
  ])
  assertEquals(JSON.parse(landed.answer)[0].doc.title, 'once')
  db(o.ctx).query({
    t: 'update',
    table: 'yak_writes',
    set: { at: lit('2000-01-01T00:00:00.000Z') },
  })
  await o.apply([titled('n2', 'later')])
  assertEquals((await (await inspect()).json())[0].body, body)
  assertEquals(
    (await o.fetch(
      new Request('http://store/writes?seq=1', {
        method: 'POST',
        headers: KERNEL,
      }),
    )).status,
    400,
  )
  let rows = await o.query('.doc.title=once | .doc.title=later')
  assertEquals(rows.map((r) => r.entity.eid).sort(), ['n1', 'n2'])
})

test('a failed reviewed attempt stays held until another explicit retry', async () => {
  let o = object()
  await broken(o)
  await assertRejects(() => o.apply([titled('n1', 'poison')]), Pending)
  db(o.ctx).query({
    t: 'update',
    table: 'yak_writes',
    set: { state: lit('running') },
  })
  mended(o)
  assertEquals(await o.title('n1'), undefined)
  let cure = poisoned(o, 'poison')
  let retry = () =>
    o.fetch(
      new Request('http://store/writes?seq=1', {
        method: 'POST',
        headers: KERNEL,
      }),
    )
  assertEquals((await retry()).status, 200)
  assertEquals(o.writes('failed'), 1)
  cure()
  o.wake()
  assertEquals(await o.title('n1'), undefined)
  assertEquals(o.writes('failed'), 1)
  assertEquals((await retry()).status, 200)
  assertEquals(await o.title('n1'), 'poison')
})

test('a reviewed 307-bundle answer is retained across storage rows', async () => {
  let o = object()
  await o.query('.doc')
  let d = db(o.ctx)
  let body = JSON.stringify([titled('n0', 'request')])
  let request = new Request('http://store/apply', {
    method: 'POST',
    headers: { [IDEMPOTENCY]: 'large-answer' },
    body,
  })
  let seq = keepWrite(writeLog(d), request, body)
  d.query({
    t: 'update',
    table: 'yak_writes',
    set: { state: lit('interrupted') },
  })
  assert(writeLog(d).retry(seq))
  let answer = Array.from(
    { length: 307 },
    (_, i) => titled(`n${i}`, 'x'.repeat(8_000)),
  )
  assert(JSON.stringify(answer).length > 1_900_000)
  landed(writeLog(d), seq, () => answer)
  let parts = scan(d, 'yak_write_answers', undefined, ['body'])
  assert(parts.length > 1)
  for (let part of parts) {
    assert(new TextEncoder().encode(String(part.body)).length < 1_900_000)
  }
  o.wake()
  let [write] = await (await o.fetch(
    new Request(
      `http://store/writes?seq=${seq}`,
      { headers: KERNEL },
    ),
  )).json()
  assertEquals([write.state, write.body, write.status], [
    'applied',
    body,
    200,
  ])
  assertEquals(JSON.parse(write.answer), answer)
  // Kept under its sender's key by the log, it is its writer's once the
  // store wakes: nobody's, since nobody vouched for it.
  assertEquals(
    JSON.parse(first(writeLog(d), receiptKey(null, 'large-answer'))!.answer),
    answer,
  )
})

test('a reviewed write keeps the composed caller answer', async () => {
  let o = object()
  await o.query('.doc')
  let d = db(o.ctx)
  let body = JSON.stringify([titled('n1', 'request')])
  let seq = keepWrite(
    writeLog(d),
    new Request('http://store/apply', {
      method: 'POST',
      body,
    }),
    body,
  )
  d.query({
    t: 'update',
    table: 'yak_writes',
    set: { state: lit('interrupted') },
  })
  assert(writeLog(d).retry(seq))
  let patches: Bundle[] = Array.from(
    { length: 307 },
    () => titled('n1', 'x'.repeat(8_000)),
  )
  patches.push({ entity: { eid: 'n1' }, tombstone: {} })
  assert(JSON.stringify(patches).length > 1_900_000)
  landed(writeLog(d), seq, () => patches)
  let [write] = await (await o.fetch(
    new Request(
      `http://store/writes?seq=${seq}`,
      { headers: KERNEL },
    ),
  )).json()
  assertEquals(JSON.parse(write.answer), [
    { entity: { eid: 'n1' }, tombstone: {} },
  ])
})

test('a legacy pending write waits for review before any replay', async () => {
  let o = object()
  await broken(o)
  let batch = [titled('n0', 'one')]
  await assertRejects(() => o.apply(batch), Pending)
  db(o.ctx).query({
    t: 'update',
    table: 'yak_writes',
    set: { generation: lit(null) },
  })
  mended(o)
  assertEquals(await o.title('n0'), undefined)
  assertEquals(o.writes('unreviewed'), 1)
  let [write] = await (await o.fetch(
    new Request('http://store/writes', {
      headers: KERNEL,
    }),
  )).json()
  assertEquals([write.seq, write.state, write.body], [
    1,
    'unreviewed',
    undefined,
  ])
  let [named] = await (await o.fetch(
    new Request(
      'http://store/writes?seq=1',
      { headers: KERNEL },
    ),
  )).json()
  assertEquals(JSON.parse(named.body), batch)
  o.wake()
  assertEquals(await o.title('n0'), undefined)
  assertEquals(o.writes('unreviewed'), 1)
  assertEquals(
    (await o.fetch(
      new Request('http://store/writes?seq=1', {
        method: 'POST',
        headers: KERNEL,
      }),
    )).status,
    200,
  )
  assertEquals(await o.title('n0'), 'one')
  let [applied] = await (await o.fetch(
    new Request(
      'http://store/writes?seq=1',
      { headers: KERNEL },
    ),
  )).json()
  assertEquals(applied.state, 'applied')
  assertEquals(applied.body, named.body)
})

test('a write from an older log shape can be inspected and retried', async () => {
  let o = object()
  await broken(o)
  await assertRejects(() => o.apply([titled('n1', 'kept')]), Pending)
  // The log as that code raised it: no key and no answer, nor their index.
  let d = db(o.ctx)
  for (let name of named(o.ctx, { type: 'index', tbl_name: 'yak_writes' })) {
    d.query({ t: 'drop', kind: 'index', name })
  }
  for (let drop of ['idempotency_key', 'answer', 'generation']) {
    d.query({ t: 'alter table', table: 'yak_writes', drop })
  }
  mended(o)
  assertEquals(await o.title('n1'), undefined)
  assertEquals(o.writes('unreviewed'), 1)
  assertEquals(
    (await o.fetch(
      new Request('http://store/writes?seq=1', {
        method: 'POST',
        headers: KERNEL,
      }),
    )).status,
    200,
  )
  assertEquals(await o.title('n1'), 'kept')
  assertEquals(o.writes('applied'), 1)
})

test('a write refused on its own input is answered and not kept', async () => {
  let o = object()
  await assertRejects(() => o.apply([titled('n1', 'one', sha256('nope'))]))
  assertEquals(o.writes(), 0)
})

test('a replay that no longer applies is kept as refused, and the rest go on', async () => {
  let o = object()
  await broken(o)
  await assertRejects(
    () => o.apply([titled('n1', 'one', sha256('nope'))]),
    Pending,
  )
  await assertRejects(() => o.apply([titled('n2', 'two')]), Pending)
  mended(o)
  // The first request after the mend replays before it is answered.
  assertEquals(await o.title('n2'), 'two')
  assertEquals(await o.title('n1'), undefined)
  assertEquals(scan(db(o.ctx), 'yak_writes', undefined, ['seq', 'state']), [{
    seq: 1,
    state: 'refused',
  }])
})

test('a body carrying a key is never kept', () => {
  let key = { entity: { eid: 's' }, secret: { name: 'k', value: 'sk-1' } }
  let call = {
    entity: { eid: 'c' },
    call: { args: { bundles: [key] } },
  }
  assertEquals(
    [
      [key],
      { entities: [key] },
      [call],
      [{ entity: { eid: 's' }, secret: { name: 'k' } }],
      [titled('n1', 'one')],
      'not json, secret',
    ].map((b) => keyed(typeof b == 'string' ? b : JSON.stringify(b))),
    [true, true, true, false, false, true],
  )
})

test('recent write inspection includes committed outcomes without credentials', async () => {
  let o = object()
  let door = storeOf({
    idFromName: (name) => name,
    get: () => ({ fetch: o.fetch }),
  }, NAME)
  await metaOf(door).apply([{
    entity: { eid: 'recent-one' },
    doc: { title: 'one' },
  }], KERNEL)
  await metaOf(door).apply([{
    entity: { eid: 'recent-two' },
    doc: { title: 'two' },
  }], KERNEL)
  let recent = await door('/writes?recent=1', {}, KERNEL)
  let rows = await recent.json()
  assertEquals(rows.length, 2)
  assertEquals(rows.map((r: { kernel: boolean }) => r.kernel), [true, true])
  assertEquals(rows[0].seq > rows[1].seq, true)
  assertEquals(rows.some((r: object) => 'headers' in r), false)
  let seen = await door(`/writes?seq=${rows[0].seq}`, {}, KERNEL)
  let [write] = await seen.json()
  assertEquals(JSON.parse(write.answer)[0].entity.eid, 'recent-two')
  assertEquals(write.body, '')
  assertEquals(await (await door('/writes', {}, KERNEL)).json(), [])
})

test('a live keyed write commits its receipt without pending or running stages', async () => {
  let o = object()
  await o.query('.doc')
  let sql = o.ctx.storage.sql
  let exec = sql.exec
  let stages: string[] = []
  sql.exec = (query, ...bindings) => {
    if (
      /^insert into "yak_writes"/i.test(query) ||
      (/^update "yak_writes"/i.test(query) &&
        query.includes('set "state" = \'running\''))
    ) {
      stages.push(query)
    }
    return exec.call(sql, query, ...bindings)
  }
  try {
    let applied = await metaOf(resent(o)).apply(
      [{ entity: { eid: '$n' }, doc: { title: 'receipt once' } }],
      KERNEL,
    )
    assertEquals(
      (await o.query('.doc.title="receipt once"')).map((b) => b.entity.eid),
      [minted(applied).$n],
    )
    assertEquals(stages.length, 1)
    assert(stages[0].includes("'applied'"))
    assertEquals(o.writes('applied'), 1)
    assertEquals(o.writes('pending'), 0)
  } finally {
    sql.exec = exec
  }
})

test('receipt insertion failure rolls back the mutation and keeps replayable input', async () => {
  let o = object()
  await o.query('.doc')
  let sql = o.ctx.storage.sql
  let exec = sql.exec
  let broken = true
  sql.exec = (query, ...bindings) => {
    if (
      broken && /^insert into "yak_writes"/i.test(query) &&
      query.includes("'applied'")
    ) {
      throw injected('SQLITE_IOERR: receipt failure')
    }
    return exec.call(sql, query, ...bindings)
  }
  let door = storeOf({
    idFromName: (name) => name,
    get: () => ({ fetch: o.fetch }),
  }, NAME)
  try {
    await assertRejects(
      () => metaOf(door).apply([titled('n1', 'durable failure')], KERNEL),
      Pending,
    )
    assertEquals(await o.title('n1'), undefined)
    assertEquals(o.writes('failed'), 1)
    broken = false
    o.wake()
    await o.alarm()
    assertEquals(await o.title('n1'), 'durable failure')
    assertEquals(o.writes('applied'), 1)
    assertEquals(o.writes('failed'), 0)
  } finally {
    sql.exec = exec
  }
})

test('concurrent resends of one key return the same minted answer', async () => {
  let o = object()
  let body = JSON.stringify([{
    entity: { eid: '$n' },
    doc: { title: 'concurrent' },
  }])
  let send = () =>
    o.fetch(
      new Request('http://store/apply', {
        method: 'POST',
        headers: { ...KERNEL, [IDEMPOTENCY]: 'concurrent-key' },
        body,
      }),
    )
  let answers = await Promise.all(Array.from({ length: 4 }, async () => {
    let r = await send()
    assertEquals(r.status, 200)
    return r.json()
  }))
  for (let answer of answers) assertEquals(answer, answers[0])
  assertEquals((await o.query('.doc.title=concurrent')).length, 1)
  assertEquals(o.writes('applied'), 1)
})

test('ordinary large receipts retain the exact answer across rows', async () => {
  let o = object()
  await o.query('.doc')
  let d = db(o.ctx)
  let answer: Bundle[] = Array.from(
    { length: 307 },
    (_, i) => titled(`n${i}`, '🦊'.repeat(4000)),
  )
  let req = new Request('http://store/apply', {
    method: 'POST',
    headers: { [IDEMPOTENCY]: 'large-live' },
  })
  received(writeLog(d), { request: req }, () => answer)
  assertEquals(JSON.parse(first(writeLog(d), 'large-live')!.answer), answer)
  assert(scan(d, 'yak_write_answers').length > 1)
})

test('an ordinary receipt expires with its parts once its window has passed', async () => {
  let o = object()
  await o.query('.doc')
  let d = db(o.ctx)
  let time = clock(Date.now())
  let receipt = (key: string, answer: Bundle[]) =>
    received(writeLog(d), {
      request: new Request('http://store/apply', {
        method: 'POST',
        headers: { [IDEMPOTENCY]: key },
      }),
    }, () =>
      answer, time.now)
  receipt('large', [titled('n', '🦊'.repeat(2_000_000))])
  receipt('small', [titled('s', 'x'.repeat(ROOM / 2))])
  receipt('Outbox:ordinary', [])
  let large = [titled('durable-large', 'x'.repeat(ROOM))]
  receipt('outbox:large', large)
  receipt('outbox:small', [titled('durable-small', 'kept')])
  // Completing a held intent must retain its receipt just like a live one.
  let seq = keepWrite(
    writeLog(d),
    new Request('http://store/apply', {
      method: 'POST',
      headers: { [IDEMPOTENCY]: 'outbox:held' },
    }),
    '[]',
    time.now,
  )
  landed(writeLog(d), seq, () => [], time.now)
  let backlog = Array.from({ length: 40 }, (_, i) => `expired-${i}`)
  for (let key of backlog) receipt(key, [titled(key, 'small')])
  await time.advance(5 * 60_000)
  receipt('later', [titled('l', 'later')])
  assert(first(writeLog(d), 'large') && first(writeLog(d), 'small'))
  await time.advance(6 * 60_000)
  let sweep = queryMemory(
    () => o.ctx.storage,
    (answer, release) => (release(), answer),
    { page: 16_000 },
  )
  await sweep(() => {
    receipt('last', [titled('z', 'last')])
    return new Response(null, { status: 204 })
  })
  // Further writes pay down the backlog without another clock advance.
  // None of the recent receipts or held input expires with it.
  for (let i = 0; i < 4; i++) receipt(`drain-${i}`, [])
  assertEquals([first(writeLog(d), 'large'), first(writeLog(d), 'small')], [
    null,
    null,
  ])
  assert(backlog.every((key) => first(writeLog(d), key) == null))
  assertEquals(first(writeLog(d), 'Outbox:ordinary'), null)
  assertEquals(JSON.parse(first(writeLog(d), 'outbox:large')!.answer), large)
  assertEquals(JSON.parse(first(writeLog(d), 'outbox:small')!.answer), [
    titled('durable-small', 'kept'),
  ])
  assertEquals(JSON.parse(first(writeLog(d), 'outbox:held')!.answer), [])
  assert(
    scan(d, 'yak_write_answers').every((r) =>
      r.seq == first(writeLog(d), 'outbox:large')!.seq
    ),
  )
  assert(first(writeLog(d), 'later') && first(writeLog(d), 'last'))
})

// Boot outside the cases: these checks time the write door, not Store setup.
let replayTime = clock(Date.now())
let durableReplay = object({ now: replayTime.now })
await durableReplay.apply([titled('edited', 'before')])
let offlineIntent = await (async () => {
  let o = durableReplay
  let body = JSON.stringify([
    titled('$new', 'offline intent'),
    titled('edited', 'accepted', sha256('before')),
  ])
  let send = () =>
    o.fetch(
      new Request('http://store/apply', {
        method: 'POST',
        headers: { ...KERNEL, [IDEMPOTENCY]: 'outbox:replay' },
        body,
      }),
    )
  let accepted = await send()
  assertEquals(accepted.status, 200)
  let answer = await accepted.text()
  await o.apply([titled('edited', 'changed since acceptance')])
  await replayTime.advance(6 * 60 * 60_000)
  // An unrelated write runs expiry before the client resends; a new Store
  // also proves this does not depend on an incarnation's in-memory state.
  received(
    writeLog(db(o.ctx)),
    {
      request: new Request('http://store/apply', {
        headers: { [IDEMPOTENCY]: 'expiry-trigger' },
      }),
    },
    () => [],
    replayTime.now,
  )
  o.wake()
  await o.query('.doc')
  let { graph } = await o.boot()
  let alias = JSON.parse(answer).find((b: Bundle) => b.$alias == '$new')
  let query = parse('.doc.title="offline intent"')
  let request = fingerprinted(
    new Request('http://store/apply', {
      method: 'POST',
      headers: { ...KERNEL, [IDEMPOTENCY]: 'outbox:replay' },
      body,
    }),
    body,
  )
  let key = receiptKey(null, 'outbox:replay')
  return {
    graph,
    request,
    key,
    log: writeLog(db(o.ctx)),
    answer,
    alias,
    query,
  }
})()

test('an outbox intent replays its minted alias and guarded answer hours later', async () => {
  let { request, key, log, answer } = offlineIntent
  let replay = remembered(log, key, request)
  assert(replay)
  assertEquals(replay.status, 200)
  assertEquals(await replay.text(), answer)
})

test('replaying an outbox intent does not mint a second entity', async () => {
  let { graph, request, key, log, alias, query } = offlineIntent
  assert(remembered(log, key, request))
  assertEquals(
    (await graph.read(query)).map((b) => b.entity.eid),
    [alias.entity.eid],
  )
})

test('replaying an outbox intent does not apply its guarded edit again', async () => {
  let { graph, request, key, log } = offlineIntent
  assert(remembered(log, key, request))
  assertEquals(
    ((await graph.get(['edited'], ['doc']))[0]?.doc as { title?: string })
      ?.title,
    'changed since acceptance',
  )
})

for (
  let [kind, body] of [
    ['oversized', JSON.stringify([titled('too-large', 'x'.repeat(ROOM))])],
    [
      'secret',
      JSON.stringify([{
        entity: { eid: 'not-vaulted' },
        secret: { name: 'outbox-refusal', value: 'not-a-real-secret' },
        doc: { title: 'must not apply' },
      }]),
    ],
  ]
) {
  let o = object()
  let { graph } = await o.boot()
  let request = new Request('http://store/apply', {
    method: 'POST',
    headers: { ...KERNEL, [IDEMPOTENCY]: `outbox:${kind}` },
    body,
  })
  let before = o.writes()
  let response = await o.fetch(request)
  let status = response.status, error = (await response.json()).error
  let after = o.writes(), documents = await graph.read(parse('.doc'))
  test(`a${kind == 'oversized' ? 'n' : ''} ${kind} outbox intent is refused rather than applied without a receipt`, () => {
    assertEquals(status, 400)
    assertEquals(error, 'Refused')
    assertEquals(after, before)
    assertEquals(documents, [])
  })
}
