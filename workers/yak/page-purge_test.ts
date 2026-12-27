// An app made private, unpublished or trashed takes its pages and files away
// from strangers only by the purge its write owes the edge (pages-graph.ts),
// so that purge is a run written with the write: one a crash cut off, or
// refused past the Purger's last try, is purged again until it lands
// (pages-effects.ts), and what Site kept stands no longer than its short
// lifetime meanwhile (@yaks/serving/kept `SHORT`).
import { system } from '@yaks/fp'
import { equal, test, throws } from '@yaks/testing'
import { type Bundle, type Graph, graph, type Plugin } from '@yaks/graph'
import { effects } from '@yaks/effects'
import { ram } from '@yaks/ram'
import { storage as durableStorage } from '@yaks/durable-object/store'
import { durable } from '../../packages/durable-object/testing.ts'
import { purge, Unpurged } from '@yaks/workerd/purge'
import { ended } from '@yaks/workerd/ended'
import { keep, kept } from '@yaks/serving/kept'
import { platformVocab } from './vocab.ts'
import { plugins as pages } from '@yaks/directory/pages-graph'
import { AGAIN, LATE, purging } from '@yaks/directory/pages-effects'
import type { Stored } from './facets/store.ts'

// One directory's rows across incarnations, each with a fresh effect pool,
// over a Purger that can refuse, and a clock nobody waits on.
let fixture = (db?: ReturnType<typeof durable>) => {
  let vocab = platformVocab()
  let faults: string[] = []
  let storage = db
    ? durableStorage(db, vocab, { report: (e) => void faults.push(e.name) })
    : ram(vocab)
  if (db && 'install' in storage) storage.install()
  let now = Date.parse('2026-11-30T12:00:00Z')
  let refusing = false
  let purged: string[] = []
  let PURGER = {
    idFromName: () => 'purger',
    get: () => ({
      purge: (tags: string[]) => {
        if (refusing) {
          return Promise.reject(new Unpurged('purge of tags refused: 1134'))
        }
        purged.push(...tags)
        return Promise.resolve()
      },
    }),
  }
  // An incarnation of the directory, whose runs wait for `drain`.
  let boot = (last?: Plugin) => {
    let clock = { ...system, now: () => now }
    let store = {
      directory: { purger: PURGER },
      now: () => now,
    } as unknown as Stored
    let fx = effects(vocab, {
      defer: true,
      clock,
      write: (rows) => g.apply(rows, { trusted: true }),
    })
    let mine = pages({}, { store })
    let g: Graph = graph({
      vocab,
      storage,
      clock,
      plugins: [fx, ...mine, ...last ? [last] : []],
    })
    store.graph = g
    fx.handle(
      purging({ purge: (tags) => ended(() => purge(PURGER, tags)) }, clock),
    )
    return {
      g,
      write: (b: Bundle) => g.apply([b], { trusted: true }),
      drain: async () => {
        await fx.work(g)
        await fx.idle()
      },
      stop: () => fx.stop(),
      owed: async () => {
        let runs = await g.read('.effect.handler=purge_pages') as Bundle[]
        return runs.flatMap((r) => {
          let run = r.effect as { invocation?: { args: { tags: string[] } } }
          return run.invocation?.args.tags ?? []
        })
      },
      late: async () =>
        (await g.read('.page_purge') as Bundle[]).map((r) =>
          r.page_purge as { tags: string; reported?: string }
        ),
    }
  }
  return {
    boot,
    faults,
    purged,
    refuse: (v: boolean) => refusing = v,
    advance: (ms: number) => now += ms,
  }
}

let space = {
  entity: { eid: 's' },
  space: { slug: 'ada', store: 'ada.5e1f00' },
}
let app = {
  entity: { eid: 'a' },
  app: {
    slug: 'cookbook',
    space: 's',
    store: 'ada/cookbook.123456',
    access: 'public',
    version: 1,
  },
  published: { name: 'cookbook', version: 1 },
}
let changes: [string, Bundle][] = [
  ['made private', { entity: { eid: 'a' }, app: { access: 'private' } }],
  ['unpublished', { entity: { eid: 'a' }, published: null }],
  ['trashed', { entity: { eid: 'a' }, trashed: {} }],
]

test('an upload withdrawal commits its Site purge before the purge runs', async () => {
  let p = fixture()
  let one = p.boot()
  await one.write(space)
  await one.write(app)
  await one.write({
    entity: app.entity,
    withdrawn: { at: new Date(0).toISOString(), mark: 'next' },
  })
  equal((await one.owed()).includes('uploads:a'), true)
  equal(p.purged, [])
  await one.stop()

  let next = p.boot()
  await next.drain()
  equal(p.purged.includes('uploads:a'), true)
  equal(await next.owed(), [])
  await next.stop()
})

