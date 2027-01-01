// Workers that open no graph, over one store: who gets a run, what an answer
// writes, and what a lost claim may no longer do.
import {
  type ApplyOpts,
  type Bundle,
  type Comp,
  graph,
  match,
  type Storage,
} from '@yaks/graph'
import { Refused, Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { and, eq, parse } from '@yaks/query'
import { ram } from '@yaks/ram'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { ranked } from './registry.ts'
import { clock, equal, ok, test, tick } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { stringify } from '@yaks/vocab/wire'
import { type Claimed, claimed, doors } from './door.ts'
import { effects, type Handler, type Handlers, type Opts } from './registry.ts'
import { pooledBlog } from './testing.ts'
import { landing, remote, worker, type WorkerOpts } from './work.ts'

let vocab = loadVocab([...pooledBlog.docs, {
  $defs: {
    order: { component: true, properties: { paid: { type: 'boolean' } } },
    print: {
      effect: true,
      created: ['order'],
      resource: { key: 'printer', slots: 1 },
    },
    queued: { component: true },
    queue_next: { effect: true, created: ['queued'], fifo: true },
  },
}])
let post = { entity: { eid: 'p1' }, post: { title: 'Hello' } }

// A store, and the wire a worker reaches it over.
let making =
  (kept: () => Storage) => (opts: Opts = {}, handlers: Handlers = {}) => {
    let time = clock(1_000_000)
    let errors: unknown[] = []
    let fx = effects(vocab, {
      owes: 'declared',
      singleOwner: true,
      defer: true,
      clock: time,
      write: (b) => g.apply(b, { trusted: true }),
      report: (e) => void errors.push(e),
      ...opts,
    }).handle(handlers)
    let g = graph({ storage: kept(), vocab, plugins: [fx] })
    let served = doors(() => fx, () => (applied) => [{
      entity: { eid: 'p1' },
      post: { title: `worded: ${title(applied.find((b) => b.post))}` },
    }])
    let nap = { dormant: false }
    let go = async (path: string, init?: RequestInit) => {
      if (nap.dormant) {
        return Response.json({ error: 'NotFound', ...nap }, { status: 404 })
      }
      let request = new Request(`http://store${path}`, init)
      let url = new URL(request.url)
      try {
        if (url.pathname == '/query') {
          return new Response(
            stringify(await g.read(url.searchParams.get('q')! as '.post')),
          )
        }
        return await served[url.pathname](request, g)
      } catch (e) {
        let { name, message, ...rest } = e as Error
        return new Response(
          JSON.stringify({ ...e as Error, ...rest, error: name, message }),
          { status: e instanceof Stale ? 409 : 500 },
        )
      }
    }
    let store = remote(go, { vocab })
    let hire = (handlers: Handlers, o: WorkerOpts = {}) =>
      worker(store, handlers, {
        clock: time,
        report: (e) => void errors.push(e),
        ...o,
      })
    let runs = (handler: string) =>
      g.read(`.effect.handler=${handler}` as '.post')
    let get = async (eid: string) => (await g.get([eid]))[0]
    return { g, fx, time, store, hire, runs, get, errors, nap }
  }
let ask = (owner: string, more = {}) => ({
  handlers: ['post_note'],
  owner,
  ...more,
})
let one = (runs: Claimed[]) => {
  equal(runs.length, 1)
  return runs[0]
}
let stale = async (work: Promise<unknown>) => {
  let err = await work.then(() => undefined, (e) => e)
  ok(err instanceof Stale, `expected Stale, got ${err}`)
}
let title = (b?: Bundle) => (b?.post as Comp | undefined)?.title

let stores: Record<string, () => Storage> = {
  ram: () => ram(vocab),
  sqlite: () => {
    let s = storage(open(':memory:'), vocab)
    s.install()
    return s
  },
}
for (let [kind, kept] of Object.entries(stores)) {
  let made = making(kept)

  test(`a run its store works itself is given to no worker (${kind})`, async () => {
    let { g, store, runs } = made({}, { post_note: () => {} })
    await g.apply([post])
    equal((await runs('post_note')).length, 1)
    equal(await store.claim(ask('a')), [])
  })

  test(`a store that hired workers gives them only what it left them (${kind})`, async () => {
    let { g, fx, store, runs } = made()
    fx.hire({ workers: { away: ['print'] }, ring: () => {}, graph: () => g })
    await g.apply([post, { entity: { eid: 'o1' }, order: {} }])
    equal((await runs('post_note')).length, 1)
    let got = await store.claim(
      ask('a', { handlers: ['post_note', 'print'], n: 4 }),
    )
    equal(got.map((c) => c.effect.handler), ['print'])
  })

  test(`a claim stands until it lapses or its run is answered (${kind})`, async () => {
    let { g, store, time } = made()
    await g.apply([post])
    let { run, token, hold } = one(await store.claim(ask('a')))
    let now = time.now()
    equal(await claimed(g, token, now), true)
    equal(await claimed(g, token, now + hold + 1), false)
    equal(await claimed(g, crypto.randomUUID(), now), false)
    await store.answer(run, token, {})
    equal(await claimed(g, token, now), false)
  })

  test(`a worker's matches answer as the store's own do (${kind})`, async () => {
    let { g, store } = made()
    await g.apply([
      post,
      { entity: { eid: 'o1' }, order: { paid: true } },
      { entity: { eid: 'o2' }, order: { paid: false } },
    ])
    let plans = ['$o .order.paid=true', '$p .post.title=$title; $o .order']
      .map((q) => match(q))
    let covers = ['order', 'post']
    let found = await store.tx.bindings!(plans, [], covers)
    equal(found, await g.outside.bindings!(plans, [], covers))
    equal(found.map((b) => b.length), [1, 2])
    let batch = [{ entity: { eid: 'o2' } }]
    equal(
      await store.tx.bindings!(plans, batch, covers),
      await g.outside.bindings!(plans, batch, covers),
    )
  })

  test(`a worker's read answers whole rows, as the store's own does (${kind})`, async () => {
    let { g, store } = made()
    await g.apply([{ ...post, order: { paid: true } }])
    let q = '.post' as const
    let found = await store.tx.read(q)
    equal(found, await g.outside.read(q))
    // The query names `post`; a handler may use the rest of the row.
    equal((found[0].order as Comp)?.paid, true)
    equal(
      await store.tx.read(q, undefined, ['post']),
      await g.outside.read(q, undefined, ['post']),
    )
    equal(await store.tx.read(q, { eids: ['p2'] }), [])
  })

  test(`a worker reads raw rows and books what it guards (${kind})`, async () => {
    let { g, store, get } = made()
    await g.apply([post])
    let q = '.post&.fields=entity.eid,post.title' as '.post'
    equal(await store.rows(q), await g.rows(q))
    let booked = (was: unknown, paid: boolean) =>
      Promise.resolve(store.book([{
        entity: { eid: 'o9' },
        order: { paid },
        $was: was as Comp,
      } as Bundle]))
    equal(await booked({ entity: { eid: token(null) } }, false), ['o9'])
    equal((await get('o9'))?.order, { paid: false })
    await stale(booked({ order: { paid: token(true) } }, true))
    equal((await get('o9'))?.order, { paid: false })
  })

  test(`a claim asks once for all its handlers, and a backlog starves none (${kind})`, async () => {
    let { g, fx, runs } = made()
    let reads = 0
    let door = fx.door({
      ...g,
      read: ((
        ...said: Parameters<typeof g.read>
      ) => (reads++, g.read(...said))) as typeof g.read,
      rows: ((
        ...said: Parameters<typeof g.rows>
      ) => (reads++, g.rows(...said))) as typeof g.rows,
    })
    let all = ['post_note', 'print', 'queue_next']
    equal(await door.claim({ handlers: all, owner: 'w1', n: 8 }), [])
    equal(reads, 1)
    await g.apply(
      Array.from({ length: 40 }, (_, i) => ({
        entity: { eid: `post${i}` },
        post: { title: 'Hello' },
      })),
    )
    await g.apply([{ entity: { eid: 'o1' }, order: {} }])
    equal((await runs('post_note')).length, 40)
    let got = await door.claim({ handlers: all, owner: 'w1', n: 8 })
    equal(got.length, 8)
    ok(got.some((c) => c.effect.handler == 'print'))
  })

  test(`a page of runs is claimed in one write and one read (${kind})`, async () => {
    let { g, fx } = made()
    let writes = 0, gets = 0
    let door = fx.door({
      ...g,
      book: (...said) => (writes++, g.book(...said)),
      outside: {
        ...g.outside,
        get: (...said) => (gets++, g.outside.get(...said)),
      },
    })
    let eids = Array.from({ length: 8 }, (_, i) => `post${i}`)
    await g.apply(
      eids.map((eid) => ({ entity: { eid }, post: { title: eid } })),
    )
    let got = await door.claim({ ...ask('a'), n: 8 })
    equal(got.map((c) => title(c.target)).sort(), eids)
    equal(new Set(got.map((c) => c.token)).size, 8)
    equal([writes, gets], [1, 1])
  })

  test(`a run another worker took costs the page only that run (${kind})`, async () => {
    let { g, fx, store } = made()
    let eids = ['p1', 'p2', 'p3']
    await g.apply(
      eids.map((eid) => ({ entity: { eid }, post: { title: eid } })),
    )
    let theirs: Claimed[] = []
    let door = fx.door({
      ...g,
      book: async (...said) => {
        // Another worker gets in between this one's read and its write.
        if (!theirs.length) {
          theirs = [one(await store.claim(ask('b')))]
        }
        return await g.book(...said)
      },
    })
    let ours = await door.claim({ ...ask('a'), n: 3 })
    equal(ours.length, 2)
    equal([...ours, ...theirs].map((c) => title(c.target)).sort(), eids)
  })

  test(`two workers claim one run and one gets it (${kind})`, async () => {
    let { g, store } = made()
    await g.apply([post])
    let [a, b] = await Promise.all([
      store.claim(ask('a')),
      store.claim(ask('b')),
    ])
    let held = one([...a, ...b])
    equal(title(held.target), 'Hello')
    equal(held.effect.attempts, 1)
    ok(held.token)
  })

  test(`a ring reaches a busy worker with room, and one that is full says so (${kind})`, async () => {
    let { g, hire } = made()
    let gate = Promise.withResolvers<void>()
    let ring = () => {}, full = 0
    let began = {
      p1: Promise.withResolvers<void>(),
      p2: Promise.withResolvers<void>(),
    }
    await g.apply([post])
    let done = hire({
      post_note: async ({ entity }) => {
        began[entity.eid as 'p1'].resolve()
        await gate.promise
      },
    }, { max: 2, hear: (go) => ring = go, full: () => full++ }).work()
    await began.p1.promise
    await g.apply([{ entity: { eid: 'p2' }, post: { title: 'Second' } }])
    equal(full, 0)
    ring()
    await began.p2.promise
    equal(full, 1)
    ring()
    equal(full, 2)
    gate.resolve()
    equal(await done, 2)
  })

  test(`a worker whose thread is late takes no more until it catches up (${kind})`, async () => {
    let { g, hire, time } = made()
    let gate = Promise.withResolvers<void>()
    let ring = () => {}, full = 0
    let began: string[] = []
    let first = Promise.withResolvers<void>()
    let second = Promise.withResolvers<void>()
    await g.apply([post])
    let done = hire({
      post_note: async ({ entity }) => {
        began.push(entity.eid)
        if (entity.eid == 'p1') first.resolve()
        else second.resolve()
        await gate.promise
      },
    }, {
      max: Infinity,
      late: 50,
      hear: (go) => ring = go,
      full: () => full++,
    }).work()
    await first.promise
    await g.apply([{ entity: { eid: 'p2' }, post: { title: 'Second' } }])
    ring()
    await tick()
    time.stall(100)
    await tick()
    equal([began, full], [['p1'], 1])
    ring()
    equal(full, 2)
    await time.advance(250)
    await time.advance(0)
    await second.promise
    gate.resolve()
    equal(await done, 2)
  })

  test(`a late worker whose last run ends still takes what is owed (${kind})`, async () => {
    let { g, hire, time } = made()
    let gate = Promise.withResolvers<void>()
    let first = Promise.withResolvers<void>()
    let ring = () => {}
    await g.apply([post])
    let done = hire({
      post_note: async ({ entity }) => {
        if (entity.eid != 'p1') return
        first.resolve()
        await gate.promise
      },
    }, { late: 50, hear: (go) => ring = go }).work()
    await first.promise
    await g.apply([{ entity: { eid: 'p2' }, post: { title: 'Second' } }])
    ring()
    await tick()
    gate.resolve()
    await tick()
    time.stall(100)
    equal(await done, 2)
  })

  test(`an answer writes its bundles and erases the run, once (${kind})`, async () => {
    let { g, store, runs, get } = made()
    await g.apply([post])
    let { run, token } = one(await store.claim(ask('a')))
    let bundles = [{ entity: { eid: 'p1' }, post: { body: 'noted' } }]
    equal(await store.answer(run, token, { bundles }), 'done')
    equal(((await get('p1')).post as Comp).body, 'noted')
    equal(await runs('post_note'), [])
    await stale(store.answer(run, token, {
      bundles: [{ entity: { eid: 'p1' }, post: { body: 'again' } }],
    }))
    equal(((await get('p1')).post as Comp).body, 'noted')
  })

  test(`a claim retaken after it lapsed refuses the first holder whole (${kind})`, async () => {
    let { g, store, time, get } = made()
    await g.apply([post])
    let first = one(await store.claim(ask('a', { version: 'v1' })))
    await time.advance(first.hold - 1)
    equal(await store.claim(ask('b', { version: 'v2' })), [])
    await time.advance(1)
    let second = one(await store.claim(ask('b', { version: 'v2' })))
    equal([second.run, second.effect.attempts], [first.run, 1])
    let bundles = [{ entity: { eid: 'p1' }, post: { title: 'late' } }]
    await stale(store.answer(first.run, first.token, { bundles }))
    await stale(store.land(first.run, first.token, bundles))
    await stale(store.renew(first.run, first.token))
    equal(title(await get('p1')), 'Hello')
    equal(await store.answer(second.run, second.token, { bundles }), 'done')
    equal(title(await get('p1')), 'late')
  })

  test(`a new worker has a dead one's runs at once, and a live one's never (${kind})`, async () => {
    let over = new Set<string>()
    let { g, store } = made({ gone: (holder) => over.has(holder) })
    await g.apply([post, { entity: { eid: 'p2' }, post: { title: 'Two' } }])
    let dead = one(await store.claim(ask('dead')))
    let live = one(await store.claim(ask('live')))
    over.add('dead')
    equal(
      (await store.claim(ask('next', { n: 4 }))).map((c) => c.run),
      [dead.run],
    )
    await stale(store.answer(dead.run, dead.token, {}))
    await store.answer(live.run, live.token, {})
  })

  test(`a renewed claim outlasts its first expiry (${kind})`, async () => {
    let { g, store, time } = made()
    await g.apply([post])
    let { run, token, hold } = one(await store.claim(ask('a')))
    await time.advance(hold / 2)
    await store.renew(run, token)
    await time.advance(hold / 2 + 1)
    equal(await store.claim(ask('b')), [])
  })

  test(`a run whose worker died under the same version spends the attempt and waits (${kind})`, async () => {
    let { g, store, time, runs, errors } = made()
    await g.apply([post])
    let { hold } = one(await store.claim(ask('a', { version: 'v1' })))
    await time.advance(hold)
    equal(await store.claim(ask('b', { version: 'v1' })), [])
    let row = (await runs('post_note'))[0].effect as Comp
    equal([row.state, row.attempts, row.lease_token ?? null], [
      'pending',
      1,
      null,
    ])
    await time.advance(1000)
    equal(
      one(await store.claim(ask('b', { version: 'v1' }))).effect.attempts,
      2,
    )
    await time.advance(hold)
    equal(await store.claim(ask('c', { version: 'v1' })), [])
    equal(((await runs('post_note'))[0].effect as Comp).state, 'failed')
    equal(errors.length, 1)
  })

  test(`a run given up on reports the claim it held (${kind})`, async () => {
    let told: unknown[] = []
    let { g, store, time } = made({
      report: (_e, { tags }) => void told.push(tags),
    })
    await g.apply([post])
    let { hold } = one(await store.claim(ask('a', { version: 'v1' })))
    await time.advance(hold)
    await store.claim(ask('b', { version: 'v1' }))
    await time.advance(1000)
    one(await store.claim(ask('b', { version: 'v1' })))
    let expiry = new Date(time.now() + hold).toISOString()
    await time.advance(hold)
    equal(await store.claim(ask('c', { version: 'v1' })), [])
    equal(told, [{
      effect_target: 'p1',
      effect_attempts: '2',
      effect_owner: 'b',
      effect_expiry: expiry,
      effect_next: 'none',
      effect_version: 'v1',
      worker_version: 'v1',
    }])
  })

  test(`a run given up on tells its handler at the store (${kind})`, async () => {
    let { g, fx, store, time, get } = made({}, {
      post_note: Object.assign(() => {}, {
        abandoned: ((e, _tx, write) =>
          write([{
            entity: e.entity,
            post: { title: 'Given up' },
          }])) as Handler,
      }),
    })
    fx.hire({
      workers: { away: ['post_note'] },
      ring: () => {},
      graph: () => g,
    })
    await g.apply([post])
    let { hold } = one(await store.claim(ask('a', { version: 'v1' })))
    await time.advance(hold)
    await store.claim(ask('b', { version: 'v1' }))
    await time.advance(1000)
    one(await store.claim(ask('b', { version: 'v1' })))
    await time.advance(hold)
    equal(await store.claim(ask('c', { version: 'v1' })), [])
    equal(title(await get('p1')), 'Given up')
  })

  test(`a write landed before its worker died is read by the next claim (${kind})`, async () => {
    let { g, store, time } = made()
    await g.apply([post])
    let first = one(await store.claim(ask('a', { version: 'v1' })))
    await store.land(first.run, first.token, [
      { entity: { eid: 'p1' }, post: { body: 'tried' } },
    ])
    equal(await store.claim(ask('b')), [])
    await time.advance(first.hold)
    let second = one(await store.claim(ask('b', { version: 'v2' })))
    equal((second.target?.post as Comp).body, 'tried')
  })

  test(`a landed write keeps the options it was made with (${kind})`, async () => {
    let { g, store, get } = made()
    await g.apply([post])
    let { run, token } = one(await store.claim(ask('a')))
    let write = (patch: Partial<Bundle>, how: ApplyOpts) =>
      store.land(
        run,
        token,
        [{ entity: { eid: 'p1' }, ...patch }],
        landing(how),
      )
    let body = async () => ((await get('p1')).post as Comp).body
    let below = (count: number) => ({
      query: parse('.post.title=Hello'),
      count,
    })
    await write({ post: { body: 'quiet' } }, { trusted: true, stamp: false })
    equal([await body(), (await get('p1')).updated], ['quiet', undefined])
    equal(
      await write({ post: { body: 'late' } }, { below: below(1) }),
      [],
    )
    equal(await body(), 'quiet')
    await write({ post: { body: 'room' } }, { below: below(2) })
    equal(await body(), 'room')
    let dated = { created: { at: '2020-01-01T00:00:00.000Z' } }
    let err = await write(dated, {}).then(() => undefined, (e) => e)
    ok(err instanceof Refused, `expected Refused, got ${err}`)
    await write(dated, { trusted: true })
    equal((await get('p1')).created, dated.created)
    // The store's words, whatever the worker's receipt would say.
    await write({ post: { title: 'Said' } }, { receipt: () => [] })
    equal(title(await get('p1')), 'worded: Said')
  })

  test(`the store’s own pool leaves a worker’s run alone (${kind})`, async () => {
    let swept: string[] = []
    let { g, fx, store, runs, time } = made({}, {
      post_swept: (e) => void swept.push(e.entity.eid),
    })
    await g.apply([post])
    let { run, token, hold } = one(await store.claim(ask('a')))
    await fx.work(g, undefined, 1)
    equal(swept, ['p1'])
    let held = async () => (await runs('post_note'))[0].effect as Comp
    equal([(await held()).lease_token, (await held()).attempts], [token, 1])
    await time.advance(hold)
    await fx.work(g, undefined, 1)
    equal((await held()).lease_token, token)
    equal(await store.answer(run, token, {}), 'done')
  })

  test(`a resource’s slots are counted from the rows (${kind})`, async () => {
    let { g, store } = made()
    await g.apply(
      ['o1', 'o2'].map((eid) => ({ entity: { eid }, order: { paid: true } })),
    )
    let want = { handlers: ['print'], n: 2 }
    let { run, token } = one(await store.claim({ ...want, owner: 'a' }))
    equal(await store.claim({ ...want, owner: 'b' }), [])
    await store.answer(run, token, {})
    one(await store.claim({ ...want, owner: 'b' }))
  })

  test(`a fifo queue hands out its oldest run and no other (${kind})`, async () => {
    let { g, store, time } = made()
    await g.apply([{ entity: { eid: 'q1' }, queued: {} }])
    await time.advance(5)
    await g.apply([{ entity: { eid: 'q2' }, queued: {} }])
    let want = { handlers: ['queue_next'], n: 2 }
    let head = one(await store.claim({ ...want, owner: 'a' }))
    equal(await store.claim({ ...want, owner: 'b' }), [])
    await store.answer(head.run, head.token, {})
    one(await store.claim({ ...want, owner: 'b' }))
  })

  test(`a worker takes a ranked fifo queue in its rank's order (${kind})`, async () => {
    let { g, hire, time } = made()
    for (let eid of ['q1', 'q2', 'q3']) {
      await g.apply([{ entity: { eid }, queued: {} }])
      await time.advance(5)
    }
    let seen: string[] = []
    let order = ['q3', 'q1', 'q2']
    await hire({
      queue_next: ranked(
        (e) => void seen.push(e.entity.eid),
        (runs) =>
          Promise.resolve(
            runs.map((b) => order.indexOf(String((b.effect as Comp).target))),
          ),
      ),
    }).work()
    equal(seen, order)
  })

  test(`an answer the graph refuses is that attempt’s failure (${kind})`, async () => {
    let { g, store, runs, errors } = made()
    await g.apply([post])
    let { run, token } = one(await store.claim(ask('a')))
    equal(
      await store.answer(run, token, {
        bundles: [{ entity: { eid: 'p1' }, nonsense: {} }],
      }),
      'pending',
    )
    let row = (await runs('post_note'))[0].effect as Comp
    equal([row.attempts, !!row.error, !!row.next], [1, true, true])
    ok(errors[0] instanceof Refused)
  })

  test(`a handler reads through the door and its writes land with its answer (${kind})`, async () => {
    let { g, hire, runs, get, errors } = made()
    await g.apply([post])
    let seen: unknown[] = []
    let took = await hire({
      post_note: async (e, tx, write, attempt) => {
        let [read] = await tx.get([e.entity.eid], ['post'])
        let [found] = await tx.read('.post.title=Hello' as '.post')
        seen.push(e.kind, e.comp?.title, title(read), found.entity.eid)
        await write([{ entity: { eid: 'p1' }, post: { body: 'one' } }])
        seen.push(((await get('p1')).post as Comp).body ?? null)
        await attempt!.land!([{ entity: { eid: 'p2' }, subscriber: {} }])
        seen.push(((await get('p1')).post as Comp).body)
        await write([{ entity: { eid: 'p1' }, post: { body: 'two' } }])
      },
    }).work()
    equal(seen, ['created', 'Hello', 'Hello', 'p1', null, 'one'])
    equal(((await get('p1')).post as Comp).body, 'two')
    equal([took, await runs('post_note'), errors], [1, [], []])
  })

  test(`a handler that throws is tried again, then left failed and reported (${kind})`, async () => {
    let { g, hire, runs, time, errors } = made()
    await g.apply([post])
    let last: boolean[] = []
    let w = hire({
      post_note: (_e, _tx, _write, attempt) => {
        last.push(attempt!.last())
        throw new Error('no answer')
      },
    })
    await w.work()
    let row = async () => (await runs('post_note'))[0].effect as Comp
    equal([(await row()).state, (await row()).error], ['pending', 'no answer'])
    await time.advance(1000)
    await w.work()
    equal([(await row()).state, last], ['failed', [false, true]])
    equal(errors.length, 2)
  })

  test(`a failure reported where it happened reaches the store marked so, until it ends the run (${kind})`, async () => {
    let { g, hire, runs, time, errors } = made()
    await g.apply([post])
    let w = hire({
      post_note: () => {
        throw Object.assign(new Error('no answer'), { counted: true })
      },
    })
    await w.work()
    let row = (await runs('post_note'))[0].effect as Comp
    equal([row.state, row.error], ['pending', 'no answer'])
    await time.advance(1000)
    await w.work()
    equal(
      errors.map((e) => (e as { counted?: true }).counted),
      [true, undefined],
    )
  })

  test(`a worker whose store goes dormant ends at once, and its run waits there (${kind})`, async () => {
    let { g, hire, runs, get, time, errors, nap } = made()
    await g.apply([post])
    let calls = 0
    let w = hire({
      post_note: (_e, _tx, write) => {
        nap.dormant = calls++ == 0
        return void write([{ entity: { eid: 'p1' }, post: { body: 'noted' } }])
      },
    })
    // The clock never moves, so a worker that waited to ask again would hang.
    equal([await w.work(), errors], [1, []])
    nap.dormant = false
    equal((await runs('post_note')).length, 1)
    await time.advance(60_001)
    equal(await w.work(), 1)
    equal([((await get('p1')).post as Comp).body, errors], ['noted', []])
    equal(await runs('post_note'), [])
  })

  test(`a deferred run waits without spending an attempt (${kind})`, async () => {
    let { g, hire, runs, time } = made()
    await g.apply([post])
    let calls = 0
    let w = hire({
      post_note: async (_e, _tx, _write, attempt) => {
        if (!calls++) await attempt!.defer!(5000, 'the bank')
      },
    })
    await w.work()
    let row = (await runs('post_note'))[0].effect as Comp
    equal([row.state, row.attempts, row.waiting], ['pending', 0, 'the bank'])
    await time.advance(4999)
    equal(await w.work(), 0)
    await time.advance(1)
    equal(await w.work(), 1)
    equal([calls, await runs('post_note')], [2, []])
  })

  test(`a worker never takes a run it is still running (${kind})`, async () => {
    let { g, hire, runs, time, errors } = made()
    await g.apply([post])
    let gate = Promise.withResolvers<void>()
    let began = {
      p1: Promise.withResolvers<void>(),
      p2: Promise.withResolvers<void>(),
    }
    let calls: string[] = [], ring = () => {}
    let working = hire({
      post_note: async ({ entity }, _tx, write) => {
        calls.push(entity.eid)
        began[entity.eid as 'p1'].resolve()
        await gate.promise
        write([{ entity: { eid: entity.eid }, post: { body: 'noted' } }])
      },
    }, { version: 'v1', hear: (go) => ring = go }).work()
    await began.p1.promise
    // The store took no renewal for longer than the lease.
    let [held] = await runs('post_note')
    await g.apply([{
      entity: held.entity,
      effect: {
        ...held.effect as Comp,
        lease_expiry: new Date(time.now() - 1).toISOString(),
      },
    }], { trusted: true })
    await g.apply([{ entity: { eid: 'p2' }, post: { title: 'Second' } }])
    ring()
    await began.p2.promise
    let [still] = (await runs('post_note')).filter((b) =>
      b.entity.eid == held.entity.eid
    )
    equal(
      (still.effect as Comp).lease_token,
      (held.effect as Comp).lease_token,
    )
    await time.advance(20_000)
    gate.resolve()
    equal(await working, 2)
    equal([calls, errors], [['p1', 'p2'], []])
    equal(await runs('post_note'), [])
  })

  test(`a worker renews what it is running, and hears when it has lost it (${kind})`, async () => {
    let { g, hire, store, time, errors } = made()
    await g.apply([post])
    let begun = Promise.withResolvers<void>()
    let leaving = Promise.withResolvers<void>()
    let working = hire({
      post_note: async (_e, _tx, _write, attempt) => {
        attempt!.leaving!.addEventListener('abort', () => leaving.resolve())
        begun.resolve()
        await leaving.promise
      },
    }, { version: 'v1' }).work()
    await begun.promise
    for (let i = 0; i < 5; i++) await time.advance(20_000)
    equal(await store.claim(ask('b', { version: 'v2' })), [])
    // The box stalls past the whole lease, and another worker takes the run.
    let [held] = await g.read('.effect.handler=post_note' as '.post')
    let lapsed = { ...held.effect as Comp, lease_token: 'another' }
    await g.apply([{ entity: held.entity, effect: lapsed }], { trusted: true })
    await time.advance(20_000)
    await leaving.promise
    await working
    equal(errors, [])
    equal((await g.read('.effect.lease_token=another' as '.post')).length, 1)
  })
}

for (let [kind, kept] of Object.entries(stores)) {
  test(`a worker's read under a screen answers only what the screen admits (${kind})`, async () => {
    let { g, store } = making(kept)()
    let hidden = { entity: { eid: 'p2' }, post: { title: 'Hidden' } }
    await g.apply([post, hidden])
    let eids = (rows: Bundle[]) => rows.map((b) => b.entity.eid).sort()
    let screens = ['.post.title=Hello', and(eq('post.title', 'Hello'))]
    for (let entity of screens) {
      let o = { visibility: { entity } }
      equal(eids(await store.tx.read('.post', o)), ['p1'])
      equal(eids(await store.tx.get(['p1', 'p2'], undefined, o)), ['p1'])
      equal(eids(await store.read('.post', o)), ['p1'])
      equal((await store.rows('.post', o)).length, 1)
    }
    equal(eids(await store.tx.read('.post')), ['p1', 'p2'])
    equal((await store.rows('.post')).length, 2)
  })
}

test('a read of a branch is refused before the store is asked', async () => {
  let { tx } = remote(() => {
    throw new Error('asked the store')
  })
  let err = await Promise.resolve(tx.read('.post', { branch: 1 }))
    .then(() => undefined, (e) => e)
  ok(String(err).includes('branch'), `expected a refusal, got ${err}`)
})

test('a remote lookup of an empty eid finds no row and asks for none', async () => {
  let { tx } = remote(() => {
    throw new Error('asked the store')
  })
  equal(await tx.get(['']), [])
})

test("a write's callback is refused before it is sent, never dropped", () => {
  let refused = (how: ApplyOpts) => {
    try {
      landing(how)
    } catch {
      return true
    }
    return false
  }
  equal(
    [
      { when: () => true },
      { expand: () => [] },
      { deferEffects: () => {} },
      { branch: 1 },
      { trusted: true },
    ].map(refused),
    [true, true, true, true, false],
  )
})

test('a write its store refuses reaches the handler as a Refused, saying where', async () => {
  let { land } = remote(() =>
    Promise.resolve(Response.json({
      error: 'Refused',
      message: 'combat.hp: 0 is less than 1',
      comp: 'combat',
      prop: 'hp',
    }, { status: 400 }))
  )
  let err = await land('r1', 'token', []).then(() => undefined, (e) => e)
  ok(err instanceof Refused, `expected Refused, got ${err}`)
  equal([err.message, err.comp, err.prop], [
    'combat.hp: 0 is less than 1',
    'combat',
    'hp',
  ])
})
