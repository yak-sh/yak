// The store's own key/value: the few facts a store keeps about itself rather
// than about the entities in it — the sync epoch a returning client checks its
// cursor against, a sweep's high-water mark, the marker recording that a
// one-shot repair has already run, the plugins its data requires.
//
// It sits beside the graph on purpose. A row here has no entity id and no
// component, so nothing that walks the vocabulary can carry it: not a read, not
// a bundle, not a client cache. An application that needs a durable scalar and
// does not want clients to read it writes it here instead of inventing a
// component for it.
//
// The table is `server_meta` (ddl.ts {@link META}), created by `schema()` with
// the rest of the spine, so a store that has installed already has it.

import {
  col,
  type Driver,
  effect,
  gt,
  lit,
  revision,
  select,
  table,
  val,
} from '@yaks/sql/core'
import { type Held as Bounded, held as bounded } from '@yaks/sql/held'
import { keyed } from './beside.ts'
import { META } from './layout.ts'

/** Read, write, clear — the whole interface. Values are text; an application
 * that wants a number or a timestamp formats it itself, the way it will parse
 * it back. */
export type Meta = {
  get: (k: string) => string | undefined
  set: (k: string, v: string) => void
  del: (k: string) => void
}

let rows = (driver: Driver) => keyed(driver, META)

/** How many characters of keys and values a connection holds. The facts asked
 * for before every read are short; a host may also keep long values here (an
 * Operator's tool lists are 400,000 characters a conversation), and those are
 * read from the table each time. */
let HOLDS = 256 * 1024

/** Bind the key/value interface to a driver. A value read is held by the
 * driver's connection, up to `HOLDS`, until something it cannot vouch for
 * moves the table's data (@yaks/sql `revision`: another statement writing it,
 * a rollback, DDL, another connection's commit); a write through here keeps
 * what is held current instead, so one store's bookkeeping does not send every
 * other key back to SQLite. */
export let meta = (driver: Driver): Meta & {
  setAll: (values: Record<string, string>) => void
  /** Each key and value under a prefix, in key order. */
  under: (prefix: string) => [string, string][]
} => ({
  under: (prefix) => rows(driver).under(prefix),
  get: (k) => {
    let { values } = holding(driver)
    let found = values.get(k)
    if (!found) values.set(k, found = { value: read(driver, k) })
    return found.value
  },
  set: (k, v) => {
    let kept = keeping(driver, () => rows(driver).set(k, v))
    if (kept) changed(kept, k, v)
  },
  setAll: (values) => {
    let entries = Object.entries(values)
    if (!entries.length) return
    let kept = keeping(driver, () => rows(driver).setAll(entries))
    if (kept) { for (let [k, v] of entries) changed(kept, k, v) }
  },
  del: (k) => {
    let kept = keeping(driver, () => rows(driver).del(k))
    if (kept) changed(kept, k)
  },
})

/** The key the spine counts every eid the file gains under (ddl.ts). */
export const ADDED = 'eids_added'

/** How many eids the file has ever gained: a row on the spine, or an eid one
 * moved to, whoever wrote it. It only grows, so two reads that agree say no
 * eid arrived between them. Read past what is held: a trigger moves it, and
 * no statement a connection sees names it. */
export let added = (driver: Driver): number => Number(read(driver, ADDED) ?? 0)

// How many eids a page of the spine reads.
let PAGE = 2000

/** Every eid on the spine, read a page at a time as it is walked, so a reader
 * that keeps none holds one page however many there are. Walk it without
 * waiting between eids: a write made meanwhile may or may not be in it. */
export let eids = function* (driver: Driver): Generator<string> {
  for (let after = 0;;) {
    let page = driver.query(select({
      cols: [col('id'), col('eid')],
      from: table('entity'),
      where: gt(col('id'), val(after)),
      order: [col('id')],
      limit: lit(PAGE),
    }))
    for (let r of page) yield String(r.eid)
    if (page.length < PAGE) return
    after = Number(page[page.length - 1].id)
  }
}

/** The key/value table alone, for a host that keeps its own facts before its
 * store is installed. */
