// Versions: a store with history keeps every version of every component row
// (D-130964). The live tables stay exactly the tables a store without history
// has. Beside each one, and made with it, `<comp>$versions` holds its versions,
// each the span of transactions it was true for, `[$from, $to)`: the open one,
// `$to = 0`, is a copy of the live row, and a write closes it and opens the
// next. Current
// reads, their plans and every trigger on a live table (text and vector
// indexes, archetypes, numbering) are untouched; a write pays for its versions,
// and a read as of a transaction or on a branch reads them alone.
//
// A transaction id is an integer local to the store, in commit order. The
// store does not mint it: the history plugin hands the store a statement that
// takes one (`History.clock`, @yaks/journal's row of `journal_tx`), and the
// first versioned write of a unit runs it, so a unit that writes only exempt
// components takes none. A version kept from before the store kept history has
// no `$from`, and stands for every transaction before its `$to`.
//
// A component its vocabulary declares `journal: false` keeps no versions on
// main. `tombstone` keeps them always: presence and death are what an as-of
// read is about first.
//
// A branch lives entirely beside: its rows are `<comp>$versions` rows of that
// branch, for every component table, exempt ones included, since a branch's
// writes must never reach main. The first write to an entity's component on a
// branch copies what the branch sees of it, then changes the copy. A removal on
// a branch closes its row, which goes on hiding main's.
//
// Reading the past is a driver of its own (./mode.ts): each statement it runs
// names, in front of each table it reads, a common table expression of the
// same name holding the mode's rows, so every statement this package builds
// reads the mode without knowing it. Each is one select over one table, which
// SQLite folds into any read, a join's right side included; a compound one it
// would materialize whole wherever a read left-joins it.

import {
  among,
  and,
  as,
  col,
  type Column,
  type CreateIndex,
  type CreateTable,
  type Driver,
  eq,
  exists,
  type Expr,
  field,
  fn,
  from,
  type History,
  isNull,
  lit,
  type Mode,
  ne,
  not,
  oneOf,
  op,
  or,
  type Query,
  select,
  type Source,
  type Stmt,
  stored as storageName,
  table,
  unionAll,
  val,
} from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'
import { type Bundle, comps, TOMBSTONE } from '@yaks/graph/bundle'
import { lazy, stood } from './raise.ts'
import { holds as rowed } from './owe.ts'
import { storedTables } from './physical.ts'
import { tables } from './layout.ts'
import { indexed } from './ddl.ts'
import { branched } from './history-branch.ts'
import {
  beside,
  BRANCH,
  FROM,
  mirrored,
  shaped,
  shapeDdl,
  shapeSeeds,
  TO,
} from './history-shapes.ts'
export { BESIDE, beside, BRANCH, FROM, TO } from './history-shapes.ts'

export type { History } from '@yaks/sql'

export type { Mode } from '@yaks/sql'

/** The table of branches. */
export let BRANCHES = '$branch'

/** Branches held in trash, with every version still in place. */
export let BRANCH_TRASH = '$branch$trash'

/** Whether main keeps a component's versions: every component table but those
 * declared `journal: false`. */
export let keeps = (vocab: Vocab, comp: string): boolean =>
  comp == TOMBSTONE || vocab.comp(comp)?.journal !== false

// What a component stores, in the order its table carries it: the tombstone's
// is the spine's (./ddl.ts SPINE), every other one its vocabulary's.
export let stored = (vocab: Vocab, comp: string): string[] =>
  comp == TOMBSTONE
    ? ['deleted_at']
    : vocab.props(comp).map((p) => vocab.prop(comp, p)!)
      .filter((c) => !c.computed).map((c) => field(c.prop))

let affinity = (vocab: Vocab, comp: string, name: string): string | undefined =>
  comp == TOMBSTONE
    ? 'text'
    : vocab.props(comp).map((p) => vocab.prop(comp, p)!)
      .find((c) => field(c.prop) == name)?.affinity || undefined

// Every table a write may name that history covers: each component's, and the
// tombstones, which a vocabulary need not declare.
let held = new WeakMap<Vocab, Set<string>>()
export let covered = (vocab: Vocab): Set<string> => {
  let found = held.get(vocab)
  if (!found) {
    held.set(vocab, found = new Set([...tables(vocab), TOMBSTONE]))
    found.delete('entity')
  }
  return found
}

