/// <reference lib="deno.ns" />
// The pool: a commit writes down what it owes, whoever wrote it, and any
// number of processes over the same storage claim those runs and run each
// once. Two processes here are two graphs over one store.

import { assert, assertEquals } from '@std/assert'
import {
  type Access,
  book,
  type Bundle,
  type Comp,
  dead,
  detached,
  graph,
  guard,
  mint,
  type Reads,
  type Storage,
} from '@yaks/graph'
import { ram } from '@yaks/ram'
import { after, system } from '@yaks/fp'
import { loadVocab, pick } from '@yaks/vocab'
import { parse, whole } from '@yaks/query'
import { memory } from '../graph/testing.ts'
import { test, until } from '@yaks/testing'
import { enqueue } from './enqueue.ts'
import { effects, type Handler, type Opts } from './registry.ts'
import { leaseEid, released } from './lease.ts'
import { LATE, POOL, working } from './pool.ts'
import { pooledBlog } from './testing.ts'

let store = () => ram(pooledBlog, { number: true })

// A process over `storage`: its graph, its registry, and what its effects did.
let proc = (storage: Storage, opts: Partial<Opts> = {}) => {
  let ran: string[] = []
  let oops: unknown[] = []
  let fx = effects(pooledBlog, {
    write: (b) => g.apply(b, { trusted: true }),
    report: (e) => void oops.push(e),
    ...opts,
  })
  let g = graph({ storage, vocab: pooledBlog, plugins: [fx] })
  if (opts.owner) g.apply([{ entity: { eid: opts.owner }, subscriber: {} }])
  let note: Handler = (e) => void ran.push(`${e.kind} ${e.entity.eid}`)
  return { g, fx, ran, oops, note }
}

let post = (eid: string, comp: Comp = { title: 'One' }) => ({
  entity: { eid },
  post: comp,
})

type Reader = { read: Reads<Bundle[] | Promise<Bundle[]>> }

let rows = async (g: Reader, q = '.effect') =>
  (await g.read(whole(q))).map((b) => b[q.slice(1)] as Comp)

// The runs written down, as `handler target state`, in a stable order.
let owed = async (g: Reader) =>
  (await rows(g)).map((e) => `${e.handler} ${e.target} ${e.state}`).sort()

// The first run written down for `handler` and `target`.
let run = async (g: Reader, handler: string, target = 'p1') =>
  (await rows(g)).find((e) => e.handler == handler && e.target == target)!

test('a commit writes down what it owes, and a writer working nothing runs none', async () => {
  let a = proc(store())
  a.fx.handle({ post_note: a.note })
  await a.g.apply([post('p1')])
  await a.fx.idle()
  assertEquals(a.ran, [])
  assertEquals(await owed(a.g), [
    'post_note p1 pending',
  ])
})

test('a declared effect owes no row until its handler is registered', async () => {
  let a = proc(store())
  await a.g.apply([post('p0')])
  assertEquals(await owed(a.g), [])
  a.fx.handle({ post_note: a.note })
  await a.g.apply([post('p1')])
  assertEquals(await owed(a.g), ['post_note p1 pending'])
})

test('a waiting pool starts selected handlers on commit and drains the rest later', async () => {
  let a = proc(store(), {
    singleOwner: true,
    defer: (handler) => handler == 'post_gone',
  })
  a.fx.handle({ post_note: a.note, post_gone: a.note })
  await a.fx.work(a.g, undefined, 0)
  await a.g.apply([post('p1')])
  await a.fx.idle()
  assertEquals(a.ran, ['created p1'])
  await a.g.apply([{ entity: { eid: 'p1' }, $delete: true }])
  await a.fx.idle()
  assertEquals(a.ran, ['created p1'])
  await a.fx.work(a.g)
  assertEquals(a.ran, ['created p1', 'removed p1'])
})

test('a batch that never commits owes nothing', async () => {
  let a = proc(store())
  await a.g.apply([post('p1')], { check: true })
  assertEquals(await owed(a.g), [])
})

// Exercise the registry's commit hooks over Map transactions: the behavior
// here is scheduling committed events, rather than graph write admission.
let committingWords = loadVocab([
  pick(pooledBlog.docs[0], ['entity', 'post']),
  pick(pooledBlog.docs[1], ['effect']),
  pick(pooledBlog.docs[2], ['post_note', 'post_gone']),
])
let committingStore = memory()
let committedNotes = parse('.effect.handler=post_note')
let committedRuns: string[] = []
// The scheduling host needs guarded persistence and committed reads. Its
// private store has no other entities depending on effect rows.
let commitWrite = (bundles: Bundle[]) =>
  committingStore.tx((tx) =>
    after(
      guard(bundles, tx, committingWords),
      (ready) =>
        after(
          tx.remove(ready.filter(dead).map((b) => b.entity)),
          () => after(tx.patch(ready.filter((b) => !dead(b))), () => ready),
        ),
    )
  )
let committingOutside = detached(committingStore)
let committingGraph: Access = {
  vocab: committingWords,
  get: committingStore.get,
  read: committingStore.read,
  rows: committingStore.rows,
  outside: committingOutside,
  apply: commitWrite,
  book: (bundles) => book(committingStore, committingWords, bundles),
}
let committingFx = effects(committingWords, {
  singleOwner: true,
  write: commitWrite,
})
let committedGone: unknown[] = []
committingFx.handle({
  post_note: (e) => void committedRuns.push(`${e.kind} ${e.entity.eid}`),
  post_gone: (e) => void committedGone.push(e.before?.post),
})
// This private store starts empty; join the worker without a backlog pass.
await committingFx.work(committingGraph, undefined, 0)
let commitPost = (bundle: Bundle) => {
  let context = { graph: committingGraph, transaction: {} }
  return after(
    committingStore.tx((tx) =>
      after(
        committingFx.hooks!.precondition!([bundle], tx, undefined, context),
        (ready) => {
          tx.remove(ready.filter(dead).map((b) => b.entity))
          tx.patch(ready.filter((b) => !dead(b)))
          return committingFx.hooks!.commit!(ready, tx, undefined, context)
        },
      )
    ),
    (committed) =>
      committingFx.hooks!.effect!(
        committed.map((b) => ({ ...b })),
        committingOutside,
        undefined,
        context,
      ),
  )
}

