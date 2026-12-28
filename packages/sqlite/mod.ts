import { purgeHistory, retained } from './purge.ts'
import { preserving, type Trash, type TrashPage } from '@yaks/graph/trash'
import { pooled, purgeSaved, retainSql } from './trash.ts'
import { linked, trashed } from './trash-versions.ts'
import { cardinality, population, torn } from './population.ts'
// @yaks/sqlite — a storage adapter that turns the yaks query/vocabulary/SQL
// stack into a working SQLite-backed store. It composes three sibling packages:
//
//   @yaks/query   parses a query string into an AST
//   @yaks/vocab   describes a component vocabulary and interrogates it
//   @yaks/sql     compiles an AST + a vocabulary into SQL + bound params
//
// and adds the two halves those packages leave to a backend: DDL (the schema a
// vocabulary implies) and writes (a patch applied to that schema). The reads it
// gets for free — it runs @yaks/sql's compiled statement and gathers the rows.
//
// Both halves are the reference every SQLite-shaped adapter shares. The schema
// is one derivation, and so is the write: ./write.ts builds each write as a
// self-sufficient statement — an owner id is a subquery, never a value looked up
// first — so the same statements this package runs one at a time are the ones
// @yaks/d1 gathers into a single batch.
//
// The model is the yaks entity graph: everything is an entity (a string id)
// carrying components (a row per component table). An entity is what its
// components make it — a blog post is a `doc` plus a `post`; a product is a
// `doc` plus a `price`. Each component covers one aspect of an entity; the set
// of components an entity carries is its identity. A read returns a bundle (an
// entity with its components gathered); a write takes a batch of bundles and
// patches them in — omitted properties untouched, a null property cleared, a
// null component dropped.
//
// It implements @yaks/graph's `Storage`, which is where the responsibilities
// divide: this package owns the bytes (schema, rows, identity, transactions)
// and @yaks/graph owns the decisions (admission, preconditions, which entities
// a delete takes with it, provenance). Point `graph()` at a store from here
// and the two halves are the whole thing.
//
// Beside the graph it keeps one thing of its own: `server_meta`, the key/value
// a store writes about itself — its lineage epoch, a sweep's mark — read and
// written through ./meta.ts, and carried by no bundle.
//
// The adapter is bound to a driver and a vocabulary once, by `storage()`, and
// reads and writes bundles from then on. The driver is any object with
// `query`/`exec` (@yaks/sql `Driver`) — an in-process SQLite for a test, a pooled
// handle for a server — so nothing here names a concrete SQLite library.

import { relabelsVocab, type Vocab } from '@yaks/vocab'
import { type And, bare, type Clause, type Pred } from '@yaks/query'
import { type Filter, filter } from '@yaks/match'
import { backingsIn, type Derived, derivedIn } from '@yaks/sql'
import {
  type BindOpts,
  type Driver,
  erect,
  idOf,
  literals,
  type Row,
  type Selection,
  sourceScreen,
  type Stmt,
  worn,
  type WriteLog,
} from '@yaks/sql'
import type {
  Binding,
  Bundle,
  Doom,
  Eid,
  Entity,
  Graves,
  Match,
  Measure,
  ReadOpts,
} from '@yaks/graph'
import { after, type Clock, sleep } from '@yaks/fp'
import { context, scope } from '@yaks/trace'
import type { Query } from './read.ts'
import {
  analyzable,
  analyzed,
  anyStanding,
  built,
  bytesOf,
  emptied,
  fit,
  grown,
  indexed,
  logged,
  respine,
  retabled,
  retired,
  standing,
  tabled,
} from './ddl.ts'
import {
  analyzedAt,
  epoch,
  installation,
  installed,
  meta,
  SCHEMA,
} from './meta.ts'
import {
  admitted,
  ast,
  get,
  read,
  type ReadCache,
  rows,
  screened,
  Unpointed,
  type Unsettled,
} from './read.ts'
import { doom } from './doom.ts'
import { type Arm, narrowed } from './narrowed.ts'
import { exclusive, unit, unwaiting } from './unit.ts'
import { enter } from '@yaks/graph/enter'
import type { Branches } from '@yaks/graph/storage'
import { branching, unborn } from './branches.ts'
import { lasting, versions } from './lent.ts'
import { busy } from './error.ts'
import { options } from './reader.ts'
import { catalog, setOf } from './catalog.ts'
import {
  backfill,
  classify,
  entomb,
  heldBy,
  type Ledger,
  ledger,
  pendingShapes,
} from './archetype.ts'
import { componentTables, objects, shape, sole } from './physical.ts'
import {
  analyze,
  build,
  forgo,
  reshape,
  type Sizes,
  statistics,
  upkeep as daily,
} from './owe.ts'
import { maintenance } from './maintenance.ts'
import { plan, printed as printedOf } from './plan.ts'
import {
  births,
  erase,
  type Names,
  type Numbering,
  patch,
  prune,
  remove,
  revive,
  spines,
} from './write.ts'
import { burying } from './buried.ts'
import { located, measure } from './measure.ts'
import { bindings } from './rules.ts'
import { basis, local, memoized, rooted, simple } from './memo.ts'
import { listed, revision, storeAs } from '@yaks/sql'
import { bindStorage, readingVocab } from './shape.ts'
export { bindStorage, identified, layoutOf, wordColumns } from './shape.ts'
import { newest, watch } from './watch.ts'
import { gotten, metered, named } from './budget.ts'
import { comps, dead } from '@yaks/graph/bundle'
import {
  holds,
  joining,
  raise,
  raisedIn,
  recorded,
  units,
  unraised,
} from './raise.ts'
import { tables } from './layout.ts'
import { raisedSurvey, surveyed } from './survey.ts'
import { Refused } from '@yaks/graph/errors'
import {
  besides as versionable,
  emptied as unheld,
  type History,
  historyUnits,
  keep,
  type Mode,
  reshapes,
  SEEDING,
  type Seeding,
  seeds,
  ticked,
  unseeded,
  VERSIONED,
  versionedIn,
  within,
} from './history.ts'
import { SHAPES, SHEDDING } from './history-shapes.ts'
import { versionTables } from './version-tables.ts'
import { sha256 } from '@yaks/graph/sha256'
export {
  beside,
  BRANCH,
  BRANCHES,
  FROM,
  type History,
  historySchema,
  keeps,
  type Mode,
  SEEDING,
  ticked,
  TO,
  VERSIONED,
} from './history.ts'

export {
  type Backfill,
  backfill,
  componentTables,
  type Drift,
  drift,
  entomb,
  heldBy,
  type Ledger,
  ledger,
  mend,
  reclassify,
  reclassifyAll,
} from './archetype.ts'
export { statements } from './statements.ts'
import { statements } from './statements.ts'
import { writeLog } from './writes.ts'
import { checks as diagnostics } from './check.ts'
import type { Statements } from '@yaks/sql'
import { type MigrationControl, migrations } from './migration.ts'
export { catalog } from './catalog.ts'
export { pointSql } from './point.ts'
export {
  type Deletions,
  deletions,
  type DeletionWindow,
  type Identity,
  identity,
  inspect,
  type StoreSize,
  type TableSize,
} from './inspect.ts'
export {
  asked,
  checks,
  columns,
  defined,
  heard,
  objects,
  occupied,
  pinned,
  sole,
  type Stood,
} from './physical.ts'
export { GONE, OVER, type Overlay, overlay } from './overlay.ts'
export { bindings, matched } from './rules.ts'
export * from './bundle.ts'
export {
  holds,
  lazy,
  raise,
  RAISED,
  recorded,
  rests,
  stood,
  unraised,
} from './raise.ts'
export {
  analyzed,
  built,
  bytesOf,
  FIT,
  fit,
  fitting,
  grown,
  indexed,
  logged,
  META,
  type Orphan,
  orphaned,
  refit,
  respine,
  respined,
  retabled,
  retired,
  schema,
  SMALL,
  type Standing,
  standing,
  tabled,
  unfit,
  unresolved,
} from './ddl.ts'
export {
  EPOCH,
  epoch,
  epochAt,
  installed,
  type Meta,
  meta,
  printed,
  raiseMeta,
  REQUIRED,
  requirements,
  requires,
} from './meta.ts'
export { decoded, isJsonb, jsonIn, jsonOut, projected } from './jsonb.ts'
export {
  compSql,
  get,
  OWNER,
  type Query,
  read,
  rows,
  setSql,
  spine,
  tagOf,
} from './read.ts'
export {
  buried,
  dropSql,
  erase,
  eraseSql,
  minted,
  mintSql,
  type Names,
  type Numbering,
  numberSql,
  patch,
  patchSql,
  prune,
  pruneSql,
  remove,
  removeSql,
  revive,
  type Spine,
  spines,
  touched,
  unburySql,
  upsertSql,
} from './write.ts'
export type { Storage } from '@yaks/graph'

