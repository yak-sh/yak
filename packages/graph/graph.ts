import { restoreFields } from './trash.ts'
// A graph: a vocabulary, a storage adapter, and the plugins that extend what
// `apply()` does. This file is the assembly — the phase list, the core's own
// work at each phase, and the transaction the middle of the list runs inside.
//
// Everything here is per instance. There is no module-global registry of
// plugins, effects or hooks: two graphs in one process (a page's local graph
// and its mirror of the server's, or a test fixture beside a live store) share
// nothing, and a plugin registered on one is invisible to the other.
//
// One run, in order:
//
//   normalize   core     every id the batch names, as the eid it names
//               hooks    pure, before the transaction opens
//   admit       core     refuse undeclared components and properties, drop the
//                        server-owned ones, check the values
//   mint        core     assign an id to every $alias, and rewrite the
//                        references to it
//   prepare     hooks    idempotent external work before taking the write lock
//   ───────────────────  the transaction opens
//   gather      core     every read this batch is going to need, in one call
//   precondition core    the `$was` check   (a lease check is a hook here)
//                        then what the graph already holds leaves the batch
//   rules       rules    the declarative half, over the batch as an overlay
//   mutate      core     the patches are written
//   cascade     core     deletions spread; the entities they take join the
//                        batch
//   stamp       core     created / updated
//   journal     hooks    the record of what happened
//   commit      hooks    the last chance to act inside the transaction
//   ───────────────────  the transaction commits (or rolls back on a throw)
//   effect      rules/hooks post-commit observers, each isolated
//   audit       hooks    after a rollback, with the error that caused it
//
// `apply()` returns the batch as applied plus everything it generated —
// entities the cascade deleted, entities created with their assigned number,
// stamps — so a client that applies the return value to its cache ends up
// exactly where the graph is. It returns one bundle per entity
// (./compose.ts): each phase adds its own patch, and composing them is the
// last thing this file does, so no caller has to merge three bundles to see
// the one entity it just wrote. The `$` keys belong to the write pipeline and
// are stripped there; the uncomposed phase output is what every hook sees
// inside the pipeline, and what a dry run's {@link Checked} carries.
//
// `check: true` runs that whole list and then refuses the commit, so a caller
// spreading one batch over several graphs can ask them all "would you accept
// this?" before any of them keeps it. That rollback is a rollback like any
// other — the audit hooks see it, carrying a `Checked` error — so a hook that
// wrote inside the transaction is never left believing its rows are still
// there.

import {
  extendsVocab,
  type Namespace,
  namespaceOf,
  type Reader,
  relabelsVocab,
  rulesIn,
  syncOf,
  type Vocab,
} from '@yaks/vocab'
import { reworded } from '@yaks/query'
import {
  hookIn,
  namesBetween,
  namespaceOfPlugin,
  namespaceViews,
  ruleIn,
  transactionIn,
  writeReading,
} from './namespace.ts'
import {
  keepAcceptedQueries,
  keepQueries,
  labelQueries,
} from './query-values.ts'
import {
  type Context,
  context,
  during,
  live,
  parent,
  peek,
  recording,
} from '@yaks/trace'
import {
  after,
  type Clock,
  each,
  groupBy,
  isPromise,
  sleep,
  system,
} from '@yaks/fp'
import {
  type Actor,
  type Bundle,
  type Comp,
  comps,
  dead,
  type Eid,
  gives,
} from './bundle.ts'
import type {
  Branch,
  Change,
  Reads,
  ReadTx,
  Row,
  Storage,
  Tx,
} from './storage.ts'
import { proseOn } from './prose.ts'
import {
  type Committed,
  detached,
  lending as lentStorage,
  type Query,
  type ReadOpts,
} from './storage.ts'
import type {
  Hook,
  Phase,
  Plugin,
  ReadView,
  Tracker,
  WriteHook,
} from './plugin.ts'
import { type Derive, isAlias, resolve, substitute } from './alias.ts'
import { deriving, identified } from './identity.ts'
import { mint as fresh, minted } from './mint.ts'
import {
  admit,
  formed,
  known,
  lowered,
  type Teach,
  unstamped,
} from './admit.ts'
import { knownOptions, Refused, type Where } from './errors.ts'
import { requested } from './request.ts'
import { composed } from './compose.ts'
import {
  type Ask,
  complete,
  gather,
  holding,
  merged,
  reached,
} from './gather.ts'
import { guard } from './guard.ts'
import { type Below, book } from './book.ts'
import { mutate, rejoin } from './mutate.ts'
import { unchanged } from './unchanged.ts'
import { ordered } from './ordered.ts'
import { cascade } from './cascade.ts'
import { sustaining } from './sustain.ts'
import {
  actorOf,
  births,
  editing,
  marks,
  provenance,
  signed,
  type StampPolicy,
  stated,
} from './stamp.ts'
import {
  fire,
  observes,
  registry,
  type Resource,
  type Rule,
  sees,
  stands,
} from './rules.ts'
import { type Declared, own, type Ready, ready, settle } from './declared.ts'
import { state } from './state.ts'
import {
  branchOn,
  branchReads,
  queries,
  reader as reading,
  retained,
} from './read.ts'
import { NeedsWrite, rehearsing } from './admission.ts'
import { referenced, takes } from './tool.ts'
import { prune } from './prune.ts'
import { enter } from './enter.ts'

/** Checking options. `overlay` is the host's already admitted, canonical
 * component values, used to check a partial patch's complete proposed value.
 * Only peer components enter the current-value view; committed ownership
 * stays in place, and `$was` checks committed state before the overlay. */
export type AdmitOpts = ApplyOpts & { overlay?: Bundle[] }

let overlaid = (
  bundles: Bundle[],
  vocab: Vocab,
  overlay: Bundle[] = [],
): Bundle[] => {
  if (!overlay.length) return bundles
  let at = new Map(composed(overlay).map((b) => [b.entity.eid, b]))
  return bundles.map((b) => {
    let prior = at.get(b.entity.eid)
    if (!prior) return b
    let out = { ...b }
    for (let [name, patch] of comps(b)) {
      if (patch == null || syncOf(vocab, name) != 'peers') continue
      out[name] = { ...prior[name] as Record<string, unknown>, ...patch }
    }
    return out
  })
}

/** The options one `apply()` call can pass. */
export type ApplyOpts = {
  /** Write on this branch ({@link Graph.branches}) rather than main, through
   * the branch's own graph. */
  branch?: number
  /** A runtime activity on this graph, not an entity ID or persisted field. */
  parent?: string
  /** the caller is trusted server code: server-owned properties are accepted */
  trusted?: boolean
  /** Whether core provenance and mark rules run (default: true). Trusted
   * server code may pass false to correct stored metadata without replacing
   * existing provenance. Plugin rules and hooks, validation, journaling and effects
   * still run. Refused unless `trusted` is true. */
  stamp?: boolean
  /** the batch copies rows another graph already admitted into this graph's
   * copy of them — a replica landing what its server sent. A copy holds only
   * the words it was loaded with, so a component this vocabulary does not
   * declare is left out; every other write is refused for naming one. It
   * holds the values its server computed as the server sent them, since it
   * has no rule to derive them itself. With `trusted: true`, write admission
   * is skipped: stored values are kept without validation or ref resolution.
   * `trusted` alone still admits a new write strictly. */
  replica?: boolean
  /** the batch removes values whose life ended (@yaks/vocab `expire`), and
   * plugin hooks are told, letting a plugin that holds a copy of one release
   * it. Refused unless `trusted` is true. */
  expiring?: boolean
  /** the batch's moment, ISO-8601: what every stamp in it uses and its rules
   * compare relative times against (default: the graph's clock as the apply
   * begins) */
  now?: string
  /** a dry run: every phase runs and the transaction is rolled back instead of
   * committed, so nothing is written and no effect observes it. The return
   * value is the batch the phases produced, composed like any other — a
   * refusal still throws, which is the whole point of asking. The audit hooks
   * see the rollback (see {@link Checked}). */
  check?: boolean
  /** Hold observers until an enclosing transaction commits. */
  deferEffects?: (run: () => void | Promise<void>) => void
  /** Local only: check the transaction's starting rows after preparation.
   * If false, skip the write phases and observers and return no rows. Chain
   * its reads with `after`: an async function always answers a promise, and a
   * synchronous transaction (a Durable Object's) commits before it settles. */
  when?: (tx: ReadTx) => boolean | Promise<boolean>
  /** Additional patches decided from the transaction's starting rows, before
   * authorization and preconditions. Like a rule's output, these use final
   * eids and need no normalization, minting or external preparation. */
  expand?: (tx: ReadTx) => Bundle[] | Promise<Bundle[]>
  /** What the caller writes about the batch as applied, in its transaction:
   * the batch as {@link Graph.apply} would return it so far (every alias
   * resolved, stamps on), in; patches to write beside it, out. They are
   * admitted and written like a rule's, before the journal. A runner's
   * receipt for a call is worded so from the write it answers
   * (@yaks/tools). */
  receipt?: (applied: Bundle[]) => Bundle[] | Promise<Bundle[]>
}

