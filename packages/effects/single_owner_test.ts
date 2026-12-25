// A single-owner store drains recorded runs without distributed claims or
// incarnation start-up work. Durable attempts still distinguish a crash from
// a reported failure, and the same pool bounds handlers in either mode.
import { system } from '@yaks/fp'
import { type Bundle, type Comp, graph, type Storage } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal, ok, test, until } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { effects, type Opts } from './registry.ts'
import { owes, pooledBlog } from './testing.ts'
import { effectDoc, LATE } from './pool.ts'

let vocab = loadVocab([...pooledBlog.docs, {
  $defs: { boot: { effect: true, start: true } },
}])
let store = () => ram(vocab)
let proc = (
  storage: Storage = store(),
  opts: Partial<Opts> = {},
  schema = vocab,
) => {
  let ran: string[] = []
  let errors: unknown[] = []
  let writes: Bundle[] = []
  let fx = effects(schema, {
    singleOwner: true,
    defer: true,
    write: (b) => g.apply(b, { trusted: true }),
    report: (e) => void errors.push(e),
    ...opts,
  })
  let g = graph({ storage, vocab: schema, plugins: [fx] })
  let apply = g.apply
  g.apply = async (b, o) => {
    let result = await apply(b, o)
    writes.push(...result)
    return result
  }
  // The pool's writes to its runs, past apply (@yaks/graph `book`).
  let book = g.book
  g.book = async (b) => {
    let done = await book(b)
    writes.push(...b.filter((x) => !x.$delete && done.includes(x.entity.eid)))
    return done
  }
  fx.handle({
    post_note: (e) => void ran.push(e.entity.eid),
    post_gone: (e) => void ran.push(`gone ${e.entity.eid}`),
    post_swept: () => void ran.push('sweep'),
    boot: () => void ran.push('boot'),
  })
  return { g, fx, writes, ran, errors }
}
let post = (eid: string) => ({ entity: { eid }, post: { title: 'One' } })
let runs = async (a: ReturnType<typeof proc>) =>
  (await a.g.read('.effect')).map((b) => b.effect as Comp)
let effectWrites = (a: ReturnType<typeof proc>) =>
  a.writes.filter((b) => b.effect).map((b) => b.effect as Comp)
let noLeases = (a: ReturnType<typeof proc>) => {
  ok(!a.writes.some((b) => b.lease))
  for (let row of effectWrites(a)) {
    ok(!Object.keys(row).some((key) => key.startsWith('lease_')))
  }
}

let empty = await (async () => {
  let a = proc()
  await a.g.apply([post('p1')])
  await a.fx.work(a.g)
  let initially = a.ran.sort()
  a.writes.length = 0
  let next = proc(a.g.storage)
  for (let i = 0; i < 3; i++) await next.fx.work(next.g)
  return {
    initially,
    ran: next.ran,
    writes: next.writes,
    leases: await next.g.read('.lease'),
  }
})()

test('single owner empty wakes owe no start work and write nothing', () => {
  equal(empty.initially, ['p1', 'sweep'])
  equal(empty.ran, [])
  equal(empty.writes, [])
  equal(empty.leases, [])
})

test('single owner recorded success writes only attempt and outcome, without lease fields', async () => {
  let a = proc()
  await a.g.apply([post('p1')])
  noLeases(a)
  a.writes.length = 0
  await a.fx.work(a.g)
  equal(effectWrites(a).length, 2) // Two attempts; successes delete.
  equal(await runs(a), [])
  noLeases(a)
  equal(a.errors, [])
})

// Joining the empty pool is fixture setup; the writes must start their own
// runs. The birth, written at load, owes two handlers; the case times a
// change, which owes one more note, and checks every run either write owed.
let writerVocab = loadVocab([effectDoc, owes, {
  $defs: {
    post: {
      component: true,
      properties: {
        title: { type: 'string' },
        published: { type: 'boolean' },
      },
    },
    boot: { effect: true, start: true },
  },
}])
let writer = proc(ram(writerVocab), { defer: false }, writerVocab)
await writer.fx.work(writer.g)
await writer.g.apply([post('p1')])
await writer.fx.idle()

