// The rows a snapshot needs that the store has changed since it began
// (./snapshot.ts). Triggers on every copied table keep a row's original the
// first time a write touches its key, or a mark that the key was absent, so
// the live tables read beside the originals show the instant the snapshot
// began, while every write goes through.
//
// The rule everything here serves: a key no original is kept for stands in its
// live table as it stood at that instant. So whatever a trigger keeps is true
// whether or not the write that fired it lands, and keeping one too many is
// harmless.
//
// - A write never fails for a snapshot. Before a row is copied its size is
//   counted against what is left (`Cap`). Past that, or past its time, the
//   trigger only sets `over` in a row that already stands, and from then on
//   no trigger does anything.
// - `insert or replace` and `update or replace` delete the rows they conflict
//   with and fire no delete trigger, so the triggers before an insert or an
//   update look for those rows by rowid, key and unique index.
// - A trigger's own conflict clause gives way to its statement's: under an
//   `insert or replace`, `insert or ignore` would replace the original. So a
//   key already kept is looked for, never left to a conflict.
// - Comparing a key with one column of a type and one of none would pass over
//   the index that finds it, so the side with a type is wrapped (`plain`).
import {
  and,
  as,
  catalogue,
  col,
  definition,
  type Driver,
  eq,
  exists,
  type Expr,
  fn,
  ge,
  gt,
  le,
  lit,
  not,
  op,
  or,
  queryPhysical,
  select,
  type Source,
  sub,
  table,
  val,
  when,
  type Write,
} from '@yaks/sql'
import { type Plan, ROWID, SNAPSHOT } from './copy.ts'

type Table = Plan['tables'][number]

/** The most a snapshot may keep, in bytes and rows. */
export type Cap = { bytes: number; rows: number }

/** The table of originals: `t` is the table's place in the plan, `k` the
 * row's rowid or key, and `c0`, `c1` … its columns in the plan's order. */
export const ORIGINALS = `${SNAPSHOT}_original`

// The largest value or row a Durable Object keeps is 8 MiB and 34 bytes.
let ROW = 8 * 1024 * 1024
// What a row costs beside its values: its header, with a byte for each column
// the widest table has, and its cells in the two trees.
let BESIDE = 200
// A Durable Object's table holds 100 columns, and an original has three more
// than its row.
let WIDEST = 97
// How deep workerd lets triggers fire one another.
let DEPTH = 10
// How many paths through the triggers are looked at before the depth is
// taken to be past the limit.
let PATHS = 20_000

// How a snapshot stands: its triggers keep originals, it was given up, or its
// triggers are still being made and keep nothing yet.
let OPEN = 0, OVER = 1, MAKING = 2

/** A row's rowid or key, in the table or alias `of`. */
export let keyOf = (t: Table, of: string): Expr => col(t.key ?? ROWID, of)

let sum = (es: Expr[]): Expr =>
  es.length < 2
    ? es[0]
    : op('+', sum(es.slice(0, es.length >> 1)), sum(es.slice(es.length >> 1)))
let octets = (e: Expr) => fn('ifnull', fn('octet_length', e), lit(0))

/** At least what a row's columns take, in bytes, read without its values. */
export let weight = (cols: Expr[]): Expr =>
  sum([lit(BESIDE + 9 * cols.length), ...cols.map(octets)])

/** A value with its type's affinity taken off, so comparing it with a column
 * leaves that column's index usable. */
export let plain = (e: Expr): Expr => fn('ifnull', e, lit(null))

/** Whether an original, or an absence, is kept for a key. */
export let kept = (i: number, key: Expr): Expr =>
  exists(select({
    cols: [lit(1)],
    from: table(ORIGINALS, 'o'),
    where: and(eq(col('t', 'o'), lit(i)), eq(col('k', 'o'), plain(key))),
  }))

let open = exists(select({
  cols: [lit(1)],
  from: table(SNAPSHOT),
  where: eq(col('over'), lit(OPEN)),
}))

