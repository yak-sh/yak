import { AsyncLocalStorage } from 'node:async_hooks'
import { keyed } from '@yaks/sqlite/beside'
import { secretEid } from '@yaks/secrets'
import type { D1Like } from '@yaks/d1'
import { d1 } from '../../packages/d1/testing.ts'
import { type Clock, system } from '@yaks/fp'
import { durable } from './store-state-probe.ts'
export { durable } from './store-state-probe.ts'
import { bindings } from './binding-probe.ts'
export {
  analytics,
  assets,
  bucket,
  cards,
  compiler,
  dataset,
  emailed,
  kv,
  kvStorage,
  limiter,
} from './binding-probe.ts'
export { type Ran, sandboxes } from '../../packages/sandbox/testing.ts'
import * as workersAi from '../../packages/workers-ai/testing.ts'
export { modelPage, type Turn } from '../../packages/workers-ai/testing.ts'
import { DIM, MODEL } from './embedding.ts'
export { app, declared, owned, space } from './directory-fixture.ts'
// Workers AI as the Worker binds it: its stores embed with embedding.json's
// model at its width.
let vectors = { model: MODEL, dimensions: DIM }
export let embeds = <A extends Parameters<typeof workersAi.embeds>[0]>(a: A) =>
  workersAi.embeds(a, vectors)
export let ai = (script: workersAi.Turn[]) => workersAi.ai(script, vectors)

/** A connection holding a credential, as a fixture writes one: `connection`,
 * and its secret with a value (@yaks/connections `holds`). The secret's name
 * is its identity, so the eid is derived from it (`heldEid`). */
export let heldConnection = (
  connection: Record<string, unknown>,
  name = `connection:${crypto.randomUUID()}`,
) => ({
  entity: { eid: secretEid(name) },
  connection,
  secret: { name, value: 'fixture credential' },
})

/** The eid of the connection `heldConnection` writes under `name`. */
export let heldEid = (name: string) => secretEid(name)

/** A vault for a platform whose tests keep credentials (`heldConnection`):
 * its database and key, as `platform`'s vars. */
export let vaulted = (): Partial<Env> => ({
  VAULT: d1() as unknown as D1Like,
  VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
})

// The platform in memory: the kernel's own bindings, stood up under Deno so a
// test can drive the code that runs in production with nothing stubbed between
// a request and the rows.
//
// It is a file rather than a helper inside one test because two suites need
// it — serving_test.ts, which serves an app off it, and builder_test.ts, which
// builds one on it — and a second copy of a Store namespace is a second answer
// to what a Store namespace is.
//
// What is here is only what the runtime gives a Worker and Deno does not: the
// streaming HTML rewriter, a Durable Object's state (the stand-in
// @yaks/durable-object ships), an R2 bucket, a scripted Workers AI binding,
// and the namespace that hands out a Store per name. Everything above them —
// the directory, the tools, the serving door — is the kernel's own code,
// called directly.
import { driver, type DurableStorage, type Wire } from '@yaks/durable-object'
import { bounded } from '@yaks/durable-object/ceiling'
import {
  among,
  by,
  col,
  type Expr,
  type Insert,
  lit,
  type Param,
  scan,
  type Select,
  select,
  table,
  type Update,
  val,
} from '@yaks/sql'
import { objects } from '@yaks/sqlite'
import {
  type Checkpoint,
  durable as raw,
} from '../../packages/durable-object/testing.ts'
import { dropDdl } from '@yaks/journal'
import { docDoc } from '@yaks/doc'
import { identity } from '@yaks/vocab/runtime'
import { builders } from './builder-probe.ts'
import type { Load } from '@yaks/host'
import { cleanup, type Clock as Virtual, tick } from '@yaks/testing'
import type { Env } from './env.ts'
import { Store } from './graph.ts'
import { RULES } from './mover.ts'
import { sessionMove } from './session-move.ts'
import { inProcess } from '@yaks/durable-object/door'
import { PLATFORM_OBJECT } from '@yaks/platform/door'
import { PLATFORM_STORE } from '@yaks/platform/names'

