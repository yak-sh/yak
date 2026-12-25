// A host can owe durable start-up runs at deployment, independently of a
// registry waking or joining. The same recorded runs retain pool retry behavior.
import {
  type Access,
  book,
  type Bundle,
  dead,
  detached,
  guard,
  type Storage,
} from '@yaks/graph'
import { after, system } from '@yaks/fp'
import { matcher } from '@yaks/match'
import { memory } from '../graph/testing.ts'
import { equal, match, test, throws } from '@yaks/testing'
import { loadVocab, pick, type Vocab } from '@yaks/vocab'
import { effectDoc } from './pool.ts'
import { effects, type Opts } from './registry.ts'

let declared = {
  $defs: {
    store: { component: true },
    boot: { effect: true, start: true, tries: 2 },
    unhandled: { effect: true, start: true },
    disabled: { effect: true, start: true },
  },
}
let vocab = loadVocab([pick(effectDoc, ['effect']), declared])
let inline = loadVocab(declared)
let proc = (opts: Opts, storage: Storage, words: Vocab = vocab) => {
  let seen: string[] = []
  let fx = effects(words, {
    owner: 'store',
    defer: true,
    report: () => {},
    disabled: ['disabled'],
    ...opts,
  })
  let outside = detached(storage)
  // Pool scheduling needs committed reads and guarded persistence; the
  // README exercises this same API through the graph's complete write path.
  let g: Access = {
    vocab: words,
    outside,
    get: outside.get,
    read: outside.read,
    rows: storage.rows,
    book: (bundles) => book(storage, words, bundles),
    apply: (bundles) =>
      storage.tx((tx) =>
        after(
          guard(bundles, tx, words),
          (ready) =>
            after(
              tx.remove(ready.filter(dead).map((b) => b.entity)),
              () => after(tx.patch(ready.filter((b) => !dead(b))), () => ready),
            ),
        )
      ),
  }
  fx.handle({
    boot: (e) => void seen.push(`${e.kind}:${e.entity.eid}`),
    disabled: () => void seen.push('disabled'),
  })
  storage.tx((tx) => tx.patch([{ entity: { eid: 'store' }, store: {} }]))
  return { g, fx, seen, storage }
}
let rows = async (g: Awaited<ReturnType<typeof proc>>['g']) =>
  (await g.read('.effect')).map((b) => b.effect!)
let work = (p: Awaited<ReturnType<typeof proc>>) => p.fx.work(p.g, undefined, 1)

// Use the graph's Map fixture for persistence and its in-memory query
// evaluator for pool selection, without SQL compilation on each small read.
let store = (): Storage => {
  let base = memory()
  let eids = new Set<string>()
  let read: Storage['read'] = (q, opts) =>
    matcher(q, vocab, opts)(base.get([...eids]) as Bundle[])
  return {
    ...base,
    read,
    rows: (q, opts) =>
      (read(q, opts) as Bundle[]).map((b) => ({ eid: b.entity.eid })),
    tx: (body) =>
      base.tx((tx) =>
        body({
          ...tx,
          patch: (bs) => {
            for (let b of bs) eids.add(b.entity.eid)
            return tx.patch(bs)
          },
        })
      ),
  }
}
let check = (name: string, body: (storage: Storage) => Promise<void>) =>
  test(name, () => body(store()))

for (let singleOwner of [false, true]) {
  check(
    `manual startup persists only handled runs when the host asks (${singleOwner})`,
    async (storage) => {
      let p = proc({ singleOwner, startup: 'manual' }, storage)
      await p.fx.work(p.g, undefined, 0)
      equal(await rows(p.g), [])
      await p.fx.startup(p.g)
      equal(p.seen, [])
      match(await rows(p.g), [{
        handler: 'boot',
        target: 'store',
        kind: 'started',
        state: 'pending',
        attempts: 0,
      }])
      // A later deployment on this same registry owes a fresh run.
      await p.fx.startup(p.g)
      equal((await rows(p.g)).length, 2)
      equal(p.seen, [])
    },
  )
}

check(
  'a shared worker leaves another live process its startup run',
  async (s) => {
    let old = proc({ owner: 'older', startup: 'manual' }, s)
    let next = proc({ owner: 'replacement', startup: 'manual' }, s)
    await next.fx.startup(next.g)
    await work(old)
    equal(old.seen, [])
    await work(next)
    equal(next.seen, ['started:replacement'])
  },
)

let shared = store()
let prior = proc({ owner: 'prior', startup: 'manual', page: 1 }, shared)
let next = proc({ owner: 'next', startup: 'manual', page: 1 }, shared)
for (let n = 0; n < 3; n++) await next.fx.startup(next.g)
await prior.fx.startup(prior.g)
test('foreign startup rows cannot fill another worker bounded window', async () => {
  await work(prior)
  equal(prior.seen, ['started:prior'])
  await work(next)
  equal(next.seen, ['started:next'])
  equal((await rows(next.g)).length, 2)
})

for (let singleOwner of [false, true]) {
  check(
    `startup defaults distinguish shared joining from single-owner wakes (${singleOwner})`,
    async (storage) => {
      let p = proc({ singleOwner }, storage)
      await p.fx.work(p.g, undefined, 0)
      await p.fx.work(p.g, undefined, 0)
      equal((await rows(p.g)).length, singleOwner ? 0 : 1)
      let next = proc({ singleOwner }, p.storage)
      await next.fx.work(next.g, undefined, 0)
      equal((await rows(next.g)).length, singleOwner ? 0 : 2)
    },
  )
}