// One table's four triggers. `uniques` are the columns of its unique indexes
// and `fallback` the default of each column that takes no null.
let triggers = (
  t: Table,
  i: number,
  uniques: string[][],
  fallback: Record<string, Expr>,
  cap: Cap,
) => {
  let live = table(t.name, 'live')
  let here = keyOf(t, 'live')
  let cols = t.cols.map((c) => col(c, 'live'))
  let size = sum([weight(cols), octets(here), octets(here)])

  // Room is taken for the rows about to be kept, then the snapshot is over if
  // that passed its cap, and only then is a row copied.
  let keep = (
    from: Source | undefined,
    where: Expr,
    bytes: Expr,
    row: Record<string, Expr>,
  ): Write[] => {
    let of = (...cols: Expr[]) => select({ cols, from, where })
    return [
      {
        t: 'update',
        table: SNAPSHOT,
        set: {
          bytes: op(
            '+',
            col('bytes'),
            sub(of(fn(
              'total',
              when([[gt(bytes, lit(ROW)), lit(cap.bytes + 1)]], bytes),
            ))),
          ),
          rows: op('+', col('rows'), sub(of(fn('count', lit(1))))),
        },
        where: and(eq(col('over'), lit(OPEN)), exists(of(lit(1)))),
      },
      {
        t: 'update',
        table: SNAPSHOT,
        set: { over: lit(OVER) },
        where: and(
          eq(col('over'), lit(OPEN)),
          or(
            gt(col('bytes'), lit(cap.bytes)),
            gt(col('rows'), lit(cap.rows)),
            le(col('until'), fn('unixepoch')),
          ),
        ),
      },
      {
        t: 'insert',
        into: ORIGINALS,
        cols: ['t', ...Object.keys(row)],
        q: select({
          cols: [lit(i), ...Object.values(row)],
          from,
          where: and(where, open),
        }),
      },
    ]
  }
  let original = (which: Expr): Write[] =>
    keep(live, and(which, not(kept(i, here))), size, {
      k: here,
      absent: lit(0),
      ...Object.fromEntries(cols.map((c, n) => [`c${n}`, c])),
    })
  let absent = (key: Expr, where: Expr[] = []): Write[] =>
    keep(
      undefined,
      and(...where, not(kept(i, key))),
      sum([lit(BESIDE), octets(key), octets(key)]),
      { k: key, absent: lit(1) },
    )

  // `or replace` puts a column's default where a null was given, once the
  // triggers before the write have run.
  let given = (c: string): Expr =>
    fallback[c] ? fn('ifnull', col(c, 'new'), fallback[c]) : col(c, 'new')
  let was = keyOf(t, 'old'), now = t.key ? given(t.key) : keyOf(t, 'new')
  let moved = op('is not', now, was)
  let clash = (cs: string[]) => cs.map((c) => eq(col(c, 'live'), given(c)))
  let on = (
    timing: 'before' | 'after',
    event: 'insert' | 'update' | 'delete',
    body: Write[],
  ) => ({
    t: 'create trigger' as const,
    name: `${SNAPSHOT}_${i}_${timing}_${event}`,
    timing,
    event,
    on: t.name,
    when: open,
    body,
  })
  return [
    on('before', 'delete', original(eq(here, was))),
    on('before', 'insert', [
      ...original(eq(here, now)),
      ...uniques.flatMap((cs) => original(and(...clash(cs)))),
    ]),
    // The rowid a row is given is known only once it is in.
    on('after', 'insert', absent(now)),
    on('before', 'update', [
      ...original(eq(here, was)),
      ...original(and(moved, eq(here, now))),
      ...uniques.flatMap((cs) =>
        original(and(
          or(...cs.map((c) => op('is not', given(c), col(c, 'old')))),
          ...clash(cs),
        ))
      ),
      ...absent(now, [
        moved,
        not(exists(
          select({ cols: [lit(1)], from: live, where: eq(here, now) }),
        )),
      ]),
    ]),
  ]
}

let pragma = (driver: Driver, name: string, arg: string) =>
  queryPhysical(driver, { t: 'pragma', name, arg })