/** The components a store has tables of versions for: every one covered, since
 * a branch may write any, or, where it makes no branches, those main keeps. */
export let versioned = (
  vocab: Vocab,
  history?: Pick<History, 'branches'>,
): string[] =>
  [...covered(vocab)].filter((comp) =>
    history?.branches !== false || keeps(vocab, comp)
  )

/** A column's declared type as its live table holds it, where it stands. */
export type Typed = (comp: string, column: string) => string | undefined

type LiveColumns = (comp: string) => readonly Pick<Column, 'name' | 'type'>[]

// A type read from a standing table may have been quoted or parameterized.
// Give live-only columns the same SQLite affinity without treating that type
// name as a fragment of DDL.
let liveAffinity = (declared: string | undefined): string | undefined => {
  let type = declared?.toUpperCase()
  if (!type) return undefined
  if (type.includes('INT')) return 'integer'
  if (/CHAR|CLOB|TEXT/.test(type)) return 'text'
  if (type.includes('BLOB')) return 'blob'
  if (/REAL|FLOA|DOUB/.test(type)) return 'real'
  return 'numeric'
}

/**
 * The tables beside each component table: copies of its columns, typed as the
 * live table declares them (`typed`, else the vocabulary), so a version holds
 * a value exactly as its live row did, and the three store-reserved ones.
 * Keyed `(entity, $branch, $to)`, `$to` indexed over closed rows for the
 * retention floor, `$branch` over the branches' rows, and each of the live table's vocabulary indexes kept over
 * its versions too, none of them unique, so a read of the past seeks as a read
 * of the present does.
 */
export let besideDdl = (
  vocab: Vocab,
  typed: Typed = () => undefined,
  live: LiveColumns = () => [],
  comps: Iterable<string> = covered(vocab),
): Stmt[] => {
  let indexes = indexed(vocab)
  return [...comps].flatMap((comp): Stmt[] => {
    let name = beside(comp)
    let physical = storageName(vocab, name)
    let declared = stored(vocab, comp)
    let known = new Set(['entity', BRANCH, FROM, TO, ...declared])
    let made: CreateTable = {
      t: 'create table',
      name,
      ifNot: true,
      cols: [
        {
          name: 'entity',
          type: 'integer',
          notNull: true,
          ref: { table: 'entity', cols: ['id'] },
        },
        ...declared.map((c) => ({
          name: c,
          type: typed(comp, c) ?? affinity(vocab, comp, c),
        })),
        // The live table can be ahead of the fitting vocabulary (e.g. a
        // release used a newer layout, then rolled back). Keep room for those
        // values too, without copying live defaults or constraints onto history.
        ...live(comp).filter((c) => !known.has(c.name)).map((c) => ({
          name: c.name,
          type: liveAffinity(c.type),
        })),
        { name: BRANCH, type: 'integer', notNull: true, default: lit(0) },
        { name: FROM, type: 'integer' },
        { name: TO, type: 'integer', notNull: true, default: lit(0) },
      ],
    }
    let key: CreateIndex = {
      t: 'create index',
      name: `${physical}.key`,
      on: name,
      cols: [col('entity'), col(BRANCH), col(TO)],
      unique: true,
      ifNot: true,
    }
    let closed: CreateIndex = {
      t: 'create index',
      name: `${physical}.to`,
      on: name,
      cols: [col(TO)],
      ifNot: true,
      where: ne(col(TO), lit(0)),
    }
    // A branch's rows are few beside main's: what reads or drops one finds
    // them here rather than in every version main keeps.
    let few: CreateIndex = {
      t: 'create index',
      name: `${physical}.branch`,
      on: name,
      cols: [col(BRANCH), col('entity')],
      ifNot: true,
      where: ne(col(BRANCH), lit(0)),
    }
    let kept = indexes.filter((i) => i.on == comp).map(mirrored)
    return [made, key, closed, few, ...kept]
  })
}

/** The revision of what a store's history keeps, part of the print of every
 * store with history, so a store another revision installed is installed again:
 * 2 makes a table of versions only beside a live one, 3 owes the clearing of
 * main's open archetype rows (./history-shapes.ts `SHEDDING`). */
