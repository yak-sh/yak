// The registry: what a commit owes, what this process watches, and what
// running either means.
//
// Two kinds of registration meet here, and the difference is who knows about
// them.
//
//   An effect is declared in a vocabulary (`effect: true`, @yaks/vocab
//   `effectsIn`), so every process that loads the vocabulary knows what a
//   write can owe. The code that runs one is registered under its name, by a
//   process that runs effects (`handle`). Where the vocabulary declares the
//   `effect` component, a commit writes runs only for registered handlers (or,
//   in a process that writes for another to run, `owes: 'declared'`, for every
//   declared effect) into the graph in its own transaction, and any process
//   working the pool claims it and runs it (./pool.ts). Where it does not,
//   there is no pool to hand one to, and a handled effect runs here after the
//   commit.
//
//   An observer is registered at runtime (`created`, `changed`, `removed`,
//   `on`), so only the process that registered it knows it: it runs in that
//   process, after that process's own commits, at most once. A view refreshing
//   what it shows is an observer.
//
// Both are slots — a component name, one of the things that can happen to it,
// and (for a change) the properties that have to have moved — or a pattern, a
// query run wherever the batch just made it true. `-comp` (@yaks/query) means
// a batch removed a component, so `removed('post')` is `on('-post')`, and a
// pattern with no other clause folds back into the removal event it describes
// (`solo` below): an event already reports exactly that, cascaded casualties
// included.
//
// Two rules hold, and they are the reason effects are a separate phase:
//
//   Post-commit only. A run is written in the transaction that owes it and
//   started once that transaction commits, and an observer runs after it; what
//   they read is settled and nothing they do can reject the write. A batch
//   that was refused owes nothing.
//
//   Isolated. Every handler runs inside its own try — a throw, or a rejected
//   promise, is passed to `report` and the next handler still runs.
//
// A handler that writes is handed the write callback (./write.ts), which puts
// its bundles through the graph's own `apply()` as a new batch. The loop that
// invites is stopped by the generation number that callback sets and this file
// reads, never by a rule each handler has to remember.

import type {
  Access,
  Bundle,
  Comp,
  Eid,
  Graph,
  Hook,
  HookContext,
  Match,
  Plugin,
  ReadTx,
} from '@yaks/graph'
import { after, each, isPromise, over, system } from '@yaks/fp'
import { during, link, peek, unlink } from '@yaks/trace'
import { asked, match, reads } from '@yaks/graph/declared'
import { minted } from '@yaks/graph/mint'
import { boundArgs, effectEid, invocationOf } from './invocation.ts'
import { writers } from '@yaks/graph/provenance'
import { filter } from '@yaks/match'
import { dead } from '@yaks/graph/bundle'
import {
  type And,
  and,
  bare,
  type Clause,
  fields,
  limit,
  list,
  ne,
  parse,
} from '@yaks/query'
import {
  type EffectDecl,
  effectsIn,
  namespaceOf,
  type Vocab,
} from '@yaks/vocab'
import { reworded, rewordedPath } from '@yaks/query'
import {
  BEFORE,
  type Before,
  before,
  type Event,
  events,
  type Kind,
  strip,
  wanting,
} from './trace.ts'
import { generation, marked, ORIGIN, unmark, type Write } from './write.ts'
import { settleStale } from './cleanup.ts'
import { owing } from './enqueue.ts'
import { type Door, door, type Lag } from './door.ts'
import { type Times, times } from './times.ts'
import { type Hired, type Ringer, ringer } from './ring.ts'
import { parking } from './park.ts'
import {
  describe,
  type Description,
  type Policy,
  type Registration,
} from './registration.ts'
import {
  type Attempt,
  EFFECT,
  type Owed,
  pool,
  type PoolOpts,
  type Run,
  type WorkOpts,
} from './pool.ts'
export type { Description, Policy, Registration } from './registration.ts'

/** A post-commit handler: what happened, a detached transaction to read
 * through, the callback to write through ({@link Write}), and, for a run the
 * pool claimed, which attempt it is ({@link Attempt}). Its return value is
 * awaited when it is a promise. */
export type Handler = (
  event: Event,
  tx: ReadTx,
  write: Write,
  attempt?: Attempt,
) => unknown

type DeclaredHandler = Handler & {
  /** A dependency this process knows is still unavailable. Runs deferred
   * with this reason stay pending without being claimed again. */
  waiting?: () => string | undefined
  /** What to say of a run the pool gives up on without calling its handler,
   * such as one cut off on its last attempt. It gets the run's event. */
  abandoned?: Handler
}

/** Where a `fifo` effect's pending runs stand in its queue: a number for each
 * run, read whenever the queue's head is chosen. The lowest goes first; runs
 * ranked alike, or not at all, go oldest first. Every pass waits for it, so
 * its reads seek an index and are bounded (@yaks/graph `ReadOpts.keyed`). */
export type Rank = (
  runs: Bundle[],
  tx: ReadTx,
) => Promise<(number | undefined)[]>

/** The code for declared effects, by the name each is declared under. */
export type Handlers = Record<string, DeclaredHandler>

/**
 * A `fifo` effect's handler that orders its queue by `rank`.
 *
 * ```ts ignore
 * fx.handle({ start: ranked(starting, (runs) => urgency(runs)) })
 * ```
 */
export let ranked = (run: Handler, rank: Rank): Handler & { rank: Rank } =>
  Object.assign(run, { rank })

/** A handler that is the store's own upkeep, not anyone's use of it: a host
 * that measures use does not count its run (yaks.app's dormancy). */
export let maintenance = (run: Handler): Handler & { maintenance: true } =>
  Object.assign(run, { maintenance: true as const })

let rankOf = (run: Handler): Rank | undefined =>
  'rank' in run && typeof run.rank == 'function' ? run.rank as Rank : undefined

/** One registration: the component it watches, what has to happen to it, and
 * what runs. A declared effect with several triggers is several slots under
 * one name. */