let uniquesOf = (driver: Driver, t: Table): string[][] =>
  pragma(driver, 'index_list', t.name).filter((o) => Number(o.unique)).flatMap(
    (o) => {
      if (t.key && o.origin == 'pk') return []
      let cols = pragma(driver, 'index_xinfo', String(o.name))
        .filter((c) => Number(c.key))
      if (Number(o.partial) || cols.some((c) => c.name == null)) {
        throw new Refusal(`${o.name} is unique over an expression or some rows`)
      }
      return [cols.map((c) => String(c.name))]
    },
  )

let fallbacks = (t: Table): Record<string, Expr> => {
  let made = definition(t.sql)
  return made.t != 'create table' ? {} : Object.fromEntries(
    made.cols.flatMap((c) =>
      (c.notNull || c.name == t.key) && c.default ? [[c.name, c.default]] : []
    ),
  )
}

/** Why a store cannot be snapshotted. */
export class Refusal extends Error {}

// Whether some write could set off a chain of triggers and foreign key actions
// as deep as the engine allows, leaving no room for one of ours at its end.
let deep = (driver: Driver, p: Plan): boolean => {
  let fires = new Map<string, { name?: string; to: string }[]>()
  let add = (on: string, to: string, name?: string) => {
    let at = on.toLowerCase()
    fires.set(at, [...fires.get(at) ?? [], { name, to: to.toLowerCase() }])
  }
  for (let sql of p.after) {
    let made = definition(sql)
    if (made.t != 'create trigger') continue
    for (let w of made.body) {
      if (w.t == 'insert') add(made.on, w.into, made.name)
      if (w.t == 'update') add(made.on, w.table, made.name)
      if (w.t == 'delete') add(made.on, w.from, made.name)
    }
  }
  for (let t of p.tables) {
    for (let k of pragma(driver, 'foreign_key_list', t.name)) {
      let acts = [k.on_delete, k.on_update].some((a) =>
        /cascade|set/i.test(String(a))
      )
      if (acts) add(String(k.table), t.name)
    }
  }
  let paths = 0
  // A trigger does not fire while it is running; a foreign key action may.
  let walk = (on: string, running: string[], depth: number): boolean =>
    depth >= DEPTH || ++paths > PATHS ||
    (fires.get(on) ?? []).some((f) =>
      !(f.name && running.includes(f.name)) &&
      walk(f.to, f.name ? [...running, f.name] : running, depth + 1)
    )
  return [...fires.keys()].some((on) => walk(on, [], 0))
}

// Have the engine compile a write of each kind with the triggers it would
// fire, running none: one past a limit is refused here, never as a person's
// write.
let compiled = (driver: Driver, t: Table) => {
  let c = t.cols[0]
  let writes: Write[] = [
    { t: 'insert', or: 'replace', into: t.name, cols: [c], rows: [[lit(1)]] },
    {
      t: 'update',
      or: 'replace',
      table: t.name,
      set: Object.fromEntries(t.cols.map((c) => [c, col(c)])),
    },
    { t: 'delete', from: t.name, where: eq(col(c), lit(1)) },
  ]
  for (let of of writes) queryPhysical(driver, { t: 'explain query plan', of })
}

// How many tables get their triggers in one turn. Four triggers and the look at
// what they compile to took about 3 ms a table, and an Operator's store has over
// 300 tables, so all of them at once would hold every request for a second.
let BATCH = 16

/** Start a snapshot that keeps nothing yet: {@link followed} makes its
 * triggers and {@link opened} sets them going. Throws {@link Refusal} for a
 * store whose writes could not all be followed. */
export let following = (
  driver: Driver,
  p: Plan,
  id: string,
  until: number,
): void => {
  let widest = Math.max(1, ...p.tables.map((t) => t.cols.length))
  if (widest > WIDEST) {
    throw new Refusal(`a table has more than ${WIDEST} columns`)
  }
  if (deep(driver, p)) throw new Refusal('its triggers nest too deep')
  driver.query({
    t: 'create table',
    name: SNAPSHOT,
    cols: ['id', 'until', 'bytes', 'rows', 'over'].map((name) => ({ name })),
  })
  driver.query({
    t: 'insert',
    into: SNAPSHOT,
    rows: [[
      val(id),
      lit(Math.floor(until / 1000)),
      lit(0),
      lit(0),
      lit(MAKING),
    ]],
  })
  driver.query({
    t: 'create table',
    name: ORIGINALS,
    cols: [
      { name: 't', type: 'integer', notNull: true },
      { name: 'k' },
      { name: 'absent', type: 'integer', notNull: true },
      ...Array.from({ length: widest }, (_, n) => ({ name: `c${n}` })),
    ],
    keys: [{ unique: ['t', 'k'] }],
  })
}

