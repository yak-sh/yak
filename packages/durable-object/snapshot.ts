// A store's file as it stood at one instant, as a stream of bytes, while the
// store goes on taking writes.
//
// A small store is read whole in the turn that asks, which nothing can write
// during. A larger one is read a page at a time over many turns: triggers keep
// the original of each row a write changes meanwhile (./originals.ts), and a
// page reads the live rows no original is kept for and the originals beside
// them, in key order.
//
// The snapshot is what gives way, never a write. One that would not leave the
// store ample room is refused before it starts; one whose originals pass their
// cap, whose time runs out, or whose schema moves is abandoned, and its stream
// fails before the line that says it is complete. So a stream read to that
// line is one instant, and any other is not a copy.
//
// The stream is lines of JSON: the plan and what the caller keeps beside the
// tables, then rows, then how many each table had.
import {
  and,
  as,
  canonical,
  catalogue,
  col,
  type Compound,
  type Driver,
  eq,
  type Expr,
  gt,
  le,
  lit,
  not,
  queryPhysical,
  type SchemaObject,
  type Select,
  select,
  table,
  val,
} from '@yaks/sql'
import { unit } from '@yaks/sqlite/unit'
import { checkedPlan, emptySnapshotTarget } from './snapshot-plan.ts'
import { mint } from '@yaks/graph'
import { type Clock, fromBase64, pause, system, toBase64 } from '@yaks/fp'
import { arrived, copied, ending, type Plan, plan, ROWID } from './copy.ts'
import { reserved } from './sql.ts'
import {
  exact,
  followed,
  following,
  kept,
  keyOf,
  opened,
  ORIGINALS,
  plain,
  Refusal,
  standing,
  swept,
  weight,
} from './originals.ts'

export { expired, swept } from './originals.ts'

/** A value in its own storage class. A safe integer is an integer and any
 * other number a real; what JSON or a JS number would change is named. */
export type Value =
  | string
  | number
  | null
  | { bytes: string }
  | { int: string }
  | { real: string }

/** A line of a snapshot. */
export type Line =
  | { snapshot: 1; at: number; plan: Plan; beside?: unknown }
  | { table: string; rows: Value[][] }
  | { end: Record<string, number>; revision?: string }

/** What a snapshot may cost its store. */
export type Bounds = {
  /** the most the store's file may hold, in bytes */
  limit: number
  /** what must stay free beyond the most the originals may take */
  spare: number
  /** the most the originals may weigh, in bytes */
  originals: number
  /** the most originals; each is a few rows written against the object's
   * ceiling (./ceiling.ts) */
  rows: number
  /** how long it may take, in ms */
  ms: number
  /** the largest file read in one turn, in bytes: 2 MiB of small rows took
   * about a tenth of a second, which every request waits out */
  whole: number
  /** about how much of the file one page holds, in bytes */
  page: number
}

/** The bounds a snapshot keeps unless it is given others: a Durable Object
 * holds 10 GB. */
export let BOUNDS: Bounds = {
  limit: 10e9,
  spare: 1e9,
  originals: 64 * 1024 * 1024,
  rows: 5_000,
  ms: 15 * 60_000,
  whole: 2 * 1024 * 1024,
  page: 256 * 1024,
}

/** Why a snapshot stopped: its originals passed their cap, its time ran out,
 * the schema moved, the store ran short of room, or it was swept. */
export type Cause = 'originals' | 'time' | 'schema' | 'room' | 'swept'

/** What a snapshot's stream fails with when it was abandoned. */
export class Abandoned extends Error {
  override name = 'Abandoned'
  constructor(public why: Cause) {
    super(`snapshot abandoned: ${why}`)
  }
}

/** A snapshot under way, or why none was started. */
export type Snapshot =
  | { at: number; body: ReadableStream<Uint8Array>; refused?: undefined }
  | { refused: string }

type Table = Plan['tables'][number]

// The most a tree takes on disk for what a row is counted as.
let SPREAD = 4
let FULL = 'the store has too little room left'
// The fewest and most keys weighed for one page.
let FEW = 64, ROWS = 2000