/**
 * A transaction over an embedded database: the same shape @yaks/graph's `Tx`
 * has, with every method returning immediately rather than a promise. Naming
 * the synchronous form is what lets `apply()` stay synchronous over SQLite —
 * and lets a caller of this package read a bundle without awaiting one.
 */
export type Tx = {
  /** the id of the transaction this unit's versions name, where the store
   * keeps history (./history.ts) */
  clock?: () => number
  /** a query → whole bundles, or only `comps` when named */
  read: (query: Query, opts?: ReadOpts, comps?: string[]) => Bundle[]
  /** identity, not search: these entities as they stand, carrying the
   * components `comps` names or every one */
  get: (eids: string[], comps?: string[]) => Bundle[]
  /** which entities are deleted along with these, and what has to release
   * them — the death cascade computed by one recursive statement rather than a
   * read per level */
  doom: (eids: string[]) => Doom
  /** what declared rules are evaluated through: every match run against this
   * graph with `bundles` folded in, through one batch overlay (./overlay.ts) */
  bindings: (
    matches: Match[],
    bundles: Bundle[],
    covers: string[],
  ) => Binding[][]
  /** patch the bundles in → the entities this patch minted */
  patch: (bundles: Bundle[]) => Entity[]
  /** remove these entities: rows gone, identity tombstoned */
  remove: (entities: Entity[]) => void
  /** erase these entities, a writer's own bookkeeping: rows and identity
   * gone, no tombstone */
  discard: (entities: Entity[]) => void
  /** Erase identities checked by an explicit orphan repair request. */
  prune: (eids: string[]) => void
  /** bring these tombstoned entities back: tombstone gone, identity kept */
  revive: (eids: string[]) => void
  /** the graves a retention sweep may prune (./buried.ts) */
  buried: (
    before: string,
    page: { after?: string; limit: number; referenced?: boolean },
  ) => Graves
}

/**
 * A bound store: @yaks/graph's {@link Storage}, with synchronous reads. Its
 * transactions stay synchronous when uncontended; an independent transaction
 * waits for an asynchronous body already using its connection to finish.
 */
// A read here takes the compiler's whole options, not just @yaks/graph's
// `ReadOpts`: a caller of this package may pass a query a derived-property
// registry or an @yaks/sql extension — the extension point @yaks/fts and
// @yaks/embedding register through — and it would be unreachable if this
// method only took `now`. `ReadOpts` is assignable to `BindOpts`, so the wider
// signature still satisfies `Storage` wherever the generic contract is what is
// wanted.
export type Store = {
  /** Destructive transactions retained for recovery. */
  trash: (eids?: Eid[], page?: TrashPage) => Trash[]
  /** Purge one retained transaction after a person explicitly chooses it. */
  purgeTrash: (id: string | string[]) => void
  purgeHistory: (eids: Eid[]) => Bundle[]
  retained: (values: string[]) => string[]

  /** its branches, where it keeps history (./branches.ts) */
  branches?: Branches
  /** Matches evaluated against committed rows without a write transaction. */
  bindings?: Tx['bindings']
  /** Current committed-data invalidation token, including external WAL
   * writes; with `comp`, its table's (@yaks/graph `Storage.revision`). */
  revision?: (comp?: string) => unknown
  /** The newest row of `comp`, which moves only when a row is added
   * (./watch.ts `newest`). */
  newest: (comp: string) => number
  /** Call `heard` soon after another connection commits a new row of
   * `comp` (./watch.ts). Only a store over a file has one. Answers a stop. */
  watch?: (comp: string, heard: () => void) => () => void
  statements: Statements
  /** the bytes its database stores, reading no rows */
  size: () => number
  /** the write log beside the graph, on its connection (./writes.ts) */
  writes: WriteLog
  migrations: MigrationControl
  checks: ReturnType<typeof diagnostics>
  /** Whether a value this store reads for the property means its entity
   * wears the component (@yaks/sql `worn`). */
  worn: (comp: string, prop: string) => boolean
  /** the schema statements the bound vocabulary implies */
  ddl: () => Stmt[]
  /**
   * the `add column` statements the live tables are missing — what `ddl()`
   * cannot emit, since `create table if not exists` does nothing to a table
   * that already exists (ddl.ts `grown`). Read after `ddl()` has run.
   */
  grown: () => Stmt[]
  /** the print of the statements {@link install} runs, the store's part of a
   * composed schema's print (./follow.ts) */
  print: () => string
  /** run them — create the tables and indexes the vocabulary needs, and
   * classify what the archetype backfill finds unclassified; nothing, where
   * the file's schema is as this vocabulary last installed it. `beside` is
   * the rest of the composed schema (./follow.ts): a table too big to rebuild
   * at once is rebuilt later (./owe.ts), and its indexes and triggers there
   * are raised again on the rebuilt one. Answers what it left undone, each
   * also reported: a table whose rows do not fit its new shape, and a unique
   * index those rows break (./owe.ts `build`) */
  install: (beside?: Stmt[]) => Error[]
  /** Advance one deferred schema window admitted by its estimated writes. */
  maintain: (admit: (written: number) => boolean, seedRows?: number) => boolean
  /** make the tables of `comps` (every component of the vocabulary, left
   * out), with all that rests on them, as a first write naming them would
   * (./raise.ts): for a writer that fills a table in raw SQL rather than
   * through a patch. Answers the components it made a table for. */
  raise: (comps?: readonly string[]) => string[]
  /** analyze up to `tables` of the tables whose planner statistics
   * {@link install} owes (./ddl.ts `analyzed`), each in its own unit, and
   * answer how many stay owed: a full-analysis engine's install decides what
   * is owed and leaves the reading to whoever calls this, off the request
   * that installed. The decision is also taken again here once a day
   * (./owe.ts `statistics`), since an install whose schema stands decides
   * nothing: a code deploy that changes how statistics are decided reaches
   * a Durable Object only this way (bug b5285b5d). Nothing is ever owed on
   * any other driver. */
  analyze: (tables?: number) => number
  /** a query → its entities, with `comps` only where named: which entities
   * match and what they carry read as one snapshot, in a unit that takes no
   * write lock, so another process's commit is seen whole or not at all */
  read: (
    query: Query,
    opts?: BindOpts & ReadOpts,
    comps?: string[],
  ) => Bundle[]
  /** a query → the compiled statement's raw rows (counts, tallies) */
  rows: (query: Query, opts?: BindOpts & ReadOpts) => Row[]
  /** the graves a retention sweep may prune: tombstones laid before `before`
   * that nothing in the file names (./buried.ts), a page of them from `after`,
   * read as one snapshot */
  buried: (
    before: string,
    page: { after?: string; limit: number; referenced?: boolean },
  ) => Graves
  /** The host database's absolute path, absent for memory and hosted stores. */
  readonly file?: string
  /** what the file keeps, measured off the caller's thread (./measure.ts) */
  measure: (signal?: AbortSignal) => Promise<Measure | undefined>
  /** a query → a statement selecting the ids of the entities it admits, as
   * this store compiles its reads (./read.ts `screened`); null for a query
   * with nothing to narrow by */
  screen: (query: Query, opts?: BindOpts & ReadOpts) => Selection | null
  /** these entities as they stand, carrying the components `comps` names or
   * every one, read in a unit that takes no write lock */
  get: (eids: Eid[], comps?: string[], opts?: BindOpts & ReadOpts) => Bundle[]
  /** run `body` in a transaction: commit on return, roll back on throw; with
   * `wait: false` a file another connection holds refuses at once,
   * `retryable: true`, rather than sleeping the thread (./unit.ts) */
  tx: <R>(
    body: (tx: Tx) => R,
    opts?: { admission?: boolean; wait?: boolean },
  ) => R | Promise<Awaited<R>>
}