export type Slot = Policy & {
  /** a declared effect's name, or an observer's `post.created`,
   * `post.changed.published`, `post.removed` (with `#2` for a second one) */
  id: string
  /** Related observers registered in one on() call. */
  group?: string
  /** the component name it watches */
  comp: string
  /** what has to happen to that component */
  kind: Kind
  /** for a `changed` slot, the properties one of which has to have moved;
   * absent means any */
  props?: string[]
  /** a `matched` slot's pattern: the parsed query it was registered with */
  plan?: Match
  /** the components that pattern reads — a batch that moved none of them
   * cannot have changed whether it holds, so it is not asked */
  watch?: string[]
  /** `-comp` — the components the pattern requires this batch to have
   * removed, answered through `tx.bindings` with the batch passed in */
  gone?: string[]
  /** the declaration, for a declared effect */
  effect?: EffectDecl
  /** A call or a match that supplies a callable effect's inputs. */
  invocation?: true | Record<string, unknown>
  declaration?: string
  /** Whether this subject still owes the work at dispatch. */
  eligible?: (eid: Eid, tx: ReadTx) => boolean | Promise<boolean>
  /** the code: always for an observer, once handled for an effect */
  run?: DeclaredHandler
  /** what orders a `fifo` effect's queue, when its code is {@link ranked} */
  rank?: Rank
}

/** A handler or registry failure, for a {@link Report}. */
export type Job = {
  /** the slot's id */
  handler: string
  /** the committed change it is running for; absent when finding work failed */
  event?: Event
  /** the registration itself, where there is one */
  slot?: Slot
  /** identifiers and state useful to the reporter, never handler inputs */
  tags?: Record<string, string>
}

/** Where a failing handler goes. A report is telemetry: it is called instead
 * of the error being thrown, and must not throw itself. */
export type Report = (err: unknown, ctx: Job) => void

/** How a registry is built. */
export type Opts = Partial<PoolOpts> & {
  /** Ask the store which entities an effect's `target` matches, even where the
   * rows alone could answer: on a branch, a row in hand may lack components
   * the branch reads from main. */
  queryTargets?: boolean
  /** where a failing handler is reported (default: `console.warn`) */
  report?: Report
  /** the plugin's name, for diagnostics (default: `@yaks/effects`) */
  name?: string
  /** The host whose graph applies trusted effect writes, including transactional
   * expansions. A callback can handle ordinary batch writes on its own. */
  write?:
    | { graph: Pick<Graph, 'apply'> }
    | ((bundles: Bundle[]) => Bundle[] | Promise<Bundle[]>)
  /** which declared effects a commit owes runs for: only those this process
   * handles (`handled`, the default: a process that runs every effect itself), or every declared one (`declared`: a process
   * that writes for another to run, and cannot see the code that one holds) */
  owes?: 'handled' | 'declared'
  /** how many generations of effect-written batches still owe runs (default:
   * `2`). A batch from a client is generation 0 and an effect's own write is
   * 1. The default lets an output effect write an entity, its change effect
   * start a new session, and that session's effect see the request. */
  depth?: number
  /** Keep a look for the workers' runs, and its rings, going past the request
   * whose commit left them (a Durable Object's `waitUntil`). */
  keep?: (work: Promise<unknown>) => void
}

/**
 * A registry: a {@link https://jsr.io/@yaks/graph | @yaks/graph} plugin, plus
 * the methods that register on it. Registration is chainable and may happen
 * at any time — before the graph is built, or after, which is how a handler
 * closes over the graph it writes back through.
 */
export type Effects = Plugin & {
  /** observe an entity gaining this component */
  created: (comp: string, run: Handler, policy?: Policy) => Effects
  /** observe this component being patched — for one property, or for any */
  changed: (
    comp: string,
    prop: string | Handler,
    run?: Handler,
    policy?: Policy,
  ) => Effects
  /** observe this component going, by its own deletion or with its entity */
  removed: (comp: string, run: Handler, policy?: Policy) => Effects
  /**
   * Observe. Two forms, because there are two questions:
   *
   *   fx.on('post', { created, changed: { published }, removed })
   *   fx.on('$call .call, !results', (e) => run(e.entity.eid))
   *
   * The first names a component and what has to happen to it; the second is a
   * pattern — any query, any number of entities — and it runs wherever the
   * batch just made it true.
   */
  on: {
    (comp: string, registration: Registration): Effects
    (pattern: string | Match, run: Handler, policy?: Policy): Effects
  }
  /** the code for declared effects, by name. A name the vocabulary does not
   * declare is an error, so a typo never goes quietly unrun. */
  handle: (handlers: Handlers) => Effects
  /** every registration, declared ones first */
  slots: () => Slot[]
  /** Settle unclaimed pending runs no longer owed by this declaration/config. */
  settle: (g: Access, handler: string) => Promise<number>
  /** Documentation derived from the registered slots. */
  docs: () => Description[]
  /** Owe each handled start-up effect, targeting owner, without joining the
   * pool. Where the vocabulary keeps `effect` rows, persist fresh runs;
   * otherwise run the handlers inline. Persistence or inline handler failures
   * reject; inline failures are also reported. The host calls this when its
   * start-up work is owed. */
  startup: (g: Access) => Promise<void>
  /** Work the pool: claim what is owed and run it (./pool.ts). A live signal
   * keeps working until it aborts; an aborted one is one pass, taken only
   * where no process that stays up is working the pool. `startup: true` also
   * owes fresh start-up runs, delivering them inline where the vocabulary
   * keeps no `effect` rows. A finite pool drain answers whether it admitted
   * or settled any work. */
  work: (
    g: Access,
    signal?: AbortSignal,
    options?: number | WorkOpts,
  ) => Promise<boolean>
  /** Look at the pool again now, rather than at the next pass. */
  wake: () => void
  /** Settles once every run this process started has, and a worker whose
   * signal aborted has stopped. */
  idle: () => Promise<void>
  /** Leave the pool: claim nothing more, so what this process commits from now
   * on is left for the others, and settle what it started. What a process
   * does on its way out. */
  stop: () => Promise<void>
  /** On forced exit, leave unfinished claims due for the next worker at
   * `at`. The retiring worker must exit before they become due. */
  handoff: (at: number) => Promise<void>
  /** What a worker that opens no graph works this one through (./door.ts):
   * claims, renewals and answers, judged as this registry's pool judges
   * them. `g` admits its writes as the store's own. */
  door: (g: Access) => Door
  /** Leave these effects to workers beside this store: a commit owes their
   * runs though no code here runs them, and the worker is rung as they become
   * ready (./ring.ts). */
  hire: (hired: Hired) => Effects
  /** Ring each hired worker whose ready run nobody came for, or whose claim
   * lapsed. Answers when to ask again, in ms: null when none of theirs is
   * owed. What a host that sleeps asks each time it wakes. */
  ring: () => Promise<number | null>
  /** Look for ready runs now and ring their workers, as after a commit: for a
   * worker that took all it can hold and may have left more. */
  look: () => void
  /** The runs going in this process, oldest first: what a process winding
   * down is waiting on. */
  running: () => Run[]
  /** When the soonest run this process can take falls due, in ms: `now` when
   * one is due already, null when none is owed or there is no pool
   * (./pool.ts `next`). */
  next: (g: Access, now?: number) => Promise<number | null>
}