let holds = (driver: Driver, t: Table): boolean =>
  queryPhysical(
    driver,
    select({ cols: [as(lit(1), 'n')], from: table(t.name), limit: lit(1) }),
  ).length > 0

/** Make the triggers of the next few tables that hold rows, noting each table's
 * place in `done`, and answer whether every such table has them now. An empty
 * table needs none: whatever it holds later was not there at the instant. */
export let followed = (
  driver: Driver,
  p: Plan,
  done: Set<number>,
  cap: Cap,
): boolean => {
  let left = [...p.tables.entries()]
    .filter(([i, t]) => !done.has(i) && holds(driver, t))
  for (let [i, t] of left.slice(0, BATCH)) {
    let made = triggers(t, i, uniquesOf(driver, t), fallbacks(t), cap)
    for (let s of made) queryPhysical(driver, s)
    compiled(driver, t)
    done.add(i)
  }
  return left.length <= BATCH
}

/** Set a snapshot's triggers going: this transaction is its instant. */
export let opened = (driver: Driver, until: number): void => {
  driver.query({
    t: 'update',
    table: SNAPSHOT,
    set: { over: lit(OPEN), until: lit(Math.floor(until / 1000)) },
  })
}

/** The snapshot the file holds, if any, and whether its triggers gave it up. */
export let standing = (
  driver: Driver,
): { id: string; until: number; over: boolean } | undefined => {
  if (!catalogue(driver).some((o) => o.name == SNAPSHOT)) return
  let [row] = driver.query(select({
    cols: ['id', 'until', 'over'].map((c) => as(col(c), c)),
    from: table(SNAPSHOT),
  }))
  return row && {
    id: String(row.id),
    until: Number(row.until) * 1000,
    over: Number(row.over) == OVER,
  }
}

/** Remove a snapshot's triggers and originals: the one named, or whichever
 * the file holds. An object calls it as it starts, since the stream reading a
 * snapshot ended with the instance before. */
export let swept = (driver: Driver, id?: string): void => {
  let ours = catalogue(driver).filter((o) => o.name.startsWith(SNAPSHOT))
  if (!ours.length || (id && standing(driver)?.id != id)) return
  let drop = (kind: 'trigger' | 'table') => {
    for (let o of ours) {
      if (o.type == kind) driver.query({ t: 'drop', kind, name: o.name })
    }
  }
  drop('trigger')
  drop('table')
}

// An integer past what a JS number holds exactly, and a real that is whole,
// come out as text under a letter, and so does text: a value then reads back
// as the storage class it had. A blob, a null and any other number are
// themselves.
let MOST = lit(Number.MAX_SAFE_INTEGER), LEAST = lit(-Number.MAX_SAFE_INTEGER)
export let exact = (e: Expr): Expr => {
  let within = [ge(e, LEAST), le(e, MOST)]
  let whole = { t: 'cast' as const, e, as: 'integer' }
  return when(
    [
      [lit('text'), op('||', lit('t'), e)],
      [lit('integer'), when([[and(...within), e]], op('||', lit('i'), e))],
      [
        lit('real'),
        when([[and(...within, eq(e, whole)), op('||', lit('r'), whole)]], e),
      ],
    ],
    e,
    fn('typeof', e),
  )
}

/** Remove the file's snapshot if it was given up or its time has passed, and
 * answer when to look again, in epoch milliseconds: null when none stands. An
 * object asks from its alarm, for a stream nobody finished reading. */
export let expired = (
  driver: Driver,
  now: number = Date.now(),
): number | null => {
  let held = standing(driver)
  if (!held) return null
  if (!held.over && held.until > now) return held.until
  swept(driver)
  return null
}