test('a process working the pool runs what it writes, once committed', async () => {
  await commitPost(post('p1'))
  await commitPost(post('p1', { published: true }))
  await commitPost(post('p1', { title: 'Two' }))
  await committingFx.idle()
  assertEquals(committedRuns, ['created p1', 'changed p1'])
  assertEquals(await committingStore.rows(committedNotes), [])
})

test('a run owed for a removal is handed what the commit removed', async () => {
  let eid = '00000000-0000-4000-8000-000000000001'
  await commitPost(post(eid))
  await commitPost({ entity: { eid }, $delete: true })
  await committingFx.idle()
  assertEquals(committedGone, [{ title: 'One' }])
})

test('a pooled event retains all components moved on its target', async () => {
  let a = proc(store())
  let touched: string[][] = []
  a.fx.handle({ post_note: (e) => void touched.push(e.touched ?? []) })
  await a.g.apply([post('p1')])
  assert((await run(a.g, 'post_note')).touched)
  await a.fx.work(a.g)
  assert(touched[0].includes('post'))
  assert(touched[0].includes('created'))
})

test('a delayed effect retains the publication time of its committed change', async () => {
  let now = 1000, seen: (string | undefined)[] = []
  let a = proc(store(), { clock: { ...system, now: () => now } })
  a.fx.handle({ post_note: (event) => void seen.push(event.at) })
  await a.g.apply([post('p1')])
  now = 50_000
  await a.fx.work(a.g)
  assertEquals(seen, [new Date(1000).toISOString()])
})

test('what one process wrote, another runs, and only one of many', async () => {
  let s = store()
  let [w, a, b] = [proc(s), proc(s), proc(s)]
  let ran: string[] = []
  for (let p of [a, b]) {
    p.fx.handle({ post_note: (e) => void ran.push(e.entity.eid) })
  }
  w.fx.handle({ post_note: w.note })
  await w.g.apply([post('p1')])
  await Promise.all([a.fx.work(a.g), b.fx.work(b.g)])
  await Promise.all([a.fx.idle(), b.fx.idle()])
  assertEquals(ran, ['p1'])
  assertEquals(await run(w.g, 'post_note'), undefined)
})

// Over a synchronous storage a backlog never waits on anything, so without a
// pause it would hold its host's thread from the first run to the last.
test('a worker clearing a backlog lets its host answer between passes', async () => {
  let a = proc(store(), { max: 1 })
  a.fx.handle({ post_note: a.note })
  await a.g.apply([post('p1'), post('p2'), post('p3')])
  let heard: number[] = []
  setTimeout(() => heard.push(a.ran.length))
  await a.fx.work(a.g)
  assertEquals(a.ran.length, 3)
  assert(heard[0] < 3, `answered after ${heard[0]} of 3 runs`)
})

test('a worker refills a freed slot while another handler is still running', async () => {
  let a = proc(store(), { max: 2, defer: true })
  let slow = Promise.withResolvers<void>()
  let fast = Promise.withResolvers<void>()
  let active = 0, peak = 0, ended = false
  a.fx.handle({
    post_note: async (e) => {
      peak = Math.max(peak, ++active)
      a.ran.push(e.entity.eid)
      try {
        if (e.entity.eid == 'slow') await slow.promise
        if (e.entity.eid == 'fast') {
          await fast.promise
          await a.g.apply([post('next')])
        }
      } finally {
        active--
      }
    },
  })
  await a.g.apply([post('slow'), post('fast')])
  let work = a.fx.work(a.g).then(() => ended = true)
  try {
    await until(() => a.ran.length == 2)
    assertEquals(peak, 2)
    fast.resolve()
    await until(() => a.ran.includes('next'), { timeout: 500 })
    assertEquals(peak, 2)
    assertEquals(ended, false)
  } finally {
    slow.resolve()
    fast.resolve()
    await work
  }
  assertEquals(active, 0)
  assertEquals(await run(a.g, 'post_note', 'next'), undefined)
  assertEquals(a.oops, [])
})

// A worker that stays up, over `count` posts whose runs wait on a gate each:
// what it started, and a way to let one finish.
let gated = async (count: number, opts: Partial<Opts> = {}) => {
  let a = proc(store(), { defer: true, ...opts })
  let gates = new Map<string, () => void>()
  a.fx.handle({
    post_note: (e) =>
      new Promise<void>((done) => {
        a.ran.push(e.entity.eid)
        gates.set(e.entity.eid, done)
      }),
  })
  await a.g.apply(Array.from({ length: count }, (_, i) => post(`p${i}`)))
  let up = new AbortController()
  let serving = a.fx.work(a.g, up.signal)
  let stop = async () => {
    up.abort()
    for (let done of gates.values()) done()
    await serving
    await a.fx.idle()
  }
  return { ...a, finish: (eid: string) => gates.get(eid)!(), stop }
}

test('a worker that stays up starts no more than max, and fills a freed slot at once', async () => {
  let a = await gated(4, { max: 2 })
  try {
    await until(() => a.ran.length == 2)
    assertEquals(a.fx.running().length, 2)
    a.finish(a.ran[0])
    // Sooner than the next pass, a second (CAP) away.
    await until(() => a.ran.length == 3, { timeout: 500 })
    assertEquals(a.fx.running().length, 2)
  } finally {
    await a.stop()
  }
})