export let VERSIONED = 'history 3'

/** Whether this file holds a table, named as `vocab` lays it out, whatever
 * words the connection is bound to. */
export let standsIn = (
  driver: Driver,
  vocab: Vocab,
): (name: string) => boolean => {
  let names = new Set(storedTables(driver))
  return (name) => names.has(storageName(vocab, name))
}

/** The components whose table of versions this file holds, of `among` where it
 * is given. */
export let versionedIn = (
  driver: Driver,
  vocab: Vocab,
  among?: string[],
): string[] => {
  let stands = standsIn(driver, vocab)
  let all = covered(vocab)
  return (among ? [...new Set(among)].filter((c) => all.has(c)) : [...all])
    .filter((comp) => stands(beside(comp)))
}

/** The components whose table of versions an install makes or grows: each
 * whose live table stands, and each whose versions outlived it. The rest wait
 * for the write that raises the live table (./raise.ts). */
export let besides = (
  driver: Driver,
  vocab: Vocab,
  history?: Pick<History, 'branches'>,
): string[] => {
  let stands = standsIn(driver, vocab)
  return versioned(vocab, history).filter((comp) =>
    !lazy(vocab, comp) || stands(comp) || stands(beside(comp))
  )
}

/** Drop each empty table of versions whose live table does not stand: a store
 * once made one for every word its vocabulary declares. A file other
 * processes write keeps them, since one still running that code writes to
 * them as it raises a live table. */
export let emptied = (driver: Driver, vocab: Vocab): void => {
  if (driver.file) return
  let stands = standsIn(driver, vocab)
  for (let comp of versionedIn(driver, vocab)) {
    if (!lazy(vocab, comp) || stands(comp)) continue
    let name = beside(comp)
    if (!rowed(driver, name, 1)) {
      driver.query({ t: 'drop', kind: 'table', name })
    }
  }
}

/** Everything a store with history needs beside its own schema: the tables of
 * versions of `comps`, typed as `typed` says the live ones stand, and the
 * branch table. The live tables are not restated: history changes none of
 * them. */
export let historySchema = (
  vocab: Vocab,
  typed?: Typed,
  live?: LiveColumns,
  comps?: Iterable<string>,
): Stmt[] => [
  ...besideDdl(vocab, typed, live, comps),
  ...shapeDdl,
  BRANCH_DDL,
  {
    t: 'create table',
    name: BRANCH_TRASH,
    ifNot: true,
    cols: [
      { name: 'id', type: 'integer', pk: true },
      { name: 'at', type: 'text', notNull: true },
    ],
  },
]

// A store that makes branches, and one that makes none.
let units = new WeakMap<Vocab, Stmt[]>(), alone = new WeakMap<Vocab, Stmt[]>()

/** Every statement of {@link historySchema} for each word a store of
 * `vocab` keeps versions of ({@link versioned}), the same list each time: what a component's first write makes its own of
 * (./raise.ts). */
export let historyUnits = (
  vocab: Vocab,
  history?: Pick<History, 'branches'>,
): Stmt[] => {
  let by = history?.branches === false ? alone : units
  let made = by.get(vocab)
  if (!made) {
    by.set(
      vocab,
      made = historySchema(
        vocab,
        undefined,
        undefined,
        versioned(vocab, history),
      ),
    )
  }
  return made
}

/** The versions of what main holds as history begins: each live row of every
 * one of `comps` that keeps versions, whose table of versions `made` says was
 * just made, as its open version from no transaction. `comps` are those whose
 * table of versions stands ({@link versionedIn}). */
export let seeds = (
  vocab: Vocab,
  comps: string[],
  made: (table: string) => boolean,
): Stmt[] => [
  ...comps
    .filter((comp) => keeps(vocab, comp) && made(beside(comp)))
    .map((comp): Stmt => {
      let cols = stored(vocab, comp)
      return {
        t: 'insert',
        into: beside(comp),
        cols: ['entity', ...cols, BRANCH, FROM, TO],
        q: select({
          cols: [
            col('entity'),
            ...cols.map((c) => col(c)),
            lit(0),
            lit(null),
            lit(0),
          ],
          from: table(comp),
        }),
      }
    }),
  ...shapeSeeds(comps, made),
]