/**
 * What `storage()` is bound with: @yaks/sql's read options (a derived-property
 * registry, a fixed `now` for time phrases). They apply to every read, and the
 * registry's `text` expressions to the schema too: a property whose stored
 * value is not the text itself (a blob's address, @yaks/blob `blobRead`) reads
 * as text through `doc_value`.
 */
export type Opts = BindOpts & {
  /** Stored view definitions can lag a connection's read expressions during
   * a reader-first deployment. Defaults to the read registry. */
  schemaDerived?: Derived
  /** Timers used while transaction entry waits for another writer. */
  clock?: Clock
  /** Maintain global populations after the first unscoped aggregate (default).
   * Stores that need counts immediately may seed them during installation;
   * other stores never pay for upkeep until a count actually asks for it. */
  counts?: 'lazy' | 'eager'
  /** Leave row-dependent work for maintain(), while reads serve the standing rows. */
  deferred?: boolean
  /** Where history begins, take the live rows as their first versions a page
   * at a time through maintain() rather than all in the install: for a host
   * whose writes are bounded by the minute (a Durable Object). Until the
   * last page, the store makes no branch. */
  paced?: boolean

  /** How big a table is before a file owes its schema work, and the rows a
   * window does of it (./owe.ts `SIZES`): what a test shrinks. */
  sizes?: Sizes
  /** A single-owner host's readiness check, called on the first operation.
   * True asserts that this vocabulary and its derived schema, metadata and
   * archetypes already stand; false asks this adapter to install them. The
   * host must bind a new store when its schema changes. File drivers never
   * install on an operation: their host brings them to its composed schema
   * as it opens (./follow.ts). `install()` always validates, regardless of
   * this check. */
  schemaReady?: () => boolean
  /** Additive installation of a deliberately partial vocabulary. Existing
   * indexes owned by declarations this installer does not carry stay intact. */
  partial?: boolean
  /** Give new spines a human-readable number. Opt-IN: left out, an entity is
   * its eid and nothing else, which is what a store whose entities nobody ever
   * types the number of wants. A table of letters numbers each entity in the
   * series of the components it is given, and `true` takes that table from
   * the prefixes the vocabulary declares (./write.ts `Numbering`). Identity, and reporting which entities
   * were created, still belong to storage either way. */
  number?: Numbering
  /** Where an id kept as another entity's name lives (./write.ts `Names`),
   * so a number given out before and kept as a name is never given again. */
  names?: Names
  /** Where a failure the store outlives is told: a table that stood and could
   * not be fitted to the vocabulary, left as it was (ddl.ts `fit`), or a
   * write that went async inside a transaction that commits when its body
   * returns (./error.ts `halfway`). One line on the console, by default
   * (ddl.ts `logged`). */
  report?: (error: Error) => void
  /** What each of these entities, by id, holds among `names` in the mode
   * this connection reads, where no archetype pointer says (./mode.ts). */
  held?: (
    ids: number[],
    names: readonly string[],
  ) => Map<number, readonly string[]>
  /** Keep every version a write replaces (./history.ts), naming the
   * transactions this statement takes, one per unit that writes a component
   * with history. From the history plugin (@yaks/journal). */
  history?: History
  /** Read main as of a transaction, or a branch, and write only to the branch:
   * what a connection opened for a mode is bound with (./mode.ts). */
  mode?: Mode
  /** How many bytes of the entities it read the store keeps in memory
   * (./memo.ts): 4 MiB unless its opener can spare more. */
  memory?: number
  /** The statements a host keeps beside the store's own over its component
   * tables (search indexes and their triggers, an embedding queue's): each is
   * made with the last table it rests on, by the write that first names that
   * component (./raise.ts). Asked when a write first names one, so a host
   * that composes them after binding the store can still give them. */
  over?: (layout: Vocab) => readonly Stmt[]
}

// The read options a statement is the same under (@yaks/graph `ReadOpts`).
const UNREAD = new Set([
  'person',
  'level',
  'administrative',
  'native',
  'durable',
  'patch',
  'speaks',
  'now',
  'storageOrder',
  'unordered',
])

// A read's options without what its caller is doing around it: the activity
// it runs under (`parent`, new with every request), when it stops waiting
// (`signal`) and how it is queued among others (`first`, `keyed`). A read here
// is synchronous and traced by its unit, so none is an input of the answer, and
// a read made under them shares every answer and statement kept for the same
// read made without.
let asking = <
  O extends {
    signal?: AbortSignal
    first?: boolean
    keyed?: boolean
    parent?: string
  },
>(o?: O) => {
  if (!o) return o
  let {
    signal: _signal,
    first: _first,
    keyed: _keyed,
    parent: _parent,
    ...rest
  } = o
  return rest
}

// The effective read options are data; order of object keys is immaterial,
// while arrays, query clauses, paths and literal token strings keep order.
// Every read keys its options, so an array of plain values is written whole by
// `JSON.stringify` and only objects are taken apart.
let plain = (v: unknown) => !v || typeof v != 'object'
let keyed = (value: unknown): string | undefined => {
  if (plain(value)) return JSON.stringify(value)
  let v = value as { toJSON?: () => unknown } & Record<string, unknown>
  if (typeof v.toJSON == 'function') return keyed(v.toJSON())
  if (Array.isArray(v)) {
    return v.every(plain)
      ? JSON.stringify(v)
      : `[${v.map((x) => keyed(x) ?? 'null').join(',')}]`
  }
  let out: string[] = []
  for (let k of Object.keys(v).sort()) {
    let got = keyed(v[k])
    if (got !== undefined) out.push(`${JSON.stringify(k)}:${got}`)
  }
  return `{${out.join(',')}}`
}

// The tables of versions a store with history keeps (./history.ts), made where
// a live table lacks its own, each empty one beside no live table dropped, and
// each one just made given the live rows as the versions they are so far:
// here, or, `paced`, a page at a time through maintain() (./maintenance.ts).
let versioned = (
  driver: Driver,
  vocab: Vocab,
  paced: boolean,
  history?: Pick<History, 'branches'>,
): Error[] => {
  unheld(driver, vocab)
  let had = new Set(objects(driver, { type: 'table' }).map((o) => o.name))
  let left = versionTables(driver, vocab, versionable(driver, vocab, history))
  let made = (name: string) => !had.has(name)
  let stand = versionedIn(driver, vocab)
  for (let s of paced ? reshapes(stand, made) : seeds(vocab, stand, made)) {
    driver.query(s)
  }
  // An index from when main kept open rows owes their clearing to maintain().
  if (meta(driver).get(SHEDDING) == null) {
    meta(driver).set(SHEDDING, made(SHAPES) ? 'done' : '0')
  }
  let comps = paced ? unseeded(vocab, stand, made) : []
  if (comps.length) {
    // An install while pages are still owed adds its tables behind them.
    let owed = meta(driver).get(SEEDING)
    let was: Seeding = owed ? JSON.parse(owed) : { comps: [], after: 0 }
    meta(driver).set(
      SEEDING,
      JSON.stringify({ ...was, comps: [...was.comps, ...comps] }),
    )
  }
  return left
}

/** Make a store's tables of versions ahead of opening it with `history`, and owe
 * its live rows as their first versions to maintain(), a page at a time: for a
 * store whose past is written beside them first (./chronicle.ts). A table a
 * later write raises gets its versions from the past, or from the install. */
export let beginVersions = (
  driver: Driver,
  vocab: Vocab,
  history: History,
): void => {
  let left = versioned(driver, vocab, true, history)
  if (left.length) throw new AggregateError(left, 'tables of versions')
}

/**
 * Bind a store to a driver and a vocabulary — a {@link Storage} @yaks/graph
 * can apply bundles to. `base` options (a derived-property registry, a fixed
 * `now` for time phrases) ride every read; a per-call `opts` merges over them.
 */