// What a run is told of waiting in its handler, by how its pool is worked.
let staying = async (opts: Partial<Opts>, standing = true) => {
  let a = proc(store(), { defer: true, ...opts })
  let told: (boolean | undefined)[] = []
  a.fx.handle({
    post_note: (_e, _tx, _write, run) => void told.push(run?.stays),
  })
  if (!standing) {
    await a.g.apply([post('p1')])
    await a.fx.work(a.g)
    return told
  }
  let up = new AbortController()
  let serving = a.fx.work(a.g, up.signal)
  await a.g.apply([post('p1')])
  await until(() => told.length == 1)
  up.abort()
  await serving
  await a.fx.idle()
  return told
}
let stays = {
  standing: await staying({}),
  bounded: await staying({ max: 2 }),
  passing: await staying({}, false),
}

test('a run may wait in its handler only on a standing worker with no max', () => {
  assertEquals(stays, { standing: [true], bounded: [false], passing: [false] })
})

test('a worker told no max takes runs a page a turn while its turns come back on time', async () => {
  // Turns come back `late` ms behind: a full event loop, by the pool's clock.
  let late = LATE + 1, skew = 0, turns = 0
  let clock = {
    now: () => Date.now() + skew,
    after: (ms: number, fn: () => void) =>
      system.after(ms, () => {
        if (!ms) turns++, skew += late
        fn()
      }),
  }
  let a = await gated(100, { clock })
  try {
    // The first turn is the first page; every turn after came back late.
    await until(() => turns > 5)
    assertEquals(a.fx.running().length, 32)
    late = 0
    await until(() => a.ran.length == 100)
    assertEquals(a.fx.running().length, 100)
  } finally {
    await a.stop()
  }
})

test('a run that throws comes back due, and rests failed once its tries are spent', async () => {
  let t = 0
  let a = proc(store(), { clock: { ...system, now: () => t } })
  let tries = 0
  a.fx.handle({
    post_note: () => {
      tries++
      throw new Error('no')
    },
  })
  await a.fx.work(a.g)
  await a.g.apply([post('p1')])
  await a.fx.idle()
  assertEquals((await run(a.g, 'post_note')).state, 'pending')
  assertEquals((await run(a.g, 'post_note')).error, 'no')
  // Waiting out its backoff: nothing runs early.
  t = 500
  await a.fx.work(a.g)
  assertEquals(tries, 1)
  t = 1_000
  await a.fx.work(a.g)
  assertEquals(tries, 2)
  // `post_note` declares two tries.
  assertEquals((await run(a.g, 'post_note')).state, 'failed')
  assertEquals((await run(a.g, 'post_note')).error, 'no')
  assertEquals(a.oops.length, 2)
})

test('a refusal that ends a run is reported as a failure, caused by it', async () => {
  let t = 0
  let a = proc(store(), { clock: { ...system, now: () => t } })
  let gone = Object.assign(new Error('no such file'), { name: 'NotFound' })
  a.fx.handle({
    post_note: () => {
      throw gone
    },
  })
  await a.fx.work(a.g)
  await a.g.apply([post('p1')])
  await a.fx.idle()
  t = 1_000
  await a.fx.work(a.g)
  await a.fx.idle()
  assertEquals((await run(a.g, 'post_note')).state, 'failed')
  let last = a.oops.at(-1) as Error
  assertEquals([a.oops.length, last.name, last.message, last.cause], [
    2,
    'Error',
    'no such file',
    gone,
  ])
})

test('a run found with its tries already spent is reported as it is left failed', async () => {
  let t = 0
  let s = store()
  let opts = { clock: { ...system, now: () => t } }
  let a = proc(s, opts)
  a.fx.handle({
    post_note: () => {
      throw new Error('no')
    },
  })
  await a.fx.work(a.g)
  await a.g.apply([post('p1')])
  await a.fx.idle()
  let [row] = await a.g.read(whole('.effect&*'))
  // As a declaration that has since lowered its tries leaves it.
  await a.g.apply([{
    entity: row.entity,
    effect: { ...row.effect as Comp, attempts: 2 },
  }], { trusted: true })
  t = 1_000
  let b = proc(s, opts)
  b.fx.handle({ post_note: b.note })
  await b.fx.work(b.g)
  await b.fx.idle()
  assertEquals([b.ran, (await run(b.g, 'post_note')).state], [[], 'failed'])
  assertEquals(b.oops.map(String), ['Error: post_note: no'])
})

test('an error asking to be retried waits as long as it asks, unreported until its last try', async () => {
  let t = 0
  let a = proc(store(), { clock: { ...system, now: () => t } })
  let tries = 0
  a.fx.handle({
    post_note: () => {
      tries++
      throw Object.assign(new Error('busy'), { retry: { after: 5_000 } })
    },
  })
  await a.fx.work(a.g)
  await a.g.apply([post('p1')])
  await a.fx.idle()
  assertEquals(a.oops, [])
  // The backoff alone would be a second; the error asked for five.
  t = 4_999
  await a.fx.work(a.g)
  assertEquals(tries, 1)
  t = 5_000
  await a.fx.work(a.g)
  assertEquals([tries, (await run(a.g, 'post_note')).state], [2, 'failed'])
  assertEquals(a.oops.length, 1)
})

// What a store past the rows it may spend throws (@yaks/durable-object
// `Stopped`): a wait that is no failure.
let stop = () =>
  Object.assign(new Error('stopped'), { retry: { after: 5_000, defer: true } })

