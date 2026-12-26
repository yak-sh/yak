/**
 * An object's graph, composed from a named config through @yaks/host: what
 * one kind of object holds is data (its config, the roles it serves, and where
 * its plugins' facets load from), so two kinds that differ only by their
 * plugins are the one class given two configs.
 *
 * - {@link planned} imports the facets a config's roles serve once an
 *   isolate (@yaks/host `prepare`), and assembles them once a vocabulary
 *   (`assemble`): every instance of a kind shares its plan, and binds it to
 *   its own storage.
 * - {@link lent} is what an object lends what it composes. It hosts no
 *   process, so nothing it composes runs a duty, ends a process or keeps a
 *   secret past the instance.
 * - {@link kept} binds an assembly to an object's SQLite, for `composed` and
 *   for a stack that opens its own.
 * - {@link composed} is the whole {@link Spec}: the graph over the object's
 *   SQLite (`./store.ts`) with its blobs beside it, `api({graph, subs})` as
 *   its door and `/ws` as its sockets, and its wakes and effects pool as the
 *   works its alarm runs (`./alarm.ts`).
 *
 * ```ts
 * import { Durable } from '@yaks/durable-object/object'
 * import { composed } from '@yaks/durable-object/compose'
 * import { durable } from './testing.ts'
 * import { assertEquals } from '@std/assert'
 *
 * let config = { plugins: ['shelf'] }
 * let load = () =>
 *   Promise.resolve({
 *     docs: [{
 *       $defs: {
 *         book: { component: true, properties: { title: { type: 'string' } } },
 *       },
 *     }],
 *   })
 * let ctx = { storage: durable(), acceptWebSocket() {}, getWebSockets: () => [] }
 * let shelf = new Durable(ctx, composed(config, load))
 * await shelf.fetch(
 *   new Request('https://do/apply', {
 *     method: 'POST',
 *     body: JSON.stringify([{ entity: { eid: 'b' }, book: { title: 'Dune' } }]),
 *   }),
 * )
 * let read = await shelf.fetch(new Request('https://do/query?q=.book'))
 * assertEquals((await read.json())[0].book, { title: 'Dune' })
 * ```
 *
 * @module
 */

import type { Graph } from '@yaks/graph'
import type { Host, Load, Role } from '@yaks/host'
import type { Config } from '@yaks/host/config'
import type { Words } from '@yaks/host/words'
import {
  assemble,
  type Assembly,
  type Binding,
  prepare,
} from '@yaks/host/assembly'
import { lazy } from '@yaks/fp'
import type { Trusted } from '@yaks/api'
import { doors, effects } from '@yaks/effects'
import { graphDoor as wholeGraph } from '@yaks/effects/remote-graph'
import { standDoor } from '@yaks/tools/stand'
import { type Blobs, blobSchema, sqliteBlobs } from '@yaks/blob'
import { ramVault } from '@yaks/secrets/vault'
import type { Extension, Stmt } from '@yaks/sql'
import { type Opts, statements } from '@yaks/sqlite'
import { soonest, tick } from '@yaks/wake'
import { bounded } from './ceiling.ts'
import { driver, type DurableStorage } from './sql.ts'
import { storage } from './store.ts'
import type { Durable, Opened, Spec } from './object.ts'

/** A kind's plan, once its facets are imported: its assembly under `words`,
 * made once a vocabulary, or under the words its facets declare. */
export type Assembling = (words?: Words) => Assembly

/** What one kind of object composes: its facets, imported when first
 * asked. */
export type Kind = () => Promise<Assembling>

/** What an object serves unless its config says otherwise: its graph, and
 * the effects its alarm works. */
export let ROLES: readonly Role[] = ['graph', 'effects']

// Plans by config, load and roles: a kind is planned once an isolate, by
// whichever of its instances asks first.
let plans = new WeakMap<Config, WeakMap<Load, Map<string, Kind>>>()

/** The plan for `config`'s `roles`, with facets from `load`, made once an
 * isolate. One whose import failed is imported again by the next to ask. */