// A deployment already owed the run; a new registry is its next wake.
let deployed = proc({ singleOwner: true }, store())
await deployed.fx.startup(deployed.g)
let woken = proc(
  { singleOwner: true, clock: { ...system, now: () => 0 } },
  deployed.storage,
)
woken.fx.handle({
  boot: (e, _tx, _write, attempt) => {
    equal(e.kind, 'started')
    equal(attempt!.last(), false)
    throw Error('try again')
  },
})
test('deployment startup survives a wake and records failure for retry', async () => {
  await work(woken)
  match(await rows(woken.g), [{
    state: 'pending',
    attempts: 1,
    next: new Date(1000).toISOString(),
  }])
})

// A failed first attempt is the input to recovery after another wake.
let interrupted = proc(
  { singleOwner: true, clock: { ...system, now: () => 0 } },
  store(),
)
await interrupted.fx.startup(interrupted.g)
interrupted.fx.handle({
  boot: () => {
    throw Error('try again')
  },
})
await work(interrupted)
let retried = proc(
  { singleOwner: true, clock: { ...system, now: () => 1000 } },
  interrupted.storage,
)
retried.fx.handle({
  boot: (e, _tx, _write, attempt) => {
    equal(e.kind, 'started')
    equal(attempt!.last(), true)
    retried.seen.push(e.entity.eid)
  },
})
test('a later wake retries recorded startup with the remaining attempt allowance', async () => {
  await work(retried)
  equal(retried.seen, ['store'])
  equal(await rows(retried.g), [])
})

check(
  'a failed startup write rejects and the host can owe it again',
  async (storage) => {
    let p = proc({ singleOwner: true }, storage)
    let apply = p.g.apply
    p.g.apply = () => Promise.reject(Error('store unavailable'))
    await throws(() => p.fx.startup(p.g), 'store unavailable')
    p.g.apply = apply
    equal(await rows(p.g), [])
    await p.fx.startup(p.g)
    await work(p)
    equal(p.seen, ['started:store'])
  },
)

check(
  'manual startup runs handled effects without pooled rows',
  async (storage) => {
    let p: ReturnType<typeof proc>
    p = proc(
      {
        startup: 'manual',
        write: (bundles) => p.g.apply(bundles),
      },
      storage,
      inline,
    )
    p.fx.handle({
      boot: async (e, tx, write) => {
        equal(e.kind, 'started')
        equal((await tx.get([e.entity.eid]))[0].store, {})
        await write([{ entity: { eid: 'seeded' }, store: {} }])
        p.seen.push(e.entity.eid)
      },
    })
    await p.fx.work(p.g)
    equal(p.seen, [])
    await p.fx.startup(p.g)
    equal(p.seen, ['store'])
    equal((await p.g.get(['seeded']))[0].store, {})
    await p.fx.startup(p.g)
    equal(p.seen, ['store', 'store'])
    equal(await rows(p.g), [])
  },
)

check(
  'inline startup reports failure and rejects so the host can retry',
  async (storage) => {
    for (let asynchronous of [false, true]) {
      let reports: string[] = []
      let p = proc(
        {
          report: (error, job) => reports.push(`${job.handler}: ${error}`),
        },
        storage,
        inline,
      )
      let fail = true
      p.fx.handle({
        boot: () => {
          if (fail) {
            let error = Error('installation failed')
            if (asynchronous) return Promise.reject(error)
            throw error
          }
          p.seen.push('ready')
        },
      })
      await throws(() => p.fx.startup(p.g), 'installation failed')
      equal(reports, ['boot: Error: installation failed'])
      fail = false
      await p.fx.startup(p.g)
      equal(p.seen, ['ready'])
      equal(await rows(p.g), [])
    }
  },
)

check(
  "a worker's start-up run is owed by the store that hired it",
  async (s) => {
    let p = proc({ singleOwner: true, startup: 'manual' }, s)
    p.fx.hire({
      workers: { away: ['unhandled'] },
      ring: () => {},
      graph: () => p.g,
    })
    await p.fx.startup(p.g)
    equal(
      (await rows(p.g)).map((r) => (r as { handler: string }).handler).sort(),
      [
        'boot',
        'unhandled',
      ],
    )
    await work(p)
    equal(p.seen, ['started:store'])
    equal((await rows(p.g)).map((r) => (r as { attempts: number }).attempts), [
      0,
    ])
  },
)

check(
  'a start-up run left to a worker is never run here, though its code is',
  async (s) => {
    let p = proc({ singleOwner: true, startup: 'manual' }, s)
    p.fx.handle({ unhandled: () => void p.seen.push('left to a worker') })
    p.fx.hire({
      workers: { away: ['unhandled'] },
      ring: () => {},
      graph: () => p.g,
    })
    await p.fx.startup(p.g)
    await work(p)
    equal(p.seen, ['started:store'])
    equal(
      (await rows(p.g)).map((r) => {
        let { handler, attempts } = r as { handler: string; attempts: number }
        return [handler, attempts]
      }),
      [['unhandled', 0]],
    )
  },
)