export let raiseMeta = (driver: Driver): void => rows(driver).raise()

/** One key's value as the table holds it now, read past what is held. */
export let read = (driver: Driver, k: string): string | undefined =>
  rows(driver).get(k) ?? undefined

// What each connection holds of the table, and the data revision it holds
// it at.
type Held = {
  at: number
  /** each key read, with no value for one the table lacks */
  values: Bounded<{ value?: string }>
  /** each prefix read, its keys and values in key order */
  ranges: Map<string, [string, string][]>
}
let held = new WeakMap<object, Held>()
let holding = (driver: Driver): Held => {
  let at = revision(driver, 'data', META), on = driver.connection ?? driver
  let kept = held.get(on)
  if (kept?.at !== at) {
    held.set(
      on,
      kept = {
        at,
        values: bounded(HOLDS, ({ value }) => value?.length ?? 0),
        ranges: new Map(),
      },
    )
  }
  return kept
}

/** Every key starting `prefix`, with its value, in key order: one range read
 * of the table, held as a key's value is. */
export let under = (driver: Driver, prefix: string): [string, string][] => {
  let { ranges } = holding(driver)
  let found = ranges.get(prefix)
  if (!found) ranges.set(prefix, found = rows(driver).under(prefix))
  return found
}

// A write by a connection that alone owns its file moves only the key it
// names: what was held just before it stays true after. A file's other
// connections are asked for at every revision outside a transaction, so
// there a write lets go of what is held instead.
let keeping = (
  driver: Driver,
  write: () => void,
): Held | undefined => {
  let kept = driver.file ? undefined : held.get(driver.connection ?? driver)
  let current = !!kept && kept.at === revision(driver, 'data', META)
  write()
  if (!kept || !current) return
  kept.at = revision(driver, 'data', META)
  return kept
}

let changed = (kept: Held, key: string, value?: string) => {
  kept.values.set(key, { value })
  for (let prefix of kept.ranges.keys()) {
    if (key.startsWith(prefix)) kept.ranges.delete(prefix)
  }
}

/** The key the epoch is kept under. */
export let EPOCH = 'epoch'

/** The key the fingerprint of the installed schema is kept under (mod.ts
 * `install`). */
export let SCHEMA = 'schema'

/** What a full-analysis engine's planner statistics stand at (./ddl.ts
 * `analyzed`): the stored bytes growth is measured from, the tables that held
 * at most one row when last looked at (no SQLite statistics row is taken of
 * them, ./ddl.ts `analyzing`), and the tables owed an analysis, in the order
 * they are worked off, and how far the count of the first has got where it is
 * counted (./ddl.ts `counted`). A receipt kept with a `few` list is from
 * before each decision read those off the statistics, and is written anew. */
export type Statistics = {
  bytes: number
  empty: string[]
  owed?: string[]
  counting?: Counting
}

/** How far a table's count has got: the rows read, and the last rowid read
 * (none before the first window). */
export type Counting = { table: string; rows: number; after?: number }

/** The fingerprint of the schema this file last had installed, or undefined
 * for a file no install has finished in — one that may not have this table
 * yet. */
export let installed = (driver: Driver): string | undefined =>
  installation(driver)?.schema

/** The schema and its analysis receipt share the installation's existing
 * metadata read. File stores keep their plain stamp; full analysis records
 * stored bytes after a successful pass so another incarnation can skip it. */
export let installation = (
  driver: Driver,
): { schema: string; statistics?: Statistics } | undefined => {
  let value = kept(driver, SCHEMA)
  if (value == null) return
  let [schema, statistics] = value.split('\n')
  return {
    schema,
    statistics: statistics == null ? undefined : JSON.parse(statistics),
  }
}

/** Keep an analysis receipt without changing the public schema fingerprint. */
export let analyzedAt = (
  driver: Driver,
  schema: string,
  statistics: Statistics,
): void => meta(driver).set(SCHEMA, `${schema}\n${JSON.stringify(statistics)}`)

/** The prefix of the key a file records each composed schema's print under
 * (./follow.ts): `schema:<print>`, its value when it was recorded. */