export let planned = (
  config: Config,
  load: Load,
  roles: readonly Role[] = ROLES,
): Kind => {
  let byLoad = plans.get(config)
  if (!byLoad) plans.set(config, byLoad = new WeakMap())
  let byRoles = byLoad.get(load)
  if (!byRoles) byLoad.set(load, byRoles = new Map())
  let key = roles.join(), plan = byRoles.get(key)
  if (plan) return plan
  // Kept as a value once loaded: a plan is shared by every object and
  // request of an isolate (@yaks/fp `lazy`).
  plan = lazy(() =>
    prepare(config, roles, load).then((facets) => {
      let own: Assembly | undefined
      let worded = new WeakMap<Words, Assembly>()
      let assembly = (words?: Words) =>
        assemble(config, roles, load, facets, words ? { words } : {})
      return (words?: Words) => {
        if (!words) return own ??= assembly()
        let held = worded.get(words)
        if (!held) worded.set(words, held = assembly(words))
        return held
      }
    })
  )
  byRoles.set(key, plan)
  return plan
}

/** What an object lends the plugins it composes, as `me`, its bodies kept in
 * `blobs`. */
export let lent = (me: string, blobs: Blobs): Binding['host'] => ({
  me,
  vault: ramVault(),
  blobs,
  artifacts: blobs,
  stopping: new AbortController().signal,
  duties: () => Promise.resolve(),
  end: () => Promise.resolve(),
  bury: () => Promise.resolve([]),
  gone: () => Promise.resolve(false),
})

/** How {@link composed} composes. */
export type Composing = {
  /** The roles served ({@link ROLES} by default). */
  roles?: readonly Role[]
  /** The words the graph speaks, where the object knows them before its
   * facets do. */
  words?: Words
  /** Per-instance capabilities bound to each plugin's options. */
  options?: Binding['options']
  /** Binary objects live separately from the store's text table. */
  artifacts?: Blobs
  /** Bound one alarm invocation by passes and candidates per pass. */
  work?: { passes?: number; page?: number }
  /** Serve the application's own routes instead of the graph's raw API, and
   * its sockets as it keeps them. A door that answers `works` works its graph
   * itself: they stand in place of the wakes and the effects pool. */
  door?: (host: Host, object: Durable, store: Kept) => Promise<Opened>
  /** How this stack binds its plan to the object's SQLite, beside what every
   * object's has ({@link kept}). */
  keeping?: Partial<Omit<Keeping, 'storage'>>
  /** Which requests the graph's own door trusts, and the graph each writes
   * through. Only these claim runs through it (@yaks/effects `doors`), so a
   * stack with `workers` names theirs: by a header its public door scrubs. */
  trust?: (request: Request, graph: Graph) => Trusted | undefined
  /** A failure the object caught, by its entry (the console by default). */
  report?: Spec['report']
  /** The deploy the object runs (`Spec.version`). */
  version?: string
}

// What an object composes: its kind's stack, or the config itself where that
// has no kinds, or nobody said which the object is.
let stackOf = (config: Config, object: Durable): Config => {
  let kind = config.stacks && object.kind
  if (!kind) return config
  let stack = config.stacks![kind]
  if (!stack) throw new Error(`no stack is of kind ${kind}`)
  return stack
}

/**
 * The spec of an object composed from `config`, with facets from `load`: its
 * graph over the object's SQLite, schema and blobs installed as it opens; its
 * door `api({graph, subs, writes})`, which keeps its receipts in the object's
 * SQLite and hands `/ws` to its sockets; and as its
 * works, the wakes due (@yaks/wake `tick`) and the effects pool, each
 * answering when it is next owed. A write that moves a wake or owes a run arms
 * the alarm.
 *
 * A config with `stacks` makes each object of the kind its parent opens it as
 * (`./kind.ts`), composed from that kind's own config.
 */
export let composed = (
  config: Config,
  load: Load,
  options: Composing = {},
): Spec => {
  let report = options.report ??
    ((error: unknown, entry: string) => console.error(entry, error))
  return {
    report,
    ...options.version ? { version: options.version } : {},
    open: async (object) => {
      let plan = planned(stackOf(config, object), load, options.roles)
      let assembly = (await plan())(options.words)
      let { host, store } = bound(object, assembly, report, options)
      let g = host.graph, fx = host.fx
      let wakes = !!host.vocab.comp('wake'), runs = !!host.vocab.comp('effect')
      let door = options.door ?? graphDoor(options.trust)
      let opened: Opened = await door(host, object, store)
      if (opened.works) return opened
      return {
        ...opened,
        works: {
          ...wakes
            ? {
              wakes: async () => {
                let now = Date.now()
                for (let { error } of (await tick(g, now)).refused) {
                  report(error, 'alarm wakes')
                }
                return await soonest(g, now)
              },
            }
            : {},
          ...runs
            ? {
              workers: () => fx.ring(),
              effects: async (until: number) => {
                await fx.work(g, undefined, {
                  until,
                  passes: options.work?.passes,
                })
                await fx.idle()
                return await fx.next(g)
              },
            }
            : {},
        },
      }
    },
  }
}