let sized = (driver: Driver): number => {
  if (typeof driver.statistics == 'object') return driver.statistics.bytes()
  let read = (name: string) =>
    Number(Object.values(driver.query({ t: 'pragma', name })[0] ?? {})[0] ?? 0)
  return (read('page_count') - read('freelist_count')) * read('page_size')
}

// Whether the file's objects are those `was` lists, a snapshot's triggers among
// them: a table dropped and made again as it was has lost its own.
let same = (was: readonly SchemaObject[], is: readonly SchemaObject[]) => {
  let said = (all: readonly SchemaObject[]) =>
    JSON.stringify(
      all.filter((o) => !reserved(o.name)).map((o) => [o.type, o.name, o.sql]),
    )
  return was == is || said(was) == said(is)
}

let value = (v: unknown): Value => {
  if (v instanceof Uint8Array) return { bytes: toBase64(v) }
  if (typeof v == 'number') return Number.isFinite(v) ? v : { real: String(v) }
  if (typeof v != 'string') return null
  let rest = v.slice(1)
  return v[0] == 'i' ? { int: rest } : v[0] == 'r' ? { real: rest } : rest
}

let given = (v: Value): Expr =>
  v == null || typeof v == 'string'
    ? val(v)
    : typeof v == 'number'
    ? Number.isSafeInteger(v)
      ? { t: 'cast', e: val(v), as: 'integer' }
      : { t: 'cast', e: val(v), as: 'real' }
    : 'bytes' in v
    ? val(fromBase64(v.bytes))
    : 'int' in v
    ? { t: 'cast', e: val(v.int), as: 'integer' }
    : { t: 'cast', e: val(Number(v.real)), as: 'real' }

// A table's rows past `after` and up to `last`, as they stood: the live ones
// no original is kept for, and the originals. `i` is the table's place among
// the originals, and none when nothing has been written since.
let rowsOf = (
  t: Table,
  i: number | undefined,
  cols: (row: Expr[], key: Expr) => Expr[],
  after?: Value,
  last?: Value,
): Select | Compound => {
  // A bound with a type would keep the originals' untyped key off its index.
  let past = (key: Expr) => [
    ...after == null ? [] : [gt(key, plain(given(after)))],
    ...last == null ? [] : [le(key, plain(given(last)))],
  ]
  let key = keyOf(t, 'live')
  let live = select({
    cols: cols(t.cols.map((c) => col(c, 'live')), key),
    from: table(t.name, 'live'),
    where: and(...past(key), ...i == null ? [] : [not(kept(i, key))]),
  })
  if (i == null) return live
  let k = col('k', 'was')
  return {
    t: 'compound',
    op: 'union all',
    parts: [
      live,
      select({
        cols: cols(t.cols.map((_, n) => col(`c${n}`, 'was')), k),
        from: table(ORIGINALS, 'was'),
        where: and(
          eq(col('t', 'was'), lit(i)),
          ...past(k),
          eq(col('absent', 'was'), lit(0)),
        ),
      }),
    ],
  }
}

// The next rows of a table, near `bytes` of them: their keys and weights
// first, so rows that are large together are never drawn together.
let page = (
  driver: Driver,
  t: Table,
  i: number | undefined,
  after: Value | undefined,
  bytes: number,
  most: number,
): { rows: Value[][]; last?: Value } => {
  let keys = queryPhysical(driver, {
    ...rowsOf(
      t,
      i,
      (row, key) => [
        as(key, 'at'),
        as(exact(key), 'k'),
        as(weight(row), 'weight'),
      ],
      after,
    ),
    order: [col('at')],
    limit: lit(most),
  })
  let n = 0, held = 0
  while (n < keys.length && held < bytes) held += Number(keys[n++].weight)
  if (!n) return { rows: [] }
  let last = value(keys[n - 1].k)
  let names = t.cols.map((_, n) => `c${n}`)
  let rows = queryPhysical(
    driver,
    select({
      cols: [
        as(col('at'), 'at'),
        as(exact(col('at')), 'k'),
        ...names.map((c) => as(exact(col(c)), c)),
      ],
      from: {
        t: 'from',
        q: rowsOf(
          t,
          i,
          (row, key) => [as(key, 'at'), ...row.map((c, n) => as(c, `c${n}`))],
          after,
          last,
        ),
      },
      order: [col('at')],
    }),
  ).map((r) => [value(r.k), ...names.map((c) => value(r[c]))])
  return { rows, last: n < keys.length || n == most ? last : undefined }
}

