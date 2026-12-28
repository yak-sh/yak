import { KIND } from '@yaks/durable-object/kind'
import { PLATFORM_OBJECT } from '@yaks/platform/hosted-children'
import { keyed } from '@yaks/sqlite/beside'
import { secretEid } from '@yaks/secrets'
import type { D1Like } from '@yaks/d1'
import { d1 } from '../../packages/d1/testing.ts'
import { type Clock, system } from '@yaks/fp'
import { durable } from './store-state-probe.ts'
export { durable } from './store-state-probe.ts'
import { bellsOf } from './bells-probe.ts'
import { bindings } from './binding-probe.ts'
export { cards, kernelTime } from './binding-probe.ts'
export { type Ran, sandboxes } from '../../packages/sandbox/testing.ts'
import * as workersAi from '../../packages/workers-ai/testing.ts'
export { modelPage, type Turn } from '../../packages/workers-ai/testing.ts'
import { INSTRUCTIONS } from '../../packages/session/title.ts'
import { DIM, MODEL } from './embedding.ts'
export { app, declared, owned, space } from './directory-fixture.ts'
// Workers AI as the Worker binds it: its stores embed with embedding.json's
// model at its width.
let vectors = { model: MODEL, dimensions: DIM }
export let embeds = <A extends Parameters<typeof workersAi.embeds>[0]>(a: A) =>
  workersAi.embeds(a, vectors)

// Whether a request asks for a session's title (@yaks/session `titling`).
let titles = (input: unknown) =>
  (input as { messages?: { content?: unknown }[] } | undefined)
    ?.messages?.[0]?.content == INSTRUCTIONS

/** Workers AI answering `script`. A session's title is asked for beside its
 * turns, at no fixed point among them, so it spends none of the script and is
 * not in `asked`; the session stays untitled. */
export let ai = (script: workersAi.Turn[]) => {
  let model = workersAi.ai(script, vectors)
  return {
    ...model,
    run: (name: string, input: unknown) =>
      titles(input)
        ? Promise.resolve({
          response: '',
          tool_calls: [],
          usage: { prompt_tokens: 0, completion_tokens: 0 },
        })
        : model.run(name, input),
  }
}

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
  state as objectState,
} from '../../packages/durable-object/testing.ts'
import { dropDdl } from '@yaks/journal'
import { docDoc } from '@yaks/doc'
import { identity } from '@yaks/vocab/runtime'
import {
  host,
  type State,
  type Stub,
} from '../../packages/durable-object/host_testing.ts'
import { compose } from '@yaks/workerd/compose'
import type { objectHosts } from '@yaks/directory/object-hosts'
import type { Builder } from './build.ts'
import { cleanup, tick } from '@yaks/testing'
import type { Env, Vars } from './env.ts'
import { directoryOf } from './directory.ts'
import type { Store } from './graph.ts'
import { config, facets } from './worker-facets.ts'
// What the classes load on their first call, loaded with the file instead of
// inside whichever test makes that call.
import './graph.ts'
import './build.ts'
import './stream.ts'
import './defects-runtime.ts'
import { RULES } from '@yaks/admin/store-rules'
import { inProcess } from '@yaks/durable-object/door'
import { PLATFORM_STORE } from '@yaks/platform/names'

// The classes the runtime constructs by name, as the Worker's config composes
// them (index.ts).
let { classes } = compose(config, facets)

/** An object of one of those classes, as the runtime calls it: the methods its
 * class names, each answered later. */
type Hosted<O, K extends keyof typeof objectHosts> = Stub<
  Pick<O, Extract<typeof objectHosts[K]['methods'][number], keyof O>>
>

type Hosting = { fetch(request: Request): Promise<Response> }

/** One Durable Object's state, as the Store constructor takes it: over an
 * installed store's storage, a checkpoint's, or an empty one's. */