test('a run its store stopped waits it out as the same attempt, however often', async () => {
  let t = 0
  let a = proc(store(), { clock: { ...system, now: () => t } })
  let tries = 0
  a.fx.handle({
    post_note: () => {
      if (++tries < 4) throw stop()
    },
  })
  await a.fx.work(a.g)
  await a.g.apply([post('p1')])
  await a.fx.idle()
  for (t of [4_999, 5_000, 10_000, 15_000]) await a.fx.work(a.g)
  await a.fx.idle()
  assertEquals([tries, a.oops], [4, []])
  assertEquals((await a.g.read('.effect&*')).length, 0)
})

// A single-owner store refusing every write for 5 s once a run `shut`s it,
// but the pool's own word on how a run ended, which it writes `free`
// (@yaks/durable-object `Ceiling.free`). Each of `at` is a new instance over
// the same storage, as an object evicted between wakes is: how often the run
// went, and the rows left behind.
let shutting = async (
  run: (n: number, shut: () => void) => void,
  at: number[],
) => {
  let t = 0, until = 0, tries = 0, freed = 0
  let storage = store()
  let wake = () => {
    let a = proc(storage, {
      singleOwner: true,
      clock: { ...system, now: () => t },
      free: async (write) => {
        freed++
        try {
          return await write()
        } finally {
          freed--
        }
      },
    })
    a.fx.handle({
      post_note: () => run(++tries, () => void (until = t + 5_000)),
    })
    let refusing: Access = {
      ...a.g,
      apply: (b, o) =>
        t < until && !freed ? Promise.reject(stop()) : a.g.apply(b, o),
    }
    return { ...a, refusing }
  }
  let a = wake()
  await a.fx.work(a.refusing)
  await a.g.apply([post('p1')])
  await a.fx.idle()
  let oops = [...a.oops]
  for (t of at) {
    a = wake()
    await a.fx.work(a.refusing)
    await a.fx.idle()
    oops.push(...a.oops)
  }
  return { tries, left: (await a.g.read('.effect&*')).length, oops }
}

test('a run its store stopped mid-run runs again after the wait as the same attempt, on the next instance', async () => {
  let ran = await shutting((n, shut) => {
    if (n > 3) return
    shut()
    throw stop()
  }, [4_999, 5_000, 10_000, 15_000])
  assertEquals(ran, { tries: 4, left: 0, oops: [] })
})

test('a run that finished while its store was stopped is not run again by the next instance', async () => {
  let ran = await shutting((_, shut) => shut(), [4_999, 5_000, 10_000])
  assertEquals(ran, { tries: 1, left: 0, oops: [] })
})

test('an error asking to be retried that passes on its next try is never reported', async () => {
  let t = 0
  let a = proc(store(), { clock: { ...system, now: () => t } })
  let tries = 0
  a.fx.handle({
    post_note: () => {
      if (++tries == 1) {
        throw Object.assign(new Error('3040: Capacity temporarily exceeded'), {
          retry: {},
        })
      }
    },
  })
  await a.fx.work(a.g)
  await a.g.apply([post('p1')])
  await a.fx.idle()
  t = 1_000
  await a.fx.work(a.g)
  await a.fx.idle()
  assertEquals([tries, a.oops], [2, []])
  assertEquals((await a.g.read('.effect&*')).length, 0)
})

test('a run that got somewhere counts its next failure as its first', async () => {
  let t = 0
  let a = proc(store(), { clock: { ...system, now: () => t } })
  let last: boolean[] = []
  a.fx.handle({
    post_note: async (_e, _tx, _write, attempt) => {
      last.push(attempt!.last())
      if (last.length == 2) {
        await attempt!.progressed()
        last.push(attempt!.last())
      }
      throw new Error('no')
    },
  })
  await a.fx.work(a.g)
  await a.g.apply([post('p1')])
  await a.fx.idle()
  for (t of [1_000, 2_000]) await a.fx.work(a.g)
  // `post_note` declares two tries: the second attempt was its last until it
  // got somewhere, and then the third was.
  assertEquals(last, [false, true, false, true])
  assertEquals((await run(a.g, 'post_note')).state, 'failed')
})

test('a run its worker dropped is run again, unless running twice is not safe', async () => {
  let s = store()
  let eid = '00000000-0000-4000-8000-000000000001'
  // A worker that claims both runs as it writes them, and dies in both.
  let dead = proc(s, { lease: 10, clock: { ...system, now: () => 0 } })
  let hang = () => new Promise(() => {})
  dead.fx.handle({ post_note: hang, post_gone: hang })
  await dead.fx.work(dead.g)
  await dead.g.apply([post(eid)])
  await dead.g.apply([{ entity: { eid }, post: null }])
  let next = proc(s, { clock: { ...system, now: () => 1_000 } })
  next.fx.handle({ post_note: next.note, post_gone: next.note })
  await next.fx.work(next.g)
  await next.fx.idle()
  assertEquals(next.ran, [`created ${eid}`])
  assertEquals(await run(next.g, 'post_note', eid), undefined)
  assertEquals((await run(next.g, 'post_gone', eid)).state, 'failed')
})

let recorded = await (async () => {
  let s = store()
  let writer = proc(s, { owes: 'declared' })
  await writer.g.apply([post('p1'), post('p2')])
  let ran: string[] = []
  let open = () => {
    let p = proc(s)
    p.fx.handle({ post_swept: (e) => void ran.push(e.entity.eid) })
    return p
  }
  let [a, b] = [open(), open()]
  await Promise.all([a.fx.work(a.g), b.fx.work(b.g)])
  await Promise.all([a.fx.idle(), b.fx.idle()])
  let first = [...ran].sort()
  let c = open()
  await c.fx.work(c.g)
  let restarted = [...ran].sort()
  await writer.g.apply([post('p3')])
  await c.fx.work(c.g)
  return { first, restarted, later: ran.sort() }
})()