let applyKeys = {
  branch: true,
  parent: true,
  trusted: true,
  stamp: true,
  replica: true,
  expiring: true,
  now: true,
  check: true,
  deferEffects: true,
  when: true,
  expand: true,
  receipt: true,
} satisfies Record<keyof ApplyOpts, true>

/** Check apply's options before a local or remote graph starts its write. */
export let applyOptions = (opts: ApplyOpts = {}, admission = false): void =>
  knownOptions(opts, [
    ...Object.keys(applyKeys),
    ...(admission ? ['overlay'] : []),
  ])

/** Data options for a write, also usable across a thread boundary.
 * Callbacks belong to a local graph. */
export type WriteOpts = Omit<
  ApplyOpts,
  'deferEffects' | 'when' | 'expand' | 'receipt'
>

/**
 * How a dry run leaves a transaction that has done all its work. The phases
 * have run; the only thing left is the commit, which is exactly what a check
 * must not do — so the transaction body throws this, the adapter rolls back,
 * and `apply()` catches it and returns the batch instead.
 *
 * It reaches the `audit` hooks, which is the whole reason it is an exported
 * class a hook can check for: a hook that wrote inside the transaction — or
 * that recorded somewhere that it had written — must be told the rows are
 * gone, and `audit` is where that is reported. A hook that records refusals
 * should ignore it: nothing was refused, and a dry run is not an incident.
 */
export class Checked extends Error {
  /** the batch as the phases produced it, uncomposed — one patch per phase,
   * with the `$` keys still on it. `apply()` composes it (./compose.ts) before
   * returning. */
  bundles: Bundle[]
  constructor(bundles: Bundle[]) {
    super('checked')
    this.name = 'Checked'
    this.bundles = bundles
  }
}

/** How a graph is built: what it knows, where it keeps it, what extends it. */
export type Options = {
  /** where the bytes live */
  storage: Storage
  /** the loaded component vocabulary — the same one the storage is bound to */
  vocab: Vocab
  /** the plugins whose hooks run in `apply()` */
  plugins?: Plugin[]
  /** whose graph this is: the actor used to sign a batch that names none.
   * The program's own writes — its rules, its effects, the pass it makes at
   * startup, a bulk import — arrive with nothing to attribute them to, and are
   * stored attributed to this actor rather than to nobody. An HTTP or MCP
   * server that authenticated somebody overrides this before the batch ever
   * reaches `apply()` (`signed`). */
  actor?: Actor
  /** Per-entity provenance policy; false leaves created/updated to another
   * graph. Mark stamping still runs. */
  provenance?: StampPolicy | false
  /** the graph's clock (default: the runtime's, @yaks/fp `system`). An apply
   * reads its time once, as it begins, unless `ApplyOpts.now` names the
   * moment: #Now and every stamp are that moment, and rules compare relative
   * times against it. A transaction the store refused before it began is
   * tried again after the clock's timer. */
  clock?: Clock
  /** a calling program with an enclosing transaction of its own may queue
   * observers until that transaction commits. Discard the queue on rollback.
   * Deferred observers do not change what this apply returns; any writes they
   * make are separate operations. */
  deferEffects?: (run: () => void | Promise<void>) => void
  /** how an apply's effects run once it commits, such as timed by its host:
   * `run` is the whole effect phase, and what it answers is the apply's. */
  observing?: <T>(run: () => T) => T
  /** where a plugin's effect runs after the apply has answered, for a host
   * whose writes must not wait on it, such as one whose effects call other
   * objects that call it back. Answering nothing, the plugin's effect runs
   * before the answer, as every effect does by default. One run apart adds
   * nothing to the apply's answer; its failure is reported as any effect's. */
  apart?: (plugin: string) => ((run: () => Promise<void>) => void) | undefined
  /** where a failing effect is reported (default: `console.error`) */
  report?: (err: unknown, at: { phase: Phase; plugin: string }) => void
  /** how to generate an id for an entity written under an alias, when no
   * component derives its own id (default: `mint()` from the id package) */
  mint?: () => Eid
  /** how a refusal of a component this vocabulary does not declare ends: where
   * a caller's own word would come from, for a graph whose callers declare
   * words of their own (default: that nothing this vocabulary was loaded from
   * declares it; @yaks/vocab `unknownComps`), or a function saying it as
   * the refusal is made, for a graph whose callers' words change with it */
  teach?: Teach
  /** which declared rules run on a batch (default: every one but a page's
   * own, ./declared.ts `own`). A page decides for itself, since it holds only
   * part of the graph (@yaks/client). */
  runs?: (rule: Ready, o: ApplyOpts) => boolean
  /** this graph holds only part of a server's, as a page does: what only the
   * whole graph can tell, such as whether anything still sustains an entity
   * (./sustain.ts), is left to the server */
  partial?: boolean
  /** where this graph's committed reads are answered (default: here). A web
   * or worker host's reads run beside the thread its requests and duties run
   * on (@yaks/cli `readThread`), so no read holds it; a write, and the reads
   * it makes in its own transaction, still run here. A reader's raw `storage`
   * also answers committed preflight, addressing and observer reads. One with `answering`
   * takes them only once it says it answers, and they are answered here until
   * then: the read workers start beside the host, and nothing waits on them. */
  reader?: Lent
  /** the branches of this graph's storage, each with its graph, where its
   * host keeps them: a read or write naming a `branch` runs on that graph */
  branches?: GraphBranches
}

/** Reads answered on another connection, lent to a graph. */
export type Lent = Pick<Graph, 'read' | 'rows' | 'get'> & {
  /** Raw storage reads: no graph addressing, projections or hooks applied. */
  storage?: Committed
  /** whether it answers yet; absent, it always does */
  answering?: () => boolean
}

// The reads a lent reader takes, from the moment it answers.
let lending = (
  reader: Lent | undefined,
  own: Pick<Graph, 'read' | 'rows' | 'get'>,
): Pick<Graph, 'read' | 'rows' | 'get'> => {
  if (!reader?.answering) return reader ?? own
  let by = () => reader.answering!() ? reader : own
  return {
    read: (query, opts) => by().read(query, opts),
    rows: (query, opts) => by().rows(query, opts),
    get: (eids, comps, opts) => by().get(eids, comps, opts),
  }
}

