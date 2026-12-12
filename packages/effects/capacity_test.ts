import { graph, type Storage } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { clock, equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { effects, type Handlers, type Opts } from './registry.ts'
import { effectDoc } from './pool.ts'
import { released } from './lease.ts'

let resource = { key: 'press', slots: 2 }
let print = { effect: true, created: ['order'], resource }
let vocab = loadVocab([effectDoc, {
  $defs: {
    order: { component: true },
    print,
    reprint: { ...print, created: ['replacement'] },
    replacement: { component: true },
    mail: { effect: true, created: ['letter'] },
    letter: { component: true },
  },
}])

let worker = (store: Storage, handlers: Handlers, opts: Opts = {}) => {
  let fx = effects(vocab, { clock: clock(1000), ...opts }).handle(handlers)
  let g = graph({ storage: store, vocab, plugins: [fx] })
  let pass = () => fx.work(g, undefined, 1)
  return { g, pass, fx }
}

let orders = ['one', 'two', 'three'].map((eid) => ({
  entity: { eid },
  order: {},
}))

let local = async (singleOwner: boolean) => {
  let occupied = Promise.withResolvers<void>(),
    done = Promise.withResolvers<void>()
  let started = 0, nudges = 0
  let { g, pass, fx } = worker(ram(vocab), {
    print: () => {
      if (++started == 2) occupied.resolve()
      return done.promise
    },
  }, { singleOwner, nudge: () => nudges++ })
  await pass()
  await g.apply(orders)
  return async () => {
    let work = pass()
    await occupied.promise
    try {
      equal(started, 2)
      equal(await pass(), false)
      equal(await fx.next(g), singleOwner ? null : 61000)
      equal((await g.read('.effect.attempts=0')).length, 1)
      nudges = 0
    } finally {
      done.resolve()
      await work
    }
    equal(nudges > 0, true)
    equal(await fx.next(g), 1000)
    await pass()
    equal(started, 3)
  }
}
for (let single of [true, false]) {
  test(
    `a ${
      single ? 'local' : 'shared'
    } writer leaves excess work pending and wakes it on release`,
    await local(single),
  )
}

let contest = async (store: Storage) => {
  let started = Promise.withResolvers<void>(),
    done = Promise.withResolvers<void>()
  let count = 0, seen: string[] = []
  let busy = worker(store, {
    print: () => {
      if (++count == 2) started.resolve()
      return done.promise
    },
  })
  let other = worker(store, {
    reprint: () => seen.push('reprint'),
    mail: () => seen.push('mail'),
  })
  await busy.g.apply(orders.slice(0, 2))
  await other.g.apply([{
    entity: { eid: 'three' },
    replacement: {},
    letter: {},
  }])
  // Give the rival both slots after discovery but before the claim commits.
  let book = other.g.book, rival: Promise<boolean> | undefined
  other.g.book = async (...args) => {
    rival ??= busy.pass()
    await started.promise
    return book(...args)
  }
  return async () => {
    try {
      await other.pass()
      equal(seen, ['mail'])
      equal((await other.g.read('.effect.attempts=0')).length, 1)
    } finally {
      done.resolve()
      await rival
    }
    await other.pass()
    equal(seen, ['mail', 'reprint'])
  }
}
test(
  'a concurrent claim leaves other resources free',
  await contest(ram(vocab)),
)
let sql = open(':memory:')
let db = storage(sql, vocab)
db.install()
let raced = await contest(db)
test('SQLite claims check capacity in the same transaction', async () => {
  try {
    await raced()
  } finally {
    sql.close()
  }
})

let interruption = async (expires: boolean) => {
  let time = clock(1000), store = ram(vocab), late = 0
  let watch = { ...time, now: () => time.now() + late }
  let started = Promise.withResolvers<void>(),
    done = Promise.withResolvers<void>()
  let signals: AbortSignal[] = []
  let busy = worker(store, {
    print: (_, _tx, _write, attempt) => {
      signals.push(attempt!.leaving!)
      if (signals.length == 2) started.resolve()
      return done.promise
    },
  }, { owner: 'press', lease: 2000, clock: watch })
  let seen = 0
  let other = worker(store, { reprint: () => ++seen }, { clock: watch })
  await busy.g.apply(orders.slice(0, 2))
  await other.g.apply([{ entity: { eid: 'three' }, replacement: {} }])
  return async () => {
    let work = busy.pass()
    try {
      await started.promise
      equal(await other.pass(), false)
      equal(await other.fx.next(other.g), 3000)
      if (expires) {
        late = 2000
      } else {
        await busy.g.apply(await released(busy.g, 'press'), { trusted: true })
      }
      // Two quarter-lease beats take the worker through its renewal.
      await time.advance(500)
      await time.advance(500)
      await time.advance(0)
      equal(signals.map((s) => s.aborted), [true, true])
      await other.pass()
      equal(seen, 1)
    } finally {
      done.resolve()
      await work
    }
  }
}
for (let expires of [true, false]) {
  let reason = expires ? 'expired' : 'released'
  test(
    `a worker cancels its handler and frees its slot when the claim is ${reason}`,
    await interruption(expires),
  )
}