test('writers record work before any worker exists and competing workers run it once', () => {
  assertEquals(recorded.first, ['p1', 'p2'])
  assertEquals(recorded.restarted, ['p1', 'p2'])
  assertEquals(recorded.later, ['p1', 'p2', 'p3'])
})

// Code for every effect the blog declares, so a worker can serve the pool.
let every = (note: Handler) => ({
  post_note: note,
  post_gone: note,
  post_swept: () => {},
})

test('a pass on the way through leaves the pool to a process that stays', async () => {
  let s = store()
  let server = proc(s, { owner: 'server' })
  let cli = proc(s, { owner: 'cli' })
  server.fx.handle(every(server.note))
  cli.fx.handle(every(cli.note))
  await cli.g.apply([post('p1')])
  let up = new AbortController()
  let serving = server.fx.work(server.g, up.signal)
  await until(() => server.ran.length)
  await cli.g.apply([post('p2')])
  await cli.fx.work(cli.g)
  assertEquals(cli.ran, [])
  assertEquals(server.ran, ['created p1'])
  assertEquals((await run(cli.g, 'post_note', 'p2')).state, 'pending')
  up.abort()
  await serving
  // Its presence goes with it, and the next pass through works the pool.
  assertEquals(
    (await rows(cli.g, '.lease')).filter((r) =>
      r.name != '@yaks/effects/expire'
    ),
    [],
  )
  await cli.fx.work(cli.g)
  await cli.fx.idle()
  assertEquals(cli.ran, ['created p2'])
})

test('a process working only some effects leaves the rest to a pass through', async () => {
  let s = store()
  let eid = '00000000-0000-4000-8000-000000000001'
  let some = proc(s, { owner: 'some' })
  let cli = proc(s, { owner: 'cli' })
  some.fx.handle({ post_gone: some.note })
  cli.fx.handle(every(cli.note))
  await cli.g.apply([post(eid)])
  await cli.g.apply([{ entity: { eid }, $delete: true }])
  let up = new AbortController()
  let serving = some.fx.work(some.g, up.signal)
  // It has been through a pass, so it would be present by now if it were.
  await until(() => some.ran.length)
  await cli.g.apply([post('p1')])
  await cli.fx.work(cli.g)
  await cli.fx.idle()
  assert(cli.ran.includes('created p1'), cli.ran.join())
  up.abort()
  await serving
})

test('a thread that wrote runs down wakes the worker beside it', async () => {
  let s = store()
  let server = proc(s, { owner: 'server' })
  server.fx.handle(every(server.note))
  let up = new AbortController()
  let serving = server.fx.work(server.g, up.signal)
  await until(async () => (await rows(server.g, '.lease')).length)
  let beside = proc(s, { nudge: () => server.fx.wake() })
  beside.fx.handle({ post_note: beside.note })
  await beside.g.apply([post('p1')])
  // Well inside the pass the worker would otherwise wait for.
  await until(() => server.ran.length, { timeout: 500 })
  assertEquals(server.ran, ['created p1'])
  up.abort()
  await serving
})

let wide = await (async () => {
  let s = store()
  let cli = proc(s)
  cli.fx.handle(every(cli.note))
  await cli.g.apply(Array.from({ length: 64 }, (_, i) => post(`p${i}`)))
  return s
})()

test('a worker that stays drains a backlog wider than a pass without waiting between them', async () => {
  let drained = Promise.withResolvers<'drained'>()
  let idle = Promise.withResolvers<'idle'>()
  let server = proc(wide, {
    owner: 'server',
    clock: {
      now: () => 0,
      after: (ms, go) => {
        // Short yields run; an idle nap cannot end on its own.
        if (ms == 0) queueMicrotask(go)
        else idle.resolve('idle')
        return () => {}
      },
    },
  })
  server.fx.handle(every((...args) => {
    server.note(...args)
    if (server.ran.length == 64) drained.resolve('drained')
  }))
  let up = new AbortController()
  let serving = server.fx.work(server.g, up.signal)
  try {
    assertEquals(
      await Promise.race([drained.promise, idle.promise]),
      'drained',
    )
    assertEquals(
      server.ran.sort(),
      Array.from({ length: 64 }, (_, i) => `created p${i}`).sort(),
    )
  } finally {
    up.abort()
    await serving
    await server.fx.idle()
  }
})

test('a process that stops leaves what it writes next for the others', async () => {
  let a = proc(store())
  a.fx.handle({ post_note: a.note })
  await a.fx.work(a.g)
  await a.fx.stop()
  await a.g.apply([post('p1')])
  await a.fx.idle()
  assertEquals(a.ran, [])
  assert(!(await run(a.g, 'post_note')).lease_owner)
})

test('repeated live work calls share a worker until its owning signal stops it', async () => {
  let watches = 0, left = 0
  let a = proc(store(), {
    watch: () => {
      watches++
      return () => {
        left++
      }
    },
  })
  a.fx.handle({ post_note: a.note })
  let up = new AbortController(), other = new AbortController()
  let serving = a.fx.work(a.g, up.signal)
  let sharing = a.fx.work(a.g, other.signal)
  try {
    await until(() => watches > 0)
    other.abort()
    await a.g.apply([post('p1')])
    a.fx.wake()
    await until(() => a.ran.length == 1)
    assertEquals(watches, 1)
    assertEquals(left, 0)
  } finally {
    up.abort()
    other.abort()
    await Promise.all([serving, sharing])
    await a.fx.stop()
  }
  assertEquals(left, 1)
  assertEquals(a.oops, [])
  let next = new AbortController()
  let resumed = a.fx.work(a.g, next.signal)
  try {
    await until(() => watches == 2)
    await a.g.apply([post('p2')])
    a.fx.wake()
    await until(() => a.ran.length == 2)
  } finally {
    next.abort()
    await resumed
    await a.fx.stop()
  }
  assertEquals(left, 2)
})