/** The key of what a store whose history began paced (`Opts.paced`) still
 * owes, in `server_meta`: the components whose live rows are not yet their
 * first versions, oldest first, and the last entity taken of the first. */
export let SEEDING = 'history:seeding'

/** What a paced beginning owes ({@link SEEDING}). */
export type Seeding = { comps: string[]; after: number }

/** Those of `comps` whose first versions are owed a page at a
 * time: each that keeps versions, whose table of versions `made` says was
 * just made. */
export let unseeded = (
  vocab: Vocab,
  comps: string[],
  made: (table: string) => boolean,
): string[] => comps.filter((comp) => keeps(vocab, comp) && made(beside(comp)))

/** What a store repairs at once where its table of lost components was made
 * beside tables of versions that stood: what {@link seeds} copies of them,
 * less the components a paced beginning seeds itself. */
export let reshapes = (
  comps: string[],
  made: (table: string) => boolean,
): Stmt[] => shapeSeeds(comps.filter((comp) => !made(beside(comp))), made)

/**
 * One page of a paced beginning's first versions: the live rows of `comp`
 * past entity `after`, up to `limit`, each as its open version from no
 * transaction, where main has none yet. History is
 * kept from the beginning on, so a row a write changed or removed before its
 * page was taken keeps only what that write made: its past begins there.
 * Answers how many rows it took, and the last entity, or null where it took
 * the last of them.
 */
export let seedPage = (
  driver: Driver,
  vocab: Vocab,
  comp: string,
  after: number,
  limit: number,
): { taken: number; last: number | null } => {
  let [last] = driver.query(select({
    cols: [
      as(fn('max', col('entity')), 'last'),
      as(fn('count', lit(1)), 'n'),
    ],
    from: from(
      select({
        cols: [col('entity')],
        from: table(comp),
        where: op('>', col('entity'), val(after)),
        order: [col('entity')],
        limit: lit(limit),
      }),
      'page',
    ),
  }))
  if (last?.last == null) return { taken: 0, last: null }
  let upto = Number(last.last), taken = Number(last.n)
  let page = and(
    op('>', col('entity', 'live'), val(after)),
    op('<=', col('entity', 'live'), val(upto)),
  )
  let none = not(exists(select({
    cols: [lit(1)],
    from: table(beside(comp), 'held'),
    where: and(
      eq(col('entity', 'held'), col('entity', 'live')),
      eq(col(BRANCH, 'held'), lit(0)),
    ),
  })))
  let cols = stored(vocab, comp)
  driver.query({
    t: 'insert',
    into: beside(comp),
    cols: ['entity', ...cols, BRANCH, FROM, TO],
    q: select({
      cols: [
        col('entity', 'live'),
        ...cols.map((c) => col(c, 'live')),
        lit(0),
        lit(null),
        lit(0),
      ],
      from: table(comp, 'live'),
      where: and(page, none),
    }),
  })
  return { taken, last: taken == limit ? upto : null }
}

/** The branch table: a branch's parent (0 is main), the transaction it forked
 * at, and when. Making one writes a row and copies nothing. A dropped
 * branch's id is never given again, so an id names one branch for good. */
export let BRANCH_DDL: CreateTable = {
  t: 'create table',
  name: BRANCHES,
  ifNot: true,
  cols: [
    { name: 'id', type: 'integer', pk: true, autoincrement: true },
    { name: 'parent', type: 'integer', notNull: true, default: lit(0) },
    { name: 'fork', type: 'integer', notNull: true },
    { name: 'at', type: 'text', notNull: true },
  ],
}

// ---- the unit's transaction ----

// A unit's transaction id, taken by its first versioned write. Units nest (a
// graph applied inside a caller's transaction), and each takes its own.
type Unit = { id?: number }
type Keeping = {
  vocab: Vocab
  history: History
  mode?: Mode
  units: Unit[]
}
let keeping = new WeakMap<Driver, Keeping>()

/** Bind a driver's writes to history: what `storage()` does for a store
 * opened with one. */
export let keep = (
  driver: Driver,
  vocab: Vocab,
  history: History,
  mode?: Mode,
): void => void keeping.set(driver, { vocab, history, mode, units: [] })