export let storage = (
  driver: Driver,
  vocab: Vocab,
  base: Opts = {},
): Store => {
  // Binding asks the file nothing: the store is bound on its first use, once
  // it knows how the file lays its words out (./shape.ts).
  let store: Store | undefined
  let at = () => store ??= bound(driver, bindStorage(driver, vocab), base)
  return new Proxy({} as Store, {
    get: (target, k) => {
      if (k != 'reload') return Reflect.get(target, k) ?? Reflect.get(at(), k)
      return (next: Vocab): boolean => {
        let old = bindStorage(driver, vocab)
        let fresh = bindStorage(driver, next)
        if (!relabelsVocab(old, fresh)) {
          bindStorage(driver, vocab)
          return false
        }
        let options = {
          ...base,
          ...base.derived
            ? { derived: derivedIn(base.derived, vocab, next) }
            : {},
          ...base.schemaDerived
            ? { schemaDerived: derivedIn(base.schemaDerived, vocab, next) }
            : {},
          ...base.backed
            ? { backed: backingsIn(base.backed, vocab, next) }
            : {},
        }
        try {
          store = bound(driver, fresh, options)
        } catch (error) {
          bindStorage(driver, vocab)
          throw error
        }
        base = options
        vocab = next
        return true
      }
    },
    has: (target, k) => Reflect.has(target, k) || Reflect.has(at(), k),
    ownKeys: (
      target,
    ) => [...new Set([...Reflect.ownKeys(at()), ...Reflect.ownKeys(target)])],
    getOwnPropertyDescriptor: (target, k) =>
      Reflect.getOwnPropertyDescriptor(target, k) ??
        Reflect.getOwnPropertyDescriptor(at(), k),
  })
}