test('single owner writer-started runs contain no distributed claim', async () => {
  let a = writer
  await a.g.apply([{ entity: { eid: 'p1' }, post: { published: true } }])
  await a.fx.idle()
  equal(a.ran.sort(), ['p1', 'p1', 'sweep'])
  noLeases(a)
  equal(await runs(a), [])
})

test('single owner retries keep backoff and attempt limits without lease churn', async () => {
  let t = 0
  let a = proc(store(), {
    clock: { ...system, now: () => t },
    backoff: () => 10,
  })
  a.fx.handle({
    post_note: () => {
      throw Error('failed')
    },
  })
  await a.g.apply([post('p1')])
  a.writes.length = 0
  await a.fx.work(a.g)
  let note = () =>
    runs(a).then((rs) => rs.find((r) => r.handler == 'post_note')!)
  equal((await note()).attempts, 1)
  equal((await note()).next, new Date(10).toISOString())
  let count = effectWrites(a).length
  await a.fx.work(a.g)
  equal(effectWrites(a).length, count)
  t = 10
  await a.fx.work(a.g)
  equal((await note()).state, 'failed')
  equal((await note()).attempts, 2)
  equal(effectWrites(a).length, count + 2)
  noLeases(a)
})

// A run whose ending the store refused is still this attempt's: it waits and
// runs again, under the store's refusal, rather than reading next pass as a
// run whose process ended under it (T-165664).
test('a run whose ending the store refuses waits and runs again, not cut off', async () => {
  let t = 0
  let a = proc(store(), {
    clock: { ...system, now: () => t },
    backoff: () => 10,
  })
  let refusing = true
  let book = a.g.book
  // Every run's ending refused: post_note's and post_swept's.
  a.g.book = (b) =>
    refusing && b.some((x) => x.$delete)
      ? Promise.reject(Error('no such index'))
      : book(b)
  await a.g.apply([post('p1')])
  for (let i = 0; i < 3; i++) await a.fx.work(a.g)
  let note = () =>
    runs(a).then((rs) => rs.find((r) => r.handler == 'post_note'))
  equal(a.ran.filter((r) => r == 'p1'), ['p1'])
  let held = await note()
  equal([held?.state, held?.attempts, held?.error, held?.next], [
    'pending',
    1,
    'no such index',
    new Date(10).toISOString(),
  ])
  // Each run's refusal reported once, as what it is; neither as a run cut off.
  equal(a.errors.map((e) => (e as Error).message), [
    'no such index',
    'no such index',
  ])
  refusing = false
  t = 10
  await a.fx.work(a.g)
  equal(a.ran.filter((r) => r == 'p1'), ['p1', 'p1'])
  equal(await note(), undefined)
})

for (let legacy of [false, true]) {
  test(`single owner recovers interrupted runs without replaying unsafe work (legacy ${legacy})`, async () => {
    let a = proc()
    await a.g.apply([
      { entity: { eid: 'p1' } },
      { entity: { eid: 'old' } },
    ])
    // Recorded just before a crash. Legacy claims must not delay the sole owner.
    for (
      let [id, handler] of [['safe', 'post_note'], ['unsafe', 'post_gone']]
    ) {
      await a.g.apply([{
        entity: { eid: id },
        effect: {
          handler,
          target: 'p1',
          comp: 'post',
          kind: 'created',
          state: 'pending',
          attempts: 1,
          ...(legacy
            ? {
              lease_owner: 'old',
              lease_token: 'old-token',
              lease_expiry: new Date(1_000_000).toISOString(),
            }
            : {}),
        },
      }], { trusted: true })
    }
    a.writes.length = 0
    await a.fx.work(a.g)
    equal(a.ran, ['p1'])
    let rs = await runs(a)
    equal(rs.find((r) => r.handler == 'post_note'), undefined)
    equal(rs.find((r) => r.handler == 'post_gone')?.state, 'failed')
    equal(effectWrites(a).length, 2)
    noLeases(a)
  })
}