/**
 * Point-in-time recovery, faked (recover.ts, T-34507).
 *
 * There is nowhere at all to drive a restore against a runtime: local workerd
 * answers `getCurrentBookmark` and refuses the other two — "This Durable
 * Object's storage back-end does not implement point-in-time recovery" —
 * so the probe kernel (probe.ts) cannot hold this gesture either. What is
 * imitated here is the contract and not the recovery: a bookmark that moves
 * with every read, a bookmark for a moment inside the window and a throw
 * outside it, and the restore remembered rather than performed.
 *
 * That is enough for the half that is ours — the order the record is written
 * in, the sentence that comes back, the restart being asked for — and it
 * proves nothing whatever about SQLite going backwards, which is Cloudflare's
 * half and is not ours to test.
 */
export type Pitr = {
  /** The bookmark the object was last told to wake at, if it was told one. */
  restore: string
  /** How many times a restart was asked for. */
  aborts: number
  /** Every bookmark handed out, in order. */
  marks: string[]
}

/** One Durable Object's state, as the Store constructor takes it. */
export let state = (
  name = '',
  prepared: boolean | Checkpoint = true,
) => {
  let live: Wire[] = []
  let tagged = new WeakMap<Wire, string[]>()
  let pending = new Set<Promise<unknown>>()
  let pitr: Pitr = { restore: '', aborts: 0, marks: [] }
  let bookmark = (name: string) => {
    pitr.marks.push(name)
    return Promise.resolve(name)
  }
  return {
    pending,
    settled: async () => {
      while (pending.size) await Promise.allSettled([...pending])
    },
    // The answer has gone once read: nothing behind it waits a beat.
    beat: 0,
    waitUntil: (work: Promise<unknown>) => {
      pending.add(work)
      work.then(() => pending.delete(work), () => pending.delete(work))
    },
    storage: Object.assign(
      typeof prepared == 'function'
        ? prepared()
        : prepared
        ? durable(name)
        : raw(),
      {
        getCurrentBookmark: () => bookmark(`at-${pitr.marks.length}`),
        getBookmarkForTime: (at: number | Date) => {
          let t = at instanceof Date ? at.getTime() : at
          if (Date.now() - t > 30 * 24 * 60 * 60_000) {
            return Promise.reject(
              new Error('the bookmark is outside the 30-day window'),
            )
          }
          return bookmark(`at-${new Date(t).toISOString()}`)
        },
        onNextSessionRestoreBookmark: (b: string) => {
          pitr.restore = b
          return Promise.resolve(`undo-${b}`)
        },
      },
    ),
    live,
    pitr,
    abort: () => void pitr.aborts++,
    acceptWebSocket: (ws: Wire, tags: string[] = []) => {
      live.push(ws)
      tagged.set(ws, tags)
    },
    // A socket that closed is no longer the object's, as in the runtime: let
    // go of here, it would keep the page that opened it for the platform's
    // life.
    getWebSockets: (tag?: string) => {
      for (let i = live.length; i--;) {
        if (live[i].readyState > 1) live.splice(i, 1)
      }
      return tag == null
        ? live
        : live.filter((ws) => tagged.get(ws)?.includes(tag))
    },
    // The runtime lets go of a socket's tags once it has closed, and reading
    // them after throws.
    getTags: (ws: Wire) => {
      if (ws.readyState > 1) {
        throw new Error(
          "you must call 'acceptWebSocket()' before attempting to access the tags of a WebSocket.",
        )
      }
      return tagged.get(ws) ?? []
    },
  }
}

/** Build a fixture once, then give each caller private storage and runtime state. */
export let seededState = (
  seed: (ctx: ReturnType<typeof state>) => Promise<unknown>,
  name = '',
) => {
  let saved: Promise<Checkpoint> | undefined
  let build = async () => {
    let ctx = state(name)
    using _storage = ctx.storage
    await seed(ctx)
    await ctx.settled()
    return ctx.storage.checkpoint()
  }
  return async () => {
    let ctx = state(name, await (saved ??= build()))
    cleanup(async () => {
      await ctx.settled()
      ctx.storage[Symbol.dispose]()
    })
    return ctx
  }
}

// ---- an object's own rows, as older code left them ----

type Fields = Record<string, Param | Expr>
let expr = (v: Param | Expr): Expr =>
  v && typeof v == 'object' && 't' in v ? v : val(v)

/** Every row of a table, set. */
export let every = (name: string, set: Fields): Update => ({
  t: 'update',
  table: name,
  set: Object.fromEntries(Object.entries(set).map(([k, v]) => [k, expr(v)])),
})

/** A slot of the object's key-value memory (graph.ts `#get` and `#put`),
 * read, and set. */