/** Run `body` as one unit of history on this driver: its versioned writes
 * name one transaction, taken when the first of them asks. */
export let within = <R>(
  driver: Driver,
  body: (clock: () => number) => R,
): R => {
  let k = keeping.get(driver)
  if (!k) return body(() => NaN)
  let unit: Unit = {}
  k.units.push(unit)
  let clock = () => unit.id ??= taken(driver, k)
  let close = () => k.units.splice(k.units.lastIndexOf(unit), 1)
  let out: R
  try {
    out = body(clock)
  } catch (error) {
    close()
    throw error
  }
  // SQL units stay open across an await. A driver's own transaction, such
  // as Durable Object transactionSync, ends when the callback returns.
  if (!driver.tx && out instanceof Promise) return out.finally(close) as R
  close()
  return out
}

let taken = (driver: Driver, k: Keeping): number => {
  if (k.mode && 'at' in k.mode) {
    throw new Error(`a read as of transaction ${k.mode.at} cannot write`)
  }
  let [row] = driver.query(k.history.clock)
  let id = Number(row?.id)
  if (!Number.isInteger(id)) {
    throw new Error('the history clock answered no transaction id')
  }
  return id
}

/** The id this driver's innermost unit's versions name, where it has taken
 * one: what the history plugin writes its transaction row as. */
export let ticked = (driver: Driver): number | undefined =>
  keeping.get(driver)?.units.at(-1)?.id

/** Which component writes in a main patch bypass versions. Read marker
 * presence once per marker, then overlay the patch's final membership so the
 * order of the marker and content in a new bundle makes no difference. */
export let unkept = (
  driver: Driver,
  bundles: Bundle[],
  ids: ReadonlyMap<string, number>,
): (eid: string, comp: string) => boolean => {
  let k = keeping.get(driver)
  if (!k || k.mode) return () => false
  let { vocab } = k
  let markers = new Set<string>(), targets = new Set<string>()
  for (let b of bundles) {
    for (let [comp] of comps(b)) {
      for (let marker of vocab.comp(comp)?.unjournaled ?? []) {
        markers.add(marker)
        targets.add(b.entity.eid)
      }
    }
  }
  if (!targets.size) return () => false
  let owners = [...targets].flatMap((eid) => {
    let id = ids.get(eid)
    return id == null ? [] : [id]
  })
  let present = new Map<string, Set<number>>()
  let tables = new Set(stood(driver, vocab))
  for (let marker of markers) {
    present.set(
      marker,
      new Set(
        tables.has(marker) && owners.length
          ? driver.query(select({
            cols: [col('entity')],
            from: table(marker),
            where: oneOf(col('entity'), owners),
          })).map((r) => Number(r.entity))
          : [],
      ),
    )
  }
  for (let b of bundles) {
    let id = ids.get(b.entity.eid)
    if (id == null || !targets.has(b.entity.eid)) continue
    for (let [comp, value] of comps(b)) {
      if (value == null) present.get(comp)?.delete(id)
      else present.get(comp)?.add(id)
    }
  }
  return (eid, comp) =>
    vocab.comp(comp)?.unjournaled?.some((marker) =>
      present.get(marker)?.has(ids.get(eid)!)
    ) ?? false
}

// ---- versioned writes ----

type W = Extract<Stmt, { t: 'insert' | 'update' | 'delete' }>

/** One write as the statements that run it on a driver with history: those
 * that keep its versions before it, itself, whose count a caller reads, and,
 * where it has any, those after it, made from the owners of the rows it wrote
 * (the write's own `returning`). */
export type Kept = {
  before: W[]
  write: W
  after?: (owners: number[]) => W[]
}

// The live table a write names.
let target = (w: W): string =>
  w.t == 'insert' ? w.into : w.t == 'update' ? w.table : w.from

/**
 * One write, kept: on main, the write itself, with the versions of the rows it
 * changes closed and opened beside it; on a branch, a write to the branch's
 * rows instead (`branched`). A write to a table history does not cover, or on
 * main to an exempt component, is itself alone.
 */