let UTF8 = new TextEncoder()
let line = (l: Line) => UTF8.encode(JSON.stringify(l) + '\n')

// Every page of a plan in order, and the last line as what it returns, so a
// caller can clean up before handing that on. `read` runs each one.
let lines = function* (
  driver: Driver,
  p: Plan,
  followed: Set<number> | undefined,
  bytes: number,
  read: <R>(body: () => R) => R,
) {
  let end: Record<string, number> = {}
  for (let [i, t] of p.tables.entries()) {
    end[t.name] = 0
    // Empty as the snapshot began, whatever it holds by now.
    if (followed && !followed.has(i)) continue
    // As many keys are weighed as the page before suggests will fit.
    let after: Value | undefined, most = FEW
    do {
      let { rows, last } = read(() =>
        page(driver, t, followed ? i : undefined, after, bytes, most)
      )
      end[t.name] += rows.length
      if (rows.length) yield line({ table: t.name, rows })
      after = last
      most = Math.min(ROWS, Math.max(FEW, 2 * rows.length))
    } while (after !== undefined)
  }
  // The last look: nothing moved while the final table was read.
  return read(() => end)
}

let planned = (driver: Driver): Plan => {
  try {
    let p = plan(driver)
    // A definition that can't be read back can't be made again.
    let sqls = [...p.tables, ...p.fts].map((t) => t.sql)
    for (let sql of [...sqls, ...p.views, ...p.after]) canonical(sql)
    if (p.tables.some((t) => !t.key && t.cols.includes(ROWID))) {
      throw new Error(`a column is named ${ROWID}`)
    }
    return p
  } catch (e) {
    throw new Refusal(e instanceof Error ? e.message : String(e))
  }
}

/**
 * Read a store as it stands now. `beside` is read in the same transaction as
 * the tables, for what an object keeps outside them, such as its synchronous
 * key-value storage. The store goes on taking writes while the stream is read.
 * A stream that fails, or ends without its last line, is no copy: ask again.
 */