// A run cut off in its last attempt: by a deploy where it started under other
// code, which runs that attempt again; by a crash under this code, or where
// the host names none, which spends it and is reported.
for (
  let [started, now, again] of [
    ['v1', 'v2', true],
    ['v2', 'v2', false],
    [undefined, undefined, false],
  ] as const
) {
  test(`a run cut off in its last attempt, started under ${started} and resumed under ${now}`, async () => {
    let a = proc(store(), { version: now })
    await a.g.apply([{ entity: { eid: 'p1' } }])
    await a.g.apply([{
      entity: { eid: 'cut' },
      effect: {
        handler: 'post_note',
        target: 'p1',
        comp: 'post',
        kind: 'created',
        state: 'pending',
        attempts: 3,
        ...started ? { version: started } : {},
      },
    }], { trusted: true })
    await a.fx.work(a.g)
    let run = (await runs(a)).find((r) => r.handler == 'post_note')
    equal(a.ran, again ? ['p1'] : [])
    equal(run?.state, again ? undefined : 'failed')
    equal(a.errors.length, again ? 0 : 1)
  })
}

// A crash under the same code waits its backoff before its next attempt, so
// restarts every few seconds do not spend a run's attempts in seconds
// (bug b18f146c).
test('a run interrupted under its own version waits its backoff, then runs', async () => {
  let t = 0
  let a = proc(store(), {
    version: 'v1',
    clock: { ...system, now: () => t },
    backoff: () => 10,
  })
  await a.g.apply([{ entity: { eid: 'p1' } }])
  await a.g.apply([{
    entity: { eid: 'crashed' },
    effect: {
      handler: 'post_note',
      target: 'p1',
      comp: 'post',
      kind: 'created',
      state: 'pending',
      attempts: 1,
      version: 'v1',
    },
  }], { trusted: true })
  await a.fx.work(a.g)
  let note = () =>
    runs(a).then((rs) => rs.find((r) => r.handler == 'post_note'))
  equal(a.ran, [])
  let held = await note()
  equal([held?.state, held?.attempts, held?.next], [
    'pending',
    1,
    new Date(10).toISOString(),
  ])
  equal(a.errors, [])
  t = 10
  await a.fx.work(a.g)
  equal(a.ran, ['p1'])
  equal(await note(), undefined)
})

test('an attempt records the code version it started on', async () => {
  let a = proc(store(), { version: 'v1', report: () => {} })
  a.fx.handle({ post_note: () => Promise.reject(new Error('no')) })
  await a.g.apply([post('p1')])
  await a.fx.work(a.g)
  let run = (await runs(a)).find((r) => r.handler == 'post_note')
  equal([run?.attempts, run?.version], [1, 'v1'])
})

for (let singleOwner of [true, false]) {
  test(`pool capacity and overlapping drains run each owed handler once (${singleOwner})`, async () => {
    let a = proc(store(), { singleOwner, max: 2 })
    let release = Promise.withResolvers<void>()
    let full = Promise.withResolvers<void>()
    let active = 0, peak = 0
    a.fx.handle({
      post_note: async (e) => {
        peak = Math.max(peak, ++active)
        a.ran.push(e.entity.eid)
        if (active == 2) full.resolve()
        await release.promise
        active--
      },
      post_swept: () => {},
      boot: () => {},
    })
    await a.g.apply([post('p1'), post('p2'), post('p3')])
    let draining = a.fx.work(a.g)
    await full.promise
    let other = a.fx.work(a.g)
    release.resolve()
    await Promise.all([draining, other])
    await a.fx.idle()
    equal(a.ran.sort(), ['p1', 'p2', 'p3'])
    equal(peak, 2)
    equal(a.errors, [])
    if (singleOwner) noLeases(a)
  })
}