/** A live graph: what it knows, and what you can do with it. */
export type Graph = {
  /** the component vocabulary this graph uses */
  vocab: Vocab
  /** Read and write in another vocabulary namespace on the same graph. */
  in: (ns?: Namespace, reader?: Reader) => Graph
  /** Adopt a vocabulary that only adds words, retaining this graph, its
   * storage, rows and plugins. False leaves both graph and storage unchanged. */
  extend: (next: Vocab) => boolean
  /** Rebind the vocabulary after an identity-preserving rename. */
  reload?: (next: Vocab) => boolean
  /** Observe a new vocabulary on this graph. */
  onVocabulary?: (changed: (previous: Vocab) => void) => () => void
  /** Whether a value of this property means its entity wears the
   * component (its storage's `worn`; no by default). */
  worn: (comp: string, prop: string) => boolean
  /** A token that moves at least whenever a row of `comp` may have been
   * added, changed or removed, or with every committed write where `comp` is
   * left out ({@link Storage.revision}). Undefined where the storage keeps
   * none: nothing can be known unchanged. */
  revision: (comp?: string) => unknown | Promise<unknown>
  /** the adapter that stores the data */
  storage: Storage
  /** Detached reads of committed state, with whole component bundles and
   * binding queries, as post-commit handlers receive. */
  outside: ReadTx
  /** the plugins registered on this graph, in order */
  plugins: Plugin[]
  /** register another plugin (its hooks join the ones already there) */
  use: (plugin: Plugin) => Graph
  /** make the storage ready for this graph's vocabulary, answering what it
   * left undone (Storage `install`) */
  install: () => void | Error[] | Promise<void | Error[]>
  /** Whether this caller needs plugin query or answer rewrites. */
  rewrites: (opts?: ReadOpts) => boolean
  /** Compose mandatory relation restrictions for a caller's read. */
  scope: (opts?: ReadOpts) => ReadOpts
  /** Run core addressing and plugin query rewrites; unchanged text stays text. */
  ask: (query: Query, opts?: ReadOpts) => Query | Promise<Query>
  /** Run plugin answer rewrites, also used by subscription transports. */
  answer: (
    bundles: Bundle[],
    opts?: ReadOpts,
    screened?: boolean,
  ) => Bundle[] | Promise<Bundle[]>
  /** A caller view with canonical candidates and its addressed original query,
   * or null when ordinary storage reads answer this caller directly. */
  view: (
    query: Query,
    opts?: ReadOpts,
  ) => ReadView | null | Promise<ReadView | null>
  /** a query → the matching entities, each carrying the components the query
   * names (`*` for every one, ./projection.ts) */
  read: Reads<Bundle[] | Promise<Bundle[]>>
  /** a query → the compiled statement's raw rows */
  rows: Reads<Row[] | Promise<Row[]>>
  /** these entities as they stand, by eid: a deleted one comes back carrying
   * `tombstone`, one that does not exist is absent. Each carries the
   * components `comps` names, or every one when it is left out. A lookup, not
   * a search, and it takes no write lock ({@link Storage.get}). */
  get: (
    eids: Eid[],
    comps?: string[],
    opts?: ReadOpts,
  ) => Bundle[] | Promise<Bundle[]>
  /** the ids a caller passed → the eids they refer to, for the ones that are
   * not eids already (see {@link Plugin.address}). Only the ids that changed
   * are in the returned map, so a caller reads it as `at.get(id) ?? id`; an
   * id no plugin resolves is itself. A handle copied without its `#`
   * (`e854bf7dc0`, @yaks/id `BARE`) is asked after every plugin for the
   * entity its eid starts. While the store's revision holds
   * ({@link Storage.revision}), an id asked again is answered as it was
   * without asking the plugins. An id a plugin
   * recognised and found naming nothing is refused, and so is a handle several
   * eids start with, naming them. `kind` is the
   * component the ids are meant to name, where the caller knows it (a tool
   * argument declared `ref: 'session'`): a plugin may answer to a key only
   * that kind has, such as a transcript's own id. With `opts`, the ids are
   * asked as that reader reads, under its scope, so one naming what is hidden
   * from it names nothing; a read addresses its own ids so, keeping one that
   * names nothing as written (a stored Message-ID may read `outbox-1`). */
  address: (
    ids: string[],
    kind?: string,
    opts?: ReadOpts,
  ) => Map<string, Eid> | Promise<Map<string, Eid>>
  /** the ids a caller passed → the eids they name, as {@link address} answers,
   * except that one naming nothing, or several, is left out rather than
   * refused: what prose asks about the ids typed in it, where an id that
   * names nothing is only words. */
  named: (ids: string[]) => Map<string, Eid> | Promise<Map<string, Eid>>
  /** these texts as a write stores prose (@yaks/vocab `prose`), through the
   * composed plugins' {@link Plugin.prose}: each id typed in them that names
   * an entity replaced by its eid. With no plugin, the texts as they are. A
   * caller matching text against stored prose can use this to match a typed
   * id to its stored eid. Given the text each replaces (`was`), only the ids
   * it adds are swapped. */
  prose: (
    texts: string[],
    was?: (string | undefined)[],
  ) => string[] | Promise<string[]>
  /** apply bundles in one transaction → the bundles as applied, one per
   * entity, plus everything the pipeline generated */
  apply: (bundles: Bundle[], opts?: ApplyOpts) => Bundle[] | Promise<Bundle[]>
  /** Check a value through ordinary write admission without retaining it.
   * Certified plugins check against temporary rows; unsupported policies use
   * the owning adapter's ordinary dry run. Returns composed checked patches,
   * including rule outputs, rewrites and stamps. */
  admit: (bundles: Bundle[], opts?: AdmitOpts) => Bundle[] | Promise<Bundle[]>
  /** Write entities that are only their writer's own bookkeeping, each named
   * with its `$was` and where it still holds what that says: straight through
   * storage in one transaction, past every phase of {@link apply}, so no
   * rule, cascade, stamp, tracker, journal or effect hears it. A bundle with
   * `$delete` is erased, keeping no copy and no tombstone; any other is
   * patched, and created only where its `$was` says no entity has its eid
   * (`entity.eid` null). For rows nothing refers to and nothing derives from,
   * such as an effect's run or a lease (@yaks/effects). A changed
   * `$was` throws {@link Stale}, as `apply()` does. → the eids written: one
   * already gone is not. With `below`, write only while the given query
   * matches fewer than the given count, checked in that same transaction. */
  book: (
    bundles: Bundle[],
    reader?: Vocab,
    below?: Below,
  ) => Eid[] | Promise<Eid[]>
  /** The graph's branches, where its host gives them ({@link
   * Options.branches}). A read or write naming one (`branch`) runs on that
   * branch's graph. */
  branches?: GraphBranches
}

/** A graph's branches: its storage's ({@link Storage.branches}), and the
 * graph that runs on each. */
export type GraphBranches = {
  make: () => Promise<Branch>
  list: (trash?: boolean) => Promise<Branch[]>
  /** trash a branch, keeping its writes; close its graph */
  drop: (id: number) => Promise<void>
  /** return a branch and all its writes from trash */
  restore: (id: number) => Promise<void>
  /** what a branch changed since its fork, as its storage reads it */
  changes: (id: number) => Promise<Change[]>
  /** Branch `id`'s graph: this one's words, plugins and rules over the
   * branch's store, each plugin bound to that store, as the host composes it
   * (@yaks/cli). Its writes stay on the branch and reach no effect, since
   * nothing outside the branch acts on what it holds until it is merged. */
  on: (id: number) => Promise<Graph>
}

/** A graph's data interface, whether its storage is local or another thread
 * owns it. Every write uses the owning graph's `apply()` pipeline, but for
 * the bookkeeping it `book`s. */
export type Access =
  & Pick<Graph, 'vocab' | 'read' | 'rows' | 'get' | 'outside' | 'book'>
  & Partial<Pick<Graph, 'revision'>>
  & {
    /** Write data through the owning graph; local controls stay on Graph. */
    apply: (
      bundles: Bundle[],
      opts?: WriteOpts,
    ) => Bundle[] | Promise<Bundle[]>
  }

// One step of the pipeline: the bundles in, the bundles the next step sees
// out.
type Step = (bundles: Bundle[]) => Bundle[] | Promise<Bundle[]>
type HookCall = [Plugin, Hook]
type Timing = <T>(
  name: Phase | 'gather' | 'transaction' | 'compose' | 'flush',
  run: () => T | Promise<T>,
  plugin?: string,
) => T | Promise<T>
type Run = {
  transaction?: object
  admission: boolean
  trusted?: boolean
  stamp?: boolean
  expiring?: boolean
  tracing?: Context
  parent: () => string | undefined
  resources: Record<string, Resource>
  /** the apply's moment, in ms: what its rules read relative times against */
  now: number
  /** the same moment written out, as its stamps carry it */
  moment: () => string
  timed: Timing
  admit: (
    bundles: Bundle[],
    tx: Tx,
    pending?: Bundle[],
  ) => Bundle[] | Promise<Bundle[]>
  actors: (bundles: Bundle[], tx: ReadTx) => Bundle[] | Promise<Bundle[]>
}

// A moment written out once for each millisecond: formatting a timestamp
// takes longer than most of a write does, and writes come in bursts that
// share their millisecond.
let last = { ms: NaN, iso: '' }
let iso = (ms: number): string =>
  ms === last.ms
    ? last.iso
    : (last = { ms, iso: new Date(ms).toISOString() }).iso

let failed = (err: unknown, at: { phase: Phase; plugin: string }) =>
  console.error(`${at.plugin} failed at ${at.phase} —`, err)

// What an authorize hook writes is past minting, so an `$alias` it names
// would be stored as that very eid, one entity every such write shares.
let unminted = (bundles: Bundle[]) => {
  let stray = bundles.find((b) => isAlias(b.entity.eid))
  if (stray) {
    throw new Refused(
      `${stray.entity.eid} is an alias inside the transaction, where ` +
        'nothing mints one: a hook writes at an eid it chose',
    )
  }
  return bundles
}

// A written reference that names nothing is refused naming the property that
// held it and what that property takes, `resolved.fix takes an entity's id or
// name: a sentence names nothing`, so a writer knows which field to fix.
let pointing = <T>(
  resolve: () => T | Promise<T>,
  at: Required<Where>,
  kind: string,
): T | Promise<T> => {
  let named = (error: unknown): never => {
    if (!(error instanceof Refused)) throw error
    throw new Refused(takes(`${at.comp}.${at.prop}`, kind, error.message), at)
  }
  try {
    let value = resolve()
    return isPromise(value) ? value.catch(named) : value
  } catch (error) {
    return named(error)
  }
}

// Each vocabulary's declared rules, read from its documents once.
let declaredRules = new WeakMap<Vocab, ReturnType<typeof rulesIn>>()
let declaredIn = (vocab: Vocab) => {
  let held = declaredRules.get(vocab)
  if (!held) {
    rulesIn(vocab.docs)
    held = vocab.docs.flatMap((doc) =>
      rulesIn(doc).map((r) => ({
        ...r,
        match: reworded(r.match, vocab.in(namespaceOf(doc)), vocab),
      }))
    )
    declaredRules.set(vocab, held)
  }
  return held
}

/**
 * Build a graph over a storage and a vocabulary. The vocabulary must be the
 * one the storage is bound to (load every plugin's documents, bind the
 * storage, then hand the same plugins here — see `vocabOf` in ./plugin.ts).
 */