let slotOf = (k: string): Select =>
  select({ cols: [col('v')], from: table('yak_kv'), where: by({ k }) })
let slotted = (k: string, v: string): Insert => ({
  t: 'insert',
  into: 'yak_kv',
  cols: ['k', 'v'],
  rows: [[val(k), val(v)]],
  upsert: [{ on: [col('k')], set: { v: col('v', 'excluded') } }],
})

/** A store an older release wrote, which owes every rule the code moves rows
 * by: none stands done, as each does in a store this code raised (mover.ts
 * `born`). */
export let older = (held: Held) => {
  for (let { mark } of [...RULES, sessionMove()]) {
    keyed(db(held), 'yak_kv').del(mark)
  }
}

/** Anything holding an object's storage: its state, as a test keeps it. */
type Held = { storage: DurableStorage }

/** The object's SQLite, the way the store reaches it. */
export let db = ({ storage }: Held) => driver(storage)

/** The names of what the object's schema holds: tables, indexes, triggers. */
export let named = (held: Held, fields: Record<string, Param>) =>
  objects(db(held), fields).map((r) => String(r.name))

// The doc table's insert, under either name a store gives the table: its
// identity, or its label in a store laid out before identities.
let DOC_INSERT = new RegExp(
  `^insert into "(doc|${identity(docDoc, 'doc')})"`,
  'i',
)

/** Whether a statement the object's SQLite runs writes a doc row titled
 * `title`, its title bound alone or inside a part of rows (@yaks/sql `parts`):
 * where a test makes storage fail on one write. */
export let titling = (sql: string, bindings: unknown[], title: string) =>
  DOC_INSERT.test(sql) &&
  bindings.some((b) =>
    b === title ||
    typeof b == 'string' && b.startsWith('[') &&
      b.includes(JSON.stringify(title))
  )

export let slot = (held: Held, k: string): string | null =>
  (db(held).query(slotOf(k))[0]?.v as string | undefined) ?? null
export let keep = (held: Held, k: string, v: string) =>
  db(held).query(slotted(k, v))

/**
 * A store as it stood before archetypes: its rows unclassified, no descriptor
 * and none of their tables, and a schema stamp the next wake moves, so that
 * wake backfills.
 */
export let unclassified = (held: Held, stamp: string) => {
  let d = db(held)
  d.query({ t: 'update', table: 'entity', set: { archetype: lit(null) } })
  // A pre-archetype store predates the journal as well; remove its
  // append-only references before deleting descriptor spine rows.
  for (let stmt of dropDdl()) d.query(stmt)
  let descriptors = scan(d, 'archetype', undefined, ['entity'])
    .map((r) => val(Number(r.entity)))
  for (let name of ['retired', 'archetype']) {
    d.query({ t: 'drop', kind: 'table', name })
  }
  d.query({
    t: 'delete',
    from: 'entity',
    where: among(col('id'), descriptors),
  })
  keep(held, 'schema', stamp)
}

/**
 * One platform: a Store per name the kernel builds, the bucket its files are
 * in, and assets the tests can supply through ASSETS. Made in a test, it
 * closes as the test ends, inside
 * the test's time, so what it left running never reaches the next test.
 */
export let platform = (
  secret: string,
  vars: Partial<Env> = {},
  load?: Load,
) => {
  let p = lasting(secret, vars, load, !load && !Object.keys(vars).length)
  cleanup(p[Symbol.asyncDispose])
  return p
}

/** The cookie of a browser at the apex signed in as `person`, as a Cookie
 * header sends it. */
export let signedInAs = async (env: Env, person: string) => {
  let { minted } = await import('./session.ts')
  let set = await minted(
    new Request('https://yaks.app/'),
    env,
    env.SESSION_SECRET!,
    person,
  )
  return set.split(';')[0]
}

/** A private copy of the standard deployed directory. Use when the supplied
 * bindings change requests a test drives, without changing deployment. */
export let preparedPlatform = (secret: string, vars: Partial<Env> = {}) => {
  let p = lasting(secret, vars, undefined, true)
  cleanup(p[Symbol.asyncDispose])
  return p
}

/** A test kernel's clock until a test hands it one: the runtime's time and
 * timers, and a retry's pause (@yaks/fp `pause`) passed at once, since the
 * fakes a kernel's retries ask fail the same way however long they wait. */
export let kernelTime: Clock = { ...system, pause: () => Promise.resolve() }