test('a worker told to stop claims nothing more, and keeps what it is running until it ends', async () => {
  let s = store()
  let t = 0
  let server = proc(s, {
    owner: 'server',
    lease: 40,
    clock: { ...system, now: () => t },
  })
  let finish!: () => void
  let going = new Promise<void>((go) => finish = go)
  server.fx.handle({
    ...every(server.note),
    post_note: async (e) => {
      server.ran.push(e.entity.eid)
      await going
    },
  })
  let up = new AbortController()
  let serving = server.fx.work(server.g, up.signal)
  await server.g.apply([post('p1')])
  await until(() => server.fx.running().length)
  up.abort()
  await serving
  await server.g.apply([post('p2')])
  let waiting = server.fx.idle()
  // Long past the claim it took: still its own, renewed while it waits.
  t = 100
  await until(async () =>
    Date.parse(String((await run(server.g, 'post_note')).lease_expiry)) > t
  )
  let next = proc(s, { owner: 'next', clock: { ...system, now: () => t } })
  next.fx.handle(every(next.note))
  await next.fx.work(next.g)
  await next.fx.idle()
  assertEquals(next.ran, ['created p2'])
  finish()
  await waiting
  assertEquals(server.ran, ['p1'])
  assertEquals(await run(server.g, 'post_note'), undefined)
})

test('forced handoff preserves the attempt and waits for the worker to exit', async () => {
  let s = store()
  let now = 0, exited = false
  let clock = { ...system, now: () => now }
  let a = proc(s, { owner: 'old', clock, tries: 1 })
  let started = Promise.withResolvers<void>()
  let finish = Promise.withResolvers<void>()
  a.fx.handle({
    post_note: () => {
      started.resolve()
      return finish.promise
    },
  })
  await a.fx.work(a.g, undefined, 0)
  await a.g.apply([post('p1')])
  await started.promise
  let draining = a.fx.stop()
  try {
    await a.fx.handoff(60_000)
    let next = proc(s, { owner: 'new', clock, tries: 1, gone: () => exited })
    next.fx.handle({ post_note: next.note })
    now = 60_000
    await next.fx.work(next.g)
    assertEquals(next.ran, [])
    // An ending from the old attempt cannot remove the handed-off run.
    finish.resolve()
    await draining
    exited = true
    await next.fx.work(next.g)
    assertEquals(next.ran, ['created p1'])
    assertEquals(await owed(next.g), [])
  } finally {
    finish.resolve()
    await draining
  }
})

test("a run's write owes a generation on, and the chain stops at depth", async () => {
  let a = proc(store())
  a.fx.handle({
    post_note: async (e, _tx, write) => {
      await write([post(`${e.entity.eid}+`)])
      a.ran.push(e.entity.eid)
    },
  })
  await a.fx.work(a.g)
  await a.g.apply([post('p')])
  await a.fx.idle()
  // The client's post owes a run, and so does the post that run wrote; the
  // post that one wrote is past the depth and owes nothing.
  assertEquals(a.ran.sort(), ['p', 'p+', 'p++'])
  assertEquals((await rows(a.g, '.post')).length, 4)
})

test('a replacement worker resumes at the recorded generation', async () => {
  let s = store()
  let worker = () => {
    let a = proc(s, { depth: 3, defer: true })
    a.fx.handle({
      post_note: (_, _tx, write) => write([post(mint())]),
    })
    return a
  }
  let first = worker()
  await first.g.apply([post('p')])
  await first.fx.work(first.g, undefined, { passes: 3 })
  await first.fx.stop()
  let next = worker()
  assertEquals((await rows(next.g)).map((r) => r.generation), [3])
  await next.fx.work(next.g)
  assertEquals((await rows(next.g, '.post')).length, 5)
  assertEquals(await owed(next.g), [])
})

// What a process that died left behind: its presence and a claim, both still
// standing for an hour. An observed exit releases its recorded claims.
let orphaned = async (dead: string[]) => {
  let s = store()
  let bare = graph({ storage: s, vocab: pooledBlog })
  let hour = new Date(Date.now() + 3_600_000).toISOString()
  await bare.apply([{ entity: { eid: 'w1' }, subscriber: {} }, post('p1'), {
    entity: { eid: leaseEid(`${POOL}/w1`) },
    lease: { name: `${POOL}/w1`, holder: 'w1', until: hour },
  }, {
    entity: { eid: 'run1' },
    effect: {
      handler: 'post_note',
      target: 'p1',
      comp: 'post',
      kind: 'created',
      state: 'pending',
      attempts: 1,
      at: hour,
      generation: 0,
      lease_owner: 'w1',
      lease_token: 't1',
      lease_expiry: hour,
    },
  }], { trusted: true })
  for (let owner of dead) {
    await bare.apply(await released(bare, owner), { trusted: true })
  }
  let next = proc(s, { owner: 'w2' })
  next.fx.handle(every(next.note))
  await next.fx.work(next.g)
  await next.fx.idle()
  return next.ran
}

test('what a process that ended left claimed is run at once, not waited out', async () => {
  assertEquals(await orphaned([]), [])
  assertEquals(await orphaned(['w1']), ['created p1'])
})