export let snapshot = async (
  driver: Driver,
  {
    beside,
    outside,
    isolated,
    finished,
    cleanup = driver,
    tablesLast,
    bounds,
    clock = system,
  }: {
    beside?: () => unknown
    outside?: () => Promise<unknown>
    /** The caller exclusively owns this closed, read-only cut. */
    isolated?: boolean
    cleanup?: Driver
    tablesLast?: readonly string[]
    finished?: (clean: () => void) => Promise<string | undefined>
    bounds?: Partial<Bounds>
    clock?: Clock
  } = {},
): Promise<Snapshot> => {
  let b = { ...BOUNDS, ...bounds }
  let at = clock.now(), id = mint()
  let head = (p: Plan) => {
    let local = beside?.(), also = outside?.()
    // Start the host's read in the cut, not in the stream's first pull.
    also?.catch(() => {})
    return also
      ? also.then((beside) => line({ snapshot: 1, at, plan: p, beside }))
      : line({ snapshot: 1, at, plan: p, beside: local })
  }
  let plannedCut = () => {
    let p = planned(driver)
    if (tablesLast) {
      p.tables.sort((a, b) =>
        tablesLast.indexOf(a.name) - tablesLast.indexOf(b.name)
      )
    }
    return p
  }
  let room = (most: number) => sized(driver) + most + b.spare <= b.limit

  // The whole file, or nothing when it is more than one turn should hold.
  let whole = () =>
    unit(driver, () => {
      let p = plannedCut()
      let first = head(p), held: Uint8Array[] = [], n = 0
      let all = lines(driver, p, undefined, b.page, (read) => read())
      for (let l = all.next();; l = all.next()) {
        if (l.done) {
          return { first, held, end: l.value, mark: finished?.(() => {}) }
        }
        held.push(l.value)
        if ((n += l.value.length) > 2 * b.whole) {
          return
        }
      }
    }, 'read')

  // The triggers go on a few tables a turn, keeping nothing, with the store's
  // requests in between. The turn that makes the last of them is the instant.
  let begin = async () => {
    let done = new Set<number>()
    let p = unit(driver, () => {
      let p = plannedCut()
      following(driver, p, id, at + b.ms)
      return p
    })
    while (true) {
      let was = catalogue(driver)
      await pause(0, clock)
      let first = unit(driver, () => {
        if (standing(driver)?.id != id || !same(was, catalogue(driver))) {
          throw new Refusal('its schema changed as the snapshot began')
        }
        if (!room(SPREAD * b.originals)) throw new Refusal(FULL)
        let all: boolean
        try {
          all = followed(driver, p, done, {
            bytes: b.originals,
            rows: b.rows,
          })
        } catch (e) {
          throw new Refusal(e instanceof Error ? e.message : String(e))
        }
        if (!all) return
        at = clock.now()
        opened(driver, at + b.ms)
        return { header: head({ ...p, sequences: plan(driver).sequences }) }
      })
      if (first) return { p, first: first.header, done, was: catalogue(driver) }
    }
  }
  let over = () => {
    if (!id) return
    unit(cleanup, () => swept(cleanup, id))
    id = ''
  }
  let finish = async (end: Record<string, number>) => {
    let revision = finished ? await finished(over) : (over(), undefined)
    return line({ end, ...revision ? { revision } : {} })
  }

  if (isolated) {
    let p = plannedCut(), first = await head(p)
    let all = function* () {
      yield first
      let end = yield* lines(driver, p, undefined, b.page, (read) => read())
      yield line({ end })
    }
    return { at, body: streamed(all()) }
  }

  try {
    let held = standing(driver)
    if (held && !held.over && held.until > at) {
      return { refused: 'another snapshot is under way' }
    }
    if (held) unit(cleanup, () => swept(cleanup))
    let small = sized(driver) <= b.whole ? whole() : undefined
    if (small) {
      let [first, revision] = await Promise.all([small.first, small.mark])
      return {
        at,
        body: streamed(
          [
            first,
            ...small.held,
            line({ end: small.end, ...revision ? { revision } : {} }),
          ].values(),
        ),
      }
    }
    if (!room(SPREAD * b.originals)) {
      return { refused: FULL }
    }
    let { p, first, done, was } = await begin()
    let header = await first
    let look = (): Cause | undefined => {
      let s = standing(driver)
      return s?.id != id
        ? 'swept'
        : s.until <= clock.now()
        ? 'time'
        : s.over
        ? 'originals'
        : !same(was, catalogue(driver))
        ? 'schema'
        : room(0)
        ? undefined
        : 'room'
    }
    let read = <R>(body: () => R): R =>
      unit(driver, () => {
        let cause = look()
        if (cause) throw new Abandoned(cause)
        return body()
      }, 'read')
    let all = function* () {
      yield header
      let last = yield* lines(driver, p, done, b.page, read)
      // Swept before the last line goes out: a reader may stop at it.
      yield finish(last)
    }
    return { at, body: streamed(all(), over) }
  } catch (e) {
    over()
    if (e instanceof Refusal) return { refused: e.message }
    throw e
  }
}

// Each line as it is asked for, so nothing is read ahead of who takes it.
let streamed = (
  all: Iterator<Uint8Array | Promise<Uint8Array>>,
  over: () => void = () => {},
): ReadableStream<Uint8Array> =>
  new ReadableStream({
    pull: async (to) => {
      try {
        let { done, value } = all.next()
        if (value) return to.enqueue(await value)
        if (done) over()
        to.close()
      } catch (e) {
        try {
          over()
        } catch (cleanup) {
          throw new AggregateError([e, cleanup], 'snapshot left standing')
        }
        throw e
      }
    },
    cancel: over,
  }, { highWaterMark: 0 })