test('a directory access change and its queued purge share the Durable Object transaction', async () => {
  using db = durable()
  let p = fixture(db)
  let one = p.boot()
  await one.write(space)
  await one.write(app)
  await one.drain()
  await one.stop()

  let refusing = true
  let beforeCommit: Plugin = {
    name: 'test rollback',
    hooks: {
      commit: (rows) => {
        if (refusing) throw new Error('rolled back')
        return rows
      },
    },
  }
  let next = p.boot(beforeCommit)
  let change = changes[0][1]
  let access = async () =>
    ((await next.g.read('.app') as Bundle[])[0].app as typeof app.app).access
  let pending = () => next.g.read('.effect.handler=purge_pages&?effect.target')
  try {
    await throws(() => next.write(change), 'rolled back')
    equal(await access(), 'public')
    equal(await next.owed(), [])
    equal(await pending(), [])

    refusing = false
    await next.write(change)
    equal(await access(), 'private')
    equal(await next.owed(), ['site', 'space:s'])
    equal((await pending()).length, 1)
    equal(p.faults, [])
  } finally {
    await next.stop()
  }
})

// What each change purges where nothing fails.
let owes = async (change: Bundle) => {
  let p = fixture()
  let one = p.boot()
  await one.write(space)
  await one.write(app)
  await one.drain()
  p.purged.length = 0
  await one.write(change)
  await one.drain()
  equal(await one.owed(), [])
  await one.stop()
  return [...new Set(p.purged)].sort()
}

for (let [what, change] of changes) {
  let tags = await owes(change)

  test(`an app ${what} owes a purge of the platform listings`, () => {
    equal(tags.includes('site'), true)
  })

  test(`an app ${what} whose directory stopped after its commit is purged by the next`, async () => {
    let p = fixture()
    let first = p.boot()
    await first.write(space)
    await first.write(app)
    await first.drain()
    p.purged.length = 0
    await first.write(change)
    equal(p.purged, [])
    await first.stop()
    let next = p.boot()
    await next.drain()
    equal([...new Set(p.purged)].sort(), tags)
    equal(await next.owed(), [])
    await next.stop()
  })

  test(`an app ${what} whose purge was refused past the Purger's tries is purged again until it lands, reported once`, async () => {
    let p = fixture()
    let one = p.boot()
    await one.write(space)
    await one.write(app)
    await one.drain()
    p.purged.length = 0
    p.refuse(true)
    await one.write(change)
    // Tried every `AGAIN` while refused: kept, and reported once it is
    // `LATE`, and never again.
    let stamps: (string | undefined)[] = []
    for (let t = 0; t < LATE / AGAIN + 3; t++) {
      await one.drain()
      let [late] = await one.late()
      let left = late ? late.tags.split(',') : await one.owed()
      equal(left.sort(), tags)
      stamps.push(late?.reported)
      p.advance(AGAIN + 1)
    }
    let reported = stamps.filter(Boolean)
    equal([new Set(reported).size, reported.length < stamps.length], [1, true])
    p.refuse(false)
    await one.drain()
    equal([...new Set(p.purged)].sort(), tags)
    equal([await one.owed(), await one.late()], [[], []])
    await one.stop()
  })
}

// What Site keeps of an app, by the cache-control `kept` gives it.
let lifetime = async (path: string, browser: string, outsider = false) => {
  let page = new Response('x', {
    headers: { 'cache-control': browser, 'content-type': 'text/html' },
  })
  let seen = { app: 'a', space: 's', slug: 'cookbook' }
  return (await kept(
    keep(
      page,
      { space: { eid: 's' }, app: { eid: 'a' }, seen },
      undefined,
      outsider ? 'outsider' : undefined,
    ),
    false,
    path,
  )).headers.get('cache-control')!
}

test('nothing Site keeps of an app outlives its short lifetime or is answered stale', async () => {
  let asset = '/api/assets/0b6b4f8c-fdcc-4a38-bcbd-15bad97cee69/style.css'
  for (
    let cache of [
      await lifetime('/', 'public, no-cache'),
      await lifetime('/', 'public, no-cache', true),
      await lifetime(asset, 'private, max-age=31536000, immutable'),
      await lifetime('/api/client.js', 'private, max-age=31536000, immutable'),
    ]
  ) {
    let age = Number(/max-age=(\d+)/.exec(cache)?.[1])
    equal([age, /must-revalidate/.test(cache), /stale/.test(cache)], [
      30,
      true,
      false,
    ], cache)
  }
})