let graphDoor =
  (trust: Composing['trust']) => async (host: Host, object: Durable) => {
    let { api, subscriptions } = await import('@yaks/api')
    let graph = host.graph, subs = subscriptions(graph)
    let door = api({
      graph,
      subs,
      writes: host.storage.writes,
      ...trust
        ? {
          trust: (request: Request) => trust(request, graph),
          trusted: {
            ...doors(() => host.fx),
            ...wholeGraph,
            ...standDoor(() => host),
          },
        }
        : {},
    })
    return {
      serve: (request: Request) =>
        new URL(request.url).pathname == '/ws'
          ? object.accept(request)
          : door(request),
      subs,
    }
  }

/** How {@link kept} binds an assembly to an object's SQLite, each part beside
 * what every object's has. */
export type Keeping = Pick<Binding, 'options' | 'calls'> & {
  storage: DurableStorage
  /** Who the graph writes as where no request says. */
  me: string
  /** What the plugins are lent beside {@link lent}'s. */
  host?: Partial<Binding['host']>
  /** The store's own options, beside its extensions and derived words. */
  store?: Opts
  /** Clause compilers after the plugins'. */
  extend?: (sql: Sql) => Extension[]
  /** Bring the file to its schema, given the statements the graph's plugins
   * need: the blobs' table, the store's and theirs, each open, by default. */
  fit?: (store: Kept, stmts: Stmt[]) => void
  effects?: Parameters<typeof effects>[1]
}

type Sql = ReturnType<typeof driver>

/** The store an object's graph is kept in. */
export type Kept = ReturnType<typeof storage>

/** `assembly` bound to an object's SQLite: its rows, its blobs beside them,
 * and its effects, which only the object works. */
export let kept = (
  assembly: Assembly,
  { storage: durable, me, ...own }: Keeping,
): ReturnType<Assembly['bind']> & { store: Kept } => {
  let sql = driver(durable), store!: Kept
  let install = (stmts: Stmt[]) => {
    for (let stmt of blobSchema()) sql.query(stmt)
    store.install()
    for (let stmt of stmts) sql.query(stmt)
  }
  let made = assembly.bind({
    host: { ...lent(me, sqliteBlobs(statements(sql))), ...own.host },
    options: own.options,
    ...own.calls ? { calls: own.calls } : {},
    extend: () => own.extend?.(sql) ?? [],
    storage: (host: Host, extend) =>
      store = storage(durable, host.vocab, {
        derived: host.derived,
        ...own.store,
        extend,
      }),
    schema: (_host, stmts) => own.fit ? own.fit(store, stmts) : install(stmts),
    effects: (host, disabled) =>
      effects(host.vocab, {
        depth: host.config.depth,
        disabled,
        singleOwner: true,
        write: host,
        defer: true,
        // How a run ended is written while the object is stopped too, so a
        // run that finished never runs again (`./ceiling.ts`).
        free: (write) => bounded(durable).free(write),
        ...own.effects,
      }),
  })
  return { ...made, store }
}

// `assembly` bound inside `object`, its writes arming the object's alarm.
let bound = (
  object: Durable,
  assembly: Assembly,
  report: Spec['report'],
  options: Composing,
) => {
  let { ctx } = object, name = ctx.id?.name
  object.ceiling
  let arm = (at: number) =>
    void object.clock.arm(at).catch((e) => report(e, 'arm'))
  let own = options.keeping ?? {}
  let made = kept(assembly, {
    me: name ?? 'object',
    options: options.options,
    ...own,
    storage: ctx.storage,
    host: {
      ...options.artifacts ? { artifacts: options.artifacts } : {},
      ...name ? { stack: { kind: object.kind ?? '', name } } : {},
      report: (error, context) => {
        report(error, context?.request ? 'request' : 'plugin')
      },
      ...own.host,
    },
    effects: {
      page: options.work?.page,
      nudge: () => arm(Date.now()),
      keep: (work) => ctx.waitUntil?.(work),
      report: (error, { handler }) => report(error, `effect ${handler}`),
      ...own.effects,
    },
  })
  if (made.host.vocab.comp('wake')) {
    let at = (e: { comp?: { at?: unknown } }) => {
      let when = Date.parse(String(e.comp?.at ?? ''))
      if (Number.isFinite(when)) arm(when)
    }
    made.host.fx.on('wake', {
      doc: 'arm the object for the wake a write just moved',
      created: at,
      changed: { at },
    })
  }
  return made
}