/** All standard probe kernels serve the same version of this checkout. */
export const PROBE_DEPLOY = '00000000-0000-4000-8000-000000000001'

/** Deploy the directory again, as each commit on main does: its deployment
 * pass, with its start-up effects. */
export let deployDirectory = (store: Store) =>
  store.fetch(
    new Request('http://store/vocab', {
      method: 'POST',
      headers: { 'x-store': PLATFORM_STORE, 'x-yak-kernel': '1' },
      body: '{}',
    }),
  ).then(async (response) => {
    if (!response.ok) {
      throw new Error(
        `fixture directory deployment failed: ${await response.text()}`,
      )
    }
    await response.body?.cancel()
  })

let directoryImages = new Map<string | undefined, Promise<Checkpoint>>()
let seedDirectory = async (version: string | undefined) => {
  await using p = lasting(
    'directory fixture',
    version
      ? { CF_VERSION_METADATA: { id: version }, AI: ai([]) as Env['AI'] }
      : {},
  )
  await deployDirectory(p.object(PLATFORM_OBJECT))
  await p.settled()
  return p.states.get(PLATFORM_OBJECT)!.storage.checkpoint()
}

let seededDirectory = (version: string | undefined): Promise<Checkpoint> => {
  let saved = directoryImages.get(version)
  if (!saved) directoryImages.set(version, saved = seedDirectory(version))
  return saved
}

/** A platform that lasts until its holder closes it, as the kernel a test
 * process shares does (probe.ts). */