let bound = (driver: Driver, vocab: Vocab, base: Opts): Store => {
  if (base.history) {
    base = {
      ...base,
      versions: versions(driver, vocab, () => opts()),
      ...base.backed ? { backed: lasting(base.backed) } : {},
    }
  }
  let effective = options(driver, vocab, base)
  if (base.history) keep(driver, vocab, base.history, base.mode)
  // What a store with history adds beside its own schema, run and printed
  // with it.
  let besides = base.history ? historyUnits(vocab, base.history) : []
  let besideTables = besides.flatMap((s) =>
    s.t == 'create table' ? [s.name] : []
  )
  let schemaDerived = base.schemaDerived ?? base.derived
  let printed = () => {
    let own = printedOf(vocab, schemaDerived, !!driver.file)
    return besides.length ? sha256(`${own};${VERSIONED}`) : own
  }
  // Whether this store keeps each entity's archetype pointer in step with
  // its rows: every store does, whatever its vocabulary declares, since every
  // whole read and removal goes by the pointer. A mode's store reads
  // what an entity held then, which no pointer says (./mode.ts).
  let keeping = !base.mode
  // What the connection's open transaction wrote that no pointer says yet
  // (./archetype.ts `ledger`).
  let book = keeping ? ledger(driver) : undefined
  let owing = () => book?.owed() ?? []
  // The texts a saved deletion keeps by address (./trash.ts).
  let pool = pooled(vocab, base.derived)
  // All handles on this connection see the open writer's rows, including a
  // graph's scope reads through the outer store rather than its tx handle.
  let upkeep = maintenance(driver, vocab)
  let migrating = () => !!base.deferred && upkeep.pending()
  let unindexed = Object.assign(() => undefined, {
    pending: { ids: [], matching: () => [] },
  })
  let opts = () => ({
    ...effective(),
    ...migrating() ? { archetypes: unindexed } : {},
    ...!migrating() && book?.owed().length
      ? { archetypes: catalog(driver, () => pendingShapes(driver, book)) }
      : {},
  })
  // Who says what an entity holds where its pointer does not: the open
  // transaction's ledger, or the mode this connection reads (`base.held`).
  let unsettled: Unsettled | undefined = book
    ? {
      wrote: book.wrote,
      held: (rows) => {
        let known = new Map(rows.flatMap(({ eid, id, pointed }) => {
          let tables = book.held(eid, pointed)
          return tables ? [[id, tables] as const] : []
        }))
        let missing = rows.filter((r) => !known.has(r.id)).map((r) => r.id)
        if (missing.length && migrating()) {
          for (let [id, tables] of upkeep.held(missing)) {
            known.set(id, [
              ...tables,
            ])
          }
        }
        return known
      },
    }
    : base.held && {
      // No pointer says what an entity held then.
      wrote: () => true,
      held: (rows, names) => base.held!(rows.map((r) => r.id), names),
    }
  // What an install answers for, as its receipt marks it: the print, and the
  // count and length of what it makes, of what rests on the tables first
  // writes raised (./raise.ts), and of the `strays` beside them.
  let marked = (strays: string[]) => {
    let { made, raised, on } = plan(vocab, schemaDerived, !!driver.file)
    let stand = raisedIn(driver, vocab)
    let answers = [
      ...made,
      ...raised.flatMap((s, i) =>
        on[i].length && on[i].every((c) => stand.has(c)) ? [s.name] : []
      ),
    ]
    return [
      printed(),
      shape(driver, [...answers, ...besideTables, ...strays]),
      ...strays,
    ]
      .join(' ')
  }
  // Everything a component's first write may make (./raise.ts): the store's
  // own schema, what its host keeps beside it over component tables, and,
  // with history, the component's table of versions.
  let makes = () => {
    let own = units(vocab, schemaDerived, !!driver.file, base.over?.(vocab))
    return besides.length ? joining(own, besides) : own
  }
  // Raise the tables of `given` the file lacks, keeping the survey and an
  // install receipt that stood before standing after.
  let raising = (given: Iterable<string>): string[] => {
    let before = surveyed(driver, vocab, schemaDerived)
    let receipt = installation(driver)
    let strays = receipt?.schema.split(' ').slice(2) ?? []
    let current = receipt?.schema == marked(strays)
    let stats = receipt?.statistics
    let had = stats && new Set(analyzable(driver))
    let made = raise(driver, vocab, given, makes())
    raisedSurvey(driver, vocab, schemaDerived, before, made)
    if (!made.length) return made
    // An install receipt that stood before stands after: what a first write
    // makes is no change an install answers for. Its statistics remember the
    // tables made as empty, as they were when an install made them.
    let schema = current ? marked(strays) : receipt?.schema
    if (stats && schema) {
      let fresh = analyzable(driver).filter((t) => !had!.has(t))
      analyzedAt(driver, schema, emptied(stats, fresh))
    } else if (current) meta(driver).set(SCHEMA, schema!)
    return made
  }
  // The bundles a write names, ready to be written: each component one gives
  // a value whose table waits for its first write is raised first, in the
  // write's transaction (./raise.ts); a component one takes away that has no
  // table is left out, since no entity wears it.
  let readied = (bundles: Bundle[]): Bundle[] => {
    let given = new Set<string>(), taken = false
    for (let b of bundles) {
      for (let [name, c] of comps(b)) {
        if (c == null) taken = true
        else given.add(name)
      }
    }
    if (given.size && unraised(driver, vocab).some((c) => given.has(c))) {
      raising(given)
    }
    if (!taken) return bundles
    let missing = new Set(unraised(driver, vocab))
    if (!missing.size) return bundles
    return bundles.map((b) => {
      let gone = comps(b).filter(([n, c]) => c == null && missing.has(n))
      if (!gone.length) return b
      let kept = { ...b }
      for (let [n] of gone) delete kept[n]
      return kept
    })
  }
  let identity = (eids: string[], comps?: string[]) =>
    get(driver, vocab, eids, opts(), comps, unsettled)
  let report = base.report ?? logged
  // Whether this store's vocabulary declares archetypes, so its queries are
  // planned by them and its reads show them. Their descriptors are never
  // numbered: no component of theirs declares a letter.
  let classified = !!vocab.comp('archetype') && keeping
  let memo = memoized(driver, vocab, base.derived, base.memory)
  // A query's rows, from memory while the tables its answer stands on are
  // unwritten (./memo.ts `answer`), in the one snapshot that decides both. A
  // Where a caller's options leave a read's entities as the store's own get
  // reads them, the get to read them through.
  let policies = (o: Opts, within = false): string[] | undefined => {
    let tables = new Set(within ? ['tombstone'] : ['entity', 'tombstone'])
    let scope = o.visibility
    for (
      let query of [scope?.entity, ...Object.values(scope?.components ?? {})]
    ) {
      if (!query) continue
      let names = basis(vocab, ast(query), base.derived, false, within)
      if (!names) return undefined
      for (let name of names) tables.add(name)
    }
    for (let name of Object.keys(scope?.components ?? {})) tables.add(name)
    return [...tables]
  }
  let reading = (o: Opts, fetch = cached): ReadCache => ({
    fetch: (eids, comps) => fetch(eids, comps, false),
    permit: (eids, components, run, graves) => {
      if (!eids.length) return []
      let selected = new Set(eids)
      let queries = [
        o.visibility?.entity,
        ...components.map((c) => o.visibility?.components?.[c]),
      ].filter((q) => !!q)
      let compiled = queries.map((q) => tested(ast(q!), true))
      let tests = compiled.every((t) => !!t) ? compiled as Filter[] : undefined
      let test: Filter | undefined = tests &&
        ((b) => selected.has(b.entity.eid) && tests.every((t) => t(b)))
      let names = queries.flatMap((q) =>
        basis(vocab, ast(q!), base.derived) ?? []
      )
      if (tests && policies(o)) {
        let found = fetch(eids, [...new Set(names)])
        // A deleted entity is judged by its history, which only the store's
        // statement reads (@yaks/sql `ghostly`).
        let history = Object.values(o.backed ?? base.backed ?? {}).some((b) =>
          b.held && b.about
        )
        if (!graves || !found.some(dead) || !history) {
          return found.filter((b) => !dead(b) && test!(b)).map((b) => ({
            eid: b.entity.eid,
          }))
        }
      }
      return memo.answer(
        JSON.stringify(['permit', eids, components, o.visibility, !!graves]),
        () => policies(o),
        run,
        () => ({ query: graves ? undefined : test, membership: true }),
      )
    },
  })
  let known = (o: Opts) =>
    Object.keys(o).every((k) => UNREAD.has(k) || k == 'visibility')
  let virtual = (eids: string[], o: Opts) =>
    Object.values(o.tags ?? {}).some((tag) =>
      eids.some((eid) => idOf(tag, eid) != null)
    )
  let reused = (
    eids: string[],
    comps: string[] | undefined,
    o: Opts,
    run: () => Bundle[],
    pending: string[] = owing(),
  ) => {
    if (!policies(o) || virtual(eids, o)) return run()
    // Registries are fixed per store. A per-call replacement is unknown and
    // bypasses reuse; the remaining effective inputs belong in the key, the
    // long lists of names as their numbers (@yaks/sql `listed`).
    let key = () => {
      let {
        derived: _d,
        backed: _b,
        kept: _k,
        tags: _t,
        extend: _e,
        archetypes: _a,
        absent,
        missingIndexes,
        ...inputs
      } = o
      return keyed([
        'get',
        eids,
        comps,
        inputs,
        pending,
        listed(absent),
        listed(missingIndexes),
      ])!
    }
    return memo.view(key, run, comps)
  }
  let kept = (
    fetch: (eids: string[], comps?: string[]) => Bundle[],
    eids: string[],
    comps?: string[],
    refresh = true,
    pending: string[] = owing(),
  ) => {
    let o = opts()
    let run = () =>
      o.visibility || virtual(eids, o)
        ? fetch(eids, comps)
        : memo.get(fetch, eids, comps, refresh)
    return refresh ? reused(eids, comps, o, run, pending) : run()
  }
  let cached = (eids: string[], comps?: string[], refresh = true) =>
    kept(identity, eids, comps, refresh)
  let viewed = (
    eids: string[],
    comps: string[] | undefined,
    o: Opts,
    fetch = cached,
    pending: string[] = owing(),
    answered = false,
  ) => {
    let effective = { ...opts(), ...o }
    let eligible = known(o)
    // With no policy to apply, an option the statement is the same under
    // leaves an identity read as memory holds it.
    if (!effective.visibility && eligible) return fetch(eids, comps)
    let run = () =>
      get(
        driver,
        vocab,
        eids,
        effective,
        comps,
        unsettled,
        eligible && !base.visibility && !virtual(eids, effective)
          ? reading(effective, fetch)
          : undefined,
        answered,
      )
    return eligible ? reused(eids, comps, effective, run, pending) : run()
  }
  // A get memory can answer alone opens no transaction on a file: a snapshot
  // around it would hold nothing but the look at whether anything moved.
  let recalled = (eids: string[], comps: string[] | undefined, o: Opts) => {
    // Memory never holds a virtual id (`kept`), so only a scope is looked for.
    if (!driver.file || !known(o) || base.visibility || o.visibility) return
    return memo.recall(eids, comps)
  }
  let fetched = (
    o: Opts = {},
    fetch = cached,
    pending: () => string[] = owing,
  ) =>
    Object.keys(o).every((k) =>
        k != 'now' && (UNREAD.has(k) || k == 'visibility')
      )
      ? (eids: string[], comps?: string[], answered?: boolean) =>
        viewed(eids, comps, o, fetch, pending(), answered)
      : undefined
  let tests = new WeakMap<And, Map<boolean, Filter | undefined>>()
  let tested = (query: And, exactIds = false): Filter | undefined => {
    let known = Object.isFrozen(query) ? tests.get(query) : undefined
    if (known?.has(exactIds)) return known.get(exactIds)
    let test: Filter | undefined
    if (basis(vocab, query, base.derived) && local(vocab, query)) {
      try {
        test = filter(query, vocab, { exactIds })
      } catch {
        // SQL decides predicates the local matcher cannot judge.
      }
    }
    if (Object.isFrozen(query)) {
      if (!known) tests.set(query, known = new Map())
      known.set(exactIds, test)
    }
    return test
  }
  // The stored reference a clause compares with the ids it lists, or
  // undefined for any other clause.
  let compares = (c: Clause): Arm | undefined => {
    // A path through a reference, or one read from the far side
    // (`.members_space.member.person=P`), compares no reference of its own.
    if (
      c.kind != 'pred' || c.where || c.op != '=' ||
      !literals(c.value)?.length || c.path.length > 2 ||
      vocab.assoc(c.path[0])
    ) return
    // A name the vocabulary lacks is the compiler's to refuse, in its words.
    let hops: ReturnType<typeof vocab.aim>
    try {
      hops = vocab.aim(c.path.join('.'), bare(c))
    } catch {
      return
    }
    let h = hops[0]
    let prop = h && vocab.prop(h.comp, h.prop)
    if (
      hops.length != 1 || !prop?.ref || prop.computed ||
      base.derived?.[`${h.comp}.${h.prop}`] || vocab.comp(prop.ref)?.computed
    ) return
    return [h.comp, h.prop]
  }
  // The integer ids a read's reference operands name, looked up once. Under
  // a visibility only those the scope admits resolve. Without one, a list is
  // resolved here too: the read of what points at the deleted (@yaks/graph
  // `pointing`) names the same deleted eids in an arm for every reference
  // property, and each arm looking the whole list up in the entity table
  // again read 102,519 rows to find nothing for 500 deleted refusals (bug
  // 1e89a330).
  let resolved = (query: And, o: Opts): BindOpts['references'] => {
    let operands = new Set<string>()
    // A backlink read's target is named again in every reference column's
    // term, so even one is worth its lookup here (@yaks/sql `referrers`).
    let backlink = false
    let visit = (c: Clause): void => {
      if (c.kind == 'and' || c.kind == 'or') return c.clauses.forEach(visit)
      if (c.kind == 'refs' && c.op == '=' && c.value) {
        backlink = true
        operands.add(c.value)
        return
      }
      if (!compares(c)) return
      for (let eid of literals((c as Pred).value)!) operands.add(eid)
    }
    visit(query)
    if (!operands.size) return undefined
    let eids = [...operands]
    if (!o.visibility?.entity) {
      if (eids.length < 2 && !backlink) return undefined
      // Only a list whose every eid has a row: one that names none is left to
      // the statement, which compares the eid as written.
      let ids = spines(driver, eids)
      if (!eids.every((eid) => ids.has(eid))) return undefined
      return Object.fromEntries(eids.map((eid) => [eid, ids.get(eid)!.id]))
    }
    // A deleted entity the scope sees is admitted too, so its history is
    // asked by its id (@yaks/sql `ghostly`).
    let allowed = reading(o).permit(
      eids,
      [],
      () =>
        driver.query(
          admitted(
            eids,
            sourceScreen(readingVocab(driver, vocab), {
              ...opts(),
              ...o,
              graves: true,
            }),
          ),
        ),
      true,
    )
    let ids = spines(driver, allowed.map((r) => String(r.eid)))
    return Object.fromEntries(
      eids.map((eid) => [eid, ids.get(eid)?.id ?? null]),
    )
  }
  let asked = (query: And, o: Opts = {}): Row[] => {
    let catalogued = keeping
    let owing = catalogued && !!book?.owed().length
    // A read asking for graves is the statement's: it alone judges the
    // deleted (@yaks/sql `ghostly`).
    if (
      o.visibility && !owing && !o.graves && simple(vocab, query) &&
      !Object.keys(o.visibility.components ?? {}).length &&
      (!o.visibility.entity || local(vocab, ast(o.visibility.entity))) &&
      policies(o) && basis(vocab, query, base.derived, catalogued)
    ) {
      let { visibility: _visibility, ...plain } = o
      let raw = asked(query, plain)
      let permitted = new Set(
        reading(o).permit(raw.map((r) => String(r.eid)), [], () => []).map((
          r,
        ) => String(r.eid)),
      )
      return raw.filter((r) => permitted.has(String(r.eid)))
    }
    // What a caller's options change of the statement: its order of pages; a
    // `now` matters only to time phrases, which are read every time.
    let unread = Object.keys(o).some((k) => !UNREAD.has(k) && k != 'visibility')
    let tables: string[] | undefined
    let dependencies = () => {
      tables = basis(vocab, query, base.derived, catalogued)
      if (o.visibility) {
        let scoped = policies(o, !!tables && !tables.includes('entity'))
        tables = tables && scoped
          ? [...new Set([...tables, ...scoped])]
          : undefined
      }
      return tables
    }
    let key = JSON.stringify([
      query,
      !!o.storageOrder,
      !!o.unordered,
      o.visibility,
    ])
    let prove = () => {
      // A retained proof reads the same query and policy even if a caller
      // later edits the AST or visibility object it handed this read.
      let [query, , , visibility] = JSON.parse(key) as [
        And,
        boolean,
        boolean,
        Opts['visibility'],
      ]
      let o = { visibility }
      let standing: And | Filter | undefined = query
      let strict: string[] | undefined
      let shape: Filter | undefined
      let identities = (c: Clause): boolean =>
        c.kind == 'and' || c.kind == 'or'
          ? c.clauses.every(identities)
          : c.kind == 'pred' && !c.where || c.kind == 'every'
      let fixed = (c: Clause): boolean => {
        if (c.kind == 'and' || c.kind == 'or') return c.clauses.every(fixed)
        if (c.kind != 'pred') return true
        let leaf = vocab.aim(c.path.join('.'), bare(c)).at(-1)
        return !leaf || vocab.prop(leaf.comp, leaf.prop)?.category != 'ref' ||
          !c.not && c.op == '=' && !!literals(c.value)?.length
      }
      if (o.visibility) {
        let policy = o.visibility.entity
        let proof = basis(vocab, query, base.derived) && rooted(vocab, query)
        // Aspect policies can change what a predicate reads. A whole-entity
        // policy instead composes with an ordinary local membership test.
        if (
          !Object.keys(o.visibility.components ?? {}).length &&
          (local(vocab, query) || !!proof) &&
          (!policy || local(vocab, ast(policy)))
        ) {
          let ordinary = tested(query) ?? (proof ? proof.test : undefined)
          if (ordinary && !fixed(query)) ordinary = undefined
          let allowed = policy && tested(ast(policy), true)
          standing = ordinary && (!policy || allowed)
            ? (b) => ordinary(b) && (!allowed || allowed(b))
            : undefined
          if (standing && proof) shape = proof.shape
          // A reference's target can become hidden without its source changing.
          // Local source predicates cannot prove that policy change irrelevant.
          if (!simple(vocab, query)) {
            let scope = policies(o, !!tables && !tables.includes('entity'))
            strict = scope && [
              ...new Set([
                ...scope,
                ...proof ? proof.strict : [],
              ]),
            ]
          }
        } else standing = undefined
      }
      return {
        query: standing,
        membership: identities(query) && local(vocab, query),
        strict,
        shape,
      }
    }
    return unit(driver, () =>
      memo.answer(
        key,
        owing || unread ? undefined : dependencies,
        () => {
          let all = { ...opts(), ...o }
          let references = resolved(query, o)
          // A mode's rows and the deleted are not what the live indexes hold.
          let near = references && !base.mode && !all.graves &&
              !all.extend?.some((e) => e.compile.pred)
            ? narrowed(driver, vocab, query, references, all, compares)
            : undefined
          return rows(driver, vocab, near?.query ?? query, {
            ...all,
            references: near?.references ?? references ?? o.references,
          })
        },
        prove,
      ), 'read')
  }
  let holding = (eids: string[]) => {
    if (!base.held) return heldBy(driver, eids, book, mend)
    let ids = [...spines(driver, eids).values()].map((r) => r.id)
    return [...new Set([...base.held(ids, tables(vocab)).values()].flat())]
  }
  let graves = burying(driver, vocab)
  let tx: Tx = {
    read: (query, signalled, comps) => {
      let o = asking(signalled)
      return metered(() =>
        read(
          driver,
          vocab,
          query,
          { ...opts(), ...o },
          comps,
          (q) => asked(q, o),
          fetched(o),
          unsettled,
        ), { what: named(query) })
    },
    get: identity,
    // The cascade reads the file as this snapshot's reads do (./reader.ts):
    // a property read as derived has no column there to point back through.
    doom: (eids) => {
      let o = opts()
      return doom(driver, vocab, eids, {
        absent: o.absent,
        lacking: Object.keys(o.derived ?? {}),
        unindexed: o.missingIndexes,
      })
    },
    // A rule reads the file as this snapshot's reads do: a word no write
    // has raised a table for, or a property derived from one, reads as worn
    // by nobody (./raise.ts).
    bindings: (matches, bundles, covers) =>
      bindings(driver, vocab, matches, bundles, covers, opts()),
    patch: (given) => {
      let bundles = readied(given)
      return made(memo.patch(
        bundles,
        (known) =>
          patch(
            driver,
            vocab,
            bundles,
            base.number,
            undefined,
            known,
            undefined,
            undefined,
            base.names,
          ),
      ))
    },
    remove: (entities) => {
      let at = new Date().toISOString()
      memo.removes(
        entities.map((e) => e.eid),
        at,
        () =>
          remove(
            driver,
            vocab,
            entities,
            holding(entities.map((e) => e.eid)),
            at,
          ),
      )
    },
    // Bookkeeping leaves whole: rows, identity and all (./write.ts `erase`).
    discard: (entities) => {
      let eids = entities.map((e) => e.eid)
      memo.writes(() => erase(driver, entities, holding(eids)), () => eids)
    },
    revive: (eids) => memo.writes(() => revive(driver, eids), () => eids),
    prune: (eids) => memo.writes(() => prune(driver, vocab, eids), () => eids),
    buried: (before, page) => graves(before, page),
  }
  // An entity met with no archetype to go by is a failure: every door
  // classifies what it wrote before its unit closes. It is reported, and
  // repaired by classifying it from the rows it holds, the one place a table
  // is asked what it holds (./archetype.ts `classify`).
  // One wording, so it is one bug wherever it is told; the entities ride
  // beside it.
  let lost = (eids: string[]) =>
    report(Object.assign(
      new Error(
        'entities had no archetype, and were classified from the rows held',
      ),
      { name: 'Unpointed', eids: eids.slice(0, 8) },
    ))
  let mend = (eids: string[]) => {
    if (!migrating()) lost(eids)
    memo.writes(
      () => unit(driver, () => classify(driver, eids)),
      () => eids,
      true,
    )
  }
  // A read, and once more after the repair where it met such an entity. A
  // store that cannot write (a mode's) only reports.
  let mending = <R>(read: () => R): R => {
    try {
      return read()
    } catch (e) {
      if (!(e instanceof Unpointed) || !keeping) throw e
      mend(e.eids)
      return read()
    }
  }
  // Every unit keeps every pointer in step, whichever door wrote:
  // @yaks/graph's tracker, a hook writing through a detached transaction, a
  // script patching through `tx`. The connection's ledger hears each row that
  // came or went and each pointer written (./archetype.ts `ledger`); what it
  // still owes when the body returns is classified in the same unit, each
  // entity from its pointer and what the ledger heard, so no table is read.
  // Through the graph that is nothing, since its tracker points every entity
  // it moved, so its writes gain no read. Removal clears the tables its
  // entities hold (`heldBy`); the dead no pointer has been written for since
  // are pointed at the tombstone set (`entomb`), which reads nothing.
  //
  // A unit opened inside another (a graph applied in a caller's transaction)
  // shares the ledger, which follows the connection's savepoints: it reads
  // and removes what an entity holds rather than what its pointer said before
  // the outer one began, and settles whatever the transaction owes so far.
  let tracked = (book: Ledger): { tx: Tx; settle: () => void } => {
    let l = book
    // A birth is minted in the class its shape last finished in, and its
    // pointer is written again only where it finishes elsewhere.
    let remembered = births(driver)
    let born = {
      ...remembered,
      born: (eid: string, tables: string[], id?: number) => {
        remembered.born(eid, tables, id)
        l.born(eid)
      },
    }
    let owed = l.owed
    // An entity whose rows moved in this transaction is read from what it
    // holds; every other one as its pointer says, or from memory.
    let getting = (
      eids: string[],
      comps?: string[],
      refresh = true,
    ): Bundle[] => {
      let pending = owed()
      let moving = new Set(pending)
      let moved = eids.filter((eid) => moving.has(eid))
      if (!moved.length) return cached(eids, comps, refresh)
      let rest = eids.filter((eid) => !moving.has(eid))
      let at = new Map(
        [
          ...kept(
            (ids, names) => get(driver, vocab, ids, opts(), names, unsettled),
            moved,
            comps,
            refresh,
            pending,
          ),
          ...rest.length ? cached(rest, comps, refresh) : [],
        ].map((b) => [b.entity.eid, b]),
      )
      return eids.flatMap((eid) => at.get(eid) ?? [])
    }
    let settle = () => {
      let dead = l.buried()
      // A birth minted in the class it finished in owes no pointer, and
      // nothing is asked of the file for it.
      let owed = l.owed().filter((eid) => {
        let held = l.held(eid, null)
        if (!held || !remembered.settled(eid, held)) return true
        if (classified) memo.pointed(eid, setOf(driver, held).eid)
        l.pointed(eid)
        return false
      })
      if (!dead.length && !owed.length) return
      let unknown: string[] = []
      memo.writes(
        () => {
          let buried = entomb(driver, dead)
          let sorted = classify(driver, owed, (eid, pointed) => {
            let held = l.held(eid, pointed)
            if (!held) unknown.push(eid)
            return held
          }, remembered.finished)
          return buried || sorted
        },
        // A pointer is part of what a read gives only where the store shows
        // archetypes: elsewhere what memory holds of these entities stands.
        () => classified ? [...dead, ...owed] : [],
        // A class first worn mints its descriptor (./archetype.ts), an
        // entity the write does not name; one a store shows no reader of.
        (minted) => classified && minted,
      )
      if (unknown.length && !migrating()) lost(unknown)
      for (let eid of [...dead, ...owed]) l.pointed(eid)
    }
    return {
      tx: {
        ...tx,
        get: (eids, comps) => mending(() => getting(eids, comps)),
        // Queries overlay the shapes the open writer knows on its catalog;
        // no intermediate classification is persisted to answer a read.
        read: (query, signalled, comps) => {
          if (!owed().length) {
            return mending(() => tx.read(query, signalled, comps))
          }
          let o = asking(signalled)
          let archetypes = migrating()
            ? unindexed
            : catalog(driver, pendingShapes(driver, book))
          let bound = { ...opts(), ...o, archetypes }
          return metered(
            () =>
              mending(() =>
                read(
                  driver,
                  vocab,
                  query,
                  bound,
                  comps,
                  (q) => rows(driver, vocab, q, bound),
                  fetched(o, getting, owed),
                  unsettled,
                )
              ),
            { what: named(query) },
          )
        },
        patch: (given) => {
          let bundles = readied(given)
          let minted = made(memo.patch(
            bundles,
            (known) =>
              patch(
                driver,
                vocab,
                bundles,
                base.number,
                l.moved,
                known,
                born,
                unsettled,
                base.names,
              ),
          ))
          for (let b of bundles) {
            if (b.entity.archetype !== undefined) l.pointed(b.entity.eid)
          }
          return minted
        },
        prune: (eids) => {
          settle()
          tx.prune(eids)
        },
        remove: (entities) => {
          let eids = entities.map((e) => e.eid)
          let at = new Date().toISOString()
          memo.removes(
            eids,
            at,
            () =>
              remove(
                driver,
                vocab,
                entities,
                heldBy(driver, eids, l, mend),
                at,
              ),
          )
          for (let eid of eids) l.removed(eid)
        },
        // Erased, an entity leaves nothing to point: the ledger forgets it.
        discard: (entities) => {
          let eids = entities.map((e) => e.eid)
          memo.writes(
            () => erase(driver, entities, heldBy(driver, eids, l, mend)),
            () => eids,
          )
          for (let eid of eids) l.pointed(eid)
        },
        revive: (eids) =>
          memo.writes(() => revive(driver, eids, l.moved), () => eids),
      },
      settle,
    }
  }
  // A file store is brought to its schema by its host as it opens
  // (./follow.ts), never by an operation.
  // In-memory stores are private scratch values and may prepare themselves.
  let ready = false
  let prepare = () => base.deferred ? upkeep.prepare() : backfill(driver)
  // A store numbering by series moves a spine that keeps a number unique on
  // its own (./ddl.ts `respine`), before the indexes on it are raised. The
  // move writes only the numbered rows, once each, and no reference to them
  // is checked, so a Durable Object's directory of 43,000 moves in its
  // install. A file's spine is moved by its host's migration.
  let respining = () => !!base.number && !driver.file && sole(driver)
  // Counts eager are made by install; lazy ones by the first count asked, but
  // where they stand, install mends what keeps them, as a new print
  // (`POPULATION_VERSION`) owes.
  let counted = () => {
    if (!classified || base.counts != 'eager' && !torn(driver)) return
    unit(driver, () => population(driver))
  }
  let install = (beside: Stmt[] = []): Error[] => {
    storeAs(driver, vocab)
    let left: Error[] = []
    let mark = marked
    let print = printed()
    let receipt: ReturnType<typeof installation>
    let matches = () => {
      receipt = installation(driver)
      let was = receipt?.schema
      return was == mark(was?.split(' ').slice(2) ?? []) && !respining()
    }
    // The fast path only reads. A changed file is inspected again *after*
    // taking its write lock, and tables, growth and indexes commit together.
    let unchanged = matches()
    if (!unchanged) {
      let clean = false
      let seal = () => {
        epoch(driver)
        recorded(driver)
        if (keeping) prepare()
        receipt = {
          schema: mark(
            componentTables(
              driver,
              plan(vocab, schemaDerived, !!driver.file).made,
            ),
          ),
          statistics: receipt?.statistics,
        }
        meta(driver).set(SCHEMA, receipt.schema)
      }
      let make = () =>
        unit(driver, () => {
          if (matches()) return
          // Retired first: a component may take a name an index held.
          for (let stmt of base.partial ? [] : retired(driver, vocab)) {
            driver.query(stmt)
          }
          // A component's own objects wait for its first write (./raise.ts).
          let tables = holds(
            driver,
            vocab,
            retabled(driver, vocab, schemaDerived),
          )
          erect(driver, tables)
          let after = (comp: string) =>
            [...tables, ...indexed(vocab, true), ...beside].filter((s) =>
              (s.t == 'create index' || s.t == 'create trigger') && s.on == comp
            )
          let kept = new Set<string>()
          let unfit = fit(driver, vocab, (comp, r) => {
            let owes = reshape(driver, comp, r, after(comp), base.sizes)
            if (owes) kept.add(comp)
            return owes
          })
          // A table rebuilt here was dropped, and its triggers with it.
          erect(driver, tables.filter((s) => s.t == 'create trigger'))
          forgo(driver, kept)
          left = [
            ...unfit,
            ...respining() ? respine(driver) : [],
            ...build(
              driver,
              holds(driver, vocab, built(driver, vocab)),
              base.sizes,
              base.deferred,
            ),
            ...besides.length
              ? versioned(driver, vocab, !!base.paced, base.history)
              : [],
          ]
          left.forEach(report)
          clean = !left.length
          // Memory templates keep schema, never a store's lineage identity.
          if (driver.file && clean) seal()
        })
      // Tables are rebuilt with foreign keys on. A rebuilt table is a
      // component's: it references `entity` and nothing references it, so
      // dropping it checks nothing and each row put back finds its entity.
      // The pragma is never set here: SQLite ignores it inside a transaction,
      // and workerd holds one open from a turn's first write, so an `on` after
      // the rebuild could leave a Durable Object without its keys.
      // Templates are only for fresh in-memory files; file installs always
      // inspect their standing schema under BEGIN IMMEDIATE.
      let fresh = !installed(driver) &&
        !anyStanding(driver, vocab)
      fresh && driver.template ? driver.template(print, make) : make()
      if (!driver.file) {
        unit(driver, () => {
          epoch(driver)
          recorded(driver)
          if (keeping) prepare()
          if (fresh || clean) {
            receipt = {
              schema: mark(
                componentTables(
                  driver,
                  plan(vocab, schemaDerived, !!driver.file).made,
                ),
              ),
              statistics: receipt?.statistics,
            }
            meta(driver).set(SCHEMA, receipt.schema)
          }
        })
      }
    }
    counted()
    let owe = () => {
      let statistics = analyzed(driver, receipt?.statistics, unchanged)
      if (statistics && receipt) analyzedAt(driver, receipt.schema, statistics)
    }
    // A file asks what it owes without the write lock, and takes it only when
    // there is a receipt to write and nobody holds it: beside another
    // connection's writer the open goes on without waiting, and the next open
    // finds the same debt from the file (./owe.ts).
    let owing = () => analyzed(driver, receipt?.statistics, unchanged)
    if (driver.statistics && !driver.file) unit(driver, owe)
    else if (driver.statistics && unit(driver, owing, 'read')) {
      try {
        unwaiting(driver, () => unit(driver, owe))
      } catch (e) {
        if (!busy(e)) throw e
      }
    }
    ready = true
    return left
  }
  let ensure = () => {
    if (driver.file || ready) return
    if (base.schemaReady?.()) ready = true
    else install()
  }
  // What a write minted: on a branch, each pointed as main sees it.
  let made = base.mode && 'branch' in base.mode
    ? (minted: Entity[]) => (unborn(driver, minted.map((e) => e.eid)), minted)
    : (minted: Entity[]) => minted
  // A store with history has branches; a mode's store is a branch's,
  // or reads the past.
  let branches = base.history && base.history.branches !== false && !base.mode
    ? branching(driver, vocab, base.history, opts)
    : undefined
  return {
    ...branches ? { branches } : {},
    statements: keeping
      ? Object.assign(statements(driver), {
        archetypes: true,
        versions: base.versions,
        kept: base.kept,
      })
      : base.mode
      ? {
        ...statements(driver),
        archetypes: false,
        versions: base.versions,
        kept: base.kept,
        // A mode's driver is bound to another mode under the store
        // (./mode.ts).
        get mode() {
          return base.mode
        },
      }
      : statements(driver),
    size: () => bytesOf(driver),
    checks: diagnostics(driver),
    writes: writeLog(driver),
    migrations: migrations(driver),
    maintain: upkeep.work,
    // A component's own token is its table's: one this vocabulary keeps no
    // table for answers the whole store's.
    revision: (comp?: string) =>
      revision(
        driver,
        'data',
        comp != null && tables(vocab).includes(comp) ? comp : undefined,
      ),
    newest: (comp: string) => newest(driver, vocab, comp),
    ...driver.watch
      ? {
        watch: (comp: string, heard: () => void) =>
          watch(driver, vocab, comp, heard),
      }
      : {},
    worn: worn(vocab, base.derived),
    // A caller replaying these statements over a standing file must add new
    // columns before creating their indexes. `schema()` alone describes a
    // fresh file; it cannot see what a standing table still lacks.
    ddl: () => [
      ...tabled(vocab, schemaDerived, !!driver.file),
      ...grown(vocab, standing(driver, vocab)),
      ...indexed(vocab, true),
    ],
    grown: () => grown(vocab, standing(driver, vocab)),
    print: printed,
    install,
    raise: (comps = tables(vocab)) => {
      ensure()
      return unit(driver, () => raising(comps))
    },
    analyze: (tables = Infinity) => {
      if (driver.statistics) daily(driver, [statistics], Date.now())
      let left = installation(driver)?.statistics?.owed?.length ?? 0
      for (let n = 0; n < tables && left; n++) left = analyze(driver) ?? 0
      return left
    },
    read: (query, o, comps) => {
      ensure()
      return metered(
        () =>
          mending(() => unit(driver, () => tx.read(query, o, comps), 'read')),
        { what: named(query) },
      )
    },
    rows: (query, signalled) => {
      ensure()
      let o = asking(signalled)
      let parsed = ast(query)
      if (
        classified && !owing().length && base.counts != 'eager' &&
        cardinality(parsed, vocab, { ...opts(), ...o })
      ) {
        unit(driver, () => population(driver))
      }
      return metered(() => mending(() => asked(parsed, o)), {
        what: named(query),
      })
    },
    screen: (query, o) => {
      ensure()
      return screened(driver, vocab, query, { ...opts(), ...asking(o) })
    },
    buried: (before, page) => {
      ensure()
      return unit(driver, () => graves(before, page), 'read')
    },
    get file() {
      return located(driver)
    },
    measure: (signal) => measure(driver, signal),
    get: (eids, comps, o) => {
      if (!eids.length) return []
      ensure()
      return metered(
        () =>
          recalled(eids, comps, asking(o) ?? {}) ??
            mending(() =>
              unit(driver, () => viewed(eids, comps, asking(o) ?? {}), 'read')
            ),
        { what: gotten(eids) },
      )
    },
    purgeHistory: (eids) =>
      unit(driver, () => purgeHistory(driver, vocab, eids, opts())),
    retained: (values) => unit(driver, () => retained(driver, values), 'read'),
    purgeTrash: (id) =>
      unit(driver, () => {
        purgeSaved(driver, id)
      }),
    trash: (eids, page) =>
      unit(
        driver,
        () => trashed(driver, vocab, opts(), eids, page),
        'read',
      ),
    tx: <R>(
      body: (tx: Tx) => R,
      { wait }: { admission?: boolean; wait?: boolean } = {},
    ): R | Promise<Awaited<R>> =>
      exclusive(driver, () => {
        if (base.mode && 'at' in base.mode) {
          throw new Refused(
            `as of transaction ${base.mode.at} the graph is read only`,
          )
        }
        ensure()
        let run = (begun: () => void) =>
          unit(
            driver,
            (): R => {
              begun()
              return within(driver, (clock) => {
                let cached = (t: Tx): Tx => ({
                  ...t,
                  get: (eids, comps) => kept(t.get, eids, comps),
                  ...base.history ? { clock } : {},
                })
                let batch: string | undefined
                let retaining = (t: Tx): Tx =>
                  preserving(t, vocab, (id, at, rows) => {
                    batch = id
                    for (let stmt of retainSql(id, at, rows, pool)) {
                      driver.query(stmt)
                    }
                  })
                if (!book) return body(retaining(cached(tx)))
                let { tx: t, settle } = tracked(book)
                let tracing = context()
                // An async body settles what it owes before the unit closes, as the
                // unit waits for it (./unit.ts).
                return after(
                  body(retaining(base.history ? { ...t, clock } : t)),
                  (out) => {
                    let closing = base.history && batch && ticked(driver)
                    if (closing) linked(driver, vocab, opts(), batch!, closing)
                    if (tracing) scope(tracing, settle)
                    else settle()
                    return out
                  },
                ) as R
              })
            },
            'write',
            { wait: false, report },
          )
        return wait === false
          ? run(() => {})
          : enter(run, (ms) => sleep(ms, undefined, base.clock)) as
            | R
            | Promise<Awaited<R>>
      }),
  }
}

export * from './migration.ts'
export {
  add,
  follow,
  forget,
  grow,
  lacking,
  type Named,
  printFor,
  printOf,
  type Seat,
  shed,
  unseat,
} from './follow.ts'

export { doom } from './doom.ts'
export {
  branch,
  branching,
  branchOf,
  seeding,
  shedding,
  Unseeded,
} from './branches.ts'
export { moded } from './mode.ts'
export { chronicle, type Past, type Span } from './chronicle.ts'
export { versions } from './lent.ts'
export { SHEDDING, shedPage } from './history-shapes.ts'