export let state = (
  name = '',
  prepared: boolean | Checkpoint = true,
) =>
  objectState(
    typeof prepared == 'function'
      ? prepared()
      : prepared
      ? durable(name)
      : raw(),
  )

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
  for (let { mark } of RULES) {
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
) => {
  let p = lasting(secret, vars, !Object.keys(vars).length)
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

/** A platform over a private copy of the standard deployed directory, restored
 * rather than deployed again. Use when the supplied bindings change requests a
 * test drives, without changing deployment. */
export let preparedPlatform = (secret: string, vars: Vars = {}) => {
  let p = lasting(secret, vars, true)
  cleanup(p[Symbol.asyncDispose])
  return p
}

/** All standard probe kernels serve the same version of this checkout. */
export const PROBE_DEPLOY = '00000000-0000-4000-8000-000000000001'

/** Deploy the directory again, as each commit on main does: its deployment
 * pass, with its start-up effects. */
export let deployDirectory = (store: Pick<Hosted<Store, 'Store'>, 'fetch'>) =>
  store.fetch(
    new Request('http://store/vocab', {
      method: 'POST',
      headers: {
        'x-store': PLATFORM_STORE,
        [KIND]: 'directory',
        'x-yak-kernel': '1',
      },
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
 * process shares does (probe.ts). `enter` runs each alarm it delivers inside
 * an invocation, as the runtime's entry does (defects-runtime.ts), so what an
 * alarm's work reports is heard. */
export let lasting = (
  secret: string,
  vars: Vars = {},
  prepared: boolean | ((env: Env) => boolean | Checkpoint) = false,
  enter: (env: Env, run: () => Promise<void>) => Promise<void> = (_env, run) =>
    run(),
) => {
  let clock = (): Clock => env.CLOCK ?? system
  // Every object, its alarm, its restarts and its closing are the runtime's
  // (@yaks/durable-object). This names what each binding's objects are.
  let objects = host({
    clock,
    enter: (run) => enter(env, run),
    // Only a store starts with an installed schema.
    fresh: (name) => state(name, !/^(builder|wire) /.test(name)),
  })
  let { states, hold, ring, settled } = objects
  let made = <O extends object>(kind: string) => (ctx: State, name: string) =>
    new classes[kind](
      Object.assign(ctx, { id: { name, toString: () => name } }),
      env,
    ) as O
  let stored = made<Hosted<Store, 'Store'>>('Store')
  let object = (name: string, open?: Checkpoint) =>
    objects.place(
      name,
      (ctx) => stored(ctx, name),
      open && state(name, open),
    )
  let evict = (name: string) => objects.evict(name) as ReturnType<typeof object>
  // An object a test makes itself, on this runtime's alarms and lifetime.
  let register = <O extends object>(name: string, ctx: State, make: () => O) =>
    objects.place(name, make, ctx)
  let built = made<Hosted<Builder, 'Builder'>>('Builder')
  let builder = (name: string) =>
    objects.place(`builder ${name}`, (ctx) => built(ctx, name))

  let initialized: Promise<void> | undefined
  let initialize = async () => {
    let version = env.CF_VERSION_METADATA?.id
    let ready = typeof prepared == 'function' ? prepared(env) : prepared
    if (
      !ready ||
      (version != null && version != PROBE_DEPLOY) ||
      states.has(PLATFORM_OBJECT)
    ) {
      await deployDirectory(object(PLATFORM_OBJECT))
      return
    }
    let open = typeof ready == 'function'
      ? ready
      : await seededDirectory(version)
    if (states.has(PLATFORM_OBJECT)) {
      await deployDirectory(object(PLATFORM_OBJECT))
      return
    }
    object(PLATFORM_OBJECT, open)
    let ctx = states.get(PLATFORM_OBJECT)!
    let alarm = await ctx.storage.getAlarm()
    if (alarm != null) await ctx.storage.setAlarm(alarm)
  }
  let opened = () => initialized ??= initialize()

  let runtime = bindings(secret, {
    STORE: objects.namespace(stored, {
      // The deployed directory carries the platform's shipped integrations
      // and wakes. The fixture supplies that deployment once, before reads.
      ready: (name) => name == PLATFORM_OBJECT ? opened() : undefined,
      crossing: inProcess,
    }),
    BUILDER: objects.namespace(built, {
      prefix: 'builder ',
      // The answer crosses to its caller a turn after the object gives it.
      crossing: async (answer) => {
        await tick()
        return answer
      },
    }),
    WIRE: objects.namespace(made<Hosting>('Wire'), { prefix: 'wire ' }),
    // A ring's work is a Worker of its own's, never the ringing request's.
    ...bellsOf(() => env, hold),
    ...vars,
  })
  let { env, files } = runtime
  let closing: Promise<void> | undefined
  let close = () =>
    closing ??= objects[Symbol.asyncDispose]()
      .finally(() => runtime[Symbol.dispose]())
  return {
    env,
    /** the directory, through the door every caller reaches it by */
    dir: directoryOf(env.STORE, env),
    files,
    opened,
    object,
    evict,
    register,
    states,
    /** the sockets an object accepted, by the name its state is kept under */
    sockets: {
      get: (name: string): Wire[] | undefined => states.get(name)?.live,
    },
    builder,
    hold,
    ring,
    settled,
    [Symbol.asyncDispose]: close,
  }
}