export let lasting = (
  secret: string,
  vars: Partial<Env> = {},
  load?: Load,
  prepared: boolean | ((env: Env) => boolean | Checkpoint) = false,
) => {
  let stores: ReturnType<typeof state>[] = []
  let retained = new Set<Promise<unknown>>()
  let ownState = (ctx: ReturnType<typeof state>) => {
    if (stores.includes(ctx)) return ctx
    stores.push(ctx)
    let wait = ctx.waitUntil
    ctx.waitUntil = (work) => {
      wait(work)
      retained.add(work)
      let done = () => retained.delete(work)
      void work.then(done, done)
    }
    for (let work of ctx.pending) ctx.waitUntil(work)
    return ctx
  }
  let ownedState = (name?: string, open?: Checkpoint) =>
    ownState(state(name ?? '', open ?? (name !== undefined)))
  let objects = new Map<string, Store>()
  let initialized: Promise<void> | undefined
  let sockets = new Map<string, Wire[]>()
  // What the runtime did to each object, beside what the object did: the
  // restore it was told to wake at and the restart it was asked for, which
  // are the runtime's half of a recovery and not the Store's (recover.ts).
  let recovery = new Map<string, Pitr>()
  // Each object's own state, by name: its sockets, its recovery, and the one
  // alarm it arms for the wakes it holds (graph.ts, D-37562). A test reads the
  // instant back off it, which is what the runtime would deliver.
  let states = new Map<string, ReturnType<typeof state>>()
  // The runtime indexes armed alarms. Idle objects need no storage read on
  // every clock tick, even when a shared kernel has opened many of them.
  let armed = new Map<string, number>()
  // Each armed object's own alarm, by the name its state is kept under.
  let alarms = new Map<string, () => Promise<void>>()
  // The clock the objects read (env.CLOCK, which a test may set as it
  // prepares the platform), read when asked: the runtime delivers an alarm by
  // the time the object that armed it keeps.
  let clock = (): Clock => env.CLOCK ?? system
  let time: Clock = {
    now: () => clock().now(),
    after: (ms, callback) => clock().after(ms, callback),
  }
  let event = AsyncLocalStorage.snapshot()
  let timers = new Map<string, () => void>()
  let failed: unknown[] = []
  let cancel = (name: string) => {
    timers.get(name)?.()
    timers.delete(name)
  }
  let schedule = (name: string, at: number) => {
    cancel(name)
    if (disposed || closing) return
    timers.set(
      name,
      time.after(Math.max(0, at - time.now()), () => {
        timers.delete(name)
        if (disposed || closing || ringing.has(name)) return
        let work = event(() => deliver(name))
        states.get(name)!.waitUntil(work)
        void work.catch((error) => {
          failed.push(error)
        })
      }),
    )
  }
  // An object's state whose alarm the runtime delivers: arming it indexes
  // the object, and `alarm` is what a delivery calls.
  let alarmed = (
    name: string,
    ctx: ReturnType<typeof state>,
    alarm: () => Promise<void>,
  ) => {
    let setAlarm = ctx.storage.setAlarm.bind(ctx.storage)
    let deleteAlarm = ctx.storage.deleteAlarm.bind(ctx.storage)
    ctx.storage.setAlarm = async (...args) => {
      await setAlarm(...args)
      armed.set(name, +args[0])
      schedule(name, +args[0])
    }
    ctx.storage.deleteAlarm = async () => {
      await deleteAlarm()
      armed.delete(name)
      cancel(name)
    }
    states.set(name, ctx)
    alarms.set(name, alarm)
  }
  // Custom stores share this runtime's alarm delivery and lifetime, including
  // the injected clock their constructor receives through env.CLOCK.
  let register = (
    name: string,
    ctx: ReturnType<typeof state>,
    make: () => Store,
  ) => {
    ownState(ctx)
    alarmed(name, ctx, () => objects.get(name)!.alarm())
    let store = make()
    sockets.set(name, ctx.live)
    recovery.set(name, ctx.pitr)
    objects.set(name, store)
    return store
  }
  let object = (name: string, open?: Checkpoint) => {
    let held = objects.get(name)
    if (!held) {
      let ctx = Object.assign(ownedState(name, open), {
        id: { toString: () => name },
      })
      // It refuses past its windows on the platform's clock, as the
      // runtime's objects do (defects-runtime.ts `instrument`).
      bounded(ctx.storage, { refuse: true, now: () => time.now() })
      held = register(
        name,
        ctx,
        () => new Store(ctx, env, undefined, undefined, load),
      )
    }
    return held
  }
  let initialize = async () => {
    let version = env.CF_VERSION_METADATA?.id
    let ready = typeof prepared == 'function' ? prepared(env) : prepared
    if (
      !ready ||
      (version != null && version != PROBE_DEPLOY) ||
      objects.has(PLATFORM_OBJECT)
    ) {
      await deployDirectory(object(PLATFORM_OBJECT))
      return
    }
    let open = typeof ready == 'function'
      ? ready
      : await seededDirectory(version)
    if (objects.has(PLATFORM_OBJECT)) {
      await deployDirectory(object(PLATFORM_OBJECT))
      return
    }
    object(PLATFORM_OBJECT, open)
    let ctx = states.get(PLATFORM_OBJECT)!
    let alarm = await ctx.storage.getAlarm()
    if (alarm != null) await ctx.storage.setAlarm(alarm)
  }
  // The object evicted, as the runtime may at any moment: its storage and its
  // hibernated sockets stay, and what reaches it next reaches a new instance.
  let evict = (name: string) => {
    let ctx = states.get(name)!
    // A new instance counts afresh from what the last one kept.
    bounded(ctx.storage, { refuse: true, now: () => time.now() })
    let store = new Store(ctx, env, undefined, undefined, load)
    objects.set(name, store)
    return store
  }
  // The builder's object, one per space (build.ts). Made on demand like a
  // store, and kept, so a second connection reaches the conversation the first
  // one started. Its alarm runs the Operator's effects, delivered like a
  // store's.
  let build = builders(() => env, (name) => {
    let ctx = ownedState()
    alarmed(`builder ${name}`, ctx, () => build.builder(name).alarm())
    sockets.set(`builder ${name}`, ctx.live)
    return ctx
  })
  let runtime = bindings(secret, {
    STORE: {
      idFromName: (n: string) => n,
      get: (n: unknown) => ({
        fetch: async (r: Request) => {
          // The deployed directory carries the platform's shipped integrations
          // and wakes. The fixture supplies that deployment once, before reads.
          if (String(n) == PLATFORM_OBJECT) {
            await (initialized ??= initialize())
          }
          return inProcess(await object(String(n)).fetch(r))
        },
      }),
    },
    BUILDER: build.namespace,
    CLOCK: kernelTime,
    ...vars,
  })
  let { env, files } = runtime
  // Every alarm that is due, delivered the way the runtime delivers one: the
  // instant cleared, then the object's `alarm()`, which may arm the next.
  // Each object's delivery is its own, as in the runtime: an object is never
  // delivered to twice at once, and one whose alarm is still running holds
  // back no other object's. The injected clock delivers them automatically;
  // ring() also lets a fixture explicitly settle the currently due events.
  let ringing = new Map<string, Promise<void>>()
  let deliver = (name: string) => {
    let held = ringing.get(name)
    if (held) return held
    let ctx = states.get(name)!
    let delivery = (async () => {
      let at = await ctx.storage.getAlarm()
      if (at == null || at > time.now()) return
      await ctx.storage.deleteAlarm()
      await alarms.get(name)!()
    })().finally(async () => {
      ringing.delete(name)
      if (disposed) return
      let at = await ctx.storage.getAlarm()
      if (at != null) schedule(name, at)
    })
    ringing.set(name, delivery)
    return delivery
  }
  // A socket's event a test delivers itself (an object's webSocketMessage or
  // webSocketClose), held as the runtime holds a handler's work: the platform
  // closes its storage only once the handler settles, and a handler that
  // throws fails the test as an alarm delivery that throws does.
  let hold = (handled: void | Promise<unknown>) => {
    if (!handled) return
    let work = handled.catch((error) => void failed.push(error))
    retained.add(work)
    void work.finally(() => retained.delete(work))
  }
  let disposed = false
  let ring = async (): Promise<void> => {
    if (disposed || closing) return
    if (failed.length) throw failed.shift()
    let now = time.now()
    let due: Promise<void>[] = []
    for (let [name, at] of armed) {
      if (at <= now && !ringing.has(name)) due.push(event(() => deliver(name)))
    }
    await Promise.all(due)
  }
  // Every store's waitUntil work, and the alarm deliveries under way: what a
  // write leaves running after it answers, such as the effects it owed.
  let pending = () => [
    ...ringing.values(),
    ...retained,
  ]
  // Whether an alarm is due that is not being delivered.
  let owed = () => {
    let now = time.now()
    return [...armed].some(([name, at]) => at <= now && !ringing.has(name))
  }
  // Until nothing is left running, including work that work started.
  let settled = async () => {
    for (;;) {
      await ring()
      let work = pending()
      if (!work.length) {
        let now = time.now()
        if (![...armed.values()].some((at) => at <= now)) return
      }
      // Work can wait for its own object's alarm (@yaks/durable-object
      // `turn`), so one that comes due while it runs is delivered beside it.
      let done = false
      let joined = Promise.allSettled(work).then(() => done = true)
      while (!done && !owed()) await Promise.race([joined, tick()])
    }
  }
  let closing: Promise<void> | null = null
  // Until what is running has settled, including work that work started. A
  // closing platform delivers no alarm: what an object still owes is left
  // undone, as the runtime leaves it for an object it evicts.
  let drained = async () => {
    for (let work = pending(); work.length; work = pending()) {
      await Promise.allSettled(work)
    }
    if (failed.length) throw failed.shift()
  }
  // A test's clock moves only when the test moves it (@yaks/testing `clock`),
  // so a platform on one waits, as it closes, for what settles without it:
  // work left waiting on that clock (a line kept a beat after its answer)
  // is left. Work may reach its first timer after more than one turn.
  let moving = async (queued: () => number) => {
    for (let work = pending(); work.length; work = pending()) {
      let done = false
      let joined = Promise.allSettled(work).then(() => done = true)
      while (!done) {
        await Promise.race([joined, tick()])
        if (!done && queued()) return
      }
    }
    if (failed.length) throw failed.shift()
  }
  let close = () => {
    if (closing) return closing
    for (let name of timers.keys()) cancel(name)
    // A closed platform holds none of its objects: a test module that keeps
    // its kernel keeps only that, beside every file the runtime loads after.
    let release = () => {
      disposed = true
      for (let ctx of stores) ctx.storage[Symbol.dispose]()
      stores.length = 0
      retained.clear()
      for (let held of [objects, sockets, recovery, states, armed, alarms]) {
        held.clear()
      }
      build[Symbol.dispose]()
      runtime[Symbol.dispose]()
    }
    // A Durable Object's runtime retains its storage for waitUntil work.
    // An alarm delivery can start such work or call another store before it
    // settles, so closing waits through the active delivery as well.
    if (!pending().length && !failed.length) {
      release()
      return closing = Promise.resolve()
    }
    return closing = (async () => {
      try {
        let queued = (clock() as Partial<Virtual>).pending
        await (queued ? moving(queued) : drained())
      } finally {
        release()
      }
    })()
  }
  return {
    env,
    files,
    object,
    evict,
    register,
    states,
    sockets,
    builder: build.builder,
    hold,
    recovery,
    ring,
    settled,
    [Symbol.asyncDispose]: close,
  }
}