// A local completion is retried in place, its reply kept, until it succeeds,
// its tries run out, or its worker leaves: that hands the run back to the pool
// with the tries it has left, for a worker that may run newer code.
test('local completion retry retains reply, respects backoff and bounds', async () => {
  let cases = {
    recovers: [2, undefined, undefined],
    fails: [2, 'failed', 2],
    leaves: [1, 'pending', 1],
  }
  for (let [how, want] of Object.entries(cases)) {
    let a = proc(store(), { backoff: () => 0 })
    let external = 0, saves = 0
    a.fx.handle({
      post_note: async (_e, _tx, _write, attempt) => {
        let receipt = ++external
        assert(attempt?.retry)
        await attempt.retry(() => {
          saves++
          if (how == 'leaves') void a.fx.stop()
          if (how != 'recovers' || saves == 1) {
            return Promise.reject(new Error('storage unavailable'))
          }
          assertEquals(receipt, 1)
          return Promise.resolve()
        })
      },
    })
    await a.g.apply([post('p1')])
    await a.fx.work(a.g)
    await a.fx.idle()
    let row = await run(a.g, 'post_note')
    assertEquals([external, saves, row?.state, row?.attempts], [1, ...want])
    await a.fx.stop()
  }
})

test('finite pool passes leave newly owed work for the next wake', async () => {
  let a = proc(store(), { max: 1, defer: true })
  a.fx.handle({
    post_note: async (event) => {
      a.ran.push(event.entity.eid)
      if (event.entity.eid == 'p1') await a.g.apply([post('p2')])
    },
  })
  await a.g.apply([post('p1')])
  await a.fx.work(a.g, AbortSignal.abort(), 1)
  assertEquals(a.ran, ['p1'])
  assertEquals((await run(a.g, 'post_note', 'p2')).state, 'pending')
  await a.fx.work(a.g, AbortSignal.abort(), 1)
  assertEquals(a.ran, ['p1', 'p2'])
  assertEquals(a.oops, [])
})

test('a drain stops starting runs at its until, and owed work waits for the next call', async () => {
  let t = 0
  let a = proc(store(), {
    max: 1,
    defer: true,
    clock: { ...system, now: () => t },
  })
  a.fx.handle({
    post_note: async (event) => {
      a.ran.push(event.entity.eid)
      t += 10
      let n = Number(event.entity.eid.slice(1))
      if (n < 5) await a.g.apply([post(`p${n + 1}`)])
    },
  })
  await a.g.apply([post('p1')])
  await a.fx.work(a.g, undefined, { until: 20 })
  await a.fx.idle()
  assertEquals(a.ran, ['p1', 'p2'])
  assertEquals((await run(a.g, 'post_note', 'p3')).state, 'pending')
  await a.fx.work(a.g)
  await a.fx.idle()
  assertEquals(a.ran, ['p1', 'p2', 'p3', 'p4', 'p5'])
  assertEquals(a.oops, [])
})

test('a worker settles disabled runs from older writers without calling a handler', async () => {
  let storage = store()
  let writer = proc(storage, { owes: 'declared' })
  let worker = proc(storage, { disabled: ['post_note'] })
  worker.fx.handle({ post_note: worker.note })
  await writer.g.apply([post('old')])
  assertEquals(
    (await owed(writer.g)).filter((r) => r.startsWith('post_note ')),
    ['post_note old pending'],
  )
  await worker.fx.work(worker.g)
  assertEquals(
    (await owed(writer.g)).filter((r) => r.startsWith('post_note ')),
    [],
  )
  assertEquals(worker.ran, [])
  // A writer that stayed up through a rolling restart still cannot leave a backlog.
  await writer.g.apply([post('late')])
  await worker.fx.work(worker.g)
  assertEquals(
    (await owed(writer.g)).filter((r) => r.startsWith('post_note ')),
    [],
  )
  assertEquals(worker.ran, [])
  await worker.fx.stop()
})

test('a worker serving every enabled effect keeps the pool presence lease', async () => {
  let server = proc(store(), { owner: 'server', disabled: ['post_gone'] })
  server.fx.handle({ post_note: server.note, post_swept: () => {} })
  let up = new AbortController()
  let serving = server.fx.work(server.g, up.signal)
  try {
    await until(() => working(server.g))
  } finally {
    up.abort()
    await serving
    await server.fx.stop()
  }
  assertEquals(await working(server.g), false)
})

// The graph as the pool alone sees it (`Access`): the runs owed, kept as it
// writes them, other workers' rows, and each `worker` row it says, in order.
// Every read of runs answers alike, so a pass here examines one candidate
// (`page: 1`).
let bare = (owed: string[], others: string[] = []) => {
  let workers = new Set(others)
  let runs = new Map<string, Comp>(owed.map((eid) => [eid, {
    handler: 'post_note',
    target: eid,
    kind: 'created',
    comp: 'post',
    state: 'pending',
    attempts: 0,
  }]))
  let said: (Comp | null)[] = []
  let heard = () => {}
  let g = {
    vocab: pooledBlog,
    read: (q: string) =>
      q == '.worker'
        ? [...workers].map((eid) => ({ entity: { eid }, worker: { at: 'x' } }))
        : [...runs].filter(([, r]) => !r.lease_owner && !r.next)
          .map(([eid, effect]) => ({ entity: { eid }, effect })),
    get: () => [],
    outside: { get: () => [] },
    apply: (bundles: Bundle[]) => {
      for (let b of bundles) {
        let eid = b.entity.eid
        if (workers.has(eid)) workers.delete(eid)
        else if (b.worker !== undefined) {
          said.push(b.worker as Comp | null)
          heard()
        } else if (b.$delete) runs.delete(eid)
        else runs.set(eid, { ...runs.get(eid), ...b.effect as Comp })
      }
      return bundles
    },
    book: (bundles: Bundle[]) =>
      (g.apply(bundles) as Bundle[]).map((b) => b.entity.eid),
  } as unknown as Access
  let says = () => new Promise<void>((done) => heard = done)
  return { g, runs, said, says, workers }
}

