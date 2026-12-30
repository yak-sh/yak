// The bell of the workers beside a store: when each is rung, and when the
// store that sleeps between rings is to ask again.
import { graph, type Taken } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { clock, equal, test } from '@yaks/testing'
import { LOOK } from './ready.ts'
import { effects } from './registry.ts'
import { ringer } from './ring.ts'
import { pooledBlog } from './testing.ts'

let post = { entity: { eid: 'p1' }, post: { title: 'Hello' } }

let store = (
  ring?: (worker: string) => unknown,
  signal?: AbortSignal,
) => {
  let time = clock(1_000_000)
  let rung: string[] = [], errors: unknown[] = []
  let kept: Promise<unknown>[] = []
  let nudges = { n: 0 }
  let fx = effects(pooledBlog, {
    singleOwner: true,
    defer: true,
    clock: time,
    nudge: () => void nudges.n++,
    keep: (work) => void kept.push(work),
    report: (e) => void errors.push(e),
  }).hire({
    workers: { notes: ['post_note'] },
    ring: ring ?? ((worker) => void rung.push(worker)),
    graph: () => g,
    signal,
  })
  let g = graph({ storage: ram(pooledBlog), vocab: pooledBlog, plugins: [fx] })
  let looked = async () => {
    while (kept.length) await Promise.all(kept.splice(0))
  }
  let claim = async () =>
    (await fx.door(g).claim({ handlers: ['post_note'], owner: 'w' }))[0]
  return { g, fx, time, rung, errors, nudges, looked, claim }
}

test('a commit that owes a worker a run rings it, and another rings nobody', async () => {
  let { g, rung, looked } = store()
  await g.apply([post])
  await looked()
  equal(rung, ['notes'])
  await g.apply([{ entity: { eid: 'p1' }, post: { title: 'Again' } }])
  await looked()
  equal(rung, ['notes'])
})

test('a store that is stopping rings nobody, and a ring it cut short is no failure', async () => {
  let stop = new AbortController()
  let rings = 0
  let { g, errors, looked } = store(() => {
    rings++
    stop.abort()
    throw new Error('the reader closed')
  }, stop.signal)
  await g.apply([post])
  await looked()
  await g.apply([{ entity: { eid: 'p2' }, post: { title: 'Late' } }])
  await looked()
  equal([rings, errors], [1, []])
})

test('a run nobody came for is rung for again, less and less often', async () => {
  let { g, fx, time, rung, looked } = store()
  await g.apply([post])
  await looked()
  equal(await fx.ring(), time.now() + 1000)
  equal(rung.length, 1)
  await time.advance(1000)
  equal(await fx.ring(), time.now() + 2000)
  equal(rung.length, 2)
})

test('a claimed run rings nobody until its claim lapses', async () => {
  let { g, fx, time, rung, looked, claim } = store()
  await g.apply([post])
  await looked()
  await claim()
  equal(await fx.ring(), time.now() + 60_000)
  equal(rung.length, 1)
  await time.advance(60_000)
  await fx.ring()
  equal(rung.length, 2)
})

test('a run that failed tells its host, and is rung for once its wait is up', async () => {
  let { g, fx, time, rung, nudges, looked, claim } = store()
  await g.apply([post])
  await looked()
  let { run, token } = await claim()
  let before = nudges.n
  await fx.door(g).answer(run, token, { failure: { error: 'busy' } })
  equal(nudges.n, before + 1)
  equal(await fx.ring(), time.now() + 1000)
  equal(rung.length, 1)
  await time.advance(1000)
  await fx.ring()
  equal(rung.length, 2)
})

test('a run put off again and again is rung for each time it falls due', async () => {
  let { g, fx, time, rung, looked, claim } = store()
  await g.apply([post])
  await looked()
  for (let n of [2, 3, 4, 5]) {
    let { run, token } = await claim()
    await fx.door(g).answer(run, token, { defer: { ms: 1000 } })
    await time.advance(1000)
    await fx.ring()
    equal(rung.length, n)
  }
})

test('nothing owed asks for no other look', async () => {
  let { g, fx, looked, claim } = store()
  await g.apply([post])
  await looked()
  let { run, token } = await claim()
  await fx.door(g).answer(run, token, {})
  equal(await fx.ring(), null)
})

test('a ring that fails is reported, and the write stands', async () => {
  let { g, errors, looked } = store(() => Promise.reject(new Error('gone')))
  await g.apply([post])
  await looked()
  equal(errors.map((e) => (e as Error).message), ['gone'])
  equal((await g.read('.effect')).length, 1)
})

for (let defer of [false, true]) {
  test(
    `a run left to a worker is never run here, though its code is (${
      defer ? 'deferred' : 'at once'
    })`,
    async () => {
      let here: string[] = []
      let fx = effects(pooledBlog, { singleOwner: true, defer })
        .handle({ post_note: (e) => void here.push(e.entity.eid) })
        .hire({
          workers: { notes: ['post_note'] },
          ring: () => {},
          graph: () => g,
        })
      let g = graph({
        storage: ram(pooledBlog),
        vocab: pooledBlog,
        plugins: [fx],
      })
      await g.apply([post])
      await fx.work(g, undefined, 1)
      equal(here, [])
      equal(await fx.next(g), null)
      let taken = await fx.door(g).claim({
        handlers: ['post_note'],
        owner: 'w',
      })
      equal(taken.length, 1)
    },
  )
}

test('an idle queue costs one read, however many workers a store has', async () => {
  let { g, looked } = store()
  let asked = 0
  let bell = ringer({
    workers: {
      notes: ['post_note'],
      gone: ['post_gone'],
      swept: ['post_swept'],
    },
    ring: () => {},
    graph: () => ({ rows: (...args) => (asked++, g.rows(...args)) }),
  }, { now: () => 1_000_000, report: () => {} })
  equal([await bell.next(), asked], [null, 1])
  await g.apply([post])
  await looked()
  asked = 0
  // One read says who owes work, and each worker that does is asked about.
  await bell.heard()
  equal(asked <= 3, true)
})

// A host answers keyed reads beside its long queries (@yaks/cli
// read_thread.ts), so a ring never waits for a search to end.
test('every look for ready runs is asked keyed', async () => {
  let { g, looked } = store()
  let asked: (boolean | undefined)[] = []
  let bell = ringer({
    workers: { notes: ['post_note'] },
    ring: () => {},
    graph: () => ({
      rows: (q, o) => (asked.push(o?.keyed), g.rows(q as Taken, o)),
    }),
  }, { now: () => 1_000_000, report: () => {} })
  // More than a look's page, so each handler's next moment is asked for too.
  await g.apply(Array.from({ length: LOOK + 1 }, (_, i) => ({
    entity: { eid: `k${i}` },
    post: { title: 'Hello' },
  })))
  await looked()
  await bell.heard()
  await bell.next()
  equal([asked.length > 3, asked.every(Boolean)], [true, true])
})