let warn: Report = (err, { handler }) =>
  console.warn(`effect ${handler} failed —`, err)

// A run a bundle writes that is due now and that nobody holds: pending, with
// no claim and no backoff. A claim, a renewal, a backoff or a deferral is not.
let unheld = (b: Bundle): boolean => {
  let run = b[EFFECT] as Comp | null | undefined
  return run?.state == 'pending' && !run.lease_owner && !run.next
}

// Whether a slot is watching for this event. A pattern slot watches no single
// event: its query is run against the graph instead (see `hits`).
let watching = (s: Slot, e: Event): boolean =>
  s.kind != 'matched' && s.comp == e.name && s.kind == e.kind &&
  (s.kind != 'changed' || !s.props ||
    (!!e.comp && s.props.some((p) => p in e.comp!)))

// What a pattern is about, in one component name: the first component it
// requires. It names an observer's slot and rides on the event.
let about = (plan: Match): string => {
  for (let p of plan.patterns) {
    for (let c of p.filter.clauses) {
      if (c.kind == 'pred' && c.op == '!' && c.path.length == 1 && !c.value) {
        return c.path[0]
      }
    }
  }
  return gone(plan)[0] ?? plan.patterns[0]?.entity ?? 'match'
}

// Every `-comp` a plan names: the components it requires this batch to have
// removed.
let gone = (plan: Match): string[] => {
  let out: string[] = []
  let walk = (cs: Clause[]) => {
    for (let c of cs) {
      if (c.kind == 'gone') out.push(c.comp)
      else if (c.kind == 'and' || c.kind == 'or') walk(c.clauses)
    }
  }
  for (let p of plan.patterns) walk(p.filter.clauses)
  return out
}

// A pattern whose only clause is `-comp`, and the component it names — which
// is exactly what a removal event already reports, so it is registered as
// that event. Anything larger is a question only a batch overlay can answer.
let solo = (plan: Match): string | undefined => {
  if (plan.patterns.length != 1 || plan.collections.length) return
  let [p] = plan.patterns
  let [c] = p.filter.clauses
  return p.filter.clauses.length == 1 && c.kind == 'gone' && !p.entity &&
      !p.binds.length && !p.gates.length && !p.ensures.length &&
      !p.writes.length
    ? c.comp
    : undefined
}

/**
 * A registry of post-commit effects and observers, as a plugin:
 *
 * ```ts
 * import { graph } from '@yaks/graph'
 * import { loadVocab } from '@yaks/vocab'
 * import { ram } from '@yaks/ram'
 * import { effects } from '@yaks/effects'
 *
 * let title = { type: 'string' }
 * let vocab = loadVocab([{
 *   $defs: {
 *     post: { component: true, properties: { title } },
 *     send_receipt: { effect: true, created: ['post'] },
 *   },
 * }])
 * let fx = effects(vocab)
 * let g = graph({ storage: ram(vocab), vocab, plugins: [fx] })
 *
 * fx.handle({ send_receipt: (e) => console.log('mail', e.entity.eid) })
 * fx.created('post', (e) => console.log('a post appeared', e.comp?.title))
 * g.apply([{ entity: { eid: 'p1' }, post: { title: 'Hello' } }])
 * ```
 *
 * It requires the loaded vocabulary: the effects it declares are what a commit
 * owes, and knowing what a cascade will delete — and therefore which
 * components a casualty carried — is a question only a vocabulary can answer.
 */