test('a worker that stays says what it is running and what ended, and takes its row when it leaves', async () => {
  let t = Date.now()
  let fx = effects(pooledBlog, {
    owner: 'server',
    clock: { ...system, now: () => t },
    cpu: () => 0,
    backoff: () => 60_000,
    page: 1,
    report: () => {},
  })
  let release = () => {}
  let held = new Promise<void>((done) => release = done)
  fx.handle({
    post_note: (e) => {
      if (e.entity.eid == 'p0') throw new Error('no')
      if (e.entity.eid == 'p2') return held
    },
  })
  // A run ends in an error a second before it says anything.
  let { g, runs, said, says } = bare(['p0'])
  await fx.work(g, undefined, 1)
  t += 1000
  runs.set('p2', { ...runs.get('p0'), target: 'p2', next: null })
  let up = new AbortController()
  let first = says()
  let serving = fx.work(g, up.signal)
  try {
    await first
    let [w] = said as Comp[]
    assertEquals(
      (w.runs as Comp[]).map((r) => [r.handler, r.target, r.since]),
      [['post_note', 'p2', new Date(t).toISOString()]],
    )
    assertEquals([w.running, w.ran, w.errors, w.cpu], [1, 1, 1, 0])
    let history = w.history as number[]
    assertEquals([history.length, history.at(-1)], [60, 1])
    assertEquals(typeof w.lag, 'number')
  } finally {
    up.abort()
    await serving
    release()
    await fx.stop()
  }
  assertEquals(said.at(-1), null)
})

test('a worker starting clears the rows of workers killed before they took them', async () => {
  let fx = effects(pooledBlog, {
    owner: 'server',
    gone: (eid) => eid == 'killed',
    report: () => {},
  })
  fx.handle({ post_note: () => {} })
  let { g, says, workers } = bare([], ['killed', 'alive'])
  let up = new AbortController()
  let first = says()
  let serving = fx.work(g, up.signal)
  try {
    await first
    assertEquals([...workers], ['alive'])
  } finally {
    up.abort()
    await serving
    await fx.stop()
  }
})

let capacity = true
let paced = proc(store(), { singleOwner: true, max: 1, defer: true })
paced.fx.handle({
  post_note: async (e) => {
    paced.ran.push(e.entity.eid)
    if (e.entity.eid == 'first') await paced.g.apply([post('second')])
    capacity = false
  },
})
await paced.g.apply([post('first')])

test('a host can pause between effect passes and resume newly owed work', async () => {
  await paced.fx.work(paced.g, undefined, { while: () => capacity })
  assertEquals(paced.ran, ['first'])
  capacity = true
  await paced.fx.work(paced.g, undefined, { while: () => capacity })
  assertEquals(paced.ran, ['first', 'second'])
})

test('a worker that is leaving still beats while it waits on a run', async () => {
  let s = store(), beats = 0
  let held = Promise.withResolvers<void>()
  let started = Promise.withResolvers<void>()
  let a = proc(s, { owner: 'server', lease: 8, beat: () => void beats++ })
  a.fx.handle({
    post_note: () => {
      started.resolve()
      return held.promise
    },
  })
  await a.g.apply([post('p1')])
  let up = new AbortController()
  let serving = a.fx.work(a.g, up.signal)
  await started.promise
  up.abort()
  await serving
  let before = beats
  let stopped = a.fx.stop()
  await until(() => beats > before + 1)
  held.resolve()
  await stopped
})

test('a run hears its worker leave and may answer early', async () => {
  let s = store()
  let server = proc(s, { owner: 'server' })
  let leaving: AbortSignal | undefined
  let answered = false
  server.fx.handle({
    post_note: async (_e, _tx, _write, attempt) => {
      leaving = attempt!.leaving!
      await new Promise((ok) =>
        leaving!.addEventListener('abort', ok, { once: true })
      )
      answered = true
    },
  })
  await server.g.apply([post('p1')])
  let up = new AbortController()
  let serving = server.fx.work(server.g, up.signal)
  await until(() => leaving)
  up.abort()
  await serving
  assertEquals(answered, true)
})

test('a drain that hands its runs on starts new work beside one still going', async () => {
  let a = proc(store())
  let slow = Promise.withResolvers<void>()
  let held: Promise<unknown>[] = []
  let hold = (run: Promise<unknown>) => void held.push(run)
  a.fx.handle({
    post_note: async (e) => {
      a.ran.push(e.entity.eid)
      if (e.entity.eid == 'slow') await slow.promise
    },
  })
  try {
    await a.g.apply([post('slow')])
    await a.fx.work(a.g, undefined, { hold })
    await a.g.apply([post('quick')])
    await a.fx.work(a.g, undefined, { hold })
    await until(() => a.ran.includes('quick'))
  } finally {
    slow.resolve()
    await Promise.all(held)
  }
})

// A run a commit started may owe another and end while a pass is reading: the
// pass read before the new run was written, and nothing is running after it.
for (let hold of [undefined, () => {}]) {
  let how = hold ? 'handing its runs on' : 'waiting for its runs'
  test(`a drain ${how} takes what a run ending during its read owed`, async () => {
    let a = proc(store(), { singleOwner: true })
    let go = Promise.withResolvers<void>()
    a.fx.handle({
      post_note: async (e) => {
        a.ran.push(e.entity.eid)
        if (e.kind == 'matched') return
        await go.promise
        await enqueue(a.g, 'post_note', 'p1')
      },
    })
    await a.fx.work(a.g)
    await a.g.apply([post('p1')])
    assertEquals(a.fx.running().length, 1)
    let gated: Access = {
      ...a.g,
      rows: async (...asked) => {
        let found = await a.g.rows(...asked)
        go.resolve()
        await until(() => !a.fx.running().length)
        return found
      },
    }
    let moved = await a.fx.work(gated, undefined, { hold })
    await a.fx.idle()
    assertEquals([moved, a.ran, a.oops], [true, ['p1', 'p1'], []])
    assertEquals(await owed(a.g), [])
  })
}