let keep1 = (driver: Driver, w: W, born: boolean): Kept => {
  let k = keeping.get(driver)
  let alone = { before: [], write: w }
  if (!k) return alone
  let comp = target(w)
  let { vocab } = k
  if (!covered(vocab).has(comp)) return alone
  if (k.mode && 'at' in k.mode) {
    throw new Error(`a read as of transaction ${k.mode.at} cannot write`)
  }
  if (k.mode && 'branch' in k.mode) {
    return branched(vocab, comp, w, k.mode.branch, clockOf(driver, k))
  }
  if (!keeps(vocab, comp)) return alone
  let tx = clockOf(driver, k)
  let cols = stored(vocab, comp)
  if (w.t == 'insert') {
    return {
      before: [],
      write: w,
      after: (owners) => {
        let ids = owners.map((o) => val(o))
        return born ? [begun(comp, cols, ids, tx)] : synced(comp, cols, ids, tx)
      },
    }
  }
  let where = w.where ?? lit(true)
  if (w.t == 'delete') {
    return { before: closed(comp, owned(comp, where), tx), write: w }
  }
  if (w.from) throw new Error('a versioned update from another table')
  // Only the rows the update changes get a version.
  let set = Object.entries(w.set).filter(([c]) => cols.includes(c))
  let changes = and(where, or(...set.map(([c, e]) => op('is not', col(c), e))))
  return {
    before: [
      ...closed(comp, owned(comp, changes), tx),
      opened(comp, cols, changes, tx, Object.fromEntries(set)),
    ],
    write: w,
  }
}

/** A write as {@link Kept} runs it. `unrecorded` keeps no versions of it on
 * main; `born` says every row it inserts is the first its entity ever had of
 * the component, so main has no version of one to end. */
export let kept = (
  driver: Driver,
  w: W,
  unrecorded = false,
  born = false,
): Kept => {
  if (unrecorded && !keeping.get(driver)?.mode) return { before: [], write: w }
  let result = keep1(driver, w, born)
  let k = keeping.get(driver)
  let comp = target(w)
  if (!k || !covered(k.vocab).has(comp) || !k.mode && !keeps(k.vocab, comp)) {
    return result
  }
  let tx = clockOf(driver, k)
  let branch = k.mode && 'branch' in k.mode ? k.mode.branch : 0
  return {
    ...result,
    after: (
      owners,
    ) => [
      ...result.after?.(owners) ?? [],
      ...shaped(comp, owners, branch, tx, w.t != 'delete'),
    ],
  }
}

let clockOf = (driver: Driver, k: Keeping): number => {
  let unit = k.units.at(-1)
  if (!unit) {
    throw new Error('a versioned write outside a unit of the store')
  }
  return unit.id ??= taken(driver, k)
}

// Main's open version.
let MAIN_OPEN = and(eq(col(BRANCH), lit(0)), eq(col(TO), lit(0)))

// The entities whose rows of `comp` match `where`.
let owned = (comp: string, where: Expr): Query =>
  select({ cols: [col('entity')], from: table(comp), where })

// Main's open versions of `owners`, ended at `tx`: one this same transaction
// opened goes, since nobody else ever saw it; any other is closed.
let closed = (comp: string, owners: Expr[] | Query, tx: number): W[] => {
  let to = beside(comp)
  let mine = and(MAIN_OPEN, among(col('entity'), owners))
  return [
    { t: 'delete', from: to, where: and(mine, eq(col(FROM), val(tx))) },
    { t: 'update', table: to, set: { [TO]: val(tx) }, where: mine },
  ]
}

// A version opened at `tx` for each live row `where` matches, holding what the
// row holds with `set` applied: an update's values, read before it runs.
let opened = (
  comp: string,
  cols: string[],
  where: Expr,
  tx: number,
  set: Record<string, Expr> = {},
): W => ({
  t: 'insert',
  into: beside(comp),
  cols: ['entity', ...cols, BRANCH, FROM, TO],
  q: select({
    cols: [
      col('entity'),
      ...cols.map((c) => set[c] ?? col(c)),
      lit(0),
      val(tx),
      lit(0),
    ],
    from: table(comp),
    where,
  }),
})