export let graph = (opts: Options): Graph => {
  let { vocab } = opts
  let lent = opts.reader && {
    ...opts.reader,
    answering: () => lendingReads && (opts.reader?.answering?.() ?? true),
  }
  let lendingReads = true
  let storage = lentStorage(opts.storage, lent)
  let vocabularyListeners = new Set<(previous: Vocab) => void>()
  let plugins = [...(opts.plugins ?? [])]
  let report = opts.report ?? failed
  let mint = opts.mint ?? (() => fresh() as Eid)
  let clock = opts.clock ?? system
  let committed = detached(storage)

  let phaseHooks = new Map<Phase, HookCall[]>()
  let phaseRules = new Map<Phase, Rule[]>()
  let scoped = <T extends object>(bind: (plugin: Plugin, entry: T) => T) => {
    let seen = new WeakMap<Plugin, WeakMap<T, T>>()
    return (plugin: Plugin, entry: T) => {
      let entries = seen.get(plugin)
      if (!entries) seen.set(plugin, entries = new WeakMap())
      let bound = entries.get(entry)
      if (!bound) entries.set(entry, bound = bind(plugin, entry))
      return bound
    }
  }
  let scopingHooks = () => scoped((p, h: Hook) => hookIn(g, p, h))
  let scopingRules = () => scoped((p, r: Rule) => ruleIn(vocab, p, r))
  type Emit = NonNullable<Declared['emit']>
  let scopingEmits = () =>
    scoped((p, emit: Emit): Emit => {
      let local = vocab.in(namespaceOfPlugin(p))
      if (local === vocab) return emit
      let inward = namesBetween(local, vocab)
      return (row) => inward.write(emit(row))
    })
  let scopedEmit = scopingEmits()
  let emitters: Declared['emit'][] = []
  let scopedHook = scopingHooks(), scopedRule = scopingRules()
  let declarations: Ready[] = []
  let defaultDeclarations: Ready[] = []
  let noRules: Rule[] = []
  let declarationKey: string | undefined

  // Every content-addressed component's id-deriving function, by component
  // name (identity.ts). Read once per apply, so a plugin registered later is
  // included.
  let canonical = namesBetween(vocab, vocab)
  let keep = keepQueries(vocab)
  let label = labelQueries(vocab)
  let derives = (): Record<string, Derive> => deriving(vocab, plugins)

  // Every read this batch is going to need: the core's own — every entity the
  // batch names or references, which is what the `$was` check, `mutate` and
  // storage's own number assignment all need — plus whatever each plugin
  // declares.
  let subjects = (bundles: Bundle[]): Ask => {
    let eids = reached(bundles, vocab)
    if (eids.length != 1) return { eids }
    // Only a lone entity uses a projected gather. The rules also need the
    // components they name, so they can read what that entity already holds.
    let select = new Set<string>()
    for (let b of bundles) for (let [name] of comps(b)) select.add(name)
    for (let r of ruled('rules')) {
      for (let name of sees(r, vocab)) select.add(name)
    }
    return { eids, select: [...select] }
  }
  let asking = (bundles: Bundle[], admission = false): Ask[] => [
    subjects(bundles),
    // Provenance can introduce references that the input did not name. Read
    // those identities alongside the batch, rather than one query at stamp.
    // These are hints: unused metadata must never add a refusal.
    ...bundles.some((b) => b.$actor)
      ? [{
        eids: [
          ...new Set(bundles.flatMap((b) =>
            [b.$actor?.by, b.$actor?.via].filter((eid): eid is Eid =>
              typeof eid == 'string'
            )
          )),
        ],
        select: [],
        hint: true,
      }]
      : [],
    ...plugins.flatMap((p) => {
      if (!p.wants) return []
      let view = g.in(namespaceOfPlugin(p))
      if (view === g) return p.wants(bundles, { graph: g, admission })
      let inward = namesBetween(view.vocab, vocab)
      let local = namesBetween(vocab, view.vocab).bundles(bundles)
      return p.wants(local, { graph: view, admission }).map((ask) => ({
        ...ask,
        ...ask.select ? { select: inward.components(ask.select) } : {},
        ...ask.comps ? { comps: inward.components(ask.comps) } : {},
      }))
    }),
  ]

  let certified = (bundles: Bundle[]) =>
    !bundles.some(dead) &&
    plugins.every((p) =>
      p.admission
        ? p.admission(bundles)
        : !p.track && !p.beforeWrite && !p.authorize &&
          ![
            'prepare',
            'precondition',
            'rules',
            'mutate',
            'cascade',
            'stamp',
            'journal',
            'commit',
          ].some((name) => p.hooks?.[name as Phase]) &&
          !p.rules?.some((r) =>
            !['normalize', 'admit', 'mint', 'effect', 'audit'].includes(r.phase)
          )
    )

  // The hooks registered on a phase, in plugin registration order.
  let hooks = (phase: Phase): HookCall[] => {
    let found = phaseHooks.get(phase)
    let i = 0
    let same = !!found
    for (let p of plugins) {
      let h = p.hooks?.[phase]
      if (!h) continue
      if (found?.[i]?.[0] !== p || found?.[i]?.[1] !== h) same = false
      i++
    }
    if (!same || found!.length != i) {
      found = plugins.flatMap((p) => {
        let h = p.hooks?.[phase]
        return h ? [[p, h] as HookCall] : []
      })
      phaseHooks.set(phase, found)
    }
    return found!
  }

  // The rules registered on a phase: the core's own (the stamps), then each
  // plugin's, in registration order.
  // The marks come from the vocabulary, so a program that replaces the
  // created/updated pair with a policy of its own still gets them.
  let stamping = groupBy(
    [...provenance(opts.provenance), ...marks(vocab)],
    (r) => r.phase,
  )
  // Reuse parsed declarations while their contents agree. Registrations are
  // mutable, including nested hooks, rule arrays and declaration properties;
  // check those inputs afresh, never a writer's choices or stored state.
  //
  // Most of them come from the graph's own vocabulary, because that is where
  // an app's `vocab.json` ends up — so an app that ships a `rule: true` entry
  // runs it with no wiring at all. A plugin registered after the graph was
  // built carries documents the loaded vocabulary never saw, so those are read
  // too. The vocabulary's own are read once for every graph over it, since a
  // vocabulary is fixed; the plugins' are checked at every write.
  let loaded = new Set(vocab.docs)
  let declaring = () => {
    // Nothing mutable to inspect until a plugin is installed through use().
    if (!plugins.length && declarationKey !== undefined) return declarations
    let vocabRules = declaredIn(vocab)
    let theirs = plugins.flatMap((p) => {
      let rules: Declared[] = [
        ...p.declared ?? [],
        ...rulesIn((p.vocab ?? []).filter((d) => !loaded.has(d))),
      ]
      return rules.map((r) => ({
        ...r,
        match: reworded(r.match, vocab.in(namespaceOfPlugin(p)), vocab),
        emit: r.emit && scopedEmit(p, r.emit),
      }))
    })
    let key = theirs.length ? JSON.stringify(theirs) : ''
    // JSON omits the mapper. Replacing one must still replace the rule.
    if (
      key !== declarationKey || theirs.some((r, i) => r.emit !== emitters[i])
    ) {
      emitters = theirs.map((r) => r.emit)
      declarations = ready([...vocabRules, ...theirs].map((r) => ({
        ...r,
        ...(r.before ? { before: [...r.before] } : {}),
      })))
      // The default policy depends only on these plans and the fixed vocab.
      // Keep its array identity too: settle indexes candidates by Ready[].
      defaultDeclarations = declarations.filter((r) => !own(r, vocab))
      declarationKey = key
    }
    return declarations
  }
  let ruled = (phase: Phase, stamp = true): Rule[] => {
    if (!plugins.length) return (stamp && stamping.get(phase)) || noRules
    let found = phaseRules.get(phase)
    let i = 0
    let same = !!found
    for (let p of plugins) {
      for (let r of p.rules ?? []) {
        if (r.phase != phase) continue
        if (found?.[i] !== scopedRule(p, r)) same = false
        i++
      }
    }
    if (!same || found!.length != i) {
      found = plugins.flatMap((p) =>
        (p.rules ?? []).filter((r) => r.phase == phase).map((r) =>
          scopedRule(p, r)
        )
      )
      phaseRules.set(phase, found)
    }
    let stamps = stamp ? stamping.get(phase) : undefined
    return stamps ? [...stamps, ...found!] : found!
  }

  // The singletons a rule may bind with `#Name`: each plugin's, then this
  // graph's own, which take precedence — nothing a plugin registers can
  // change the transaction's timestamp or its actor out from under the stamps.
  let resourced = (now: () => string): Record<string, Resource> => ({
    ...plugins.some((p) => p.resources)
      ? registry(plugins.map((p) => p.resources))
      : {},
    Vocab: () => vocab,
    Edits: (tick) => editing(tick.bundles, vocab),
    Now: () => stands({ at: now() }),
    // A copy, so a rule cannot mutate the batch's own `$actor`.
    Actor: (tick) => {
      let who = actorOf(tick.bundles)
      return stands({ ...who }, who.by)
    },
  })

  // A batch that names no writer is this graph's own — nobody authenticated
  // it because there was no request: a rule's effect, a startup pass, a bulk
  // import by the process that holds the file. It is attributed to the calling
  // program rather than to nobody, so every write has an author and the
  // journal has a name to record. A server that authenticated somebody
  // overrides this (`signed`) before the batch gets here.
  // A half an actor leaves undefined is one it does not name (`stated`).
  let owned = (bundles: Bundle[]): Bundle[] =>
    opts.actor && !bundles.some((b) => b.$actor)
      ? signed(bundles, opts.actor)
      : bundles.map((b) =>
        b.$actor && Object.values(b.$actor).some((id) => !id)
          ? { ...b, $actor: stated(b.$actor) }
          : b
      )

  // Synchronous phases use plain loops. A continuation is needed only when a
  // core, rule or hook yields; all registrations still come from the moment
  // the phase began, and each hook gets its own context.
  let relevant = (h: Hook, bundles: Bundle[]): boolean => {
    if (!h.keys) return true
    for (let b of bundles) {
      for (let key of h.keys) if (key in b) return true
    }
    return false
  }
  let runHooks = (
    run: Run,
    name: Phase,
    tx: Tx,
    calls: HookCall[],
    bundles: Bundle[],
    start = 0,
  ): Bundle[] | Promise<Bundle[]> => {
    for (let i = start; i < calls.length; i++) {
      let [owner, original] = calls[i]
      let plugin = owner.name
      let h = scopedHook(owner, original)
      if (!relevant(h, bundles)) continue
      let out = run.tracing && live(run.tracing) && peek(g)
        ? run.timed(
          name,
          () =>
            h(bundles, tx, undefined, {
              graph: g,
              now: run.moment,
              transaction: run.transaction,
              parent: run.parent(),
              admission: run.admission,
              trusted: run.trusted,
              stamp: run.stamp,
              expiring: run.expiring,
            }),
          plugin,
        )
        : h(bundles, tx, undefined, {
          graph: g,
          now: run.moment,
          transaction: run.transaction,
          admission: run.admission,
          trusted: run.trusted,
          stamp: run.stamp,
          expiring: run.expiring,
        })
      out = after(out, (b) => run.actors(b, tx))
      if (isPromise(out)) {
        return out.then((b) => runHooks(run, name, tx, calls, b, i + 1))
      }
      bundles = out
    }
    return bundles
  }
  // Values as rows store them, or back as their writers sent them, for what is
  // read and written after the precondition phase (`Plugin.packing`).
  let packing = (
    run: Run,
    way: 'pack' | 'unpack',
    tx: Tx,
    bundles: Bundle[],
  ) =>
    runHooks(
      run,
      'stamp',
      tx,
      plugins.flatMap((p) =>
        p.packing ? [[p, p.packing[way]] as HookCall] : []
      ),
      bundles,
    )
  let runPhase = (
    run: Run,
    name: Phase,
    tx: Tx,
    core: Step | undefined,
    of: ((eid: Eid) => Bundle | undefined) | undefined,
    rules: Rule[],
    calls: HookCall[],
    bundles: Bundle[],
  ): Bundle[] | Promise<Bundle[]> => {
    if (core) {
      let out = core(bundles)
      if (isPromise(out)) {
        return out.then((b) =>
          runPhase(run, name, tx, undefined, of, rules, calls, b)
        )
      }
      bundles = out
    }
    if (rules.length) {
      let tracing = run.tracing && live(run.tracing) && peek(g)
        ? { ...run.tracing, parent: run.parent() }
        : undefined
      let out = fire(rules, {
        vocab,
        tx,
        now: run.now,
        phase: name,
        bundles,
        resources: run.resources,
        admit: (made) => run.admit(made, tx, bundles),
        of,
        tracing,
        owner: tracing
          ? (r) =>
            plugins.find((p) =>
              p.rules?.some((original) => scopedRule(p, original) === r)
            )?.name
          : undefined,
      })
      if (isPromise(out)) {
        return out.then((b) => runHooks(run, name, tx, calls, b))
      }
      bundles = out
    }
    return runHooks(run, name, tx, calls, bundles)
  }

  let outsideRead = (): Tx => {
    let at = context()
    return at ? retained(committed, () => at) : committed
  }

  let applying = (
    bundles: Bundle[],
    o: AdmitOpts,
    tracing?: Context,
    admission = false,
    fallback = false,
  ):
    | Bundle[]
    | Promise<
      Bundle[]
    > => {
    if (o.stamp === false && !o.trusted) {
      throw new Refused('only trusted writes may disable stamping')
    }
    if (o.expiring && !o.trusted) {
      throw new Refused('only trusted writes may expire values')
    }
    let current = tracing?.parent
    let checking = false
    let st = state()
    let restored: Awaited<ReturnType<typeof restoreFields>> | undefined
    // The apply's moment, read off the clock once as it begins unless the
    // batch names its own: what every stamp is written with and every rule
    // reads relative times against. A host's clock may read context that
    // lasts only as long as the call, and observers can run after it returns.
    // Written out only once something reads it.
    let began = o.now == null ? clock.now() : Date.parse(o.now)
    let instant: string | undefined
    let moment = () => instant ??= o.now ?? iso(began)
    let traced = (tx: Tx): Tx =>
      tracing ? retained(tx, () => ({ ...tracing, parent: current })) : tx
    let protecting = (tx: Tx, pending: Bundle[] = []): Tx => {
      if (o.trusted && o.replica) return tx
      return {
        ...tx,
        patch: (made) =>
          after(referring(keep(formed(made)), tx, pending), (b) => tx.patch(b)),
      }
    }
    let outside = traced(protecting(committed))
    // One registry for the whole apply, so `#Now` is one instant however many
    // phases and rules read it.
    let resources = resourced(moment)
    let timed: Timing = (name, run, plugin) => {
      let c = tracing && live(tracing) && peek(g)
      if (!c) return run()
      let before = current
      let span = c.begin({
        kind: 'phase',
        name,
        parent: before,
        package: '@yaks/graph',
        plugin,
      })
      current = span?.id ?? before
      let restore = () => {
        current = before
      }
      try {
        let out = during(span, run)
        if (isPromise(out)) {
          return out.then((value) => {
            restore()
            return value
          }, (error) => {
            restore()
            throw error
          })
        }
        restore()
        return out
      } catch (error) {
        restore()
        throw error
      }
    }
    let gathering = (tx: Tx, b: Bundle[]) =>
      timed('gather', () => gather(tx, vocab, asking(b, checking)))
    let run: Run = {
      admission,
      trusted: o.trusted,
      stamp: o.stamp,
      expiring: o.expiring,
      tracing,
      parent: () => current,
      resources,
      now: began,
      moment,
      timed,
      admit: (b, tx, pending) =>
        referring(keep(admit(b, vocab, true)), tx, pending),
      actors: (b, tx) => actors(b, tx),
    }

    // A phase: the core's own work first (it is what the rules and hooks
    // extend), then the rules evaluated together, then each hook, each seeing
    // what the one before it returned. `of` is how a rule sees what the graph
    // already holds, beyond this batch; a phase with nothing gathered leaves
    // it out.
    let phase = (
      name: Phase,
      tx: Tx,
      core?: Step,
      of?: (eid: Eid) => Bundle | undefined,
    ): Step =>
    (bundles) => {
      let rules = ruled(name, o.stamp !== false)
      let calls = hooks(name)
      return timed(
        name,
        () =>
          !rules.length && !calls.length
            ? core ? core(bundles) : bundles
            : runPhase(run, name, tx, core, of, rules, calls, bundles),
      )
    }

    // After the transaction: every effect rule, then every hook, each isolated
    // from the others. A failing observer is only reported — the transaction
    // has already committed.
    let observed = (
      plugin: string,
      b: Bundle[],
      run: () => ReturnType<Step>,
    ) => {
      let failed = (e: unknown) => {
        report(e, { phase: 'effect', plugin })
        return b
      }
      try {
        let out = run()
        return isPromise(out) ? out.catch(failed) : out
      } catch (e) {
        return failed(e)
      }
    }
    // One plugin's effect: before the answer, or after it where the host
    // runs that plugin's apart (`GraphOpts.apart`).
    let observedBy = (
      plugin: string,
      b: Bundle[],
      run: () => ReturnType<Step>,
    ) => {
      let apart = opts.apart?.(plugin)
      if (!apart) return observed(plugin, b, run)
      apart(async () => void await observed(plugin, b, run))
      return b
    }

    let effects = (applied: Bundle[]) => {
      let rules: [string, Rule][] = []
      for (let p of plugins) {
        for (let r of p.rules ?? []) {
          if (r.phase == 'effect') rules.push([p.name, scopedRule(p, r)])
        }
      }
      // Rules see the whole entity, including components this write left out.
      // Freeze that view once, before any observer acts; each rule runs on its
      // own for isolation, but they share the phase's resources and the same
      // starting state.
      let observing = () =>
        after(
          outside.get([
            ...new Set(
              applied.filter((b) =>
                rules.some(([, rule]) => observes(rule, vocab, b))
              ).map((b) => b.entity.eid),
            ),
          ]),
          (rows) => {
            let held = new Map(rows.map((b) => [b.entity.eid, b]))
            let values = new Map<string, unknown>()
            let shared = Object.fromEntries(
              Object.entries(resources).map(([name, make]) => [
                name,
                ((tick) => {
                  if (!values.has(name)) values.set(name, make(tick))
                  return values.get(name)
                }) as Resource,
              ]),
            )
            return each(rules, applied, (b, [plugin, rule]) =>
              observedBy(plugin, b, () =>
                after(
                  fire([rule], {
                    vocab,
                    tx: outside,
                    now: began,
                    phase: 'effect',
                    bundles: applied,
                    resources: shared,
                    admit: (made) =>
                      run.admit(made, outside, applied),
                    of: (eid) =>
                      held.get(eid),
                    tracing: tracing && live(tracing) && peek(g)
                      ? { ...tracing, parent: current, plugin }
                      : undefined,
                  }),
                  (made) => [...b, ...made.slice(applied.length)],
                )))
          },
        )
      let made = rules.length ? observed('graph', applied, observing) : applied
      return after(made, (b) =>
        after(
          each(hooks('effect'), b, (out, [owner, original]) => {
            let plugin = owner.name
            let hook = scopedHook(owner, original)
            return !relevant(hook, out)
              ? out
              : observedBy(plugin, out, () =>
                tracing && live(tracing) && peek(g)
                  ? timed(
                    'effect',
                    () =>
                      hook(out, outside, undefined, {
                        graph: g,
                        now: run.moment,
                        transaction: run.transaction,
                        parent: current,
                      }),
                    plugin,
                  )
                  : hook(out, outside, undefined, {
                    graph: g,
                    now: run.moment,
                    transaction: run.transaction,
                  }))
          }),
          () => b,
        ))
    }

    // After a rollback: the audit hooks, with the error that caused it — a
    // refusal, or the {@link Checked} error a dry run rolls back with. They
    // run outside the rolled-back transaction, because an audit row cannot be
    // written in the transaction it is recording the failure of. Every
    // rollback runs them, because a hook that wrote inside the transaction has
    // to be told its rows are gone, whatever ended it.
    let auditing = (bundles: Bundle[], err: unknown) =>
      each(hooks('audit'), bundles, (b, [owner, original]) => {
        let plugin = owner.name
        let hook = scopedHook(owner, original)
        if (!relevant(hook, b)) return b
        try {
          let out = tracing && live(tracing) && peek(g)
            ? timed(
              'audit',
              () =>
                hook(b, outside, err, {
                  graph: g,
                  now: run.moment,
                  transaction: run.transaction,
                  parent: current,
                  admission,
                }),
              plugin,
            )
            : hook(b, outside, err, {
              graph: g,
              now: run.moment,
              admission,
              transaction: run.transaction,
            })
          return isPromise(out)
            ? out.catch((e) => {
              report(e, { phase: 'audit', plugin })
              return b
            })
            : out
        } catch (e) {
          report(e, { phase: 'audit', plugin })
          return b
        }
      })

    // A refusal is audited and then rethrown — auditing never swallows.
    let audited = (bundles: Bundle[], err: unknown): never | Promise<never> => {
      let raise = (): never => {
        throw err
      }
      let done = tracing && live(tracing) && peek(g)
        ? timed('audit', () => auditing(bundles, err))
        : auditing(bundles, err)
      return isPromise(done) ? done.then(raise) : raise()
    }

    // What would have changed nothing, whole bundles and the components that
    // left a changed one (./unchanged.ts): out of the run, and back in its
    // answer where the caller put them.
    let idle: Bundle[] = []
    let asked: Bundle[] = []
    let answer = (b: Bundle[]): Bundle[] => {
      if (!idle.length) return composed(b)
      let at = new Map<Eid, number>()
      for (let [i, row] of asked.entries()) {
        if (!at.has(row.entity.eid)) at.set(row.entity.eid, i)
      }
      let place = (row: Bundle) => at.get(row.entity.eid) ?? asked.length
      return composed([...idle, ...b]).sort((x, y) => place(x) - place(y))
    }
    let expand = (
      tx: Tx,
      batch: Bundle[],
      more: NonNullable<ApplyOpts['expand']>,
    ) => {
      let reader = writeReading(o) ?? vocab
      return after(more(transactionIn(tx, vocab, reader)), (patches) => {
        if (!patches.length) return batch
        let extra = namesBetween(reader, vocab).write(formed(patches))
        let rows = admit(requested(extra, []), vocab, o.trusted)
        return after(
          referring(identified(rows, vocab), tx, batch),
          (made) => owned([...batch, ...made]),
        )
      })
    }
    let inside = (bundles: Bundle[]): Bundle[] | Promise<Bundle[]> => {
      checking = admission && !fallback && !o.when && !o.expand &&
        !bundles.some((b) => b.$prune) &&
        certified(bundles)
      let transacting = (tx: Tx, bundles: Bundle[]) => {
        asked = bundles
        run.transaction = {}
        tx = traced(tx)
        // Rules, hooks and stamps all write through this transaction. Their
        // references meet the same door as the caller's, before storage can
        // intern an unresolved name as an identity.
        tx = protecting(tx, bundles)
        // Every read the phases before the write will make, taken as one call.
        // It is handed to those phases alone — a snapshot of the graph as the
        // batch found it is exactly what a precondition needs, and exactly
        // what a phase reading after the write must not have. `mutate` is one
        // of them: it reads which entities are already deleted before it
        // writes anything, and a patch made through the gathered transaction
        // is folded back into the snapshot, so those phases still see each
        // other's writes.
        return after(gathering(tx, bundles), (snap) => {
          if (checking) tx = rehearsing(tx, vocab, snap)
          let trackers: Tracker[] = []
          let tracking = [
            ...plugins.filter((p) => p.track && p.classifies),
            ...plugins.filter((p) => p.track && !p.classifies),
          ]
          for (let p of tracking) {
            let tracker = p.track!(tx, (eid) => snap.got.get(eid), {
              graph: g,
              trusted: o.trusted,
              stamp: o.stamp,
              admission: checking,
              bundles,
              restoreSource: restored?.source,
            })
            trackers.push(tracker)
            tx = tracker.tx
          }
          // Each tracker wraps the ones before it, and a flush writes through
          // the transaction it was given: the outermost flushes first, so the
          // trackers it writes through see its derived writes before they
          // flush their own. A classifier sits beneath them all, so nothing
          // any of them writes escapes it.
          let flush: Step = (b) =>
            timed(
              'flush',
              () => each(trackers.toReversed(), b, (out, t) => t.flush(out)),
            )
          // Above every tracker, so each sees what it deletes and brings back.
          // A copy of another graph's rows is told what that graph decided.
          let sustained = opts.partial || (o.trusted && o.replica)
            ? undefined
            : sustaining(tx, vocab, storage)
          if (sustained) tx = sustained.tx
          let held = holding(tx, vocab, snap)
          // What the graph holds for one entity, with every patch this batch
          // has made already folded in — what a rule is evaluated against
          // (./rules.ts).
          let holds = (eid: Eid) => snap.got.get(eid) ?? undefined
          let checks: WriteHook[] | undefined
          // The write itself, one operation at a time where a plugin's
          // ordered policy asks for that.
          let write: Step = (b) =>
            checks?.length
              ? ordered(
                b,
                tx,
                vocab,
                snap,
                st,
                checks,
                !!(o.trusted && o.replica),
              )
              : mutate(b, held, st, vocab, !!(o.trusted && o.replica))
          idle = []
          let settled: Bundle[] | undefined
          let quiet: Step = (b) =>
            after(unchanged(b, held), ({ kept, idle: left }) => {
              idle.push(...left)
              return settled = kept
            })
          return after(
            each(
              [
                (b: Bundle[]) =>
                  after(
                    runHooks(
                      run,
                      'precondition',
                      held,
                      plugins.flatMap((p): HookCall[] =>
                        p.authorize ? [[p, p.authorize]] : []
                      ),
                      b,
                    ),
                    unminted,
                  ),
                phase(
                  'precondition',
                  held,
                  (b) =>
                    after(guard(b, held, vocab, writeReading(o)), (guarded) => {
                      if (!admission || !o.overlay?.length) {
                        return guarded
                      }
                      let ids = new Set(guarded.map((b) => b.entity.eid))
                      let overlay = composed(o.overlay).filter((b) =>
                        ids.has(b.entity.eid)
                      )
                      return after(
                        held.get(overlay.map((b) => b.entity.eid)),
                        () => {
                          for (let row of overlay) {
                            if (!snap.got.get(row.entity.eid)) continue
                            let peer: Bundle = { entity: row.entity }
                            for (let [name, patch] of comps(row)) {
                              if (syncOf(vocab, name) != 'peers') continue
                              peer[name] = patch
                              snap.only?.get(row.entity.eid)?.add(name)
                            }
                            let eid = row.entity.eid
                            snap.got.set(
                              eid,
                              merged(snap.got.get(eid) ?? null, peer),
                            )
                          }
                          return guarded
                        },
                      )
                    }),
                ),
                (b: Bundle[]) => admission ? overlaid(b, vocab, o.overlay) : b,
                // What the graph already holds is no write: it leaves before
                // the rules can fire on it (./unchanged.ts).
                quiet,
                // The declared rules, before any row of the batch is
                // written: what they produce joins the batch, and `mutate`
                // writes it like anything else.
                phase(
                  'rules',
                  held,
                  (b) => {
                    let all = declaring()
                    let rules = opts.runs ? all : defaultDeclarations
                    if (!rules.length) return b
                    // A resource a declared rule writes (`+result.at=#Now`)
                    // is the same singleton the rules written in code read,
                    // built at most once and only if something asks for it.
                    let kept = new Map<string, unknown>()
                    let ask = (name: string) => {
                      if (!kept.has(name)) {
                        kept.set(
                          name,
                          resources[name]?.({
                            vocab,
                            tx: held,
                            phase: 'rules',
                            bundles: b,
                            resources,
                            of: holds,
                          }),
                        )
                      }
                      return kept.get(name)
                    }
                    return settle(
                      rules,
                      b,
                      held,
                      vocab,
                      ask,
                      (made) => run.admit(made, held, b),
                      tracing && live(tracing) && peek(g)
                        ? { ...tracing, parent: current }
                        : undefined,
                      opts.runs ? (r) => opts.runs!(r, o) : undefined,
                    )
                  },
                  holds,
                ),
                // And what a rule or hook said again leaves before the write.
                // A batch no rule added to is the one already looked at; only a
                // hook can have written to the store since.
                (b: Bundle[]) =>
                  b === settled && !hooks('rules').length ? b : quiet(b),
                phase('mutate', held, (b) => {
                  b = b.filter((row) => !row.$prune)
                  if (checking && !certified(b)) throw new NeedsWrite()
                  checks = plugins.flatMap((p) => {
                    let check = p.beforeWrite?.(b)
                    return check ? [check] : []
                  })
                  return write(b)
                }),
                phase(
                  'cascade',
                  tx,
                  (b) =>
                    after(
                      b.length ? complete(tx, snap) : undefined,
                      () => checks?.length ? b : cascade(b, tx, vocab, st),
                    ),
                ),
                // What the batch let go of or pointed at again (./sustain.ts).
                (b: Bundle[]) => sustained ? sustained.settle(b, st, held) : b,
                // The stamps are rules, and they ask what the graph already
                // holds for an entity: a newly created entity is one with no
                // `created` component.
                phase('stamp', tx, (b) => births(b, st), holds),
                // The caller's receipt, worded from the batch as applied and
                // written in its transaction.
                (b: Bundle[]) =>
                  o.receipt
                    ? after(
                      after(
                        packing(run, 'unpack', held, b),
                        (said) => o.receipt!(label(answer(said))),
                      ),
                      (more) =>
                        more.length
                          ? after(
                            after(
                              after(
                                run.admit(more, held, b),
                                (rows) => packing(run, 'pack', held, rows),
                              ),
                              write,
                            ),
                            (wrote) => [...b, ...wrote],
                          )
                          : b,
                    )
                    : b,
                // Journal and commit hooks read the classified writes. Their
                // own writes need the second flush after those hooks finish.
                flush,
                (b: Bundle[]) => {
                  if (checking && !certified(b)) {
                    throw new NeedsWrite()
                  }
                  return b
                },
                ...(checking
                  ? [(b: Bundle[]) => st.heard.length ? rejoin(b, st.heard) : b]
                  : [
                    phase('journal', tx),
                    // What was heard and never written joins the batch again.
                    (b: Bundle[]) => st.heard.length ? rejoin(b, st.heard) : b,
                    phase('commit', tx),
                    flush,
                    (b: Bundle[]) =>
                      prune(
                        [...b, ...bundles.filter((row) => row.$prune)],
                        tx,
                        vocab,
                        !!o.trusted,
                      ),
                  ]),
              ],
              bundles,
              (b, step) => step(b),
            ),
            (b) => {
              if (o.check && !checking) {
                throw new Checked(b)
              }
              return b
            },
          )
        })
      }
      // A rolled-back dry run is not a refusal: it is audited like any other
      // rollback, then returns what the phases produced, and skips the
      // effects, which observe committed data only.
      let fell = (e: unknown): Bundle[] | Promise<Bundle[]> =>
        e instanceof NeedsWrite
          ? (fallback = true, inside(bundles))
          : e instanceof Checked
          ? after(
            auditing(bundles, e),
            () => e.bundles,
          )
          : audited(bundles, e)
      let skipped = false
      let committed: Bundle[] | Promise<Bundle[]>
      try {
        committed = timed(
          'transaction',
          () =>
            enter(
              (begun) =>
                storage.tx((tx) => {
                  begun()
                  let write = () =>
                    o.expand
                      ? after(
                        expand(tx, bundles, o.expand),
                        (all) => transacting(tx, all),
                      )
                      : transacting(tx, bundles)
                  return o.when
                    ? after(
                      o.when(
                        transactionIn(tx, vocab, writeReading(o) ?? vocab),
                      ),
                      (yes) => {
                        if (yes) return write()
                        skipped = true
                        return []
                      },
                    )
                    : write()
                }, { admission: checking, wait: false }),
              (ms) => sleep(ms, undefined, clock),
            ),
        )
      } catch (e) {
        return fell(e)
      }
      let observe = (b: Bundle[]) => {
        if (checking || skipped) return b
        let defer = o.deferEffects ?? opts.deferEffects
        let watch = opts.observing ?? ((run) => run())
        let phase = () =>
          watch(() => tracing ? timed('effect', () => effects(b)) : effects(b))
        if (!defer) return phase()
        defer(() => after(phase(), () => {}))
        return b
      }
      return isPromise(committed)
        ? committed.then(observe, fell)
        : observe(committed)
    }

    // Resolve only the refs admission keeps. Server-owned or computed input
    // values that admission discards must not introduce a lookup or refusal.
    let referring = (
      named: Bundle[],
      tx: ReadTx = outside,
      pending: Bundle[] = [],
      aliases = false,
    ): Bundle[] | Promise<Bundle[]> => {
      let refs: {
        i: number
        comp: string
        prop: string
        value: string
        kind: string
        keep: boolean
      }[] = []
      for (let [i, row] of named.entries()) {
        for (let [comp, patch] of comps(row)) {
          if (!patch) continue
          for (let prop of Object.keys(patch)) {
            let value = patch[prop]
            if (typeof value != 'string' || minted(value)) continue
            let p = vocab.prop(comp, prop)
            if (p?.category != 'ref') continue
            if (isAlias(value)) {
              if (!aliases) {
                throw new Refused(
                  `${comp}.${prop} references unresolved alias ${value}`,
                )
              }
              continue
            }
            refs.push({
              i,
              comp,
              prop,
              value,
              kind: String(p.ref),
              keep: p.death == 'keep',
            })
          }
        }
      }
      // Rules admit each output separately. Most outputs need no resolution;
      // scanning the pending batch for each one makes stamping quadratic.
      if (!refs.length) return named
      let batch = [...pending, ...named]
      let targets = new Set(
        batch.filter((row) => gives(row) && !dead(row))
          .map((row) => row.entity.eid),
      )
      // A `keep` reference outlives what it names, so any entity the batch
      // writes is one it may name, one the batch kills too: the effect a death
      // owes targets the entity that died (@yaks/effects `effect.target`).
      let written = new Set(batch.map((row) => row.entity.eid))
      let unresolved = refs.filter(({ value, keep }) =>
        !targets.has(value) && !(keep && written.has(value))
      )
      if (!unresolved.length) return named
      return each(
        unresolved,
        named,
        (out, { i, comp, prop, value, kind }) =>
          after(
            pointing(
              () =>
                referenced(
                  { ...tx, vocab, address, partial: opts.partial },
                  [value],
                  kind,
                ),
              { eid: out[i].entity.eid, comp, prop },
              kind,
            ),
            ([eid]) => {
              out[i] = {
                ...out[i],
                [comp]: { ...out[i][comp] as Comp, [prop]: eid },
              }
              return out
            },
          ),
      )
    }

    // Actor metadata is not a component, so component admission never sees
    // it. Resolve it before either stamps or journal hooks can consume it.
    let actors = (
      named: Bundle[],
      tx: ReadTx = outside,
    ): Bundle[] | Promise<Bundle[]> => {
      if (
        !named.some((b) =>
          Object.values(b.$actor ?? {}).some((id) =>
            !minted(id) && !isAlias(id)
          )
        )
      ) return named
      let targets = new Set(
        named.filter((b) => gives(b) && !dead(b)).map((b) => b.entity.eid),
      )
      return each(named, [] as Bundle[], (out, b) => {
        let who = b.$actor
        if (!who) return [...out, b]
        return after(
          each(['by', 'via'] as const, { ...who }, (actor, prop) => {
            let value = actor[prop]
            if (
              value === undefined || minted(value) || isAlias(value) ||
              targets.has(value)
            ) return actor
            return after(
              referenced({ ...tx, vocab, address }, [value]),
              ([eid]) => ({ ...actor, [prop]: eid }),
            )
          }),
          (actor) => [...out, { ...b, $actor: actor }],
        )
      })
    }

    // The run, end to end: the phases before the transaction, the transaction,
    // and then the return value — composed once, at the point every exit from
    // `apply()` passes through, the commit and a dry run's rollback alike.
    return each(
      [
        (b: Bundle[]) =>
          b.some((row) => row.$restore !== undefined)
            ? after(restoreFields(storage, b), (allowed) => {
              restored = allowed
              return b
            })
            : b,
        // Normalization may rewrite server-owned fields; it cannot hide that
        // an untrusted caller explicitly asked to write one.
        (b: Bundle[]) => o.trusted ? b : unstamped(b, vocab, restored?.matches),
        actors,
        // A reference written `{eid}` is that eid before any hook reads it.
        // Admission lowers again, for a component a hook renamed.
        (b: Bundle[]) => lowered(b, vocab),
        // Every id the batch names — a bundle's own, a reference's —
        // resolved the way a read and a tool's arguments resolve theirs, so a
        // name or a `T-7` lands on the entity it names and one that names
        // nothing is refused before anything is minted under it.
        // Its prose is then stored as it names entities (`prosed`), unless
        // the batch is a replica's copy of what its server already stored.
        phase(
          'normalize',
          outside,
          (b) =>
            after(
              address(
                b.filter((row) => !row.$prune).map((row) => row.entity.eid)
                  .filter((id) => !isAlias(id)),
              ),
              (at) => {
                let named = at.size
                  ? b.map((row) =>
                    row.$prune ? row : substitute([row], vocab, at)[0]
                  )
                  : b
                return o.replica ? named : prosed(named, outside)
              },
            ),
        ),
        // Accepted data is copied, never admitted again. Like accepted release
        // declarations, it may predate the current writer's admission rules.
        o.trusted && o.replica
          ? (b: Bundle[]) =>
            keepAcceptedQueries(vocab)(known(b, vocab)).map((row) => {
              // Accepted rows are copied, not proposed against this replica.
              // A source read token cannot guard the replica's prior value.
              let out = { ...row }
              delete out.$was
              return out
            })
          : phase(
            'admit',
            outside,
            (b) =>
              after(
                admit(
                  requested(
                    o.replica ? known(b, vocab) : b,
                    plugins.flatMap((p) => p.requests ?? []),
                  ),
                  vocab,
                  o.trusted,
                  opts.teach,
                  o.replica,
                  restored?.matches,
                ),
                (b) => referring(keep(b), outside, [], true),
              ),
          ),
        // Derive the id, then check it still matches: an id derived from a
        // value is only meaningful while the two agree (identity.ts
        // `identified`).
        phase(
          'mint',
          outside,
          (b) =>
            after(
              resolve(
                b,
                vocab,
                derives(),
                mint,
                o.replica
                  ? undefined
                  : (eids, comps) => outside.get(eids, comps),
              ),
              (rows) => identified(rows, vocab),
            ),
        ),
        phase('prepare', outside),
        inside,
        (b) => timed('compose', () => after(answer(b), label)),
      ],
      owned(
        canonical.bundles(
          formed(bundles, (name) => canonical.comp(name) in derives()),
        ),
      ),
      (b, step) => step(b),
    )
  }

  let apply = (
    bundles: Bundle[],
    o: AdmitOpts = {},
    admission = false,
  ): Bundle[] | Promise<Bundle[]> => {
    applyOptions(o, admission)
    if (o.branch !== undefined) {
      let { branch, deferEffects: _, ...rest } = o
      return on(branch).then((b) =>
        admission ? b.admit(bundles, rest) : b.apply(bundles, rest)
      )
    }
    let c = peek(g)
    if (!c) return applying(bundles, o, undefined, admission)
    let epoch = recording(c)
    let span = c.begin({
      kind: 'apply',
      name: admission ? 'admit' : 'apply',
      package: '@yaks/graph',
      parent: o.parent ?? parent(g, bundles),
    })
    return during(
      span,
      () =>
        applying(bundles, o, {
          channel: c,
          parent: span?.id,
          recording: epoch,
        }, admission),
      o.check ? 'check' : 'ok',
      (out) => ({ input: bundles.length, output: out.length }),
    )
  }

  let reads = reading({ storage, vocab, plugins, outside: outsideRead })
  let { address, ask, answer, view, rewrites } = reads

  // A write's prose, stored as it names entities: the text of every property
  // declaring `prose` (@yaks/vocab) that has an id typed in it, on an entity
  // it is prose for. A property listing components is prose only on an entity
  // carrying one of them, which the write says or the store does. Nothing is
  // refused: an id naming nothing stays as typed.
  let prosed = (
    bundles: Bundle[],
    tx: ReadTx,
  ): Bundle[] | Promise<Bundle[]> => {
    let p = plugins.find((p) => p.prose)?.prose
    if (!p) return bundles
    let said: {
      i: number
      comp: string
      prop: string
      text: string
      on: string[]
    }[] = []
    let asks = new Set<Eid>()
    let kinds = new Set<string>()
    bundles.forEach((b, i) => {
      if (b.$prune || dead(b)) return
      for (let [comp, held] of comps(b)) {
        for (let [prop, text] of Object.entries(held ?? {})) {
          let on = proseOn(vocab, comp, prop)
          if (!on || typeof text != 'string') continue
          said.push({ i, comp, prop, text, on })
          if (on.length && !on.some((c) => b[c] != null)) {
            asks.add(b.entity.eid)
            for (let c of on) kinds.add(c)
          }
        }
      }
    })
    if (!said.length) return bundles
    // Classify before parsing: transcript bodies may hold raw compaction JSON,
    // even though the same property holds Markdown on a topic.
    return after(asks.size ? tx.get([...asks], [...kinds]) : [], (rows) => {
      let stored = new Map(
        rows.filter((b) => !dead(b)).map((b) => [b.entity.eid, b]),
      )
      let mine = said.filter(({ i, on, text }) => {
        let b = bundles[i]
        let held = stored.get(b.entity.eid)
        return (!on.length ||
          on.some((c) => (c in b ? b[c] : held?.[c]) != null)) &&
          p.typed(text).length
      })
      if (!mine.length) return bundles
      let eids = [...new Set(mine.map(({ i }) => bundles[i].entity.eid))]
      let read = [...new Set(mine.map(({ comp }) => comp))]
      return after(tx.get(eids, read), (rows) => {
        let prior = new Map(
          rows.filter((b) => !dead(b)).map((b) => [b.entity.eid, b]),
        )
        let was = mine.map(({ i, comp, prop }) => {
          let old = (prior.get(bundles[i].entity.eid)?.[comp] as Comp)?.[prop]
          return typeof old == 'string' ? old : undefined
        })
        return after(reads.prose(mine.map((s) => s.text), was), (texts) => {
          let out = [...bundles]
          mine.forEach(({ i, comp, prop, text }, n) => {
            if (texts[n] == text) return
            out[i] = {
              ...out[i],
              [comp]: { ...out[i][comp] as Comp, [prop]: texts[n] },
            }
          })
          return out
        })
      })
    })
  }

  let { branches } = opts
  let on = branchOn(branches)
  let main = queries(
    () => g,
    lending(lent, {
      read: (q, o) => reads.read(q, o),
      rows: (q, o) => reads.rows(q, o),
      get: (ids, comps, o) => reads.get(ids, comps, o),
    }),
  )

  let rebind = (next: Vocab, rename: boolean): boolean => {
    if (next === vocab) return true
    let adopt = rename ? storage.reload : storage.extend
    let compatible = rename ? relabelsVocab : extendsVocab
    if (!adopt || !compatible(vocab, next)) return false
    let nextReads = reading({
      storage,
      vocab: next,
      plugins,
      outside: outsideRead,
    })
    let nextStamps = groupBy(
      [...provenance(opts.provenance), ...marks(next)],
      (r) => r.phase,
    )
    declaredIn(next)
    if (!adopt(next)) return false
    let previous = vocab
    if (rename) lendingReads = false
    vocab = next
    canonical = namesBetween(vocab, vocab)
    keep = keepQueries(vocab)
    label = labelQueries(vocab)
    reads = nextReads
    ;({ address, ask, answer, view, rewrites } = reads)
    stamping = nextStamps
    loaded = new Set(next.docs)
    declarationKey = undefined
    scopedRule = scopingRules()
    scopedEmit = scopingEmits()
    scopedHook = scopingHooks()
    for (let changed of vocabularyListeners) changed(previous)
    return true
  }

  let g: Graph = {
    get vocab() {
      return vocab
    },
    in: (ns, reader) => views(ns, reader),
    extend: (next) => rebind(next, false),
    reload: (next) => rebind(next, true),
    onVocabulary: (changed) => {
      vocabularyListeners.add(changed)
      return () => {
        vocabularyListeners.delete(changed)
      }
    },
    worn: (comp, prop) => storage.worn?.(comp, prop) ?? false,
    revision: (comp) => storage.revision?.(comp),
    storage,
    get outside() {
      return transactionIn(committed, vocab, vocab)
    },
    plugins,
    address: (ids, kind, o) => address(ids, kind, o),
    named: (ids) => reads.named(ids),
    prose: (texts, was) => reads.prose(texts, was),
    rewrites: (o) => rewrites(o),
    scope: (o) => reads.scope(o),
    ask: (q, o) => ask(q, o),
    answer: (bs, o, screened) => after(answer(bs, o, screened), label),
    view: (q, o) => view(q, o),
    use: (plugin) => {
      plugins.push(plugin)
      reads.use(plugin)
      return g
    },
    install: () => storage.install(),
    ...branchReads(main, on),
    apply,
    admit: (bundles, o) => apply(bundles, { ...o, check: true }, true),
    book: (bundles, reader, below) =>
      book(
        storage,
        vocab,
        keep(canonical.bundles(bundles)),
        reader,
        below && { ...below, query: canonical.query(below.query) },
      ),
    ...branches ? { branches } : {},
  }
  let views = namespaceViews(g)
  return g
}