export let effects = (vocab: Vocab, opts: Opts = {}): Effects => {
  let slots: Slot[] = []
  let report: Report = (err, job) => {
    try {
      ;(opts.report ?? warn)(err, job)
    } catch (e) {
      console.warn('effect reporting failed —', e)
    }
  }
  let depth = opts.depth ?? 2
  let disabled = new Set(opts.disabled)
  let TARGETS = '$effectTargets'
  type Targets = Record<string, Eid[]>
  // Stored local facts are already gathered by this transaction. Anything
  // needing another entity or a computed read stays with the storage reader.
  let local = (c: Clause): boolean => {
    if (c.kind == 'and' || c.kind == 'or') return c.clauses.every(local)
    if (c.kind != 'pred' || c.where || c.not) return false
    // A reverse association reads the entities that point here.
    if (!vocab.comp(c.path[0]) && vocab.assoc(c.path[0])) return false
    let hops = vocab.aim(c.path.join('.'), bare(c)), h = hops[0]
    if (hops.length != 1 || !h || vocab.comp(h.comp)?.computed) return false
    let prop = h.prop && vocab.prop(h.comp, h.prop)
    let absent = c.value?.kind == 'scalar' && c.value.raw == ''
    return !prop || !prop.computed && prop.scalar != 'time' &&
        (!prop.ref || !c.value || absent)
  }
  // What a target query asks of a batch, worked out once per query: the test
  // its subjects' own rows answer, or the read a storage answers for them.
  type Target =
    | { local: true; comps: string[] | undefined; test: (b: Bundle) => boolean }
    | { local: false; read: And }
    | null
  let targets = new Map<string, Target>()
  let target = (query: string): Target => {
    if (targets.has(query)) return targets.get(query)!
    let plan = asked(match(query), vocab)
    if (plan && (plan.patterns.length != 1 || plan.collections.length)) {
      throw new Error('an effect target must be a single-entity query')
    }
    let where = plan?.patterns[0].filter
    let made: Target = !plan || !where
      ? null
      : !opts.queryTargets && local(where)
      ? { local: true, comps: reads(plan, vocab), test: filter(where, vocab) }
      : {
        local: false,
        read: { ...where, clauses: [...where.clauses, fields('entity.eid')] },
      }
    targets.set(query, made)
    return made
  }
  // Restrict scope reads to the batch's subjects, never the whole graph.
  let subjects = (query: string, eids: Eid[], tx: ReadTx) => {
    let t = target(query)
    if (!t || !eids.length) return []
    if (t.local) {
      let { test } = t
      return after(
        tx.get(eids, t.comps),
        (rows) => rows.filter((b) => test(b)).map((b) => b.entity.eid),
      )
    }
    return after(
      tx.read(t.read, { eids }, []),
      (rows) => rows.map((b) => b.entity.eid),
    )
  }
  let scoped = (bundles: Bundle[], tx: ReadTx) => {
    if (!slots.some((s) => !disabled.has(s.id) && s.effect?.target)) {
      return bundles
    }
    let prior = (bundles[0]?.[BEFORE] ?? {}) as Before
    let batch = new Set(bundles.map((b) => b.entity.eid))
    // What dies with the batch is not in it until the write runs, so it is
    // read as deleted here: a target scopes a casualty by what it was.
    let doomed = Object.keys(prior).filter((eid) => !batch.has(eid))
    let eids = [...batch, ...doomed]
    let seen = events([
      ...bundles,
      ...doomed.map((eid) => ({ entity: { eid }, $delete: true })),
    ])
    let queries = [
      ...new Set(
        slots.filter((s) =>
          !disabled.has(s.id) &&
          // The graph adds created/updated after this precondition, so an
          // input event cannot yet say which stamp trigger will fire.
          (s.comp == 'created' || s.comp == 'updated' ||
            s.kind == 'matched' &&
              s.watch?.some((c) => c == 'created' || c == 'updated') ||
            seen.some((e) =>
              watching(s, e) ||
              (s.kind == 'matched' && s.watch?.includes(e.name))
            ))
        )
          .map((s) => s.effect?.target).filter((q): q is string => !!q),
      ),
    ]
    if (!queries.length) return bundles
    return after(
      each(
        queries,
        {} as Targets,
        (out, query) =>
          after(subjects(query, eids, tx), (found) => {
            out[query] = found
            return out
          }),
      ),
      (targets) => bundles.map((b) => ({ ...b, [TARGETS]: targets })),
    )
  }

  // The write callback as one run sees it: whatever it writes is marked a
  // generation on from the batch that owed it.
  let writer =
    (gen: number, context?: HookContext): Write => (bundles, expand) => {
      let destination = opts.write
      if (!destination) {
        throw new Error(
          'this effect asked to write and no write door is registered — ' +
            'effects(vocab, { write: { graph } })',
        )
      }
      let tagged = marked(bundles, gen + 1)
      let save = () => {
        if (typeof destination != 'function') {
          return destination.graph.apply(tagged, { trusted: true, expand })
        }
        if (expand) {
          throw Error(
            'Transactional effect writes need a graph. Use effects(vocab, { write: { graph } })',
          )
        }
        return destination(tagged)
      }
      if (!context?.parent || !peek(context.graph)) return save()
      link(context.graph, tagged, context.parent)
      let clean = () => unlink(context.graph, tagged)
      try {
        let out = save()
        if (isPromise(out)) return out.finally(clean)
        clean()
        return out
      } catch (error) {
        clean()
        throw error
      }
    }

  let name = (comp: string, kind: Kind, prop?: string) => {
    let base = prop ? `${comp}.${kind}.${prop}` : `${comp}.${kind}`
    let taken = slots.filter((s) => s.id == base || s.id.startsWith(`${base}#`))
    return taken.length ? `${base}#${taken.length + 1}` : base
  }

  // A pattern, parsed here and narrowed to the components this vocabulary
  // declares (@yaks/graph `asked`), so one pattern is correct in two graphs:
  // one that requires a component this graph cannot store is registered and
  // inert — listed, documented, never run.
  let planned = (what: string | Match) => {
    let written = typeof what == 'string' ? match(what) : what
    let plan = asked(written, vocab)
    if (plan?.collections.length && !plan.patterns.length) {
      throw new Error('a matched effect needs an outer entity')
    }
    let one = plan && solo(plan)
    return one ? { comp: one, kind: 'removed' as Kind } : {
      comp: about(written),
      kind: 'matched' as Kind,
      plan: plan ?? undefined,
      watch: plan ? reads(plan, vocab) : [],
      gone: plan ? gone(plan) : [],
    }
  }

  // The declared effects, one slot per trigger, all under the effect's name.
  effectsIn(vocab.docs)
  let declared = vocab.docs.flatMap((doc) => {
    let local = vocab.in(namespaceOf(doc))
    return effectsIn(doc).map((effect) => {
      if (local === vocab) return effect
      for (let key of ['created', 'changed', 'removed'] as const) {
        if (effect[key]) {
          effect[key] = effect[key].map((path) =>
            rewordedPath(path, local, vocab)
          )
        }
      }
      for (let key of ['match', 'target', 'eligible', 'active'] as const) {
        if (effect[key]) effect[key] = reworded(effect[key], local, vocab)
      }
      return effect
    })
  })
  let callable = new Map(
    declared.filter((e) => e.call).map((e) => [e.name, e]),
  )
  let addresses = [...callable.keys()].map(effectEid)
  for (let effect of declared) {
    let query = effect.eligible
    let eligible: Slot['eligible'] = query
      ? (eid, tx) =>
        after(subjects(query, [eid], tx), (found) => !!found.length)
      : undefined
    let operation = effect.owe ? callable.get(effect.owe) : undefined
    // Some hosts select only the words they serve.
    if (effect.owe && !operation) continue
    let at = (s: Omit<Slot, 'id' | 'effect'>) =>
      slots.push({
        ...s,
        id: operation?.name ?? effect.name,
        effect: operation
          ? {
            ...operation,
            target: effect.target,
            active: effect.active,
            eligible: effect.eligible,
          }
          : effect,
        ...operation
          ? { declaration: effect.name, invocation: effect.args ?? {} }
          : {},
        eligible,
        doc: effect.description,
      })
    for (let comp of effect.created ?? []) at({ comp, kind: 'created' })
    let changed = new Map<string, string[] | undefined>()
    for (let said of effect.changed ?? []) {
      let [comp, prop] = said.split('.')
      let props = changed.has(comp) ? changed.get(comp) : []
      changed.set(comp, prop && props ? [...props, prop] : undefined)
    }
    for (let [comp, props] of changed) at({ comp, kind: 'changed', props })
    for (let comp of effect.removed ?? []) at({ comp, kind: 'removed' })
    if (effect.match) {
      let slot = planned(effect.match)
      if (
        effect.call === false && addresses.length && 'plan' in slot && slot.plan
      ) {
        let [subject, ...rest] = slot.plan.patterns
        let filter = and(
          ...subject.filter.clauses,
          ne('call.to', list(...addresses)),
        )
        slot = {
          ...slot,
          plan: { ...slot.plan, patterns: [{ ...subject, filter }, ...rest] },
        }
      }
      at(slot)
    }
    if (effect.call && vocab.comp('call') && vocab.comp('result')) {
      let to = `.call.to=${
        effectEid(effect.name)
      }, !execution, !results, !interrupted, !cut`
      at({ ...planned(`*call, ${to}, !wake`), invocation: true })
      if (vocab.comp('wake') && vocab.comp('fired')) {
        at({ ...planned(`*fired, ${to}, .wake`), invocation: true })
      }
    }
    // Start-up work: owed by a worker joining the pool (./pool.ts), and by
    // no commit, so its slot watches nothing.
    if (effect.start) at({ comp: '', kind: 'started' })
  }

  let observe = (s: Omit<Slot, 'id'>, id: string) => {
    slots.push({ ...s, id })
    return fx
  }
  let add = (
    comp: string,
    kind: Kind,
    run: Handler,
    prop?: string,
    policy: Policy = {},
    group?: string,
  ) =>
    observe(
      { ...policy, group, comp, kind, props: prop ? [prop] : undefined, run },
      name(comp, kind, prop),
    )
  let pattern = (
    what: string | Match,
    run: Handler,
    policy: Policy,
    group?: string,
  ) => {
    let s = planned(what)
    return observe({ ...policy, group, ...s, run }, name(s.comp, s.kind))
  }

  // Did this batch touch anything a pattern reads?
  let stirred = (s: Slot, seen: Event[]) =>
    seen.some((e) => s.watch?.includes(e.name))

  // The entities this batch wrote a reference on that the filter holds to
  // another entity: `.call.to=<one effect>` cannot match a call just written to
  // another, so the store is not asked. Ids are resolved before a commit is
  // matched, so two eids that differ name two entities; a reference the batch
  // did not write, or anything but an eid, is still the store's to answer.
  let elsewhere = (where: And, seen: Event[]): Set<Eid> => {
    let out = new Set<Eid>()
    for (let c of where.clauses) {
      if (
        c.kind != 'pred' || c.op != '=' || c.not || c.where ||
        c.path.length != 2 || c.value?.kind != 'scalar' ||
        !minted(c.value.raw) || !vocab.prop(c.path[0], c.path[1])?.ref
      ) continue
      let [comp, prop] = c.path, to = c.value.raw.toLowerCase()
      let last = new Map<Eid, unknown>()
      for (let e of seen) {
        if (e.name == comp && e.comp && prop in e.comp) {
          last.set(e.entity.eid, e.comp[prop])
        }
      }
      for (let [eid, at] of last) {
        if (typeof at == 'string' && minted(at) && at.toLowerCase() != to) {
          out.add(eid)
        }
      }
    }
    return out
  }

  // A pattern's bindings, narrowed to this batch: a result row is kept where
  // the batch touched any entity it bound, so a run is owed for what just
  // happened rather than for every row that has matched all along.
  let hits = (
    s: Slot,
    bundles: Bundle[],
    seen: Event[],
    tx: ReadTx,
  ): Event[] | Promise<Event[]> => {
    let plan = s.plan!
    let touched = new Set<Eid>(bundles.map((b) => b.entity.eid))
    let one = plan.patterns.filter((p) => !p.makes)
    // A *component clause anchors the match to a write of that component on
    // the bound entity. The same match without a write clause uses any touch.
    let written: Map<Eid, Set<string>> | undefined
    if (one.some((p) => p.writes.length)) {
      written = new Map()
      for (let e of seen) {
        if (e.kind == 'removed') continue
        let names = written.get(e.entity.eid) ?? new Set<string>()
        names.add(e.name)
        written.set(e.entity.eid, names)
      }
    }
    let anchors = (eid: Eid, writes: string[]) =>
      written
        ? writes.some((name) => written.get(eid)?.has(name))
        : touched.has(eid)
    // The batch is passed to the query only where the query is about it: a
    // `-comp` clause reads the deletions a storage's overlay carries.
    let pending = s.gone?.length ? bundles : []
    if (
      one.length > 1 || plan.collections.length ||
      plan.patterns.some((p) => p.binds.length) ||
      s.gone?.length
    ) {
      if (!tx.bindings) {
        throw new Error(
          `effect ${s.id} asks about more than one entity, or about what ` +
            'this batch removed, and this storage answers no bindings — a ' +
            'one-entity pattern over committed rows is all it can be asked',
        )
      }
      return after(
        tx.bindings([plan], pending, s.watch!),
        ([rows]) =>
          rows
            .filter((r) =>
              r.entities.some((e, i) =>
                e && anchors(e, plan.patterns[i].writes)
              )
            )
            .map((r) => ({
              kind: 'matched' as Kind,
              // The subject: the first entity the match bound.
              entity: { eid: r.entities.find((e) => !!e)! },
              name: s.comp,
              vars: r.vars,
              binding: r,
            })),
      )
    }
    // Asked about the entities this batch touched and no others: an index
    // lookup, not a scan with the batch picked out afterwards.
    let { filter, writes } = one[0]
    let other = elsewhere(filter, seen)
    let eids = [...touched].filter((eid) =>
      anchors(eid, writes) && !other.has(eid)
    )
    if (!eids.length) return []
    return after(
      tx.read(filter, { eids }),
      (rows) =>
        rows.map((b) => ({
          kind: 'matched' as Kind,
          entity: b.entity,
          name: s.comp,
          comp: b[s.comp] as Comp | undefined,
        })),
    )
  }

  // What this batch did for the slots `which` selects: one pair per slot and
  // event, the created/changed/removed ones first, then the patterns. A
  // pattern this storage cannot answer is reported, never a failed batch.
  let matched = (
    bundles: Bundle[],
    tx: ReadTx,
    which: (s: Slot) => boolean,
  ): [Slot, Event][] | Promise<[Slot, Event][]> => {
    let chosen = slots.filter(which)
    if (!chosen.length) return []
    let byComp = new Map<string, Slot[]>()
    for (let s of chosen) {
      if (s.kind == 'matched') continue
      let group = byComp.get(s.comp) ?? []
      group.push(s)
      byComp.set(s.comp, group)
    }
    let seen = events(bundles)
    let prior = (bundles.find((b) => b[BEFORE])?.[BEFORE] ?? {}) as Before
    // A run is owed for what happened in the graph, never for the pool's own
    // rows: an entity that wears `effect`, before this batch or in it, owes no
    // declared effect a run. Otherwise a mark a settle writes (`completed`)
    // would owe the runs that mark triggers, each of those would settle and
    // owe more, and the depth never stops it, since a settle is generation 0.
    let poolEids: Set<Eid> | undefined
    let inPool = (eid: Eid) => {
      if (!poolEids) {
        poolEids = new Set<Eid>()
        for (let [eid, row] of Object.entries(prior)) {
          if (row[EFFECT] != null) poolEids.add(eid)
        }
        for (let b of bundles) {
          if (b[EFFECT] != null) poolEids.add(b.entity.eid)
        }
      }
      return poolEids.has(eid)
    }
    let allowed = (s: Slot, e: Event) => !s.effect || !inPool(e.entity.eid)
    // Who wrote each event's entity in this batch, carried on the event so a
    // run can write on that commit's behalf (`Event.actor`).
    let wrote = writers(bundles)
    let touched: Set<Eid> | undefined
    let signing = (e: Event, bound = false): Event => {
      if (bound) touched ??= new Set(bundles.map((b) => b.entity.eid))
      let source = bound
        ? e.binding?.entities.find((id) => id && touched!.has(id))
        : undefined
      let { by, via } = wrote(source ?? e.entity.eid)
      return by || via
        ? { ...e, actor: { ...by ? { by } : {}, ...via ? { via } : {} } }
        : e
    }
    let found: [Slot, Event][] = []
    for (let e of seen) {
      let group = byComp.get(e.name)
      if (!group) continue
      for (let s of group) {
        if (watching(s, e) && allowed(s, e)) found.push([s, e])
      }
    }
    let asking = chosen.filter((s) =>
      s.kind == 'matched' && s.plan && stirred(s, seen)
    )
    let targets = new Map<string, Set<Eid> | Promise<Set<Eid>>>()
    let priorTargets = (bundles[0]?.[TARGETS] ?? {}) as Targets
    let matchesNow = (query: string | undefined, eid: Eid) => {
      if (!query) return true
      if (!targets.has(query)) {
        targets.set(
          query,
          after(
            subjects(query, bundles.map((b) => b.entity.eid), tx),
            (found) => new Set(found),
          ),
        )
      }
      return after(targets.get(query)!, (found) => found.has(eid))
    }
    let inScope = (s: Slot, { entity: { eid } }: Event) => {
      let { target, eligible } = s.effect ?? {}
      let scoped = target && priorTargets[target]?.includes(eid) ||
        matchesNow(target, eid)
      return after(scoped, (yes) => yes && matchesNow(eligible, eid))
    }
    let active = new Map<string, boolean | Promise<boolean>>()
    let enabled = (s: Slot): boolean | Promise<boolean> => {
      let query = s.effect?.active
      if (!query) return true
      // Whether any entity matches, so one is all it reads: the matches of
      // `.error .error.bug` are a store's every grouped error.
      if (!active.has(query)) {
        active.set(
          query,
          after(
            tx.read(and(...parse(query).clauses, limit(1))),
            (rows) => rows.length > 0,
          ),
        )
      }
      return active.get(query)!
    }
    return after(
      each(asking, found, (out, s) => {
        try {
          return after(
            hits(s, bundles, seen, tx),
            (evs) => {
              for (let e of evs) if (allowed(s, e)) out.push([s, e])
              return out
            },
          )
        } catch (err) {
          report(err, {
            handler: s.id,
            slot: s,
          })
          return out
        }
      }),
      (hits) => {
        let kept: [Slot, Event][] = []
        // A `merge` effect's other triggers on an entity owe nothing more.
        let met = new Set<string>()
        hits = hits.filter(([s, e]) => {
          if (!s.effect?.merge || s.invocation) return true
          let key = `${s.id}|${e.entity.eid}`
          return !met.has(key) && !!met.add(key)
        })
        return each(
          hits,
          kept,
          (out, pair) =>
            after(
              inScope(...pair),
              (scoped) =>
                scoped
                  ? after(enabled(pair[0]), (yes) => {
                    if (!yes) return out
                    let [s, e] = pair
                    let event = signing(
                      e,
                      !!s.invocation && s.invocation !== true,
                    )
                    if (s.invocation === true) {
                      let eid = e.entity.eid
                      return after(tx.get([eid]), ([call]) => {
                        if (call?.call) {
                          out.push([s, {
                            ...event,
                            invocation: invocationOf(call),
                          }])
                        }
                        return out
                      })
                    }
                    if (s.invocation) {
                      event = {
                        ...event,
                        invocation: {
                          args: boundArgs(s.invocation, e.vars ?? {}),
                          match: s.declaration,
                        },
                      }
                    }
                    out.push([s, event])
                    return out
                  })
                  : out,
            ),
        )
      },
    )
  }

  // One observer run, isolated.
  let fire = (
    s: Slot,
    event: Event,
    tx: ReadTx,
    write: Write,
    gen: number,
    context?: HookContext,
    propagate = false,
  ): unknown => {
    let failed = (err: unknown) => {
      report(err, { handler: s.id, event, slot: s })
      if (propagate) throw err
    }
    try {
      let c = context && peek(context.graph)
      let out: unknown
      if (!c) out = s.run!(event, tx, write)
      else {
        let span = c.begin({
          kind: 'effect',
          name: s.id,
          package: '@yaks/effects',
          plugin: opts.name,
          parent: context!.parent,
        })
        out = during(span, () =>
          s.run!(
            event,
            tx,
            writer(gen, {
              graph: context!.graph,
              parent: span?.id,
            }),
          ))
      }
      return isPromise(out) ? out.then(() => null, failed) : null
    } catch (err) {
      return failed(err)
    }
  }

  // The pool, where this vocabulary keeps effect rows.
  let pooled = vocab.comp(EFFECT)
    ? pool({
      slots: () => slots,
      theirs: (effect) => theirs.has(effect),
      writer,
      report,
    }, opts)
    : undefined

  // What this process runs itself after a commit: every observer, and a
  // handled effect where there is no pool to hand it to.
  let here = (s: Slot) => !!s.run && (!s.effect || !pooled)

  // The transaction that claimed work carries it through post-commit hooks,
  // even when another hook replaces a bundle while canonicalizing its actor.
  // Standalone hooks without a transaction context retain their bundle key.
  let owed = new WeakMap<object, Owed[]>()
  let left = new WeakSet<object>()

  // Inside the transaction: the runs this batch owes, written down.
  let owesAll = opts.owes == 'declared'
  // Whether a commit owes a declared effect's run: here, or to a worker.
  let theirs = new Set<string>(), realtime = new Set<string>()
  let owes = (s: Slot) => owesAll || !!s.run || theirs.has(s.id)
  // Declarations without a pool or handler cannot observe a commit. Read this
  // afresh, since a caller can register handlers after building the graph.
  let watches = () =>
    slots.some((s) => !!s.run || !!pooled && !!s.effect && owes(s))
  let owe: Hook = (bundles, tx, err, context) => {
    let gone = new Set<Eid>(), due = false
    for (let b of bundles) {
      if (dead(b)) gone.add(b.entity.eid)
      else if (unheld(b)) due = true
    }
    // A run written down outright (`enqueue`, a retry) is due and nobody
    // holds it. The store hears only other processes' commits (`watch`), so
    // it is left work, as a run a slot owed and this worker could not claim.
    if (due) left.add(context?.transaction ?? bundles[0])
    return after(
      gone.size ? pooled!.forget(tx, [...gone]) : undefined,
      () => record(bundles, tx, err, context),
    )
  }
  let record: Hook = (bundles, tx, _err, context) => {
    if (generation(bundles) > depth) return bundles
    // A pool row owes no declared component event. Patterns still inspect
    // the batch: a join can match a different, non-pool subject.
    if (
      bundles.every((b) => b[EFFECT] != null) &&
      !slots.some((s) => s.effect && s.kind == 'matched')
    ) return bundles
    return after(
      matched(
        bundles,
        tx,
        (s) =>
          !!s.effect && !disabled.has(s.id) &&
          !disabled.has(s.declaration ?? '') && owes(s),
      ),
      (found) =>
        !found.length ? bundles : after(
          pooled!.owe(tx, found, generation(bundles)),
          (mine) => {
            let c = context && peek(context.graph)
            if (c) {
              for (let [s] of found) {
                c.instant({
                  kind: 'effect',
                  name: s.id,
                  package: '@yaks/effects',
                  plugin: opts.name,
                  parent: context!.parent,
                }, { counts: { owed: 1 } })
              }
              for (let run of mine) {
                if (context!.parent) link(context!.graph, run, context!.parent)
              }
            }
            let key = context?.transaction ?? bundles[0]
            if (mine.length) owed.set(key, mine)
            if (mine.length < found.length) left.add(key)
            return bundles
          },
        ),
    )
  }

  // After the commit: the runs this process claimed as it wrote them are
  // started, and every observer runs.
  let effect: Hook = (bundles, tx, _err, context) => {
    let key = context?.transaction ?? bundles[0]
    let mine = key && owed.get(key)
    let clean = () => {
      for (let b of bundles) delete b[TARGETS]
      return unmark(strip(bundles))
    }
    if (mine) {
      owed.delete(key!)
      pooled!.start(mine)
    }
    // A run a hook owed in the transaction (./enqueue.ts `owe`) is left work
    // as a run written in the batch is.
    if (
      key && (left.delete(key) || mine?.length || pooled && owing.has(key))
    ) {
      // The local worker may be asleep after an empty pass. A host nudge
      // notifies other workers, but cannot wake this registry's own pool.
      pooled!.wake()
      opts.nudge?.()
      heard()
    }
    let gen = generation(bundles)
    if (gen > depth || !slots.some(here)) return clean()
    let write = writer(gen)
    return after(
      after(
        matched(bundles, tx, here),
        (found) =>
          over(found, ([s, e]) => {
            let c = context && peek(context.graph)
            if (c) {
              c.instant({
                kind: 'effect',
                name: s.id,
                package: '@yaks/effects',
                plugin: opts.name,
                parent: context!.parent,
              }, { counts: { owed: 1 } })
            }
            return fire(s, e, tx, write, gen, context)
          }),
      ),
      clean,
    )
  }

  // A host without pool rows still owes its declared starts. Their writes
  // use the same generation boundary as effects after a commit; a failed
  // start rejects so the host cannot record its deployment as complete.
  let starter = opts.owner
  let startup = async (g: Access) => {
    if (pooled) return pooled.startup(g)
    let entity = { eid: starter ??= crypto.randomUUID() }
    for (let s of slots) {
      if (s.kind != 'started' || !s.run) continue
      await fire(
        s,
        { kind: 'started', entity, name: '' },
        g.outside,
        writer(0),
        0,
        undefined,
        true,
      )
    }
  }

  // How long the runs workers took waited and ran, across every door made here.
  let spans: Times | undefined
  // The workers that have asked for runs, kept across those doors too.
  let seen = new Set<string>()
  let lag: Lag = {}
  // The claims those workers parked (./park.ts).
  let parked = parking(opts.clock)

  // The workers' bell: heard after a commit here, and after another process's
  // where the host can hear those.
  let bell: Ringer | undefined, unwatch = () => {}
  let stopping: AbortSignal | undefined
  let unrung = (err: unknown, worker: string) => {
    if (!stopping?.aborted) report(err, { handler: `ring ${worker}` })
  }
  let heard = () => {
    if (!bell || stopping?.aborted) return
    let looked = (opts.apart ?? ((work) => work()))(() => bell!.heard())
      .catch((err) => unrung(err, 'workers'))
    opts.keep?.(looked)
  }

  let fx: Effects = {
    name: opts.name ?? '@yaks/effects',
    namespace: null,
    admission: () => true,
    // The generation counter an effect's own write carries (write.ts `ORIGIN`)
    // comes back in through `apply()` like any other request, so this plugin
    // declares it.
    requests: [ORIGIN],
    hooks: {
      // Read the state the batch is about to change, while it still stands.
      precondition: (bundles, tx) =>
        watches()
          ? after(
            before(vocab)(bundles, tx),
            (prepared) => scoped(prepared, tx),
          )
          : bundles,
      ...(pooled ? { commit: owe } : {}),
      effect,
    },
    // Nothing is read while nothing is registered, so nothing is asked for.
    wants: (bundles) => [
      ...(watches() ? wanting(vocab)(bundles) : []),
      ...[...new Set(slots.map((s) => s.wants))]
        .flatMap((wants) => wants?.(bundles) ?? []),
    ],
    created: (comp, run, policy) =>
      add(comp, 'created', run, undefined, policy),
    changed: (comp, prop, run, policy) =>
      typeof prop == 'string'
        ? add(comp, 'changed', run as Handler, prop, policy)
        : add(comp, 'changed', prop, undefined, policy),
    removed: (comp, run, policy = {}) => pattern(`-${comp}`, run, policy),
    on: ((
      what: string | Match,
      second: Registration | Handler,
      policy: Policy = {},
    ) => {
      if (typeof second == 'function') return pattern(what, second, policy)
      let { created, changed, removed, ...rest } = second
      let comp = what as string
      let group = `on:${slots.length}`
      if (created) add(comp, 'created', created, undefined, rest, group)
      for (let [prop, run] of Object.entries(changed ?? {})) {
        add(comp, 'changed', run, prop, rest, group)
      }
      if (removed) pattern(`-${comp}`, removed, rest, group)
      return fx
    }) as Effects['on'],
    handle: (handlers) => {
      for (let [id, run] of Object.entries(handlers)) {
        let mine = slots.filter((s) => s.effect && s.id == id)
        if (!mine.length) throw new Error(`no effect is declared as ${id}`)
        if (disabled.has(id)) continue
        for (let s of mine) Object.assign(s, { run, rank: rankOf(run) })
      }
      return fx
    },
    slots: () => [...slots],
    settle: (g, handler) => {
      let declared = slots.filter((s) => s.effect && s.id == handler)
      if (!declared.length) {
        throw new Error(`no effect is declared as ${handler}`)
      }
      return settleStale(g, handler, async (row) => {
        if (disabled.has(handler)) return false
        let candidates = declared.filter((s) =>
          s.kind == row.kind && (s.kind == 'started' || s.comp == row.comp)
        )
        if (!candidates.length) return false
        let eligible = candidates[0].eligible
        if (eligible && !await eligible(String(row.target), g.outside)) {
          return false
        }
        // A removal's old scope is not recorded; preserve it conservatively.
        if (row.kind == 'removed') return true
        let query = candidates[0].effect?.target
        return !query ||
          (await subjects(query, [String(row.target)], g.outside)).length > 0
      })
    },
    docs: () => describe(slots),
    startup,
    work: (g, signal, options) =>
      pooled?.work(g, signal, options) ??
        (typeof options == 'object' && options.startup
          ? startup(g).then(() => false)
          : Promise.resolve(false)),
    wake: () => pooled?.wake(),
    idle: () => pooled?.idle() ?? Promise.resolve(),
    stop: () => {
      unwatch()
      return pooled?.stop() ?? Promise.resolve()
    },
    handoff: (at) => pooled?.handoff(at) ?? Promise.resolve(),
    door: (g) => {
      spans ??= times({
        now: () => (opts.clock ?? system).now(),
        free: opts.free,
        report: (err) => report(err, { handler: 'effect_hour' }),
      })
      let own = door(g, {
        ...opts,
        slots: () => slots,
        report,
        realtime,
        times: spans,
        seen,
        lag,
        // Only a commit's look claims into one, so a store that rings no
        // worker parks none.
        ...bell ? { parked } : {},
      })
      return {
        ...own,
        // A single owner's pool writes no claim, so nothing would show a
        // worker that a run is going here. A store that left effects to
        // workers (`hire`) gives them those alone: its own code may be
        // registered later than a worker asks. One that left none gives any
        // it has no code of.
        claim: (ask) =>
          own.claim(
            opts.singleOwner
              ? {
                ...ask,
                handlers: ask.handlers.filter((name) =>
                  bell
                    ? theirs.has(name)
                    : !slots.some((s) => s.id == name && s.run)
                ),
              }
              : ask,
          ),
        // A run put off is written through storage alone, so no commit says
        // it is owed again: the host is told, to wake when it falls due.
        answer: async (...said) => {
          let ended = await own.answer(...said)
          if (ended == 'pending') opts.nudge?.()
          return ended
        },
      }
    },
    hire: (hired) => {
      let workers = Object.fromEntries(
        Object.entries(hired.workers).map(([worker, names]) => [
          worker,
          names.filter((name) => !disabled.has(name)),
        ]),
      )
      theirs = new Set(Object.values(workers).flat())
      realtime = new Set(
        (hired.realtime ?? []).flatMap((worker) => workers[worker] ?? []),
      )
      bell = ringer({
        ...hired,
        // Kept by the host too: a ring goes on past the look that sent it.
        ring: (worker) => {
          // A claim it parked takes the runs; else it is rung.
          let served = parked.serve(workers[worker])
          let told = served
            ? served.then((took) => took ? undefined : hired.ring(worker))
            : Promise.resolve(hired.ring(worker))
          opts.keep?.(told.catch(() => {}))
          return told
        },
        workers,
      }, { now: () => (opts.clock ?? system).now(), report: unrung })
      unwatch()
      unwatch = opts.watch?.(heard) ?? (() => {})
      stopping = hired.signal
      stopping?.addEventListener('abort', () => {
        unwatch()
        parked.close()
      }, { once: true })
      return fx
    },
    ring: () => bell?.next() ?? Promise.resolve(null),
    look: heard,
    running: () => pooled?.running() ?? [],
    next: (g, now) => pooled?.next(g, now) ?? Promise.resolve(null),
  }
  return fx
}
