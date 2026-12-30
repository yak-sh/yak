// A ranked fifo queue starts its lowest-ranked run next, but never beside a
// run a worker still holds.
import { system } from '@yaks/fp'
import { type Access, type Comp, graph, type Taken } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { doors } from './door.ts'
import { effectDoc } from './pool.ts'
import { effects, ranked } from './registry.ts'
import { remote, worker } from './work.ts'

let vocab = loadVocab([effectDoc, {
  $defs: {
    job: { component: true, properties: { rank: { type: 'number' } } },
    job_run: { effect: true, fifo: true, created: ['job'] },
  },
}])

test('a ranked queue never starts a run beside the one a worker holds', async () => {
  let g = graph({
    storage: ram(vocab),
    vocab,
    plugins: [effects(vocab, { owes: 'declared' })],
  })
  let seen: string[] = [], gate = Promise.withResolvers<void>()
  let held = Promise.withResolvers<void>()
  let worker = (owner: string) => {
    let fx = effects(vocab, {
      owner,
      defer: true,
      clock: system,
      write: (bs) => g.apply(bs, { trusted: true }),
    })
    return fx.handle({
      job_run: ranked(async (e) => {
        seen.push(e.entity.eid)
        if (e.entity.eid == 'slow') {
          held.resolve()
          await gate.promise
        }
      }, async (runs, tx) => {
        let jobs = await tx.get(
          runs.map((b) => String((b.effect as Comp).target)),
        )
        return jobs.map((b) => (b.job as Comp | undefined)?.rank as number)
      }),
    })
  }
  let [one, two] = [worker('one'), worker('two')]
  await g.apply([{ entity: { eid: 'slow' }, job: { rank: 5 } }])
  let going = one.work(g, undefined, 1)
  await held.promise
  await g.apply([
    { entity: { eid: 'later' }, job: { rank: 3 } },
    { entity: { eid: 'urgent' }, job: { rank: 1 } },
  ])
  await two.work(g, undefined, 1)
  equal(seen, ['slow'])
  gate.resolve()
  await going
  for (let i = 0; i < 2; i++) await two.work(g, undefined, 1)
  equal(seen, ['slow', 'urgent', 'later'])
})

// Every read a pass waits for is asked `keyed`, a handler's rank's included, so
// a host's long queries never hold the pool (@yaks/cli read_thread.ts).
test('a pass asks every one of its reads keyed', async () => {
  let store = ram(vocab)
  let asked: (boolean | undefined)[] = []
  let seen: string[] = [], started = Promise.withResolvers<void>()
  let fx = effects(vocab, {
    owner: 'one',
    clock: system,
    write: (bs) => g.apply(bs, { trusted: true }),
  })
  let g = graph({ storage: store, vocab, plugins: [fx] })
  let committed: Access = {
    ...g,
    read: (q, o) => (asked.push(o?.keyed), g.read(q as Taken, o)),
    rows: (q, o) => (asked.push(o?.keyed), g.rows(q as Taken, o)),
    outside: {
      ...g.outside,
      read: (q, o, comps) => (
        asked.push(o?.keyed), g.outside.read(q as Taken, o, comps)
      ),
    },
  }
  fx.handle({
    job_run: ranked((e) => {
      seen.push(e.entity.eid)
      started.resolve()
    }, async (runs, tx) => {
      let jobs = await tx.read('.job')
      return runs.map((r) =>
        (jobs.find((j) => j.entity.eid == (r.effect as Comp).target)
          ?.job as Comp).rank as number
      )
    }),
  })
  await g.apply([
    { entity: { eid: 'later' }, job: { rank: 3 } },
    { entity: { eid: 'urgent' }, job: { rank: 1 } },
  ])
  let up = new AbortController()
  let working = fx.work(committed, up.signal)
  await started.promise
  up.abort()
  await working
  await fx.idle()
  equal(seen[0], 'urgent')
  equal([asked.length > 1, asked.every(Boolean)], [true, true])
})

test('a worker that opens no graph has every read of its claim asked keyed', async () => {
  let fx = effects(vocab, { owes: 'declared', defer: true })
  let g = graph({ storage: ram(vocab), vocab, plugins: [fx] })
  let asked: (boolean | undefined)[] = []
  let seen: string[] = []
  let committed: Access = {
    ...g,
    read: (q, o) => (asked.push(o?.keyed), g.read(q as Taken, o)),
    rows: (q, o) => (asked.push(o?.keyed), g.rows(q as Taken, o)),
    outside: {
      ...g.outside,
      read: (q, o, comps) => (
        asked.push(o?.keyed), g.outside.read(q as Taken, o, comps)
      ),
    },
  }
  let served = doors(() => fx)
  let store = remote(
    (path, init) =>
      served[path](new Request(`http://store${path}`, init), committed),
    { vocab },
  )
  await g.apply([
    { entity: { eid: 'later' }, job: { rank: 3 } },
    { entity: { eid: 'urgent' }, job: { rank: 1 } },
  ])
  await worker(store, {
    job_run: ranked((e) => void seen.push(e.entity.eid), async (runs, tx) => {
      let jobs = await tx.read('.job')
      return runs.map((r) =>
        (jobs.find((j) => j.entity.eid == (r.effect as Comp).target)
          ?.job as Comp).rank as number
      )
    }),
  }).work()
  equal(seen, ['urgent', 'later'])
  equal([asked.length > 3, asked.every(Boolean)], [true, true])
})