// After an insert, main's open versions of the `owners` it wrote made to match
// their live rows again: one that no longer does is ended, and a live row
// without one gets one. An upsert that changed nothing keeps none.
let synced = (
  comp: string,
  cols: string[],
  owners: Expr[],
  tx: number,
): W[] => {
  let to = beside(comp)
  let same = exists(select({
    cols: [lit(1)],
    from: table(comp, '__live'),
    where: and(
      eq(col('entity', '__live'), col('entity', to)),
      ...cols.map((c) => op('is', col(c, '__live'), col(c, to))),
    ),
  }))
  let stale = and(MAIN_OPEN, among(col('entity'), owners), not(same))
  return [
    { t: 'delete', from: to, where: and(stale, eq(col(FROM), val(tx))) },
    { t: 'update', table: to, set: { [TO]: val(tx) }, where: stale },
    begun(comp, cols, owners, tx),
  ]
}

// A version opened for each live row of `owners` that main has none open for.
let begun = (comp: string, cols: string[], owners: Expr[], tx: number): W => {
  let none = not(exists(select({
    cols: [lit(1)],
    from: table(beside(comp), '__open'),
    where: and(
      eq(col('entity', '__open'), col('entity', comp)),
      eq(col(BRANCH, '__open'), lit(0)),
      eq(col(TO, '__open'), lit(0)),
    ),
  })))
  return opened(comp, cols, and(among(col('entity'), owners), none), tx)
}

// ---- what a mode reads ----

/** Which way a mode reads: as of a transaction, or on a branch. */
export type Kind = 'at' | 'branch'

/** The way a mode reads. */
export let kind = (mode: Mode): Kind => 'at' in mode ? 'at' : 'branch'

// A table in the file itself, past any relation of the same name the
// statement reading it stands in front of it (./mode.ts).
let main = (name: string, as?: string): Source => ({
  t: 'table',
  name,
  schema: 'main',
  as,
})

// The transaction main is read as of, a branch's fork, and the branch, or 0
// for none: integers written into the text, so a mode binds no value of its
// own beside the statement's (a Durable Object binds at most 100).
let atOf = (mode: Mode): Expr => lit('at' in mode ? mode.at : mode.fork)
let branchOf = (mode: Mode): Expr => lit('branch' in mode ? mode.branch : 0)

// No row of the mode's branch for the entity a row of `of` belongs to.
let unshadowed = (comp: string, of: string, mode: Mode): Expr =>
  not(exists(select({
    cols: [lit(1)],
    from: main(beside(comp), '__mine'),
    where: and(
      eq(col('entity', '__mine'), col('entity', of)),
      eq(col(BRANCH, '__mine'), branchOf(mode)),
    ),
  })))

/**
 * What `mode` reads `comp` as. Where main keeps its versions, one select over
 * them: main's as of the mode's transaction and, on a branch, the branch's
 * open rows over main's for every entity the branch has not written. Where it
 * keeps none, as of a transaction, the live table as it stands; on a branch,
 * the branch's open rows and the live rows it has not written.
 */
export let seen = (
  vocab: Vocab,
  comp: string,
  mode: Mode,
  local = false,
): Query => {
  let names = ['entity', ...stored(vocab, comp)]
  let v = '__v'
  let picked = (of?: string) => names.map((c) => col(c, of))
  let at = atOf(mode), b = branchOf(mode)
  let past = kind(mode) == 'at'
  if (keeps(vocab, comp)) {
    let then = and(
      eq(col(BRANCH, v), lit(0)),
      or(isNull(col(FROM, v)), op('<=', col(FROM, v), at)),
      or(eq(col(TO, v), lit(0)), op('>', col(TO, v), at)),
    )
    return select({
      cols: picked(v),
      from: main(beside(comp), v),
      where: past ? then : or(
        and(eq(col(BRANCH, v), b), eq(col(TO, v), lit(0))),
        and(then, unshadowed(comp, v, mode)),
      ),
    })
  }
  if (past) return select({ cols: picked(), from: main(comp) })
  let mine = select({
    cols: picked(),
    from: main(beside(comp)),
    where: and(eq(col(BRANCH), b), eq(col(TO), lit(0))),
  })
  if (local) return mine
  return unionAll(
    mine,
    select({
      cols: picked('__live'),
      from: main(comp, '__live'),
      where: unshadowed(comp, '__live', mode),
    }),
  )
}