export let PRINTED = 'schema:'

/** Whether this file has recorded the composed schema `print` names. */
export let printed = (driver: Driver, print: string): boolean =>
  kept(driver, PRINTED + print) != null

/** Every composed schema's print this file has recorded: one range read of
 * `server_meta`. */
export let prints = (driver: Driver): string[] =>
  under(driver, PRINTED).map(([k]) => k.slice(PRINTED.length))

/** The prefix of the key a file records each survey of a store's schema under
 * (./survey.ts): `surveyed:<print>`, the store's print. */
export let SURVEYED = 'surveyed:'

/** The survey this file recorded of the store schema `print` names, as it
 * was recorded. */
export let surveyedAt = (driver: Driver, print: string): string | undefined =>
  kept(driver, SURVEYED + print)

/** The prefix of the key a store records each plugin its data requires under:
 * `required:<plugin>`, its value when it was recorded. A host that does not
 * compose every one refuses to open the store (@yaks/host `meet`). A plugin
 * removed on purpose drops its row:
 * `delete from server_meta where k = 'required:@yaks/journal'`. */
export let REQUIRED = 'required:'

/** The plugins this store's data requires: one range read of `server_meta`,
 * and none where the table is not there yet. */
export let requirements = (driver: Driver): string[] =>
  driver.query({ t: 'pragma', name: 'table_info', arg: META }).length
    ? under(driver, REQUIRED).map(([k]) => k.slice(REQUIRED.length))
    : []

/** Record that this store's data requires each of `plugins`, from now on. A
 * plugin it already requires keeps the time it was first recorded. */
export let requires = (driver: Driver, plugins: readonly string[]): void => {
  if (!plugins.length) return
  let at = new Date().toISOString()
  effect(driver, {
    t: 'insert',
    or: 'ignore',
    into: META,
    cols: ['k', 'v'],
    rows: plugins.map((p) => [val(REQUIRED + p), val(at)]),
  })
}

// A key's value, read without assuming the table is there yet. The table is
// asked after by name (`table_info`, empty for one that is not there) rather
// than found in the whole catalogue, which a store reads on every wake.
// The drivers whose file has the table: once it has, it keeps it.
let standing = new WeakSet<Driver>()
let kept = (driver: Driver, k: string): string | undefined => {
  if (!standing.has(driver)) {
    if (!driver.query({ t: 'pragma', name: 'table_info', arg: META }).length) {
      return
    }
    standing.add(driver)
  }
  return meta(driver).get(k)
}

/** The key the component tables the file holds are kept under, as their
 * names: what its install found, and each a write raised since (./raise.ts),
 * so a reader knows which tables a store holds from one row rather than a
 * look at its schema. */
export let TABLES = 'tables'

/** The component tables the file holds, as its install and its writes
 * recorded them; undefined for a file no install of this code recorded. */
export let tablesAt = (driver: Driver): string[] | undefined => {
  let v = kept(driver, TABLES)
  return v == null ? undefined : v ? v.split(' ') : []
}

/** The store's epoch where one was minted, read without minting it: what a
 * read asks, where {@link epoch} writes. */
export let epochAt = (driver: Driver): string | undefined => kept(driver, EPOCH)

/**
 * The store's lineage identity: a string minted once and persisted, so it
 * survives a restart, a deploy and a handover — a returning client whose cursor
 * carries this epoch may resume where it left off, and a client holding another
 * store's epoch (or none) must start over, because rows from a different
 * lineage can never be replayed against it.
 *
 * `install()` mints it, and this is idempotent (`insert or ignore`): a store
 * that already has one keeps it and reads it back. It writes, so a read-only
 * path calls `meta(driver).get(EPOCH)` instead and treats an absent one as a
 * store no cursor can be trusted against.
 */
export let epoch = (driver: Driver): string => {
  effect(driver, {
    t: 'insert',
    or: 'ignore',
    into: META,
    cols: ['k', 'v'],
    rows: [[val(EPOCH), val(crypto.randomUUID())]],
  })
  return meta(driver).get(EPOCH)!
}