/** Decode a snapshot stream a line at a time. The consumer must require its
 * closing line before treating any data as complete. */
export let snapshotLines = async function* (
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<Line> {
  let reading = snapshotReader()
  for await (let chunk of body) yield* reading.read(chunk)
  reading.close()
}

/** Incremental decoder for a stream that also has to be passed through; one
 * consumer advances both sides, rather than a tee that queues the slower side. */
export let snapshotReader = (): {
  read(chunk: Uint8Array): Iterable<Line>
  close(): void
} => {
  let utf8 = new TextDecoder('utf-8', { fatal: true }), held: string[] = []
  return {
    *read(chunk) {
      let [first, ...rest] = utf8.decode(chunk, { stream: true }).split('\n')
      held.push(first)
      for (let next of rest) {
        yield JSON.parse(held.join('')) as Line
        held = [next]
      }
    },
    close() {
      if (utf8.decode() || held.some(Boolean)) {
        throw new Error('snapshot has a partial final line')
      }
    },
  }
}

let cellOf = (value: unknown): boolean => {
  if (value === null || typeof value == 'string' || Number.isFinite(value)) {
    return true
  }
  if (!value || typeof value != 'object' || Object.keys(value).length !== 1) {
    return false
  }
  if ('bytes' in value) return typeof value.bytes == 'string'
  if ('int' in value) {
    return typeof value.int == 'string' && /^-?\d{1,19}$/.test(value.int) &&
      BigInt.asIntN(64, BigInt(value.int)) === BigInt(value.int)
  }
  return 'real' in value && typeof value.real == 'string' &&
    (value.real === 'Infinity' || value.real === '-Infinity' ||
      /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value.real) &&
        Number.isFinite(Number(value.real)))
}

/** Make an empty database what a snapshot says, and answer what was kept
 * beside its tables. Throws for one that is not complete. */
export let restored = async (
  driver: Driver,
  body: ReadableStream<Uint8Array>,
): Promise<{ at: number; beside?: unknown }> => {
  emptySnapshotTarget(driver)
  let head: Extract<Line, { snapshot: 1 }> | undefined
  let tables = new Map<string, Table>(), had = new Map<string, number>()
  let ended = false
  for await (let l of snapshotLines(body)) {
    if (!l || typeof l != 'object' || ended) {
      throw new Error('invalid data after snapshot closing line')
    }
    if (!head) {
      if (
        !('snapshot' in l) || l.snapshot !== 1 ||
        !Number.isSafeInteger(l.at) || l.at < 0 || 'rows' in l || 'end' in l
      ) {
        throw new Error('invalid snapshot header')
      }
      head = { ...l, plan: checkedPlan(l.plan) }
      copied(driver, head.plan)
      for (let t of head.plan.tables) tables.set(t.name, t)
    } else if ('rows' in l && !('end' in l) && !('snapshot' in l)) {
      let t = tables.get(l.table)
      if (!t) throw new Error('snapshot names an unknown table')
      if (
        !Array.isArray(l.rows) || !l.rows.length || l.rows.length > ROWS ||
        l.rows.some((row) =>
          !Array.isArray(row) ||
          row.length !== t.cols.length + 1 || !row.every(cellOf)
        )
      ) {
        throw new Error('invalid snapshot rows')
      }
      arrived(driver, t, l.rows, given, true)
      had.set(t.name, (had.get(t.name) ?? 0) + l.rows.length)
    } else if ('end' in l && !('rows' in l) && !('snapshot' in l)) {
      if (
        !l.end || typeof l.end != 'object' || Array.isArray(l.end) ||
        Object.keys(l.end).length !== tables.size ||
        [...tables.keys()].some((t) =>
          !Object.hasOwn(l.end, t) || l.end[t] !== (had.get(t) ?? 0)
        )
      ) {
        throw new Error('snapshot row counts mismatch')
      }
      ended = true
    } else throw new Error('invalid snapshot line')
  }
  if (!head || !ended) throw new Error('snapshot ended before it was complete')
  ending(driver, head.plan)
  return { at: head.at, beside: head.beside }
}