test('a drain whose turn came back late still fills its free slots', async () => {
  // The drain's first turn comes back late, by the pool's clock.
  let skew = 0
  let a = proc(store(), {
    max: 2,
    clock: {
      now: () => system.now() + skew,
      after: (ms, fn) =>
        system.after(ms, () => {
          if (!ms && !skew) skew = LATE + 1
          fn()
        }),
    },
  })
  // Each run waits for the other to start.
  let both = Promise.withResolvers<void>()
  a.fx.handle({
    post_note: async (e) => {
      a.ran.push(e.entity.eid)
      if (a.ran.length == 2) both.resolve()
      await both.promise
    },
    post_swept: () => {},
    boot: () => {},
  })
  await a.g.apply([post('p1'), post('p2')])
  await a.fx.work(a.g)
  ok(skew)
  equal(a.ran.sort(), ['p1', 'p2'])
  equal(a.errors, [])
})

test('single owner live work and idle never renew claims or take presence duties', async () => {
  let t = 0
  let a = proc(store(), {
    owner: 'sole',
    lease: 4,
    clock: { ...system, now: () => t },
  })
  let release = Promise.withResolvers<void>()
  a.fx.handle({
    post_note: async () => {
      await release.promise
    },
  })
  await a.g.apply([post('p1')])
  a.writes.length = 0
  let signal = new AbortController()
  let serving = a.fx.work(a.g, signal.signal)
  await until(() => a.fx.running().some((r) => r.handler == 'post_note'))
  t = 1_000_000
  a.fx.wake()
  // Wait for a pass, without sleeping: its first look at the queue marks
  // the boundary.
  let rows = a.g.rows
  let passed = Promise.withResolvers<void>()
  a.g.rows = (...args) => {
    passed.resolve()
    return rows(...args)
  }
  await passed.promise
  signal.abort()
  await serving
  let count = effectWrites(a).length
  let waiting = a.fx.idle()
  release.resolve()
  await waiting
  equal(effectWrites(a).length, count)
  noLeases(a)
  equal(a.errors, [])
})

test('single owner progress restores attempts before a later failure', async () => {
  let t = 0, calls = 0
  let a = proc(store(), {
    clock: { ...system, now: () => t },
    backoff: () => 10,
  })
  a.fx.handle({
    post_note: async (_e, _tx, _write, attempt) => {
      calls++
      if (calls == 2) {
        if (!attempt) throw Error('missing pooled attempt')
        ok(attempt.last())
        await attempt.progressed()
        ok(!attempt.last())
      }
      if (calls <= 2) throw Error('later failure')
    },
  })
  await a.g.apply([post('p1')])
  a.writes.length = 0
  await a.fx.work(a.g)
  t = 10
  await a.fx.work(a.g)
  let note = () =>
    runs(a).then((rs) => rs.find((r) => r.handler == 'post_note')!)
  equal((await note()).attempts, 1)
  equal((await note()).state, 'pending')
  t = 20
  await a.fx.work(a.g)
  equal(calls, 3)
  equal(await note(), undefined)
  noLeases(a)
  equal(a.errors.length, 2)
})

test('a drain that hands its runs over answers while they go, and another starts more', async () => {
  let a = proc(), slow = Promise.withResolvers<void>()
  let held: Promise<unknown>[] = []
  a.fx.handle({
    post_note: async (e) => {
      a.ran.push(e.entity.eid)
      if (e.entity.eid == 'p1') await slow.promise
    },
  })
  let work = () =>
    a.fx.work(a.g, undefined, { hold: (run) => void held.push(run) })
  let notes = () => a.ran.filter((x) => x.startsWith('p'))
  try {
    await a.g.apply([post('p1')])
    ok(await work())
    equal(notes(), ['p1'])
    await a.g.apply([post('p2')])
    ok(await work())
    equal(notes(), ['p1', 'p2'])
    equal(a.fx.running().some((r) => r.target == 'p1'), true)
  } finally {
    slow.resolve()
    await Promise.all(held)
  }
  equal(await runs(a), [])
})
